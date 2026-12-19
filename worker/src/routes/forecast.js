/** GET /api/forecast/:slug — standardized weather + independent snow forecast. */

import { findResort } from '../services/resort.js';
import { getWeatherRecord, getSnowForecastSnapshot } from '../services/cache.js';
import { buildForecastData } from '../services/weather.js';
import { ApiError } from '../utils/errors.js';
import { success } from '../utils/response.js';

export async function forecastRoute({ env, request, now, fetchImpl, trigger }, { slug }) {
  const resort = findResort(slug);
  if (!resort) throw new ApiError(404, 'resort_not_found', 'Unknown resort');
  const [record, snowSnapshot] = await Promise.all([
    getWeatherRecord(env, resort.id, { now, fetchImpl, trigger }),
    getSnowForecastSnapshot(env, resort.id, { now, fetchImpl, trigger }),
  ]);
  const data = buildForecastData(resort, record, snowSnapshot, env, now);
  return success(data, { request, env, cacheControl: 'public, max-age=30' });
}
