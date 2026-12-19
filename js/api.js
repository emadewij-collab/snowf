/**
 * SnowF — data access client.
 *
 * Production path: all weather requests go through the SnowF backend base URL
 * configured in ONE place: js/api-config.js (`API_BASE_URL`). The client calls
 * `GET /api/forecast/:slug` per resort (grouped, so two stations at the same
 * resort share one request), caches each station series individually in the
 * local cache, and paints each resort as soon as it lands.
 *
 * The worker returns the raw Open-Meteo series per station inside the
 * standardized API response; this client feeds that series to the UNCHANGED
 * frontend scoring engine. If the backend is unavailable, cached data is used
 * (flagged stale) and failures never throw uncaught to the UI.
 *
 * Legacy path: the original chunked Open-Meteo multi-location client is kept
 * for raw coordinate callers / tests that do not carry a resort slug. The app
 * always passes resort-tagged points, so the app itself never calls Open-Meteo
 * directly.
 */

import { APP, MODEL, API } from './config.js';
import { API_BASE_URL } from './api-config.js';
import { cacheGet, cacheSet } from './cache.js';
import { gridInfo } from './weather.js';

const BASE = 'https://api.open-meteo.com/v1/forecast';
const WORKER_BASE = String(API_BASE_URL || '').replace(/\/+$/, '');

// All supported by the free /v1/forecast endpoint (hourly + daily).
//
// Only the variables the app actually reads are requested. The omitted ones
// (showers, weather_code, pressure_msl, cloud_cover_low/mid/high,
// convective_inhibition, dew_point_2m) were never used by any scoring engine
// or by the UI — dropping them cuts the response payload by ~32%, which
// directly shortens the server-side processing time.
//
// Every variable below is consumed somewhere:
//   temperature_2m, apparent_temperature   -> thermal / feels-like
//   relative_humidity_2m                   -> freezing-rain estimate
//   precipitation_probability              -> precipitation probability
//   precipitation, rain, snowfall          -> precipitation amounts
//   snow_depth                             -> snowpack depth
//   cloud_cover                            -> flat light
//   visibility                             -> visibility
//   wind_speed_10m, wind_direction_10m,
//   wind_gusts_10m                         -> wind
//   cape, lifted_index                     -> convective instability
//   freezing_level_height                  -> freezing level
//   is_day                                 -> daylight in the hourly score
const HOURLY_VARS = [
  'temperature_2m',
  'relative_humidity_2m',
  'apparent_temperature',
  'precipitation_probability',
  'precipitation',
  'rain',
  'snowfall',
  'snow_depth',
  'cloud_cover',
  'visibility',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'cape',
  'lifted_index',
  'freezing_level_height',
  'is_day',
];

const DAILY_VARS = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'apparent_temperature_max',
  'apparent_temperature_min',
  'precipitation_sum',
  'rain_sum',
  'snowfall_sum',
  'precipitation_hours',
  'precipitation_probability_max',
  'wind_speed_10m_max',
  'wind_gusts_10m_max',
  'wind_direction_10m_dominant',
  'sunrise',
  'sunset',
  'uv_index_max',
];

// Road queries are smaller (near-term access estimate only).
const ROAD_HOURLY_VARS = [
  'temperature_2m',
  'relative_humidity_2m',
  'precipitation',
  'snowfall',
  'visibility',
];

const inflight = new Map();
const backendInflight = new Map();

export function key(lat, lon, kind) {
  return `${kind}_${Number(lat).toFixed(4)}_${Number(lon).toFixed(4)}`;
}

/** Cache key for a weather station (exported so the app can peek without fetching). */
export function wxCacheKey(lat, lon) {
  return key(lat, lon, 'wx');
}

// ---------------------------------------------------------------------------
// Concurrency limiter: Open-Meteo free tier asks for ~60 calls/min max.
// ---------------------------------------------------------------------------
const MAX_CONCURRENT = API.maxConcurrent;
let active = 0;
const queue = [];
function pump() {
  while (active < MAX_CONCURRENT && queue.length) {
    const { run } = queue.shift();
    active += 1;
    run().finally(() => {
      active -= 1;
      pump();
    });
  }
}
function limited(promiseFn) {
  return new Promise((resolve, reject) => {
    queue.push({
      run: () => promiseFn().then(resolve, reject),
    });
    pump();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, timeoutMs = API.timeoutMs, retry = API.retries) {
  let lastErr;
  for (let attempt = 0; attempt <= retry; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
        clearTimeout(timer);
        if (attempt < retry) {
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      clearTimeout(timer);
      return await res.json();
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      if (attempt < retry && (e.name === 'AbortError' || e instanceof TypeError)) {
        await sleep(1200 * (attempt + 1));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// Backend client (SnowF Cloudflare Worker)
// ---------------------------------------------------------------------------
async function fetchBackendResort(resort) {
  const url = `${WORKER_BASE}/api/forecast/${encodeURIComponent(resort)}`;
  if (backendInflight.has(url)) return backendInflight.get(url);
  const p = (async () => {
    const body = await fetchJson(url);
    if (!body || body.ok !== true || !body.data) throw new Error('bad-backend-payload');
    return body.data;
  })();
  backendInflight.set(url, p);
  try {
    return await p;
  } finally {
    backendInflight.delete(url);
  }
}

function cacheSeries(lat, lon, kind, series, updatedAt) {
  if (series && Number.isFinite(Number(lat)) && Number.isFinite(Number(lon))) {
    cacheSet(key(lat, lon, kind), series, updatedAt);
  }
}

async function getForecastsFromBackend(points, opts = {}) {
  const { force = false, kind = 'wx', onChunk = null } = opts;
  const out = new Array(points.length);
  const missing = [];
  points.forEach((p, i) => {
    if (!force) {
      const c = cacheGet(key(p.lat, p.lon, kind));
      if (c.hit) {
        out[i] = { data: c.data, updatedAt: c.updatedAt, stale: c.stale, fromCache: true, grid: gridInfo(c.data) };
        return;
      }
    }
    missing.push(i);
  });
  if (!missing.length) return out;

  // One backend request per resort covers all its stations (and road).
  const groups = new Map();
  for (const i of missing) {
    const r = points[i].resort;
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  }

  await Promise.all(
    [...groups.entries()].map(async ([resort, idxs]) => {
      let payload = null;
      try {
        payload = await fetchBackendResort(resort);
      } catch {
        payload = null;
      }
      const weather = payload && payload.weather ? payload.weather : null;
      if (!weather || !Array.isArray(weather.stations)) {
        for (const i of idxs) {
          const p = points[i];
          const c = cacheGet(key(p.lat, p.lon, kind));
          out[i] = c.hit
            ? { data: c.data, updatedAt: c.updatedAt, stale: true, fromCache: true, grid: gridInfo(c.data) }
            : { error: true };
        }
        if (onChunk) {
          try { onChunk(idxs, idxs.map((i) => out[i])); } catch { /* render failure must not break the load */ }
        }
        return;
      }

      const parsedAt = Date.parse(weather.updatedAt || '');
      const updatedAt = Number.isFinite(parsedAt) ? parsedAt : 0;
      const stale = Boolean(weather.isStale);

      // Cache every series in the response so other stations/views (e.g. road)
      // can reuse it without another request. Each series is cached per station.
      for (const st of weather.stations) {
        if (st && st.series) {
          const lat = st.coordinates ? st.coordinates.lat : st.series.latitude;
          const lon = st.coordinates ? st.coordinates.lon : st.series.longitude;
          cacheSeries(lat, lon, 'wx', st.series, updatedAt);
        }
      }
      if (weather.road && weather.road.series) {
        const r = weather.road;
        const lat = r.coordinates ? r.coordinates.lat : r.series.latitude;
        const lon = r.coordinates ? r.coordinates.lon : r.series.longitude;
        cacheSeries(lat, lon, 'road', r.series, updatedAt);
      }

      for (const i of idxs) {
        const p = points[i];
        let entry = null;
        if (kind === 'road' || p.kind === 'road') {
          if (weather.road && weather.road.series) {
            entry = { data: weather.road.series, updatedAt, stale, fromCache: false, grid: gridInfo(weather.road.series) };
          }
        } else {
          let series = null;
          if (p.stationId) {
            const st = weather.stations.find((s) => s.id === p.stationId);
            if (st && st.series) series = st.series;
          } else if (weather.stations.length === 1) {
            series = weather.stations[0].series;
          }
          if (series) {
            entry = { data: series, updatedAt, stale, fromCache: false, grid: gridInfo(series) };
          }
        }
        if (!entry) {
          const c = cacheGet(key(p.lat, p.lon, kind));
          entry = c.hit
            ? { data: c.data, updatedAt: c.updatedAt, stale: true, fromCache: true, grid: gridInfo(c.data) }
            : { error: true };
        } else {
          cacheSet(key(p.lat, p.lon, kind), entry.data, updatedAt);
        }
        out[i] = entry;
      }
      if (onChunk) {
        try {
          onChunk(idxs, idxs.map((i) => out[i]));
        } catch { /* a render failure must not break the load */ }
      }
    })
  );
  return out;
}

// ---------------------------------------------------------------------------
// Legacy raw-coordinate client (not used by the app; kept for raw callers/tests)
// ---------------------------------------------------------------------------
/** Build a multi-location forecast URL. */
function buildUrl(points, hourly, daily, days) {
  const params = new URLSearchParams({
    latitude: points.map((p) => String(p.lat)).join(','),
    longitude: points.map((p) => String(p.lon)).join(','),
    hourly: hourly.join(','),
    timezone: APP.timezone,
    forecast_days: String(days),
  });
  if (daily && daily.length) params.set('daily', daily.join(','));
  if (MODEL.name) params.set('models', MODEL.name);
  return `${BASE}?${params.toString()}`;
}

async function getForecastsDirect(points, opts = {}) {
  const {
    force = false,
    kind = 'wx',
    hourly = HOURLY_VARS,
    daily = DAILY_VARS,
    days = APP.forecastDays,
    onChunk = null,
  } = opts;
  if (!Array.isArray(points) || !points.length) return [];

  // 1) Serve whatever the cache already has.
  const out = new Array(points.length);
  const missing = [];
  points.forEach((p, i) => {
    if (!force) {
      const c = cacheGet(key(p.lat, p.lon, kind));
      if (c.hit) {
        out[i] = { data: c.data, updatedAt: c.updatedAt, stale: c.stale, fromCache: true, grid: gridInfo(c.data) };
        return;
      }
    }
    missing.push(i);
  });
  if (!missing.length) return out;

  // 2) Split into small chunks and fetch them all at once.
  const size = Math.max(1, API.locationsPerRequest);
  const chunks = [];
  for (let i = 0; i < missing.length; i += size) chunks.push(missing.slice(i, i + size));

  const updatedAt = Date.now();

  /** Fetch one chunk; returns an array of payloads (or null on failure). */
  async function fetchChunk(idxs) {
    const subset = idxs.map((i) => points[i]);
    const url = buildUrl(subset, hourly, daily, days);
    const cacheKey = `multi_${kind}_${subset.map((p) => `${Number(p.lat).toFixed(4)},${Number(p.lon).toFixed(4)}`).join(';')}`;
    try {
      const payload = await (async () => {
        if (inflight.has(cacheKey)) return inflight.get(cacheKey);
        const p = (async () => {
          const data = await limited(() => fetchJson(url));
          if (!data) throw new Error('bad-payload');
          return Array.isArray(data) ? data : [data];
        })();
        inflight.set(cacheKey, p);
        try { return await p; } finally { inflight.delete(cacheKey); }
      })();
      return payload;
    } catch {
      return null;
    }
  }

  await Promise.all(
    chunks.map(async (idxs) => {
      let payload = await fetchChunk(idxs);
      // Fallback: if a chunked request failed, retry its locations one by
      // one. Single-location requests are much smaller and far less likely
      // to be dropped by the server.
      if (!payload) {
        const singles = await Promise.all(idxs.map((i) => fetchChunk([i])));
        payload = singles.map((s) => (s ? s[0] : null));
        if (payload.every((p) => p === null)) payload = null;
      }
      // Split the response back per location, in request order.
      idxs.forEach((idx, n) => {
        const data = payload && payload[n];
        if (!data || !data.hourly) {
          out[idx] = { error: true };
          return;
        }
        cacheSet(key(points[idx].lat, points[idx].lon, kind), data, updatedAt);
        out[idx] = { data, updatedAt, stale: false, fromCache: false, grid: gridInfo(data) };
      });
      // Paint as soon as this chunk is in. The entries are passed along
      // because the caller cannot read the (still pending) return value.
      if (onChunk) {
        try {
          onChunk(idxs, idxs.map((i) => out[i]));
        } catch { /* a render failure must not break the load */ }
      }
    })
  );
  return out;
}

/**
 * Fetch several locations.
 *
 * Points tagged with a `resort` slug go through the SnowF backend
 * (API_BASE_URL → GET /api/forecast/:slug); raw coordinate points fall back to
 * the legacy chunked Open-Meteo client. Returns the same entry shape:
 *   { data, updatedAt, stale, fromCache, grid, error }
 * Same order and length as `points`.
 */
export async function getForecasts(points, opts = {}) {
  if (
    Array.isArray(points) && points.length &&
    WORKER_BASE &&
    points.every((p) => p && typeof p.resort === 'string' && p.resort.length > 0)
  ) {
    return getForecastsFromBackend(points, opts);
  }
  return getForecastsDirect(points, opts);
}

/** Smaller query for road/access weather estimates (all roads in one call). */
export function getRoadForecasts(roads, { force = false } = {}) {
  return getForecasts(roads, {
    force,
    kind: 'road',
    hourly: ROAD_HOURLY_VARS,
    daily: [],
    days: 2,
  });
}

/**
 * Friendly Persian message for fetch failures.
 * @param {Error|null} err
 */
export function apiErrorMessage(err = null) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'به اینترنت متصل نیستی — آخرین داده ذخیره‌شده نمایش داده می‌شود.';
  }
  const msg = err ? String(err.message || err) : '';
  if (/HTTP 429/.test(msg)) {
    return 'درخواست‌های زیادی به سرویس داده ارسال شد — چند لحظه بعد دوباره تلاش کن.';
  }
  if (WORKER_BASE) {
    return 'سرویس پشتیبان موقتاً در دسترس نیست؛ داده‌های ذخیره‌شده (در صورت وجود) نمایش داده می‌شوند.';
  }
  return 'دریافت اطلاعات هواشناسی ناموفق بود.';
}
