/** GET /api/resorts and GET /api/resort/:slug */

import { CACHE, KV_KEYS } from '../config.js';
import { RESORTS, RESORT_ORDER, findResort, publicLinks, resortDetail, resortSummary, isRecordStale } from '../services/resort.js';
import { readJson } from '../services/cache.js';
import { isSnowForecastConfigured, widgetInfo } from '../providers/snow-forecast.js';
import { ApiError } from '../utils/errors.js';
import { success } from '../utils/response.js';

function weatherSummary(record, now) {
  const hasData = Boolean(record && record.data && Array.isArray(record.data.stations) && record.data.stations.length);
  return {
    source: 'open-meteo',
    available: hasData,
    updatedAt: hasData ? record.fetchedAt : null,
    isStale: hasData ? isRecordStale(record, now) : false,
  };
}

export async function resortsRoute({ env, request, now }) {
  const resorts = [];
  for (const slug of RESORT_ORDER) {
    const resort = RESORTS[slug];
    const record = await readJson(env, KV_KEYS.weather(slug));
    resorts.push({
      ...resortSummary(resort),
      weather: weatherSummary(record, now),
    });
  }
  return success(
    { resorts, count: resorts.length },
    { request, env, cacheControl: 'public, max-age=30' }
  );
}

export async function resortRoute({ env, request, now }, { slug }) {
  const resort = findResort(slug);
  if (!resort) throw new ApiError(404, 'resort_not_found', 'Unknown resort');
  const [record, snowRecord] = await Promise.all([
    readJson(env, KV_KEYS.weather(resort.id)),
    readJson(env, KV_KEYS.snowForecast(resort.id)),
  ]);
  const configured = isSnowForecastConfigured(env);
  const widget = widgetInfo(resort.id);
  const snowHasData = Boolean(snowRecord && snowRecord.data);
  const snowStale = snowHasData ? isRecordStale(snowRecord, now, CACHE.snowForecast.ttlMs) : false;
  return success(
    {
      resort: resortDetail(resort),
      weather: weatherSummary(record, now),
      snowForecast: {
        source: 'snow-forecast',
        configured,
        available: snowHasData,
        status: !configured ? 'credentials_required' : snowHasData ? (snowStale ? 'stale' : 'ok') : 'no_data',
        requiresCredentials: !configured,
        updatedAt: snowHasData ? snowRecord.fetchedAt : null,
        isStale: snowStale,
        widget: widget ? { slug: widget.slug, url: widget.widgetUrl, attributionUrl: widget.attributionUrl } : null,
      },
      links: publicLinks(resort.id),
    },
    { request, env, cacheControl: 'public, max-age=30' }
  );
}
