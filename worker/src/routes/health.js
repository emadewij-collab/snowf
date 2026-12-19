/** GET /api/health — Worker + KV + source status overview. */

import { WORKER } from '../config.js';
import { success } from '../utils/response.js';
import { readJson } from '../services/cache.js';
import { buildSources } from '../services/sources.js';

export async function healthRoute({ env, request, now }) {
  let kvOk = true;
  try {
    await readJson(env, 'health:ping');
  } catch {
    kvOk = false;
  }
  const sources = kvOk ? await buildSources(env, now) : [];
  const openMeteo = sources.find((s) => s.id === 'open-meteo');
  const degraded = kvOk && openMeteo && (openMeteo.status === 'degraded' || openMeteo.status === 'error');
  const status = !kvOk ? 'unhealthy' : degraded ? 'degraded' : 'ok';
  return success(
    {
      worker: WORKER.name,
      version: WORKER.version,
      status,
      time: new Date(now).toISOString(),
      kv: { bound: kvOk, readable: kvOk },
      sources,
    },
    { request, env, status: kvOk ? 200 : 503, cacheControl: 'no-store' }
  );
}
