/** GET /api/sources — active sources, availability, last update times. */

import { buildSources } from '../services/sources.js';
import { success } from '../utils/response.js';

export async function sourcesRoute({ env, request, now }) {
  const sources = await buildSources(env, now);
  return success({ sources }, { request, env, cacheControl: 'public, max-age=30' });
}
