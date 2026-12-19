/**
 * SnowF — Central configuration for ALL scoring formulas and thresholds.
 *
 * Design rules (enforced across the codebase):
 *  1. No formula constants may live inside scoring functions — everything is here.
 *  2. No double counting: each physical factor contributes ONCE per score.
 *     - Wind: a single "effective wind" = max(sustained, gust * GUST_WEIGHT).
 *     - Snowfall (fresh) vs snow depth (existing) vs snow surface (condition)
 *       are three SEPARATE concepts with separate contributions.
 *     - Instability (CAPE + Lifted Index) is evaluated as ONE combined factor.
 *  3. Safety and Ski Quality are INDEPENDENT dimensions. Safety can only
 *     gate/downgrade the final verdict — never be averaged away by quality.
 *  4. Every score returns its factor breakdown for explainability ("why?").
 *
 * Units: °C, km/h, cm (snow), mm (rain), m (altitude), km (visibility).
 */

// ---------------------------------------------------------------------------
// Global / API / cache
// ---------------------------------------------------------------------------
export const APP = {
  nameFa: 'برف‌کو',
  nameEn: 'SnowF',
  // Single source of truth for the app version. `package.json` must match
  // (verified by CI). The footer renders it at runtime — never hardcode it.
  version: '3.8.0',
  timezone: 'Asia/Tehran',
  dataSource: 'Open-Meteo',
  forecastDays: 16,
};

// Presentation-only weather pictograms. These thresholds do NOT affect any
// score or verdict; they only pick the sky icon / wind-intensity label shown
// next to the numbers (derived from the same model data).
export const WEATHER = {
  cloud: { sunnyMax: 34, partlyMax: 74 },
  fogKm: 2,
  rainMm: 0.5,
  windBands: [
    { max: 12, level: 'calm', label: 'آرام', bars: 1 },
    { max: 20, level: 'light', label: 'ملایم', bars: 1 },
    { max: 28, level: 'moderate', label: 'متوسط', bars: 2 },
    { max: 38, level: 'strong', label: 'شدید', bars: 2 },
    { max: 48, level: 'veryStrong', label: 'بسیار شدید', bars: 3 },
    { max: Infinity, level: 'storm', label: 'توفنده', bars: 3 },
  ],
};

// Free Snow-Forecast.com embeddable widget (no API key).
// The unauthenticated XML/JSON feeds are discontinued; Snow-Forecast offers only
// this official iframe widget for free, on condition that the visible attribution
// link back to snow-forecast.com stays intact. Slugs were verified on the live
// site (case-sensitive resort paths). The widget is an independent second source:
// it is never merged into Open-Meteo scores or cached by our service worker.
export const SNOWFORECAST = {
  name: 'Snow-Forecast.com',
  origin: 'https://www.snow-forecast.com',
  elevation: 'mid',
  units: 'm',
  slugs: {
    tochal: 'Tochal',
    dizin: 'Dizin',
    darbandsar: 'Darbandsar',
    shemshak: 'Shemshak',
  },
};

// Presentation horizons for the redesigned views. The processing engine still
// computes all APP.forecastDays; these only control how many cards are shown
// in each view (Home: short multi-day forecast, Detail: 5–7 day row).
export const VIEW = {
  homeForecastDays: 5,
  detailForecastDays: 7,
  weekDays: 7,
  compareSorts: ['default', 'ski', 'safety', 'fresh', 'wind'],
};

export const CACHE_TTL_MS = 60 * 60 * 1000; // 1h: reopening the site within an hour makes NO new request
export const STALE_OK_MS = 6 * 60 * 60 * 1000; // accept stale cache offline up to 6h (flagged)

// ---------------------------------------------------------------------------
// API transport
//
// Open-Meteo answers a comma-separated coordinate list with one payload per
// location, but it computes them SERIALLY inside the request: the response
// time grows roughly linearly with the number of locations. Measured on the
// live API (average wall time for all 12 stations, 3 rounds):
//
//   12 requests x 1 location  ->  26.7 s
//    6 requests x 2 locations ->  12.1 s   <-- best
//    4 requests x 3 locations ->  15.9 s
//    3 requests x 4 locations ->  18.3 s
//    2 requests x 6 locations ->  21.2 s
//    1 request  x 12 locations -> 110.5 s   <-- worst
//
// So: small chunks, all fired concurrently. One giant request is by far the
// slowest way to ask for the same data.
// ---------------------------------------------------------------------------
export const API = {
  /** Locations per request (see the table above). */
  locationsPerRequest: 2,
  /** Maximum number of requests in flight at the same time. */
  maxConcurrent: 6,
  /**
   * Per-request timeout (ms). The free API is a shared service whose latency
   * swings between ~200 ms and tens of seconds, so the timeout is generous —
   * a chunk that is slow only holds back its own two stations, and every
   * chunk paints independently.
   */
  timeoutMs: 25000,
  /** Retries after a timeout / network error. */
  retries: 1,
};

// Skiable hours of day (local time) used for "best time" search.
export const SKI_HOURS = { start: 7, end: 16, minWindowHours: 2 };

// ---------------------------------------------------------------------------
// WEATHER MODEL / GRID
//
// Open-Meteo serves NWP output on a ~9–11 km grid. A ski resort spans less
// than 2 km, so ALL of its stations usually land in the SAME grid cell and
// therefore share wind / precipitation / cloud. The ONLY variable the model
// resolves per requested point is temperature, via a height correction
// against the DEM elevation of the requested coordinate.
//
// Consequences we design around:
//   • Temperature → corrected to the true station altitude (see HEIGHT).
//   • Everything else → shared between stations in the same cell; we detect
//     the collision and disclose it instead of pretending we have 3 readings.
//
// `models` is passed to Open-Meteo verbatim. 'best_match' lets Open-Meteo
// pick the most suitable model per location (default, best accuracy).
// ---------------------------------------------------------------------------
export const MODEL = {
  name: 'best_match',
  /** Nominal horizontal grid spacing in km (used only for user-facing notes). */
  gridKm: 11,
  /** Minimum horizontal distance (km) that makes two stations "independent". */
  independenceKm: 3,
  /** Max vertical gap (m) between two stations that we still call distinct. */
  independenceM: 120,
};

// ---------------------------------------------------------------------------
// HEIGHT CORRECTION (temperature only)
//
// Open-Meteo already corrects temperature to the DEM elevation of the
// requested coordinate, using a standard dry-air lapse rate. We reproduce
// that rate so we can move the value the remaining distance to the TRUE
// station altitude (the resort's official elevation, not the DEM's).
//
//   T_true = T_api + (stationAlt - demAlt) * LAPSE_RATE
//
// Verified empirically against Open-Meteo: two points in the SAME grid cell
// whose DEM elevations differ by 151 m reported a 1.0 °C difference
// (= 6.6 °C/km), which matches LAPSE_RATE.
//
// Applied ONLY to thermodynamic variables (temperature, apparent
// temperature, dew point). Never to wind, precipitation, cloud, visibility,
// snow depth or freezing level — those are either grid fields or already
// elevation-aware in a different way.
// ---------------------------------------------------------------------------
export const HEIGHT = {
  /** Dry-air lapse rate used by Open-Meteo for its own height correction. */
  lapseRate: 0.0065, // °C per metre
  /** Variables that are shifted by the height correction. */
  applyTo: ['temperature_2m', 'apparent_temperature'],
  /** Ignore the correction below this |Δ| (m) — DEM noise, not worth shifting. */
  minDeltaM: 25,
};

// ---------------------------------------------------------------------------
// Weights: how the 3 elevation stations combine into ONE resort score.
// Summit matters most (best snow), mid second, base least.
//
// NOTE: these weights only matter when the stations are actually
// independent. Stations sharing a model grid cell carry near-identical
// data, so the weighted average is a de-duplicated read, not three votes.
// ---------------------------------------------------------------------------
export const ELEVATION_WEIGHTS = { summit: 0.45, mid: 0.35, low: 0.2 };

// ---------------------------------------------------------------------------
// SKI QUALITY (0-100) — additive model from a neutral base.
// Contribution bands are evaluated top→bottom, first match wins.
// ---------------------------------------------------------------------------
export const SKI = {
  base: 52,

  // --- Existing snow depth (operational viability: is there enough snow?) ---
  depth: [
    { min: 40, points: 14, label: 'عمق برف عالی' },
    { min: 25, points: 10, label: 'عمق برف خوب' },
    { min: 15, points: 4, label: 'عمق برف متوسط' },
    { min: 8, points: -8, label: 'برف کم' },
    { min: -Infinity, points: -22, label: 'کمبود جدی برف' },
  ],

  // --- Fresh snowfall in last 24h (freshness bonus, NOT depth) ---
  fresh: [
    { min: 20, points: 12, label: 'برف تازه فراوان' },
    { min: 10, points: 10, label: 'برف تازه خوب' },
    { min: 5, points: 6, label: 'برف تازه متوسط' },
    { min: 2, points: 3, label: 'برف تازه کم' },
    { min: 0.1, points: 1, label: 'ته‌نشست جزئی برف' },
    { min: -Infinity, points: 0, label: 'بدون برف تازه' },
  ],

  // --- Snow SURFACE condition (from snow-quality module). One factor only. ---
  // Keyed by category id returned by estimateSnowSurface().
  surface: {
    powder: { points: 8, label: 'سطح پودری (برآورد)' },
    fresh: { points: 8, label: 'سطح تازه (برآورد)' },
    packed: { points: 4, label: 'سطح کوبیده مناسب (برآورد)' },
    firm: { points: 0, label: 'سطح سفت (برآورد)' },
    windAffected: { points: -4, label: 'سطح بادخورده (برآورد)' },
    refrozen: { points: -8, label: 'احتمال سطح یخ‌زده (برآورد)' },
    wet: { points: -10, label: 'برف خیس (برآورد)' },
    poor: { points: -6, label: 'سطح نامناسب (برآورد)' },
    unknown: { points: -3, label: 'وضعیت سطح نامشخص' },
  },

  // --- Effective wind = max(sustained, gust * GUST_WEIGHT). SINGLE factor. ---
  GUST_WEIGHT: 0.65,
  wind: [
    { max: 12, points: 3, label: 'باد آرام' },
    { max: 20, points: 0, label: 'باد ملایم' },
    { max: 28, points: -8, label: 'باد متوسط' },
    { max: 38, points: -16, label: 'باد شدید' },
    { max: 48, points: -26, label: 'باد بسیار شدید' },
    { max: Infinity, points: -34, label: 'باد توفنده' },
  ],

  // --- Visibility (comfort/enjoyment side; safety handles the risk side) ---
  visibilityKm: [
    { min: 10, points: 4, label: 'دید عالی' },
    { min: 5, points: 1, label: 'دید خوب' },
    { min: 2, points: -8, label: 'دید محدود' },
    { min: 1, points: -15, label: 'دید ضعیف' },
    { min: -Infinity, points: -22, label: 'دید بسیار ضعیف' },
  ],

  // --- Feels-like temperature (comfort). Extremes are handled by Safety. ---
  // Bands as [min, max] inclusive.
  feelsLike: [
    { min: -9, max: -1, points: 4, label: 'دمای ایده‌آل اسکی' },
    { min: -13, max: -9.01, points: 1, label: 'دمای مناسب' },
    { min: -0.99, max: 1, points: 1, label: 'دمای مناسب' },
    { min: -17, max: -13.01, points: -5, label: 'هوای سرد' },
    { min: 1.01, max: 3, points: -5, label: 'هوای گرم برای برف' },
    { min: -Infinity, max: Infinity, points: -9, label: 'دمای نامناسب' },
  ],

  // --- Cloud cover (flat light / enjoyment). Small effect by design. ---
  cloudPct: [
    { max: 25, points: 2, label: 'آسمان صاف' },
    { max: 65, points: 0, label: 'ابری متغیر' },
    { max: 90, points: -3, label: 'ابری' },
    { max: Infinity, points: -5, label: 'کاملاً ابری' },
  ],

  // --- Ongoing precipitation DURING ski hours (comfort side). ---
  ongoingSnowRateCmH: [
    { max: 0.3, points: 0, label: 'بدون بارش قابل توجه' },
    { max: 1.5, points: -2, label: 'برف سبک حین اسکی' },
    { max: Infinity, points: -5, label: 'برف سنگین حین اسکی' },
  ],
  ongoingRainMm: { threshold: 0.5, points: -8, label: 'باران حین اسکی' },
  ongoingFreezingRain: { points: -12, label: 'احتمال باران یخ‌زده (برآورد)' },

  // --- Convective instability: ONE combined factor from CAPE + Lifted Index.
  // A "severe" verdict from this factor alone is forbidden — it only nudges
  // quality; Safety treats strong instability as a risk input, not a closure.
  instability: [
    { cape: 1200, li: -5, points: -8, label: 'ناپایداری قابل توجه جو' },
    { cape: 600, li: -3, points: -4, label: 'ناپایداری خفیف جو' },
    { cape: -1, li: 99, points: 0, label: 'جو پایدار' },
  ],
};

// ---------------------------------------------------------------------------
// SNOW SURFACE model (0-100). NOTE: depth is deliberately NOT part of this
// score (depth lives in Ski Quality viability). This score answers:
// "given that snow exists, what is its likely surface condition?"
// ---------------------------------------------------------------------------
export const SNOW = {
  base: 58,
  freshGood: { min: 10, points: 14 }, // cm in 24h
  freshSome: { min: 4, points: 8 },
  idealTemp: { min: -8, max: -2, points: 6 },
  rainWet: { min: 0.5, points: -22, label: 'باران روی برف' },
  warmMelt: { min: 1, points: -14, label: 'دمای ذوب' },
  warmSoft: { min: 0, points: -6, label: 'دمای نزدیک صفر' },
  refreeze: { points: -10, label: 'احتمال یخ‌زدگی شبانه' },
  windScour: [
    { max: 35, points: 0 },
    { max: 50, points: -4 },
    { max: Infinity, points: -8 },
  ],
  heavyOngoingSnow: { rate: 2, points: -4 }, // cm/h — deep unconsolidated, tiring
  // Powder heuristic (all must hold): fresh snow + cold + moderate wind.
  powder: { freshMin: 8, tempMax: -2, windMax: 30 },
};

// ---------------------------------------------------------------------------
// SAFETY (0-100). Subtractive model from 100. Each factor counted ONCE.
// ---------------------------------------------------------------------------
export const SAFETY = {
  base: 100,

  // Wind: gust is the primary signal; sustained is only a fallback estimate.
  // Calibration principle: ONE serious factor ≈ -40 (safety 60 → CAUTION);
  // two serious factors → below 40 → AVOID. Gates live in VERDICT.
  gustFallbackFactor: 1.45, // gust ≈ sustained * 1.45 when gust is missing
  gust: [
    { max: 40, points: 0 },
    { max: 50, points: -12 },
    { max: 60, points: -25 },
    { max: 75, points: -40 },
    { max: 85, points: -55 },
    { max: Infinity, points: -70 },
  ],

  visibilityKm: [
    { min: 5, points: 0 },
    { min: 2, points: -8 },
    { min: 1, points: -18 },
    { min: -Infinity, points: -40 },
  ],

  snowfallRateCmH: [
    { max: 0.7, points: 0 },
    { max: 1.5, points: -4 },
    { max: 3, points: -10 },
    { max: Infinity, points: -20 },
  ],

  // Rain-on-snow penalties. The detection thresholds live in FLAGS.rainOnSnow
  // (single source of truth) — this block only holds the score impact.
  rainOnSnow: { points: -15, mildPoints: -6 },
  freezingRain: { points: -25 }, // estimated, never asserted as certain
  warming24h: [
    { min: 8, points: -12 },
    { min: 5, points: -7 },
    { min: -Infinity, points: 0 },
  ],
  feelsLikeMin: [
    { min: -17, points: 0 },
    { min: -22, points: -8 },
    { min: -28, points: -18 },
    { min: -Infinity, points: -30 },
  ],
  // ONE combined convection factor (CAPE primary, LI secondary).
  convection: [
    { cape: 1500, li: -6, points: -18, label: 'ناپایداری همرفتی بالا (برآورد)' },
    { cape: 800, li: -4, points: -8, label: 'ناپایداری همرفتی متوسط (برآورد)' },
    { cape: 400, li: -99, points: -3, label: 'ناپایداری خفیف (برآورد)' },
    { cape: -1, li: 99, points: 0, label: 'همرفت قابل توجه نیست' },
  ],
  deterioration: { points: -8, label: 'بدتر شدن شرایط در ساعات آینده' },

  // Mountain-risk CAPS on safety (caps, not subtractions → no double counting
  // with the individual factors above that partly feed the risk index).
  riskCaps: { low: 100, moderate: 90, elevated: 60, high: 35 },

  // Missing critical data CAPS: when wind/visibility cannot be verified,
  // safety may not claim high values. (Confidence drops too, separately.)
  missingWindCap: 85,
  missingVisCap: 90,

  // Hard stops → verdict AVOID regardless of everything else.
  hardStops: {
    gustKmh: 85,
    visibilityKm: 0.5,
    freezingRainStrong: true,
  },

  // ---------------------------------------------------------------------
  // WORST-STATION GATE.
  // The resort score is a weighted average, which can hide ONE dangerous
  // station behind two calm ones. The minimum safety across stations is
  // therefore a separate, independent floor on the resort verdict.
  // ---------------------------------------------------------------------
  stationSafetyFloor: {
    // Below this, the resort cannot be called "go" even if the average is high.
    cautionBelow: 55,
    // Below this, the resort is AVOID no matter how good the average looks.
    avoidBelow: 35,
  },
};

// ---------------------------------------------------------------------------
// WEATHER-RELATED MOUNTAIN RISK (estimate — NOT an official avalanche forecast).
// Point model → 4 bands. Deliberately NOT a 1-5 EAWS scale.
// ---------------------------------------------------------------------------
export const RISK = {
  fresh24h: [
    { min: 40, points: 3 },
    { min: 25, points: 2 },
    { min: 12, points: 1 },
    { min: -Infinity, points: 0 },
  ],
  intensityRate: { min: 2, points: 1 }, // cm/h
  windLoading: { freshMin: 8, gustHigh: 55, gustMid: 40, highPoints: 2, midPoints: 1 },
  warming24h: { min: 8, points: 1 },
  rainOnSnow: { rainMin: 2, depthMin: 15, points: 2 },
  freezingLevelAboveStation: { points: 1 },
  lowVisibility: { maxKm: 1, points: 1 },
  bands: [
    { max: 1, id: 'low', label: 'کم', icon: '🟢' },
    { max: 3, id: 'moderate', label: 'متوسط', icon: '🟡' },
    { max: 5, id: 'elevated', label: 'بالا', icon: '🟠' },
    { max: Infinity, id: 'high', label: 'خیلی بالا', icon: '🔴' },
  ],
  disclaimer:
    'این شاخص صرفاً برآوردی از شرایط جوی مرتبط با ریسک کوهستان است و نمی‌تواند جایگزین گزارش رسمی بهمن، اطلاعیه پیست یا توصیه کارشناسان کوهستان باشد.',
};

// ---------------------------------------------------------------------------
// VERDICT gates. Safety gates are GLOBAL FLOORS — quality can never
// lower the safety bar (single unified mode; user profiles removed).
// ---------------------------------------------------------------------------
export const VERDICT = {
  safetyAvoidBelow: 40, // safety < 40 → AVOID, no matter the quality
  safetyCautionBelow: 65, // safety < 65 → at most CAUTION
  qualityAvoidBelow: 30, // quality < 30 → AVOID (miserable, not worth it)
  qualityCautionBelow: 50, // quality < 50 → at most CAUTION
  minDepthCm: 8, // below → AVOID with "likely closed / thin cover" note
  // Depth is checked on the BEST available station, not only the summit:
  // a wind-scoured summit must not condemn a resort whose mid station has
  // 60 cm of snow. `null` depth (unknown) never triggers the gate.
  depthFrom: 'best',
};

// ---------------------------------------------------------------------------
// SNOW OPPORTUNITY (0-100) — "is it worth waiting/going for snow?"
// ---------------------------------------------------------------------------
export const OPPORTUNITY = {
  // The bands are driven by the amount of snow that actually falls AS snow
  // (below-freezing hours), not by the raw daily sum — the daily sum can be
  // sleet. A real 2 cm of snow therefore always outranks a merely cold
  // and calm day.
  freshFcstCm: [
    { min: 15, points: 42 },
    { min: 8, points: 36 },
    { min: 4, points: 30 },
    { min: 1, points: 20 },
    { min: -Infinity, points: 0 },
  ],
  probability: [
    { min: 70, points: 6 },
    { min: 40, points: 3 },
    { min: -Infinity, points: 0 },
  ],
  tempOk: { max: 0, points: 4 },
  windOk: [
    // Calm wind HELPS snow settle, but a strong wind only removes the
    // bonus — the "wind-affected" case (heavy snow + gale) is handled by
    // the cap below, so a single windy day is not punished twice.
    { max: 30, points: 6 },
    { max: 40, points: 2 },
    { max: Infinity, points: 0 },
  ],
  persistence: { points: 3 }, // next-day max stays cold → snow lasts
  windAffectedCap: 55, // heavy snow + strong wind → capped (wind-affected)
  windAffected: { freshMin: 8, gustMin: 55 },

  // Score bands.
  bands: { great: 60, good: 40, fair: 24 },

  // A cold, calm day is only a PRECONDITION for snow — it is not evidence
  // that snow will fall. Without a real snow signal (an amount in the
  // forecast, or a meaningful probability WHILE IT IS COLD ENOUGH FOR
  // SNOW) the index must stay near zero, otherwise the app would
  // advertise "snow days" for dry, cold days — or for rainy, mild days.
  signal: {
    minCm: 1, // snow amount (cm) that counts as a signal
    minProb: 40, // precipitation probability (%) that counts as a signal
    capWithoutSignal: 12, // hard cap when there is no snow signal at all
    maxTempForSnow: 0, // above this (°C) precipitation is rain, not snow
  },
};

// ---------------------------------------------------------------------------
// CONFIDENCE — trust in the recommendation given data completeness/horizon.
// NOT a scientific probability.
// ---------------------------------------------------------------------------
export const CONFIDENCE = {
  horizon: [
    { maxDay: 2, base: 88 },
    { maxDay: 5, base: 74 },
    { maxDay: 9, base: 60 },
    { maxDay: Infinity, base: 45 },
  ],
  missingVarPenalty: 6,
  missingVarMaxPenalty: 18,
  stalePenalty: 10,
  contradictionPenalty: 5,
  // Stations that share a model grid cell are not independent readings.
  sharedCellPenalty: 8,
};

// ---------------------------------------------------------------------------
// Detection thresholds (flags shown as estimates / likelihoods)
// ---------------------------------------------------------------------------
export const FLAGS = {
  // rainMm  = rain needed for the flag at all
  // severeRainMm = rain from which the flag counts as "severe"
  // depthCm = snow depth needed for a snowpack to exist
  rainOnSnow: { rainMm: 0.5, severeRainMm: 2, depthCm: 10 },
  refreeze: { prevDayMaxAbove: 0.5, nightMinBelow: -1, morningBelow: 0 },
  windLoading: { freshMin: 8, gustMin: 40 },
  freezingRain: { precipMin: 0.5, tempMin: -3, tempMax: 0.5, humidityMin: 88 },
  deterioration: { skiDrop: 10, windRise: 15, visDropKm: 3 },
  noSnowDepth: 15, // below → "thin cover" note
};

// Miscellaneous labels
export const LIFT_ESTIMATE = [
  { max: 20, label: 'احتمالاً همه تله‌ها فعال (برآورد)' },
  { max: 35, label: 'احتمال فعالیت تله‌ها (برآورد)' },
  { max: 50, label: 'احتمال محدودیت تله‌ها (برآورد)' },
  { max: Infinity, label: 'احتمال توقف تله‌ها (برآورد)' },
];

// ---------------------------------------------------------------------------
// USER-FACING RECOMMENDATION STATUSES
// The six statuses requested for the decision assistant are a presentation
// layer over the unchanged verdict engine. They never relax a gate:
//   • unknown        ← missing/failed data (never invent a score)
//   • doNotRecommend ← AVOID caused by safety (safety gate / hard stop)
//   • unsuitable     ← AVOID caused by snow depth or low quality
//   • acceptable     ← CAUTION
//   • suitable       ← GO (normal)
//   • excellent      ← GO with high quality + high safety + low/moderate risk
// ---------------------------------------------------------------------------
export const STATUS = {
  excellent: { skiMin: 75, safetyMin: 80 },
};

export const LENS = [
  { vlt: '80-95%', fa: 'شفاف', when: 'شب' },
  { vlt: '50-80%', fa: 'زرد', when: 'دید کم / ابری سنگین' },
  { vlt: '30-50%', fa: 'نارنجی', when: 'نیمه‌ابری' },
  { vlt: '15-30%', fa: 'برنزی', when: 'کمی ابری' },
  { vlt: '5-15%', fa: 'تیره/آینه‌ای', when: 'آفتابی' },
];
