/** POST /api/track — anonymous aggregate page-view beacon. */

import { ANALYTICS } from '../config.js';
import { recordPageView } from '../services/analytics.js';
import { ApiError } from '../utils/errors.js';
import { isOriginAllowed, success } from '../utils/response.js';

export async function trackRoute({ env, request, now }) {
  const origin = request.headers.get('Origin');
  // Only the real SnowF frontend (configured via ALLOWED_ORIGINS) may record
  // page views. This keeps third-party spam and cross-site forgeries out.
  if (!isOriginAllowed(origin, env)) {
    throw new ApiError(403, 'origin_not_allowed', 'Origin not allowed');
  }

  let raw;
  try {
    raw = await request.text();
  } catch {
    throw new ApiError(400, 'bad_request', 'Invalid request body');
  }
  if (!raw || raw.length > ANALYTICS.maxBodyChars) {
    throw new ApiError(400, 'bad_request', 'Invalid request body');
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'bad_request', 'Invalid JSON body');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ApiError(400, 'bad_request', 'Invalid request body');
  }

  const result = await recordPageView(
    env,
    request,
    { path: payload.path, referrer: payload.referrer },
    { now }
  );
  return success(
    { recorded: Boolean(result.recorded) },
    { request, env, status: 202, cacheControl: 'no-store' }
  );
}
