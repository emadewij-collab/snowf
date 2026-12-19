/**
 * Snow-Forecast.com provider (independent secondary source).
 *
 * Current status: the official XML/JSON feeds require authorization from
 * Snow-Forecast.com (email contact per /pages/feed). Without credentials this
 * provider is deliberately NOT scraping anything; it reports
 * `credentials_required` and returns null elevation forecasts.
 *
 * The adapter is wired for a future authorized feed:
 *   secrets/vars:
 *     SNOWFORECAST_API_KEY            (secret)
 *     SNOWFORECAST_FEED_URL_TEMPLATE  (https://...snow-forecast.com/...{slug}...)
 *     SNOWFORECAST_AUTH_HEADER        (optional, default Authorization)
 *     SNOWFORECAST_AUTH_SCHEME        (optional, default Bearer)
 *   expected normalized JSON contract (adapt in normalizeFeed if the official
 *   feed differs once documented):
 *     { "elevations": {
 *         "bottom": { "days": [{ "date": "YYYY-MM-DD", "snowCm": 0, "rainMm": 0 }] },
 *         "middle": { ... }, "top": { ... } } }
 *
 * Values are never merged with Open-Meteo and always carry their own source.
 */

import { SNOWFORECAST } from '../config.js';
import { ApiError } from '../utils/errors.js';

export function widgetInfo(slug) {
  const sfSlug = SNOWFORECAST.slugs[slug];
  if (!sfSlug) return null;
  const base = SNOWFORECAST.origin;
  return {
    slug: sfSlug,
    widgetUrl: `${base}/resorts/${encodeURIComponent(sfSlug)}/forecasts/widget/${SNOWFORECAST.elevation}/${SNOWFORECAST.units}`,
    attributionUrl: `${base}/resorts/${encodeURIComponent(sfSlug)}/6day/mid?utm_source=embeddable&utm_medium=widget&utm_campaign=${encodeURIComponent(sfSlug)}`,
  };
}

export function isSnowForecastConfigured(env) {
  return Boolean(env && env.SNOWFORECAST_API_KEY && env.SNOWFORECAST_FEED_URL_TEMPLATE);
}

export function buildFeedUrl(env, slug) {
  const sfSlug = SNOWFORECAST.slugs[slug];
  if (!sfSlug) throw new ApiError(404, 'resort_not_found', 'Unknown resort');
  const template = String((env && env.SNOWFORECAST_FEED_URL_TEMPLATE) || '');
  if (!template.includes('{slug}')) {
    throw new ApiError(500, 'snowforecast_config_invalid', 'Snow-Forecast feed URL template is invalid');
  }
  const url = template.replaceAll('{slug}', encodeURIComponent(sfSlug));
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new ApiError(500, 'snowforecast_config_invalid', 'Snow-Forecast feed URL template is invalid');
  }
  // Never send credentials anywhere except Snow-Forecast itself over HTTPS.
  if (parsed.protocol !== 'https:' || !(parsed.hostname === 'snow-forecast.com' || parsed.hostname.endsWith('.snow-forecast.com'))) {
    throw new ApiError(500, 'snowforecast_config_invalid', 'Snow-Forecast feed URL must use HTTPS on snow-forecast.com');
  }
  return parsed.toString();
}

function cleanNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalizeElevation(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.days)) return null;
  return {
    days: raw.days
      .filter((d) => d && typeof d === 'object' && typeof d.date === 'string')
      .map((d) => ({
        date: d.date,
        snowCm: cleanNumber(d.snowCm ?? d.snow),
        rainMm: cleanNumber(d.rainMm ?? d.rain),
      })),
  };
}

export function normalizeFeed(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new ApiError(502, 'upstream_bad_payload', 'Snow-Forecast returned an unexpected payload');
  }
  const elevations = raw.elevations && typeof raw.elevations === 'object' ? raw.elevations : raw;
  const normalized = {
    bottom: normalizeElevation(elevations.bottom),
    middle: normalizeElevation(elevations.middle),
    top: normalizeElevation(elevations.top),
  };
  if (!normalized.bottom && !normalized.middle && !normalized.top) {
    throw new ApiError(502, 'upstream_bad_payload', 'Snow-Forecast payload has no elevation data');
  }
  return { elevations: normalized };
}

export async function fetchSnowForecast(env, slug, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  if (!widgetInfo(slug)) throw new ApiError(404, 'resort_not_found', 'Unknown resort');
  if (!isSnowForecastConfigured(env)) {
    return {
      status: 'credentials_required',
      available: false,
      data: null,
      reason: 'Official Snow-Forecast XML/JSON feeds require an API key / authorization from Snow-Forecast.com.',
    };
  }
  const url = buildFeedUrl(env, slug);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = { Accept: 'application/json' };
    const headerName = env.SNOWFORECAST_AUTH_HEADER || 'Authorization';
    const scheme = env.SNOWFORECAST_AUTH_SCHEME || 'Bearer';
    headers[headerName] = scheme ? `${scheme} ${env.SNOWFORECAST_API_KEY}` : String(env.SNOWFORECAST_API_KEY);
    const res = await fetchImpl(url, { headers, signal: ctrl.signal });
    if (!res.ok) throw new ApiError(502, 'upstream_http_error', `Snow-Forecast returned HTTP ${res.status}`);
    const raw = await res.json();
    return { status: 'ok', available: true, data: normalizeFeed(raw) };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err && err.name === 'AbortError') throw new ApiError(504, 'upstream_timeout', 'Snow-Forecast request timed out');
    throw new ApiError(502, 'upstream_unavailable', 'Snow-Forecast feed is unavailable');
  } finally {
    clearTimeout(timer);
  }
}
