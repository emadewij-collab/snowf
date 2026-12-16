/**
 * SnowF — Processing Layer: presentation / decision models.
 *
 * Turns the raw engine outputs (analysis bundles, verdicts, comparisons) into
 * small, UI-ready view models. The important rules live here, once:
 *   • The six user-facing recommendation statuses are a presentation over the
 *     UNCHANGED verdict engine (decide()). No threshold is relaxed.
 *   • Missing / failed data is never turned into a score — it becomes the
 *     "unknown" status and null metrics.
 *   • A best pick is only produced when the engine produced a usable verdict;
 *     when every resort is unsuitable, bestPick is null.
 *   • Sorting for the comparison screen is pure and deterministic.
 *
 * Pure module: no DOM, no network, no app state. Safe to unit-test in Node.
 */

import { APP, STATUS, VIEW, WEATHER } from './config.js';
import { isNum } from './weather.js';
import { decide } from './recommendation.js';
import { rankResorts, rankDays } from './comparison.js';

// ---------------------------------------------------------------------------
// User-facing statuses (six)
// ---------------------------------------------------------------------------
export const STATUS_DEFS = Object.freeze({
  excellent: {
    id: 'excellent',
    label: 'عالی برای اسکی',
    tone: 'good',
    explanation: 'کیفیت اسکی و ایمنی هر دو در سطح بالا هستند؛ امروز روز خوبی برای اسکی است.',
  },
  suitable: {
    id: 'suitable',
    label: 'مناسب برای اسکی',
    tone: 'good',
    explanation: 'شرایط کلی برای اسکی مناسب است؛ پیش از حرکت وضعیت پیست را بررسی کن.',
  },
  acceptable: {
    id: 'acceptable',
    label: 'قابل قبول',
    tone: 'warn',
    explanation: 'اسکی ممکن است اما با احتیاط؛ محدودیت‌ها را جدی بگیر.',
  },
  unsuitable: {
    id: 'unsuitable',
    label: 'شرایط نامناسب',
    tone: 'bad',
    explanation: 'برف کافی یا کیفیت مناسبی وجود ندارد؛ رفتن پیشنهاد نمی‌شود.',
  },
  doNotRecommend: {
    id: 'doNotRecommend',
    label: 'توصیه نمی‌شود',
    tone: 'bad',
    explanation: 'ایمنی پایین است یا هشدار جدی جوی وجود دارد؛ رفتن توصیه نمی‌شود.',
  },
  unknown: {
    id: 'unknown',
    label: 'اطلاعات کافی موجود نیست',
    tone: 'neutral',
    explanation: 'داده‌ای برای این پیست در دسترس نیست؛ امتیازی اعلام نمی‌کنیم.',
  },
});

export const STATUS_ORDER = ['excellent', 'suitable', 'acceptable', 'unsuitable', 'doNotRecommend', 'unknown'];

/** Return a fresh copy of one status definition. */
export function statusById(id) {
  return { ...(STATUS_DEFS[id] || STATUS_DEFS.unknown) };
}

/**
 * Map the unchanged verdict engine output to one of the six statuses.
 *
 * @param {object} o
 *   { verdict, ski, safety, riskBand, failed }
 *   verdict may be an object from decide() or its string id. When it is
 *   omitted but ski + safety are numeric, decide() is used.
 * @returns {{ id, label, tone, explanation }}
 */
export function statusFor({ verdict = null, ski = null, safety = null, riskBand = null, failed = false } = {}) {
  if (failed) return statusById('unknown');
  let v = verdict;
  if (!v && isNum(ski) && isNum(safety)) v = decide({ ski, safety, riskBand });
  const id = typeof v === 'string' ? v : v && typeof v === 'object' ? v.verdict : null;
  if (!id) return statusById('unknown');

  if (id === 'go') {
    const band = riskBand || (v && typeof v === 'object' ? v.risk?.band : null);
    const strong =
      isNum(ski) &&
      isNum(safety) &&
      ski >= STATUS.excellent.skiMin &&
      safety >= STATUS.excellent.safetyMin &&
      band !== 'elevated' &&
      band !== 'high';
    return statusById(strong ? 'excellent' : 'suitable');
  }
  if (id === 'caution') return statusById('acceptable');
  if (id === 'avoid') {
    const safetyGate = !!(v && typeof v === 'object' && v.safetyGate);
    return statusById(safetyGate ? 'doNotRecommend' : 'unsuitable');
  }
  return statusById('unknown');
}

// ---------------------------------------------------------------------------
// Small guarded helpers
// ---------------------------------------------------------------------------
const numOrNull = (v) => (isNum(v) ? v : null);

function representativeLocation(bundle) {
  const locs = Array.isArray(bundle?.locs) ? bundle.locs : [];
  return (
    locs.find((a) => a && !a.failed && a.zone === 'summit') ||
    locs.find((a) => a && !a.failed) ||
    null
  );
}

/** Freshness summary of raw station entries (no scores involved). */
export function freshnessFromStations(wx = {}, order = []) {
  let latestAt = 0;
  let stale = false;
  let anyError = false;
  let hasData = false;
  for (const id of order) {
    for (const r of wx?.[id] || []) {
      if (!r) continue;
      if (r.error) {
        anyError = true;
        continue;
      }
      if (r.data) {
        hasData = true;
        if (isNum(r.updatedAt) && r.updatedAt > latestAt) latestAt = r.updatedAt;
        if (r.stale) stale = true;
      }
    }
  }
  return { latestAt, stale, anyError, hasData };
}

// ---------------------------------------------------------------------------
// Weather pictograms (presentation only — never touches scores)
// ---------------------------------------------------------------------------
const SKY_LABELS = Object.freeze({
  sunny: 'آفتابی',
  partly: 'نیمه‌ابری',
  cloudy: 'ابری',
  snow: 'برفی',
  rain: 'بارانی',
  fog: 'مه‌آلود',
  unknown: 'نامشخص',
});

/** Classify wind strength into a user-facing label + pictogram bars (0–3). */
export function describeWind(speedKmh = null) {
  if (!isNum(speedKmh)) {
    return { level: 'unknown', label: 'نامشخص', bars: 0 };
  }
  const band = WEATHER.windBands.find((b) => speedKmh <= b.max) || WEATHER.windBands[WEATHER.windBands.length - 1];
  return { level: band.level, label: band.label, bars: band.bars };
}

/**
 * Turn real model values into a truthful weather pictogram state.
 * Missing values stay "unknown" — we never guess a sunny/cloudy icon.
 */
export function describeWeather(w = {}) {
  const cloud = isNum(w.cloud) ? w.cloud : null;
  const temp = isNum(w.temp) ? w.temp : null;
  const visKm = isNum(w.visKm) ? w.visKm : null;
  const snowRate = isNum(w.snowRateMax) ? w.snowRateMax : null;
  const rain = isNum(w.rainMm) ? w.rainMm : 0;
  const precip = isNum(w.precipMm) ? w.precipMm : 0;

  let sky = 'unknown';
  if (snowRate !== null && snowRate >= 0.1) {
    sky = 'snow';
  } else if (rain >= WEATHER.rainMm || (precip >= WEATHER.rainMm && temp !== null && temp > 0.5)) {
    sky = 'rain';
  } else if (visKm !== null && visKm < WEATHER.fogKm) {
    sky = 'fog';
  } else if (cloud !== null) {
    sky = cloud > WEATHER.cloud.partlyMax ? 'cloudy' : cloud > WEATHER.cloud.sunnyMax ? 'partly' : 'sunny';
  }

  const windSpeed = isNum(w.wind) ? w.wind : isNum(w.gust) ? w.gust : null;
  const wind = describeWind(windSpeed);
  const gust = describeWind(isNum(w.gust) ? w.gust : null);

  return {
    sky,
    skyLabel: SKY_LABELS[sky],
    windLevel: wind.level,
    windLabel: wind.label,
    windBars: wind.bars,
    gustLevel: gust.level,
    gustLabel: gust.label,
  };
}

// ---------------------------------------------------------------------------
// Presenters
// ---------------------------------------------------------------------------
/**
 * Standardized view model for one resort × day (new UI).
 * Failed data yields null metrics, never zeroes.
 */
export function presentResortDay(resortMeta = {}, bundle = null, { dayIndex = null } = {}) {
  const meta = resortMeta || {};
  const r = bundle?.resort || null;
  const failed = !bundle || !r || !!r.failed || !isNum(r.ski) || !isNum(r.safety);
  const rep = failed ? null : representativeLocation(bundle);
  const verdict = failed ? null : bundle?.verdict || null;
  const risk = failed ? null : r.risk || null;
  const status = statusFor({
    verdict,
    ski: failed ? null : numOrNull(r.ski),
    safety: failed ? null : numOrNull(r.safety),
    riskBand: risk?.band || null,
    failed,
  });
  const idx = dayIndex !== null ? dayIndex : bundle?.day ?? r?.dayIndex ?? 0;

  return {
    // Resort metadata (standardized resort layer)
    resortId: meta.id || r?.resortId || '',
    id: meta.id || r?.resortId || '',
    nameFa: meta.nameFa || r?.nameFa || '',
    nameEn: meta.nameEn || '',
    fullNameFa: meta.fullNameFa || (meta.nameFa ? `پیست ${meta.nameFa}` : ''),
    regionFa: meta.regionFa || '',
    coordinates: meta.coordinates || null,
    elevations: meta.elevations || null,
    image: meta.image || '',
    imageAltFa: meta.imageAltFa || (meta.nameFa ? `تصویر شماتیک کوهستان ${meta.nameFa}` : ''),
    basics: meta.basics || {},
    // Day
    dayIndex: idx,
    date: r?.date || '',
    failed,
    partial: !!r?.partial,
    // Decision
    status,
    verdict,
    ski: failed ? null : numOrNull(r.ski),
    safety: failed ? null : numOrNull(r.safety),
    snowScore: failed ? null : numOrNull(r.snowScore),
    fresh24hCm: failed ? null : numOrNull(r.fresh24hCm),
    depthCm: failed ? null : numOrNull(r.depthCm),
    depthKnown: failed ? false : !!r.depthKnown,
    hardStops: failed ? [] : r.hardStops || [],
    risk: failed ? null : risk ? { band: risk.band, label: risk.label, icon: risk.icon, drivers: risk.drivers || [] } : null,
    minSafety: failed ? null : numOrNull(r.minSafety),
    minSafetyZone: failed ? null : r.minSafetyZone || null,
    // Representative station weather
    temp: failed ? null : numOrNull(rep?.temp),
    tempMin: failed ? null : numOrNull(rep?.tempMin),
    tempMax: failed ? null : numOrNull(rep?.tempMax),
    feelsLike: failed ? null : numOrNull(rep?.feelsLike),
    wind: failed ? null : numOrNull(r.wind ?? rep?.wind),
    gust: failed ? null : numOrNull(r.gust ?? rep?.gust),
    visKm: failed ? null : numOrNull(r.visKm ?? rep?.visKm),
    cloud: failed ? null : numOrNull(rep?.cloud),
    humidity: failed ? null : numOrNull(rep?.humidity),
    windDir: failed ? null : rep?.windDir || null,
    precipMm: failed ? null : numOrNull(rep?.precipMm),
    rainMm: failed ? null : numOrNull(rep?.rainMm),
    probMax: failed ? null : numOrNull(rep?.probMax),
    snowRateMax: failed ? null : numOrNull(rep?.snowRateMax),
    weather: failed
      ? describeWeather({})
      : describeWeather({
          cloud: rep?.cloud,
          temp: rep?.temp,
          visKm: r.visKm ?? rep?.visKm,
          fresh24hCm: r.fresh24hCm ?? rep?.fresh24hCm,
          snowRateMax: rep?.snowRateMax,
          rainMm: rep?.rainMm,
          precipMm: rep?.precipMm,
          wind: r.wind ?? rep?.wind,
          gust: r.gust ?? rep?.gust,
        }),
    snowSurface: failed || !rep
      ? null
      : {
          label: rep.snow?.label || '',
          category: rep.snow?.category || '',
          score: numOrNull(rep.snow?.score),
          estimated: true,
        },
    stale: !!bundle?.stale,
    updatedAt: numOrNull(bundle?.updatedAt) || 0,
    lateDay: !!bundle?.lateDay,
  };
}

function presentStation(a, i, verdict) {
  if (!a || a.failed) {
    return {
      index: i,
      failed: true,
      nameFa: `ایستگاه ${i + 1}`,
      shortFa: '',
      zone: '',
      alt: null,
      status: statusById('unknown'),
      ski: null,
      safety: null,
      snowScore: null,
      snowLabel: '',
      temp: null,
      wind: null,
      gust: null,
      visKm: null,
      fresh24hCm: null,
      depthCm: null,
      risk: null,
      weather: describeWeather({}),
    };
  }
  const ski = numOrNull(a.ski?.score);
  const safety = numOrNull(a.safety?.score);
  const status = statusFor({ verdict, ski, safety, riskBand: a.risk?.band || null });
  return {
    index: i,
    failed: false,
    nameFa: a.nameFa || `ایستگاه ${i + 1}`,
    shortFa: a.shortFa || '',
    zone: a.zone || '',
    alt: numOrNull(a.alt),
    status,
    ski,
    safety,
    snowScore: numOrNull(a.snow?.score),
    snowLabel: a.snow?.label || '',
    temp: numOrNull(a.temp),
    wind: numOrNull(a.wind),
    gust: numOrNull(a.gust),
    visKm: numOrNull(a.visKm),
    cloud: numOrNull(a.cloud),
    weather: describeWeather({
      cloud: a.cloud,
      temp: a.temp,
      visKm: a.visKm,
      fresh24hCm: a.fresh24hCm,
      snowRateMax: a.snowRateMax,
      rainMm: a.rainMm,
      precipMm: a.precipMm,
      wind: a.wind,
      gust: a.gust,
    }),
    fresh24hCm: numOrNull(a.fresh24hCm),
    depthCm: numOrNull(a.depthCm),
    depthKnown: !!a.depthKnown,
    risk: a.risk || null,
    flags: {
      refreeze: !!a.refreeze?.likely,
      refreezeLabel: a.refreeze?.label || null,
      rainOnSnow: !!a.rainOnSnow?.active,
      rainOnSnowLabel: a.rainOnSnow?.label || null,
      freezingRain: !!a.freezingRain?.likely,
      freezingRainLabel: a.freezingRain?.label || null,
    },
  };
}

function markBestDay(days) {
  if (!Array.isArray(days) || !days.length) return days;
  const rankable = days
    .filter((d) => !d.failed)
    .map((d) => ({
      dayIndex: d.dayIndex,
      ski: d.ski,
      safety: d.safety,
      minSafety: d.minSafety,
      minSafetyZone: d.minSafetyZone,
      depthCm: d.depthCm,
      risk: d.risk,
      hardStops: d.hardStops,
    }));
  const top = rankDays(rankable, 1)[0];
  if (top && top.verdict?.verdict !== 'avoid') {
    const f = days.find((d) => d.dayIndex === top.dayIndex);
    if (f) f.isBest = true;
  }
  return days;
}

// ---------------------------------------------------------------------------
// Home / resort cards
// ---------------------------------------------------------------------------
/** Today's ranked resort cards + best pick (null when all unsuitable/unknown). */
export function buildHomeModel({ resorts = {}, order = [], getDayBundle = null, selectedResort = '' } = {}) {
  const bundleFor = (id, day) => (typeof getDayBundle === 'function' ? getDayBundle(id, day) : null);

  const cards = order.map((id) => presentResortDay(resorts[id], bundleFor(id, 0)));

  const rankedBundles = rankResorts(
    order
      .map((id) => {
        const b = bundleFor(id, 0);
        if (!b || !b.resort || b.resort.failed) return null;
        return { ...b.resort, resortId: id, verdict: b.verdict };
      })
      .filter(Boolean)
  );

  const allUnknown = rankedBundles.length === 0;
  const allAvoid = rankedBundles.length > 0 && rankedBundles.every((r) => r.verdict?.verdict === 'avoid');

  let bestPick = null;
  if (!allUnknown && !allAvoid) {
    const top = rankedBundles[0];
    const b = bundleFor(top.resortId, 0);
    const card = cards.find((c) => c.resortId === top.resortId);
    if (card && b) {
      bestPick = {
        ...card,
        rank: 1,
        window: b.bestWindow?.available ? b.bestWindow : null,
        bestElev: b.bestElev?.available ? b.bestElev : null,
        why: b.why || { pros: [], cons: [], notes: [] },
      };
    }
  }

  const noPickStatus =
    rankedBundles.length > 0
      ? statusFor({
          verdict: rankedBundles[0].verdict,
          ski: rankedBundles[0].ski,
          safety: rankedBundles[0].safety,
          riskBand: rankedBundles[0].risk?.band || null,
        })
      : statusById('unknown');

  const forecastResortId =
    bestPick?.resortId ||
    (resorts[selectedResort] ? selectedResort : cards.find((c) => !c.failed)?.resortId || order[0] || '');

  const forecast = [];
  if (forecastResortId) {
    for (let d = 0; d < VIEW.homeForecastDays; d++) {
      const b = bundleFor(forecastResortId, d);
      if (!b || !b.resort || b.resort.failed) continue;
      forecast.push(presentResortDay(resorts[forecastResortId], b, { dayIndex: d }));
    }
    markBestDay(forecast);
  }

  return {
    cards,
    ranked: rankedBundles,
    bestPick,
    allAvoid,
    allUnknown,
    noPickStatus,
    forecastResortId,
    forecastResortName: resorts[forecastResortId]?.nameFa || '',
    forecast,
    dayIndex: 0,
    date: bestPick?.date || cards.find((c) => c.date)?.date || '',
  };
}

// ---------------------------------------------------------------------------
// Resort detail
// ---------------------------------------------------------------------------
export function buildResortDetailModel({ resort = {}, getDayBundle = null, dayIndex = 0 } = {}) {
  const bundleFor = (id, day) => (typeof getDayBundle === 'function' ? getDayBundle(id, day) : null);
  const bundle = bundleFor(resort.id, dayIndex);
  const base = presentResortDay(resort, bundle, { dayIndex });
  const rep = bundle && !bundle.resort?.failed ? representativeLocation(bundle) : null;

  const days = [];
  for (let d = 0; d < VIEW.detailForecastDays; d++) {
    const b = bundleFor(resort.id, d);
    if (!b || !b.resort || b.resort.failed) continue;
    days.push(presentResortDay(resort, b, { dayIndex: d }));
  }
  markBestDay(days);

  const stations = Array.isArray(bundle?.locs)
    ? bundle.locs.map((a, i) => presentStation(a, i, bundle.verdictsByLoc?.[i] || null))
    : [];

  return {
    ...base,
    date: bundle?.resort?.date || '',
    days,
    stations,
    skiFactors: bundle?.skiFactors || [],
    safetyFactors: bundle?.safetyFactors || [],
    bestWindow: bundle?.bestWindow?.available ? bundle.bestWindow : null,
    bestWindowReason: bundle?.bestWindow && !bundle.bestWindow.available ? bundle.bestWindow.reason || '' : '',
    bestElev: bundle?.bestElev?.available ? bundle.bestElev : null,
    why: bundle?.why || { pros: [], cons: [], notes: [] },
    confidence: bundle?.confidence || null,
    trend: bundle?.trend || null,
    snowOpp: bundle && !bundle.resort?.failed ? bundle.snowOpp || null : null,
    snowSurface: base.snowSurface
      ? { ...base.snowSurface, factors: rep?.snow?.factors || [] }
      : null,
    flags: rep
      ? {
          refreeze: !!rep.refreeze?.likely,
          refreezeLabel: rep.refreeze?.label || null,
          rainOnSnow: !!rep.rainOnSnow?.active,
          rainOnSnowLabel: rep.rainOnSnow?.label || null,
          freezingRain: !!rep.freezingRain?.likely,
          freezingRainLabel: rep.freezingRain?.label || null,
        }
      : null,
    technical: bundle?.technical || null,
    dataQuality: bundle?.dataQuality || null,
  };
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------
const SORT_METRIC = { ski: 'ski', safety: 'safety', fresh: 'fresh24hCm', wind: 'wind' };

/** Pure comparator used by the comparison screen. Null values always sink. */
export function sortComparisonRows(rows = [], sort = 'default') {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const metric = SORT_METRIC[sort];
  if (!metric) return list;
  const dir = sort === 'wind' ? 1 : -1; // lower wind is better, higher scores/snow better
  return list.sort((a, b) => {
    const av = isNum(a?.[metric]) ? a[metric] : null;
    const bv = isNum(b?.[metric]) ? b[metric] : null;
    if (av === null && bv === null) return (a.rank ?? 999) - (b.rank ?? 999);
    if (av === null) return 1;
    if (bv === null) return -1;
    if (av !== bv) return (av - bv) * dir;
    return (a.rank ?? 999) - (b.rank ?? 999);
  });
}

export function buildCompareModel({ resorts = {}, order = [], getDayBundle = null, day = 0, sort = 'default' } = {}) {
  const bundleFor = (id, d) => (typeof getDayBundle === 'function' ? getDayBundle(id, d) : null);
  const bundles = new Map();
  for (const id of order) bundles.set(id, bundleFor(id, day));

  const cards = order.map((id) => presentResortDay(resorts[id], bundles.get(id), { dayIndex: day }));

  // Default order = the engine's verdict-first ranking; failed/unknown last.
  const ranked = rankResorts(
    order
      .map((id) => {
        const b = bundles.get(id);
        if (!b || !b.resort || b.resort.failed) return null;
        return { ...b.resort, resortId: id, verdict: b.verdict };
      })
      .filter(Boolean)
  );
  const rankOf = new Map(ranked.map((r, i) => [r.resortId, i + 1]));
  for (const c of cards) c.rank = rankOf.get(c.resortId) ?? 999;
  cards.sort((a, b) => a.rank - b.rank);

  // Best-in-metric flags (only across numeric, available values).
  const numeric = (key, mode) => {
    const vals = cards.map((c) => c[key]).filter(isNum);
    if (!vals.length) return null;
    return mode === 'min' ? Math.min(...vals) : Math.max(...vals);
  };
  const maxSki = numeric('ski', 'max');
  const maxSafety = numeric('safety', 'max');
  const maxFresh = numeric('fresh24hCm', 'max');
  const minWind = numeric('wind', 'min');
  for (const c of cards) {
    c.isBest = {
      ski: maxSki !== null && c.ski === maxSki,
      safety: maxSafety !== null && c.safety === maxSafety,
      fresh: maxFresh !== null && c.fresh24hCm === maxFresh,
      wind: minWind !== null && c.wind === minWind,
    };
  }

  const allowed = VIEW.compareSorts || [];
  const normalizedSort = allowed.includes(sort) ? sort : 'default';
  const rows = normalizedSort === 'default' ? cards : sortComparisonRows(cards, normalizedSort);

  return {
    sort: normalizedSort,
    rows,
    dayIndex: day,
    date: cards.find((c) => c.date)?.date || '',
  };
}

// ---------------------------------------------------------------------------
// Forecast section
// ---------------------------------------------------------------------------
export function buildForecastModel({
  resorts = {},
  order = [],
  getDayBundle = null,
  selectedResort = '',
  weekDays = VIEW.weekDays,
  snowHorizonDays = APP.forecastDays,
} = {}) {
  const bundleFor = (id, d) => (typeof getDayBundle === 'function' ? getDayBundle(id, d) : null);
  const selectedId = resorts[selectedResort] ? selectedResort : order[0] || '';

  // Selected resort's 7-day card row.
  const days = [];
  if (selectedId) {
    for (let d = 0; d < weekDays; d++) {
      const b = bundleFor(selectedId, d);
      if (!b || !b.resort || b.resort.failed) continue;
      days.push(presentResortDay(resorts[selectedId], b, { dayIndex: d }));
    }
    markBestDay(days);
  }

  // Best resort per day of the week (never crowned when all are unsuitable).
  const weekRows = [];
  for (let d = 0; d < weekDays; d++) {
    const ranked = rankResorts(
      order
        .map((id) => {
          const b = bundleFor(id, d);
          if (!b || !b.resort || b.resort.failed) return null;
          return { ...b.resort, resortId: id, verdict: b.verdict };
        })
        .filter(Boolean)
    );
    if (!ranked.length) {
      weekRows.push({ dayIndex: d, date: '', status: statusById('unknown'), best: null, allAvoid: false, unknown: true });
      continue;
    }
    const top = ranked[0];
    if (top.verdict?.verdict === 'avoid') {
      weekRows.push({
        dayIndex: d,
        date: top.date || '',
        status: statusFor({
          verdict: top.verdict,
          ski: top.ski,
          safety: top.safety,
          riskBand: top.risk?.band || null,
        }),
        best: null,
        allAvoid: true,
        unknown: false,
      });
      continue;
    }
    const b = bundleFor(top.resortId, d);
    const card = presentResortDay(resorts[top.resortId], b, { dayIndex: d });
    weekRows.push({
      dayIndex: d,
      date: card.date,
      status: card.status,
      best: {
        ...card,
        window: b?.bestWindow?.available ? b.bestWindow : null,
      },
      allAvoid: false,
      unknown: false,
    });
  }

  // Snow outlook (same rule as before: only real snow signal counts).
  // The "کی برف میاد؟" answer scans the full horizon for every resort, then
  // sorts chronologically so "when" comes first; snowDays keeps the legacy
  // selected-resort top-3-by-amount shape used by the compact outlook view.
  let snowScanned = 0;
  const snowEntryFor = (id, d) => {
    const b = bundleFor(id, d);
    if (!b || !b.resort || b.resort.failed) return null;
    snowScanned++;
    const opp = b.snowOpp || {};
    if (!opp.hasSignal) return null;
    const fresh = Math.round((opp.coldSnowCm ?? 0) * 10) / 10;
    if (!(fresh >= 0.5 || (opp.score ?? 0) >= 24)) return null;
    const card = presentResortDay(resorts[id], b, { dayIndex: d });
    return {
      resortId: id,
      resortName: resorts[id]?.nameFa || '',
      dayIndex: d,
      date: card.date,
      fresh,
      prob: Math.round(opp.probPct ?? 0),
      oppScore: opp.score ?? 0,
      status: card.status,
      verdict: card.verdict?.verdict || null,
      ski: card.ski,
      safety: card.safety,
      weather: card.weather,
      hasSignal: true,
    };
  };

  const snowByResort = {};
  for (const id of order) {
    const list = [];
    for (let d = 0; d < snowHorizonDays; d++) {
      const entry = snowEntryFor(id, d);
      if (entry) list.push(entry);
    }
    list.sort((a, b) => a.dayIndex - b.dayIndex || b.fresh - a.fresh || b.oppScore - a.oppScore);
    snowByResort[id] = list;
  }
  const snowAll = Object.values(snowByResort)
    .flat()
    .sort((a, b) => a.dayIndex - b.dayIndex || b.fresh - a.fresh || b.oppScore - a.oppScore || a.resortId.localeCompare(b.resortId));

  const snowDays = (selectedId ? snowByResort[selectedId] || [] : [])
    .slice()
    .sort((a, b) => b.fresh - a.fresh || b.oppScore - a.oppScore || a.dayIndex - b.dayIndex)
    .slice(0, 3);

  return {
    selectedResortId: selectedId,
    selectedResortName: resorts[selectedId]?.nameFa || '',
    days,
    weekRows,
    snowDays,
    snowByResort,
    snowAll,
    snowScanned,
    weekDays,
  };
}
