/** Source status aggregation for /api/health and /api/sources. */

import { CACHE, KV_KEYS, SNOWFORECAST } from '../config.js';
import { RESORT_ORDER } from '../data/resorts.js';
import { isSnowForecastConfigured } from '../providers/snow-forecast.js';
import { readJson } from './cache.js';
import { isRecordStale } from './resort.js';

export function cacheInfo(ttlMs) {
  return { ttlMinutes: Math.round(ttlMs / 60000) };
}

export async function buildOpenMeteoSource(env, now = Date.now()) {
  const resorts = [];
  for (const slug of RESORT_ORDER) {
    const [record, status] = await Promise.all([
      readJson(env, KV_KEYS.weather(slug)),
      readJson(env, KV_KEYS.openMeteoStatus(slug)),
    ]);
    const hasData = Boolean(record && record.data && Array.isArray(record.data.stations) && record.data.stations.length);
    const stale = hasData ? isRecordStale(record, now) : false;
    let entryStatus = 'unknown';
    if (hasData) {
      const failedAfterData = Boolean(
        status && status.lastError && status.lastAttemptAt &&
        Date.parse(status.lastAttemptAt) > Date.parse(record.fetchedAt || '')
      );
      entryStatus = stale ? 'stale' : failedAfterData ? 'degraded' : 'ok';
    } else if (status && status.status) {
      entryStatus = status.status;
    }
    resorts.push({
      slug,
      hasData,
      updatedAt: hasData ? record.fetchedAt : null,
      isStale: hasData ? stale : false,
      status: entryStatus,
      lastAttemptAt: status ? status.lastAttemptAt || null : null,
      lastSuccessAt: (status && status.lastSuccessAt) || (hasData ? record.fetchedAt : null),
      lastError: status ? status.lastError || null : null,
    });
  }

  const anyData = resorts.some((r) => r.hasData);
  const allFresh = resorts.every((r) => r.hasData && !r.isStale);
  const latestUpdated = resorts.map((r) => r.updatedAt).filter(Boolean).sort().pop() || null;
  const lastSuccessAt = resorts.map((r) => r.lastSuccessAt).filter(Boolean).sort().pop() || null;
  const lastAttemptAt = resorts.map((r) => r.lastAttemptAt).filter(Boolean).sort().pop() || null;

  let status;
  if (allFresh) status = 'ok';
  else if (anyData) status = 'degraded';
  else if (resorts.some((r) => r.status === 'error' || r.status === 'unknown')) {
    status = resorts.some((r) => r.status === 'error') ? 'error' : 'unknown';
  } else status = 'unknown';

  // Pick the most recent failure for reporting (secret-free summary only).
  let lastError = null;
  let lastErrorAt = '';
  for (const r of resorts) {
    if (r.lastError && r.lastAttemptAt && r.lastAttemptAt >= lastErrorAt) {
      lastErrorAt = r.lastAttemptAt;
      lastError = r.lastError;
    }
  }

  return {
    id: 'open-meteo',
    source: 'open-meteo',
    name: 'Open-Meteo',
    role: 'primary-weather',
    configured: true,
    available: anyData,
    status,
    requiresCredentials: false,
    updatedAt: latestUpdated,
    isStale: resorts.some((r) => r.isStale),
    lastAttemptAt,
    lastSuccessAt,
    lastError,
    cache: cacheInfo(CACHE.openMeteo.ttlMs),
    resorts,
  };
}

export async function buildSnowForecastSource(env, now = Date.now()) {
  const configured = isSnowForecastConfigured(env);
  if (!configured) {
    return {
      id: SNOWFORECAST.id,
      source: SNOWFORECAST.id,
      name: SNOWFORECAST.name,
      role: SNOWFORECAST.role,
      configured: false,
      available: false,
      status: 'credentials_required',
      requiresCredentials: true,
      updatedAt: null,
      isStale: false,
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastError: null,
      cache: cacheInfo(CACHE.snowForecast.ttlMs),
      note: 'Official XML/JSON feeds require authorization from Snow-Forecast.com. The free offering is an embeddable widget only; no scraping is performed.',
      resorts: RESORT_ORDER.map((slug) => ({
        slug, hasData: false, updatedAt: null, isStale: false, status: 'credentials_required',
      })),
    };
  }

  const status = await readJson(env, KV_KEYS.snowForecastStatus());
  const resorts = [];
  for (const slug of RESORT_ORDER) {
    const record = await readJson(env, KV_KEYS.snowForecast(slug));
    const hasData = Boolean(record && record.data);
    const stale = hasData ? isRecordStale(record, now, CACHE.snowForecast.ttlMs) : false;
    resorts.push({
      slug,
      hasData,
      updatedAt: hasData ? record.fetchedAt : null,
      isStale: hasData ? stale : false,
      status: hasData ? (stale ? 'stale' : 'ok') : (status && status.status === 'error' ? 'error' : 'no_data'),
    });
  }
  const anyData = resorts.some((r) => r.hasData);
  const allFresh = resorts.every((r) => r.hasData && !r.isStale);
  const latestUpdated = resorts.map((r) => r.updatedAt).filter(Boolean).sort().pop() || null;
  return {
    id: SNOWFORECAST.id,
    source: SNOWFORECAST.id,
    name: SNOWFORECAST.name,
    role: SNOWFORECAST.role,
    configured: true,
    available: anyData,
    status: allFresh ? 'ok' : anyData ? 'degraded' : status && status.status === 'error' ? 'error' : 'unknown',
    requiresCredentials: false,
    updatedAt: latestUpdated,
    isStale: resorts.some((r) => r.isStale),
    lastAttemptAt: status ? status.lastAttemptAt || null : null,
    lastSuccessAt: (status && status.lastSuccessAt) || latestUpdated,
    lastError: status ? status.lastError || null : null,
    cache: cacheInfo(CACHE.snowForecast.ttlMs),
    resorts,
  };
}

export async function buildSources(env, now = Date.now()) {
  const [openMeteo, snowForecast] = await Promise.all([
    buildOpenMeteoSource(env, now),
    buildSnowForecastSource(env, now),
  ]);
  return [openMeteo, snowForecast];
}
