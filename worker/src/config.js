/**
 * SnowF Cloudflare Worker — central configuration.
 *
 * No secrets live here. Snow-Forecast credentials (if ever obtained) must be
 * provided as Worker secrets (`wrangler secret put ...`) and never committed.
 */

export const WORKER = {
  name: 'snowf-api',
  version: '1.1.3',
};

export const CACHE = {
  openMeteo: {
    // Independent TTL for the primary weather source.
    ttlMs: 30 * 60 * 1000, // 30 minutes (recommended 30–60 min)
    // After a failed refresh, do not hammer the upstream again immediately;
    // keep serving the last valid (stale-flagged) snapshot instead.
    retryCooldownMs: 60 * 1000,
    // Cron runs every 30 min and the TTL is 30 min; refresh slightly before
    // expiry so scheduling jitter never makes a cron tick skip a whole cycle.
    cronRefreshGraceMs: 5 * 60 * 1000,
  },
  snowForecast: {
    // Snow-Forecast updates its forecasts every 4 hours.
    ttlMs: 4 * 60 * 60 * 1000,
  },
};

export const OPEN_METEO = {
  baseUrl: 'https://api.open-meteo.com/v1/forecast',
  model: 'best_match',
  timezone: 'Asia/Tehran',
  forecastDays: 16,
  roadDays: 2,
  locationsPerRequest: 2,
  timeoutMs: 15000,
  retries: 1,
  // Must stay in sync with js/api.js (verified by tests).
  hourlyVars: [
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
  ],
  dailyVars: [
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
  ],
  roadHourlyVars: [
    'temperature_2m',
    'relative_humidity_2m',
    'precipitation',
    'snowfall',
    'visibility',
  ],
};

export const SNOWFORECAST = {
  id: 'snow-forecast',
  name: 'Snow-Forecast.com',
  role: 'secondary-ski-forecast',
  origin: 'https://www.snow-forecast.com',
  elevation: 'mid',
  units: 'm',
  updateIntervalHours: 4,
  // Slugs verified against the live site (case-sensitive paths).
  slugs: {
    tochal: 'Tochal',
    dizin: 'Dizin',
    darbandsar: 'Darbandsar',
    shemshak: 'Shemshak',
  },
};

export const CORS = {
  defaultAllowedOrigins: ['https://emadewij-collab.github.io'],
};

export const RATE_LIMIT = {
  windowMs: 60 * 1000,
  maxRequests: 120,
};

export const KV_KEYS = {
  weather: (slug) => `weather:resort:${slug}`,
  snowForecast: (slug) => `snowforecast:${slug}`,
  openMeteoStatus: (slug) => `source:status:open-meteo:${slug}`,
  snowForecastStatus: () => 'source:status:snow-forecast',
  analyticsDay: (date) => `analytics:day:${date}`,
  adminSessionRevokedAt: () => 'admin:session-revoked-at',
};

export const ANALYTICS = {
  retentionDays: 90,
  bitsetBytes: 512,
  // The free KV plan allows 1,000 writes/day for the whole account. The
  // 30-minute weather cron refreshes 4 resorts × 2 records × 48 runs = 384
  // writes/day, so keep a healthy margin for Logout, retries, on-demand
  // refreshes and a future Snow-Forecast source.
  // Override with the ANALYTICS_DAILY_WRITE_CAP environment variable.
  dailyWriteCap: 450,
  // Cap distinct hostnames stored per day; the tail is folded into "other".
  maxReferrerKeys: 100,
  // Defensive cap for the remaining per-day counter maps.
  maxMapKeys: 200,
  // Only the stable frontend page keys below are counted; arbitrary strings
  // (e.g. query payloads or spam) are rejected server-side.
  pages: ['home', 'resorts', 'compare', 'forecast', 'about'],
  maxBodyChars: 4096,
};

export const ADMIN = {
  cookieName: 'snowf_admin',
  // Short-lived sessions plus a KV-backed revocation timestamp: logout
  // invalidates every cookie issued before it, instead of only clearing the
  // browser copy.
  sessionTtlSec: 24 * 60 * 60,
  loginMaxAttempts: 10,
  loginWindowMs: 5 * 60 * 1000,
};
