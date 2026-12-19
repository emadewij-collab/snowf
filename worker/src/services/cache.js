/**
 * KV cache service.
 *
 * Each source has its own TTL and its own cache keys. A failed refresh never
 * deletes the last valid snapshot; API responses flag it as `isStale: true`.
 */

import { CACHE, KV_KEYS } from '../config.js';
import { RESORTS } from '../data/resorts.js';
import { fetchResortWeather } from '../providers/open-meteo.js';
import { fetchSnowForecast, isSnowForecastConfigured } from '../providers/snow-forecast.js';
import { ApiError, safeErrorSummary } from '../utils/errors.js';

const weatherInflight = new Map();
const snowInflight = new Map();

function kv(env) {
  const ns = env && env.SNOWF_CACHE;
  if (!ns || typeof ns.get !== 'function' || typeof ns.put !== 'function') {
    throw new ApiError(500, 'kv_unbound', 'Cache storage is not configured');
  }
  return ns;
}

export async function readJson(env, key) {
  const raw = await kv(env).get(key);
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function writeJson(env, key, value) {
  await kv(env).put(key, JSON.stringify(value));
}

function entryKey(env, slug) {
  return KV_KEYS.weather(slug);
}

/** Refresh one resort's weather from Open-Meteo and persist only on success. */
async function refreshWeatherInternal(env, resort, existing, { now, fetchImpl, trigger }) {
  const slug = resort.id;
  const attemptedAt = new Date(now).toISOString();
  try {
    const data = await fetchResortWeather(resort, { env, fetchImpl });
    const record = {
      source: 'open-meteo',
      resort: slug,
      fetchedAt: attemptedAt,
      fetchedAtMs: now,
      expiresAt: now + CACHE.openMeteo.ttlMs,
      data: {
        stations: data.stations,
        // Keep the previous valid road series if this refresh missed it.
        road: data.road || (existing && existing.data && existing.data.road) || null,
      },
    };
    await writeJson(env, KV_KEYS.weather(slug), record);
    const prev = (await readJson(env, KV_KEYS.openMeteoStatus(slug))) || {};
    await writeJson(env, KV_KEYS.openMeteoStatus(slug), {
      source: 'open-meteo',
      resort: slug,
      status: 'ok',
      lastAttemptAt: attemptedAt,
      lastSuccessAt: attemptedAt,
      lastError: null,
      trigger,
      previousStatus: prev.status || null,
    });
    return record;
  } catch (err) {
    const prev = (await readJson(env, KV_KEYS.openMeteoStatus(slug))) || {};
    await writeJson(env, KV_KEYS.openMeteoStatus(slug), {
      source: 'open-meteo',
      resort: slug,
      status: existing ? 'degraded' : 'error',
      lastAttemptAt: attemptedAt,
      lastSuccessAt: prev.lastSuccessAt || (existing ? existing.fetchedAt : null),
      lastError: safeErrorSummary(err),
      trigger,
    });
    throw err;
  }
}

/**
 * Return the cached weather record for a resort, refreshing it on demand when
 * expired. Falls back to the last valid snapshot (stale-flagged) on upstream
 * failure. Never invents data.
 */
export async function getWeatherRecord(env, slug, { now = Date.now(), fetchImpl = fetch, trigger = 'request', force = false, refreshGraceMs = 0 } = {}) {
  const resort = RESORTS[String(slug || '').toLowerCase()];
  if (!resort) throw new ApiError(404, 'resort_not_found', 'Unknown resort');
  const key = entryKey(env, resort.id);
  const existing = await readJson(env, key);
  const status = await readJson(env, KV_KEYS.openMeteoStatus(resort.id));
  const lastAttemptMs = status && status.lastAttemptAt ? Date.parse(status.lastAttemptAt) : 0;

  if (existing && !force) {
    if (now < (existing.expiresAt || 0) - refreshGraceMs) return existing;
    // Cooldown after a failed refresh: avoid repeatedly calling the upstream.
    if (lastAttemptMs && now - lastAttemptMs < CACHE.openMeteo.retryCooldownMs) {
      return { ...existing, refreshFailed: true };
    }
  } else if (!existing && !force) {
    if (lastAttemptMs && now - lastAttemptMs < CACHE.openMeteo.retryCooldownMs && status && status.status === 'error') {
      throw new ApiError(503, 'upstream_unavailable', 'Weather data is temporarily unavailable for this resort');
    }
  }

  let flight = weatherInflight.get(resort.id);
  if (!flight) {
    flight = refreshWeatherInternal(env, resort, existing, { now, fetchImpl, trigger })
      .finally(() => weatherInflight.delete(resort.id));
    weatherInflight.set(resort.id, flight);
  }
  try {
    return await flight;
  } catch {
    if (existing) return { ...existing, refreshFailed: true };
    throw new ApiError(503, 'upstream_unavailable', 'Weather data is temporarily unavailable for this resort');
  }
}

async function refreshSnowInternal(env, slug, existing, { now, fetchImpl, trigger }) {
  const attemptedAt = new Date(now).toISOString();
  try {
    const result = await fetchSnowForecast(env, slug, { fetchImpl });
    if (!result.available || !result.data) {
      return { status: result.status || 'no_data', record: existing || null };
    }
    const record = {
      source: 'snow-forecast',
      resort: slug,
      fetchedAt: attemptedAt,
      fetchedAtMs: now,
      expiresAt: now + CACHE.snowForecast.ttlMs,
      data: result.data,
    };
    await writeJson(env, KV_KEYS.snowForecast(slug), record);
    const prev = (await readJson(env, KV_KEYS.snowForecastStatus())) || {};
    await writeJson(env, KV_KEYS.snowForecastStatus(), {
      source: 'snow-forecast',
      status: 'ok',
      lastAttemptAt: attemptedAt,
      lastSuccessAt: attemptedAt,
      lastError: null,
      trigger,
      previousStatus: prev.status || null,
    });
    return { status: 'ok', record };
  } catch (err) {
    const prev = (await readJson(env, KV_KEYS.snowForecastStatus())) || {};
    await writeJson(env, KV_KEYS.snowForecastStatus(), {
      source: 'snow-forecast',
      status: existing ? 'degraded' : 'error',
      lastAttemptAt: attemptedAt,
      lastSuccessAt: prev.lastSuccessAt || (existing ? existing.fetchedAt : null),
      lastError: safeErrorSummary(err),
      trigger,
    });
    throw err;
  }
}

/**
 * Snow-Forecast snapshot for one resort. Without credentials this performs
 * zero upstream calls and returns `credentials_required`, preserving any
 * previously cached authorized snapshot if one exists.
 */
export async function getSnowForecastSnapshot(env, slug, { now = Date.now(), fetchImpl = fetch, trigger = 'request' } = {}) {
  const id = String(slug || '').toLowerCase();
  if (!RESORTS[id]) throw new ApiError(404, 'resort_not_found', 'Unknown resort');
  if (!isSnowForecastConfigured(env)) {
    const record = await readJson(env, KV_KEYS.snowForecast(id));
    return {
      configured: false,
      status: 'credentials_required',
      record: record || null,
      error: null,
    };
  }
  const key = KV_KEYS.snowForecast(id);
  const existing = await readJson(env, key);
  if (existing && now < (existing.expiresAt || 0)) {
    return { configured: true, status: 'ok', record: existing, error: null };
  }

  let flight = snowInflight.get(id);
  if (!flight) {
    flight = refreshSnowInternal(env, id, existing, { now, fetchImpl, trigger })
      .finally(() => snowInflight.delete(id));
    snowInflight.set(id, flight);
  }
  try {
    const res = await flight;
    return { configured: true, status: res.status, record: res.record, error: null };
  } catch (err) {
    if (existing) return { configured: true, status: 'degraded', record: existing, error: safeErrorSummary(err) };
    return { configured: true, status: 'error', record: null, error: safeErrorSummary(err) };
  }
}
