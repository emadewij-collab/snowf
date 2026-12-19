/**
 * Open-Meteo provider (primary weather source).
 *
 * Requests the exact same variables, units and model as the original static
 * SnowF client so the frontend scoring engine stays byte-for-byte compatible.
 * Small concurrent chunks (2 locations) avoid the serial multi-location
 * penalty measured in js/config.js. Identical in-flight requests are shared.
 */

import { OPEN_METEO } from '../config.js';
import { ApiError } from '../utils/errors.js';

const inflight = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function buildForecastUrl(points, { hourly, daily = [], days, baseUrl = OPEN_METEO.baseUrl } = {}) {
  const params = new URLSearchParams({
    latitude: points.map((p) => String(p.lat)).join(','),
    longitude: points.map((p) => String(p.lon)).join(','),
    hourly: hourly.join(','),
    timezone: OPEN_METEO.timezone,
    forecast_days: String(days),
  });
  if (daily && daily.length) params.set('daily', daily.join(','));
  if (OPEN_METEO.model) params.set('models', OPEN_METEO.model);
  return `${baseUrl}?${params.toString()}`;
}

async function fetchJson(url, { fetchImpl = fetch, timeoutMs = OPEN_METEO.timeoutMs, retries = OPEN_METEO.retries } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
      clearTimeout(timer);
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
        if (attempt < retries) {
          await sleep(800 * (attempt + 1));
          continue;
        }
        throw new ApiError(502, 'upstream_http_error', `Open-Meteo returned HTTP ${res.status}`);
      }
      if (!res.ok) throw new ApiError(502, 'upstream_http_error', `Open-Meteo returned HTTP ${res.status}`);
      const data = await res.json();
      if (!data) throw new ApiError(502, 'upstream_bad_payload', 'Open-Meteo returned an empty payload');
      return data;
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      if (e instanceof ApiError) throw e;
      if (attempt < retries && (e.name === 'AbortError' || e instanceof TypeError)) {
        await sleep(600 * (attempt + 1));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

async function fetchChunk(points, opts) {
  const url = buildForecastUrl(points, opts);
  if (inflight.has(url)) return inflight.get(url);
  const p = (async () => {
    const data = await fetchJson(url, opts);
    const arr = Array.isArray(data) ? data : [data];
    if (arr.length !== points.length) {
      throw new ApiError(502, 'upstream_bad_payload', 'Open-Meteo returned an unexpected number of locations');
    }
    return arr;
  })();
  inflight.set(url, p);
  try {
    return await p;
  } finally {
    inflight.delete(url);
  }
}

/**
 * Fetch several points. Returns an array aligned with `points`; failed
 * locations are `null` (never invented).
 */
export async function fetchMany(points, { hourly, daily = [], days, env = null, fetchImpl = fetch } = {}) {
  if (!Array.isArray(points) || !points.length) return [];
  const baseUrl = (env && env.OPEN_METEO_BASE) || OPEN_METEO.baseUrl;
  const size = Math.max(1, OPEN_METEO.locationsPerRequest);
  const chunks = [];
  for (let i = 0; i < points.length; i += size) {
    chunks.push({ indices: points.map((_, n) => n).slice(i, i + size), points: points.slice(i, i + size) });
  }
  const out = new Array(points.length).fill(null);
  const retries = env && env.OPEN_METEO_RETRIES !== undefined
    ? Math.max(0, Number(env.OPEN_METEO_RETRIES) || 0)
    : OPEN_METEO.retries;
  const opts = { hourly, daily, days, baseUrl, fetchImpl, retries };

  await Promise.all(
    chunks.map(async (chunk) => {
      let payload = null;
      try {
        payload = await fetchChunk(chunk.points, opts);
      } catch {
        payload = null;
      }
      if (!payload) {
        const singles = await Promise.all(
          chunk.points.map((p) => fetchChunk([p], opts).then((r) => r[0]).catch(() => null))
        );
        payload = singles.every((p) => p === null) ? null : singles;
      }
      chunk.indices.forEach((idx, n) => {
        const data = payload && payload[n];
        out[idx] = data && data.hourly && Array.isArray(data.hourly.time) && data.hourly.time.length ? data : null;
      });
    })
  );
  return out;
}

/** Fetch all stations + road for one resort. Throws if any station is missing. */
export async function fetchResortWeather(resort, { env = null, fetchImpl = fetch } = {}) {
  const stationPoints = resort.locations.map((loc) => ({ lat: loc.lat, lon: loc.lon }));
  const payloads = await fetchMany(stationPoints, {
    hourly: OPEN_METEO.hourlyVars,
    daily: OPEN_METEO.dailyVars,
    days: OPEN_METEO.forecastDays,
    env,
    fetchImpl,
  });

  if (payloads.some((p) => !p)) {
    throw new ApiError(502, 'upstream_unavailable', 'Open-Meteo did not return data for every station');
  }

  const stations = resort.locations.map((loc, i) => ({
    id: loc.id,
    nameFa: loc.nameFa,
    shortFa: loc.shortFa,
    zone: loc.zone,
    alt: loc.alt,
    demAlt: loc.demAlt,
    lat: loc.lat,
    lon: loc.lon,
    series: payloads[i],
  }));

  let road = null;
  if (resort.road) {
    try {
      const roadPayloads = await fetchMany([{ lat: resort.road.lat, lon: resort.road.lon }], {
        hourly: OPEN_METEO.roadHourlyVars,
        daily: [],
        days: OPEN_METEO.roadDays,
        env,
        fetchImpl,
      });
      const series = roadPayloads[0];
      if (series) {
        road = {
          id: `${resort.id}-road`,
          nameFa: resort.road.nameFa,
          zone: 'road',
          alt: null,
          demAlt: resort.road.demAlt ?? null,
          lat: resort.road.lat,
          lon: resort.road.lon,
          series,
        };
      }
    } catch {
      road = null;
    }
  }

  return { stations, road };
}
