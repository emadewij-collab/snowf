/**
 * SnowF — App controller: boot, routing, state, data loading, events.
 *
 * Layers:
 *   Data Layer      → resorts.js (metadata) · api.js · cache.js
 *   Processing      → weather.js · analysis.js · recommendation.js ·
 *                     comparison.js · resort-analysis.js · decision.js
 *   UI Layer        → views.js (HTML strings) + this controller
 *
 * The UI never fetches weather or calculates scores directly: every view is
 * rendered from a pure view model produced by js/decision.js.
 *
 * Data strategy (stale-while-revalidate + progressive paint):
 *  - Opening the site NEVER blocks on the network: whatever is in the local
 *    cache is painted immediately (with its timestamp).
 *  - Each chunk is rendered as soon as IT arrives — the page fills in
 *    instead of waiting for the slowest of the six requests.
 *  - If the cache is older than TTL, a background refresh runs silently and
 *    the UI re-renders when fresher data lands (toast + timestamp update).
 *  - Reopening within TTL makes ZERO API requests.
 */

import { APP, CACHE_TTL_MS, MODEL, VIEW } from './config.js';
import { loadResorts, resortIds } from './resorts.js';
import { getForecasts, getRoadForecasts, wxCacheKey, apiErrorMessage } from './api.js';
import { storeGet, storeSet, cacheGet, cacheClear } from './cache.js';
import { gridInfo } from './weather.js';
import { analyzeRoad } from './analysis.js';
import { VERDICTS } from './recommendation.js';
import { analyzeResortBundle } from './resort-analysis.js';
import {
  freshnessFromStations,
  buildHomeModel,
  buildResortDetailModel,
  buildCompareModel,
  buildForecastModel,
  presentResortDay,
} from './decision.js';
import { parseRoute, routeToHash, navSectionFor } from './router.js';
import * as Views from './views.js';
import { renderHourlyChart, ensureChart, destroyHourlyChart } from './charts.js';
import * as UI from './ui.js';

/**
 * Analytics is loaded dynamically so a missing or failed analytics module can
 * never block the app's own module graph or boot.
 */
function trackRouteView(route) {
  import('./analytics.js')
    .then((mod) => {
      if (mod && typeof mod.trackPageView === 'function') mod.trackPageView(route);
    })
    .catch(() => {});
}

// ---------------------------------------------------------------- state
const S = {
  resorts: {},
  order: [],
  route: { name: 'home' },
  resort: 'dizin',
  day: 0,
  favorites: [],
  compareSort: 'default',
  snowOpen: false,
  snowScope: 'all',
  snowForecastOpen: false,
  wx: {}, // resortId -> [station result { data, updatedAt, stale, grid } | { error }]
  road: {}, // resortId -> road result
  memo: new Map(),
  lastFetchAt: 0,
  booted: false,
  pending: 0, // in-flight station requests
  stalePainted: false,
};

const $ = (id) => document.getElementById(id);
const memoKey = (r, d) => `${r}|${d}`;

// ---------------------------------------------------------------- boot
async function boot() {
  try {
    S.resorts = await loadResorts();
  } catch {
    S.resorts = {};
  }
  S.order = resortIds(S.resorts);
  if (!S.order.length) {
    fatal('اطلاعات پیست‌ها بارگذاری نشد.');
    return;
  }

  // Prefs.
  S.favorites = storeGet('favorites', []);
  S.resort = storeGet('resort', 'dizin');
  S.compareSort = storeGet('compareSort', 'default');
  if (!VIEW.compareSorts.includes(S.compareSort)) S.compareSort = 'default';
  if (!S.resorts[S.resort]) S.resort = S.order[0];

  // Backwards compatibility for old shared links: ?resort=dizin&day=1
  const params = new URLSearchParams(location.search);
  if (!location.hash && params.get('resort') && S.resorts[params.get('resort')]) {
    S.resort = params.get('resort');
    const d = Number(params.get('day'));
    if (Number.isInteger(d) && d >= 0 && d < APP.forecastDays) S.day = d;
    try {
      history.replaceState(null, '', `${location.pathname}${routeToHash({ name: 'resort', resortId: S.resort, day: S.day })}`);
    } catch { /* ignore */ }
  }

  const parsed = parseRoute(location.hash);
  S.route = normalizeRoute(parsed);
  if (S.route.name !== parsed.name) {
    // Invalid resort id / stale hash → canonical route, no dead URL.
    try { history.replaceState(null, '', routeToHash(S.route)); } catch { /* ignore */ }
  }
  applyRouteState(S.route);
  trackRouteView(S.route);

  startClock();
  bindEvents();
  renderAll();

  // 1) Paint immediately from cache (no network block).
  const hasAnyCache = S.order.some((id) =>
    S.resorts[id].locations.some((loc) => cacheGet(wxCacheKey(loc.lat, loc.lon)).hit)
  );
  if (!hasAnyCache) setLoading(true);
  await loadAll(false);
  setLoading(false);
  S.lastFetchAt = Date.now();
  renderAll();
  loadRoad(S.resort); // non-blocking

  // 2) Background revalidation if data is stale.
  if (S.stalePainted) scheduleBackgroundRefresh();

  setupAutoRefresh();
  registerSW();
  S.booted = true;
  UI.refreshIcons();
}

function setLoading(on) {
  on = !!on && !S.booted;
  const el = $('loading');
  if (!el) return;
  el.classList.toggle('hidden', !on);
}

function fatal(msg) {
  const el = $('global-error');
  if (!el) return;
  el.classList.remove('hidden');
  el.innerHTML = `<div class="banner banner-bad">${UI.esc(msg)}</div>`;
}

// ---------------------------------------------------------------- rendering scheduler
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  // setTimeout, NOT requestAnimationFrame: rAF is paused entirely in a
  // background tab, which would leave the page on its skeleton until the
  // user switches back (measured: 15.5 s instead of 3.5 s).
  setTimeout(() => {
    renderQueued = false;
    if (!S.order.length) return;
    renderAll();
  }, 0);
}

// ---------------------------------------------------------------- data loading (SWR)
/**
 * Fill S.wx for every station.
 *
 *  - fresh cache → used, no request
 *  - stale cache → used IMMEDIATELY (flagged), background refresh later
 *  - empty cache → batched multi-location requests for missing stations
 *
 * @param {boolean} force bypass the cache
 */
async function loadAll(force) {
  S.memo.clear();
  S.stalePainted = false;
  let hadStale = false;

  const points = [];
  const slots = [];
  for (const id of S.order) {
    const resort = S.resorts[id];
    S.wx[id] = S.wx[id] || [];
    resort.locations.forEach((loc, i) => {
      slots.push({ id, i, loc });
      points.push({ resort: id, stationId: loc.id, lat: loc.lat, lon: loc.lon });
    });
  }

  const missing = [];
  slots.forEach((s, n) => {
    if (!force) {
      const c = cacheGet(wxCacheKey(s.loc.lat, s.loc.lon));
      if (c.hit) {
        S.wx[s.id][s.i] = { data: c.data, updatedAt: c.updatedAt, stale: c.stale, grid: gridInfo(c.data) };
        if (c.stale) { S.stalePainted = true; hadStale = true; }
        return;
      }
    }
    missing.push(n);
  });

  if (!missing.length) return hadStale;

  // All chunks are fetched in parallel; each chunk paints the moment it lands,
  // so a slow chunk never holds back the resorts that are already in.
  S.pending += 1;
  const subset = missing.map((n) => points[n]);
  try {
    const results = await getForecasts(subset, {
      force,
      // The chunk's own entries are handed to us: reading `results` here
      // would hit the temporal dead zone (the promise has not resolved yet).
      onChunk: (idxs, entries) => {
        idxs.forEach((k, n) => {
          const s = slots[missing[k]];
          const r = entries && entries[n];
          if (!s || !r) return;
          if (!r.error && r.stale) { S.stalePainted = true; hadStale = true; }
          S.wx[s.id][s.i] = r.error
            ? { error: true }
            : { data: r.data, updatedAt: r.updatedAt, stale: !!r.stale, grid: r.grid };
        });
        invalidateMemo();
        scheduleRender();
      },
    });
    results.forEach((r, k) => {
      const s = slots[missing[k]];
      if (!r.error && r.stale) { S.stalePainted = true; hadStale = true; }
      S.wx[s.id][s.i] = r.error
        ? { error: true }
        : { data: r.data, updatedAt: r.updatedAt, stale: !!r.stale, grid: r.grid };
    });
    S.lastFetchAt = Date.now();
  } catch {
    for (const n of missing) {
      const s = slots[n];
      S.wx[s.id][s.i] = { error: true };
    }
  } finally {
    S.pending -= 1;
    setLoading(S.pending > 0);
  }
  return hadStale;
}

/** Drop every memoized analysis (the underlying data just changed). */
function invalidateMemo() {
  S.memo.clear();
}

/** Silent refresh while data is older than TTL; re-renders when fresher lands. */
function scheduleBackgroundRefresh() {
  setTimeout(async () => {
    if (!document.hidden) await refreshInBackground();
  }, 1200);
}

let refreshing = false;
async function refreshInBackground() {
  if (refreshing) return; // never overlap two background refreshes
  refreshing = true;
  try {
    const before = Math.max(0, ...(S.order.flatMap((id) => (S.wx[id] || []).map((r) => (r && !r.error ? r.updatedAt : 0)))));
    await loadAll(true);
    const after = Math.max(0, ...(S.order.flatMap((id) => (S.wx[id] || []).map((r) => (r && !r.error ? r.updatedAt : 0)))));
    if (after > before) {
      renderAll();
      loadRoad(S.resort);
      UI.toast(`به‌روزرسانی شد — ${UI.fmtTime(after)}`);
    } else {
      renderStaleBanner();
    }
  } finally {
    refreshing = false;
  }
}

/**
 * Road / access weather for every resort — ONE request for all road points
 * (Open-Meteo multi-location), then the detail view shows the selected road.
 */
async function loadRoad(resortId) {
  const pairs = S.order
    .map((id) => ({ id, road: S.resorts[id]?.road }))
    .filter((p) => p.road);
  if (!pairs.length) return;
  try {
    const results = await getRoadForecasts(pairs.map((p) => ({
      resort: p.id,
      kind: 'road',
      stationId: `${p.id}-road`,
      lat: p.road.lat,
      lon: p.road.lon,
    })));
    pairs.forEach((p, i) => {
      const r = results[i];
      S.road[p.id] = r && !r.error ? r : { error: true };
    });
  } catch {
    for (const p of pairs) S.road[p.id] = { error: true };
  }
  if (S.route?.name === 'resort') renderDetail();
}

// ---------------------------------------------------------------- analysis access
function stationData(resortId, locIdx) {
  const r = (S.wx[resortId] || [])[locIdx];
  return r && !r.error ? r : null;
}

function nowHourTehran() {
  try {
    const h = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: APP.timezone }).format(new Date());
    return Number(h) % 24;
  } catch {
    return null;
  }
}

/** Memoized processing-layer bundle for resort × day (pure module does the work). */
function analyze(resortId, day) {
  const key = memoKey(resortId, day);
  if (S.memo.has(key)) return S.memo.get(key);
  const resort = S.resorts[resortId];
  if (!resort) return null;

  const stations = resort.locations.map((loc, i) => stationData(resortId, i));
  const bundle = analyzeResortBundle({
    resortId,
    resort,
    stations,
    day,
    nowHour: nowHourTehran(),
  });
  S.memo.set(key, bundle);
  return bundle;
}

const getDayBundle = (id, day) => analyze(id, day);

// ---------------------------------------------------------------- routing
function normalizeRoute(route) {
  const r = route || { name: 'home' };
  if (r.name === 'resort') {
    if (!r.resortId || !S.resorts[r.resortId]) return { name: 'resorts' };
  }
  if (r.name === 'forecast' && r.resortId && !S.resorts[r.resortId]) {
    delete r.resortId;
  }
  return r;
}

function applyRouteState(route) {
  if (route.name === 'resort') {
    if (route.resortId && S.resorts[route.resortId]) {
      S.resort = route.resortId;
      storeSet('resort', S.resort);
    }
    if (Number.isInteger(route.day) && route.day >= 0 && route.day < APP.forecastDays) S.day = route.day;
    else if (route.day === undefined) S.day = 0;
  } else if (route.name === 'forecast') {
    if (route.resortId && S.resorts[route.resortId]) {
      S.resort = route.resortId;
      storeSet('resort', S.resort);
    }
    S.snowOpen = route.snow === true;
  } else if (route.name === 'compare') {
    if (Number.isInteger(route.day) && route.day >= 0 && route.day < APP.forecastDays) S.day = route.day;
    else if (route.day === undefined) S.day = 0;
  }
}

function onRouteChange() {
  const next = normalizeRoute(parseRoute(location.hash));
  if (next.name === 'resorts' && parseRoute(location.hash).name === 'resort') {
    try { history.replaceState(null, '', '#/resorts'); } catch { /* ignore */ }
  }
  S.route = next;
  applyRouteState(S.route);
  trackRouteView(S.route);
  renderAll();
  if (S.route.name === 'resort') loadRoad(S.resort);
  if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0);
}

function navigateTo(route) {
  const hash = routeToHash(route);
  if (location.hash === hash) {
    S.route = normalizeRoute(parseRoute(hash));
    applyRouteState(S.route);
    renderAll();
    return;
  }
  location.hash = hash;
}

function showView(section) {
  const map = { home: 'view-home', resorts: 'view-resorts', forecast: 'view-forecast', about: 'view-about' };
  for (const [name, id] of Object.entries(map)) {
    const el = $(id);
    if (el) el.classList.toggle('hidden', name !== section);
  }
}

function renderNav() {
  const section = navSectionFor(S.route);
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const active = a.dataset.nav === section;
    a.classList.toggle('is-active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function renderAll() {
  if (!S.order.length) return;
  renderNav();
  renderRoute();
  renderHeaderStatus();
  renderStaleBanner();
  renderFooterMeta();
  UI.refreshIcons();
}

function renderRoute() {
  const r = S.route || { name: 'home' };
  const section = navSectionFor(r);
  showView(section);

  if (section === 'resorts') {
    const list = $('resorts-list');
    const cmp = $('compare-panel');
    const det = $('resort-detail');
    if (list) list.classList.toggle('hidden', r.name !== 'resorts');
    if (cmp) cmp.classList.toggle('hidden', r.name !== 'compare');
    if (det) det.classList.toggle('hidden', r.name !== 'resort');
    if (r.name === 'resorts') renderResortsList();
    else if (r.name === 'compare') renderCompare();
    else if (r.name === 'resort') renderDetail();
  } else if (r.name === 'home') {
    renderHome();
  } else if (r.name === 'forecast') {
    renderForecast();
  }
}

function skeletonCard() {
  return `<div class="card loading-card"><div class="skeleton-line wide"></div><div class="skeleton-line"></div></div>`;
}

function renderHome() {
  const elBest = $('home-best-pick');
  const elResorts = $('home-resorts');
  const elForecast = $('home-forecast');
  if (!elBest || !elResorts || !elForecast) return;

  const model = buildHomeModel({
    resorts: S.resorts,
    order: S.order,
    getDayBundle,
    selectedResort: S.resort,
  });

  if (model.allUnknown && S.pending > 0) {
    elBest.innerHTML = skeletonCard();
    elResorts.innerHTML = `<div class="resort-grid">${S.order.map(() => skeletonCard()).join('')}</div>`;
    elForecast.innerHTML = '';
    return;
  }

  elBest.innerHTML = Views.renderBestPickCard(model);
  elResorts.innerHTML = Views.renderResortCardsSection(model.cards, {
    favorites: S.favorites,
    title: 'وضعیت امروز پیست‌ها',
    subtitle: 'کیفیت اسکی، ایمنی، برف تازه و باد هر پیست در یک نگاه',
    compareHref: '#/compare',
    compareLabel: 'مقایسه پیست‌ها',
  });
  elForecast.innerHTML = Views.renderHomeForecast(model);
}

function renderResortsList() {
  const el = $('resorts-list');
  if (!el) return;
  const model = buildHomeModel({
    resorts: S.resorts,
    order: S.order,
    getDayBundle,
    selectedResort: S.resort,
  });
  el.innerHTML = `<div class="page-intro">
      <h1>پیست‌ها</h1>
      <p>وضعیت امروز چهار پیست؛ برای دیدن جزئیات هر پیست را انتخاب کن.</p>
    </div>
    ${Views.renderResortCardsSection(model.cards, {
      favorites: S.favorites,
      title: 'وضعیت امروز پیست‌ها',
      subtitle: 'چهار پیست اصلی اطراف تهران و البرز',
      compareHref: '#/compare',
      compareLabel: 'مقایسه پیست‌ها',
    })}`;
}

function renderCompare() {
  const el = $('compare-panel');
  if (!el) return;
  const model = buildCompareModel({
    resorts: S.resorts,
    order: S.order,
    getDayBundle,
    day: S.day,
    sort: S.compareSort,
  });
  el.innerHTML = Views.renderCompareView(model);
}

function renderDetail() {
  const el = $('resort-detail');
  if (!el) return;
  const resort = S.resorts[S.resort];
  if (!resort) return;
  const model = buildResortDetailModel({
    resort,
    getDayBundle,
    dayIndex: S.day,
  });
  if (model.failed && S.pending > 0) {
    el.innerHTML = Views.renderDetailLoading(resort.nameFa || '');
    return;
  }
  const rr = S.road[S.resort];
  let road = null;
  if (rr && !rr.error) {
    try { road = analyzeRoad(rr.data, 6, new Date()); } catch { road = null; }
  }
  el.innerHTML = Views.renderResortDetailView(model, {
    road,
    roadName: resort.road?.nameFa || '',
    favorites: S.favorites,
  });
}

function renderForecast() {
  const el = $('forecast');
  const week = $('forecast-week');
  const snow = $('snow-panel');
  const sf = $('snow-forecast-panel');
  if (!el) return;
  const model = buildForecastModel({
    resorts: S.resorts,
    order: S.order,
    getDayBundle,
    selectedResort: S.resort,
    weekDays: VIEW.weekDays,
    snowHorizonDays: APP.forecastDays,
  });
  el.innerHTML = Views.renderForecastResortSection(model, { resorts: S.resorts, order: S.order });
  if (week) week.innerHTML = Views.renderWeekOverview(model.weekRows);
  if (snow) {
    if (S.snowScope !== 'all' && !S.order.includes(S.snowScope)) S.snowScope = 'all';
    snow.innerHTML = Views.renderSnowQuestion(model, {
      open: S.snowOpen,
      scope: S.snowScope,
      resorts: S.resorts,
      order: S.order,
      horizonDays: APP.forecastDays,
    }) + Views.renderSnowOutlook(model.snowDays, {
      resortName: model.selectedResortName,
      horizonDays: APP.forecastDays,
    });
  }
  if (sf) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const open = S.snowForecastOpen && !offline;
    const key = `${S.resort}|${open ? 1 : 0}|${offline ? 1 : 0}`;
    // Keep the third-party iframe alive across weather-data re-renders.
    if (sf.dataset.renderKey !== key) {
      sf.dataset.renderKey = key;
      sf.innerHTML = Views.renderSnowForecastPanel(S.resort, {
        nameFa: model.selectedResortName || S.resorts[S.resort]?.nameFa || '',
        open,
        offline,
      });
    }
  }
}

/** Keep the forecast hash in sync with the open snow section + selected resort. */
function syncForecastRoute() {
  if (S.route?.name !== 'forecast') return;
  const hash = routeToHash({ name: 'forecast', resortId: S.resort, snow: S.snowOpen });
  try { history.replaceState(null, '', hash); } catch { /* ignore */ }
  S.route = normalizeRoute(parseRoute(hash));
}

function renderHeaderStatus() {
  const el = $('last-update');
  if (!el) return;
  const fresh = freshnessFromStations(S.wx, S.order);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  el.innerHTML = Views.renderLastUpdate({ ...fresh, offline }, { offline });
}

function renderStaleBanner() {
  const el = $('stale-banner');
  if (!el) return;
  const fresh = freshnessFromStations(S.wx, S.order);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline || fresh.stale) {
    el.classList.remove('hidden');
    const t = fresh.latestAt ? UI.fmtTime(fresh.latestAt) : '—';
    el.innerHTML = `<div class="banner banner-warn">⚠️ ${offline ? 'آفلاین — ' : ''}داده‌های ذخیره‌شده نمایش داده می‌شوند (آخرین دریافت: ${t})${offline ? '' : ' — به‌روزرسانی در پس‌زمینه…'}. پیش‌بینی تازه فقط با اینترنت ممکن است.</div>`;
  } else if (fresh.anyError) {
    el.classList.remove('hidden');
    el.innerHTML = `<div class="banner banner-warn">⚠️ ${UI.esc(apiErrorMessage())} بخش‌های دارای داده نمایش داده می‌شوند. <button type="button" class="link-btn" data-action="retry">تلاش مجدد</button></div>`;
  } else {
    el.classList.add('hidden');
    el.innerHTML = '';
  }
}

function renderFooterMeta() {
  const el = $('footer-meta');
  if (el) {
    el.textContent = `افق: ${UI.faNum(APP.forecastDays)} روز • منبع اصلی: ${APP.dataSource} (${MODEL.name}) • منبع دوم: Snow-Forecast.com (ویجت رایگان) • سرویس: Cloudflare Worker • کش محلی: ${UI.faNum(Math.round(CACHE_TTL_MS / 60000))} دقیقه`;
  }
  const v = $('app-version');
  if (v) v.textContent = `برف‌کو نسخه ${UI.faNum(APP.version)}`;
}

// ---------------------------------------------------------------- actions
function bindEvents() {
  document.addEventListener('click', onClick);
  const skip = document.querySelector('.skip-link');
  if (skip) {
    skip.addEventListener('click', (e) => {
      e.preventDefault();
      const main = $('main');
      if (!main) return;
      if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
      main.focus({ preventScroll: false });
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
  const modal = $('hourly-modal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target.id === 'hourly-modal') closeModal();
    });
  }
  const close = $('btn-close-modal');
  if (close) close.addEventListener('click', closeModal);
  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('online', () => renderAll());
  window.addEventListener('offline', () => renderAll());
}

function onClick(e) {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const action = t.dataset.action;
  if (action === 'select-resort') {
    const id = t.dataset.resort;
    if (!S.resorts[id]) return;
    if (S.resort !== id) S.snowForecastOpen = false;
    S.resort = id;
    storeSet('resort', id);
    syncForecastRoute();
    renderForecast();
  } else if (action === 'toggle-snow-forecast') {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (offline) {
      UI.toast('ویجت Snow-Forecast فقط با اتصال به اینترنت بارگذاری می‌شود');
      return;
    }
    S.snowForecastOpen = !S.snowForecastOpen;
    renderForecast();
    if (S.snowForecastOpen) {
      const panel = $('snow-forecast-panel');
      if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } else if (action === 'toggle-snow') {
    S.snowOpen = !S.snowOpen;
    syncForecastRoute();
    renderForecast();
    if (S.snowOpen) {
      const panel = $('snow-panel');
      if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } else if (action === 'snow-scope') {
    const scope = t.dataset.scope;
    if (scope !== 'all' && !S.resorts[scope]) return;
    S.snowScope = scope;
    S.snowOpen = true;
    syncForecastRoute();
    renderForecast();
  } else if (action === 'goto-resort') {
    const id = t.dataset.resort;
    if (!S.resorts[id]) return;
    S.resort = id;
    storeSet('resort', id);
    navigateTo({ name: 'resort', resortId: id });
  } else if (action === 'goto-resort-day' || action === 'goto-pick') {
    const id = t.dataset.resort;
    const day = Number(t.dataset.day);
    if (!S.resorts[id]) return;
    S.resort = id;
    storeSet('resort', id);
    if (Number.isInteger(day) && day >= 0 && day < APP.forecastDays) S.day = day;
    navigateTo({ name: 'resort', resortId: id, day: S.day });
  } else if (action === 'select-day') {
    selectDay(Number(t.dataset.day));
  } else if (action === 'toggle-fav') {
    toggleFav(t.dataset.resort);
  } else if (action === 'sort-compare') {
    const sort = t.dataset.sort;
    if (!VIEW.compareSorts.includes(sort)) return;
    S.compareSort = sort;
    storeSet('compareSort', sort);
    renderCompare();
  } else if (action === 'open-chart') {
    openChart(Number(t.dataset.loc));
  } else if (action === 'retry') {
    retryLoad();
  } else if (action === 'share-resort') {
    shareCurrent();
  }
}

function selectDay(d) {
  if (!Number.isInteger(d) || d < 0 || d >= APP.forecastDays) return;
  S.day = d;
  if (S.route?.name === 'resort') {
    const hash = routeToHash({ name: 'resort', resortId: S.resort, day: d });
    try { history.replaceState(null, '', hash); } catch { /* ignore */ }
    S.route = normalizeRoute(parseRoute(hash));
  }
  renderAll();
  const el = $('resort-detail');
  if (el && S.route?.name === 'resort') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function toggleFav(id) {
  if (!S.resorts[id]) return;
  const i = S.favorites.indexOf(id);
  if (i >= 0) S.favorites.splice(i, 1);
  else S.favorites.push(id);
  storeSet('favorites', S.favorites);
  renderAll();
  UI.toast(i >= 0 ? 'از علاقه‌مندی‌ها حذف شد' : '⭐ به علاقه‌مندی‌ها اضافه شد');
}

/** Retry: drop the cached payloads entirely (they may be corrupt) and refetch. */
async function retryLoad() {
  setLoading(true);
  const ge = $('global-error');
  if (ge) ge.classList.add('hidden');
  cacheClear();
  await loadAll(true);
  setLoading(false);
  renderAll();
  loadRoad(S.resort);
}

async function openChart(locIdx) {
  if (!S.resorts[S.resort]) return;
  const b = analyze(S.resort, S.day);
  const a = b?.locs?.[locIdx];
  if (!a || a.failed) {
    UI.toast('داده ساعتی موجود نیست');
    return;
  }
  UI.toast('در حال بارگذاری نمودار...');
  try {
    await ensureChart();
  } catch {
    UI.toast('نمودار فقط با اتصال به اینترنت بارگذاری می‌شود');
    return;
  }
  const dateStr = b.resort.date;
  const title = $('modal-title');
  if (title) title.textContent = `نمودار ساعتی — ${a.nameFa}${dateStr ? ` (${UI.fmtDayMonth(dateStr)})` : ''}`;
  const modal = $('hourly-modal');
  if (!modal) return;
  // Show the dialog FIRST: Chart.js measures its parent, and a display:none
  // parent measures 0×0, which leaves the canvas blank.
  modal.classList.remove('hidden');
  const canvas = $('hourly-chart');
  const ok = renderHourlyChart(canvas, a._hours, a.depthCm);
  if (!ok) {
    closeModal();
    UI.toast('خطا در رسم نمودار');
    return;
  }
  const close = $('btn-close-modal');
  if (close) close.focus();
}

function closeModal() {
  const modal = $('hourly-modal');
  if (modal) modal.classList.add('hidden');
  destroyHourlyChart();
}

async function shareCurrent() {
  if (!S.resorts[S.resort]) return;
  const b = analyze(S.resort, S.day);
  const dateStr = b?.resort?.date || '';
  const card = presentResortDay(S.resorts[S.resort], b, { dayIndex: S.day });
  const text = card.failed
    ? '❄️ برف‌کو — وضعیت پیست‌ها'
    : `❄️ ${card.nameFa} — ${UI.dayLabel(S.day, dateStr)}${dateStr ? ` ${UI.fmtDayMonth(dateStr)}` : ''}\n${card.status.label}\n🎿 کیفیت اسکی ${UI.faNum(card.ski)} • 🛡 ایمنی ${UI.faNum(card.safety)}${b?.bestWindow?.available ? `\n⏰ ${UI.fmtWindow(b.bestWindow.label)}` : ''}\n— از طریق برف‌کو`;
  const url = location.href;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'برف‌کو', text, url });
      return;
    }
    throw new Error('no-share');
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      UI.toast('متن در حافظه کپی شد ✓');
    } catch {
      UI.toast('اشتراک‌گذاری ممکن نشد');
    }
  }
}

// ---------------------------------------------------------------- chrome
function startClock() {
  const dateEl = $('live-date');
  const timeEl = $('live-time');
  if (!dateEl || !timeEl) return;
  const tick = () => {
    // Date and time live in two separate elements so the bidi algorithm can
    // never interleave them (see UI.formatClock).
    const { date, time } = UI.formatClock(new Date(), APP.timezone);
    dateEl.textContent = date;
    timeEl.textContent = time;
  };
  tick();
  setInterval(tick, 1000);
}

/** Age (ms) of the freshest station dataset currently held. */
function oldestDataAge() {
  let latest = 0;
  for (const id of S.order) {
    for (const r of S.wx[id] || []) if (r && !r.error && r.updatedAt > latest) latest = r.updatedAt;
  }
  return latest ? Date.now() - latest : Infinity;
}

function setupAutoRefresh() {
  // While the tab is open: quietly refresh when data is older than TTL.
  // Checked every 60s; costs nothing while data is fresh (no requests).
  setInterval(async () => {
    if (document.hidden) return;
    if (oldestDataAge() < CACHE_TTL_MS) return;
    await refreshInBackground();
  }, 60 * 1000);
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (!window.isSecureContext && !isLocal) return;
  const go = () => {
    navigator.serviceWorker.register('./service-worker.js').catch((e) => {
      console.warn('SW registration failed:', e);
    });
  };
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}

// Debug handle (factors etc. inspectable from console).
window.SnowF = { state: S, analyze, VERDICTS, version: APP.version };

document.addEventListener('DOMContentLoaded', boot);
