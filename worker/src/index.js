/**
 * SnowF independent backend — Cloudflare Worker entry point.
 *
 * Routes:
 *   GET  /api/health
 *   GET  /api/resorts
 *   GET  /api/resort/:slug
 *   GET  /api/forecast/:slug
 *   GET  /api/sources
 *   POST /api/track
 *   GET  <ADMIN_PATH>              (private console; 404 unless configured)
 *   POST <ADMIN_PATH>/login
 *   POST <ADMIN_PATH>/logout
 *   GET  <ADMIN_PATH>/stats        (auth required)
 *
 * Stores weather data in KV (binding SNOWF_CACHE) with per-source TTLs and a
 * scheduled refresh via Cron Triggers. Existing SnowF scoring logic remains in
 * the frontend; this Worker only fetches, validates, standardizes and caches.
 */

import { WORKER, CACHE } from './config.js';
import { RESORT_ORDER } from './data/resorts.js';
import { isSnowForecastConfigured } from './providers/snow-forecast.js';
import { getWeatherRecord, getSnowForecastSnapshot } from './services/cache.js';
import { healthRoute } from './routes/health.js';
import { resortsRoute, resortRoute } from './routes/resorts.js';
import { forecastRoute } from './routes/forecast.js';
import { sourcesRoute } from './routes/sources.js';
import { trackRoute } from './routes/analytics.js';
import { adminPageRoute, adminLoginRoute, adminLogoutRoute, adminStatsRoute } from './routes/admin.js';
import { ApiError, normalizeError } from './utils/errors.js';
import { failure, isOriginAllowed } from './utils/response.js';
import { checkRateLimit } from './utils/rate-limit.js';
import { adminPath } from './services/admin-auth.js';

const ROUTES = [
  { method: 'GET', re: /^\/api\/health\/?$/, handler: healthRoute },
  { method: 'GET', re: /^\/api\/resorts\/?$/, handler: resortsRoute },
  { method: 'GET', re: /^\/api\/resort\/([^/]+)\/?$/, handler: resortRoute },
  { method: 'GET', re: /^\/api\/forecast\/([^/]+)\/?$/, handler: forecastRoute },
  { method: 'GET', re: /^\/api\/sources\/?$/, handler: sourcesRoute },
  { method: 'POST', re: /^\/api\/track\/?$/, handler: trackRoute },
];

function normalizedPath(pathname) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

function adminRouteFor(pathname, method, env) {
  if (!env || !env.ADMIN_PATH || !env.ADMIN_TOKEN) return null;
  const base = adminPath(env);
  if (!base) return null;
  const p = normalizedPath(pathname);
  if (method === 'GET' && (p === base || p === `${base}/`)) return adminPageRoute;
  if (method === 'GET' && p === `${base}/stats`) return adminStatsRoute;
  if (method === 'POST' && p === `${base}/login`) return adminLoginRoute;
  if (method === 'POST' && p === `${base}/logout`) return adminLogoutRoute;
  return null;
}

function decodeSlug(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new ApiError(400, 'invalid_slug', 'Invalid resort identifier');
  }
}

function matchRoute(pathname, method = 'GET') {
  const otherMethods = [];
  for (const route of ROUTES) {
    const m = route.re.exec(pathname);
    if (!m) continue;
    if (route.method === method) {
      const params = m[1] ? { slug: decodeSlug(m[1]) } : {};
      return { handler: route.handler, params };
    }
    if (!otherMethods.includes(route.method)) otherMethods.push(route.method);
  }
  if (otherMethods.length) {
    return { methodNotAllowed: true, allow: [...otherMethods, 'OPTIONS'].join(', ') };
  }
  return null;
}

/** Path-aware Allow header for early method rejection. */
function allowHeaderFor(pathname, env) {
  const methods = new Set();
  for (const route of ROUTES) {
    if (route.re.test(pathname)) methods.add(route.method);
  }
  const base = env && env.ADMIN_PATH && env.ADMIN_TOKEN ? adminPath(env) : null;
  if (base) {
    const p = normalizedPath(pathname);
    if (p === base || p === `${base}/stats`) methods.add('GET');
    if (p === `${base}/login` || p === `${base}/logout`) methods.add('POST');
  }
  if (!methods.size) return 'GET, OPTIONS';
  return [...['GET', 'POST'].filter((m) => methods.has(m)), 'OPTIONS'].join(', ');
}

function prefixResponse(response, extraHeaders) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(extraHeaders || {})) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export async function handleRequest(request, env = {}, ctx = {}, overrides = {}) {
  const now = overrides.now ?? Date.now();
  const fetchImpl = overrides.fetchImpl || fetch;
  const trigger = overrides.trigger || 'request';
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return failure(new ApiError(400, 'bad_request', 'Invalid request URL'), { request, env });
  }

  // CORS preflight: only the configured SnowF frontend origin is allowed.
  if (request.method === 'OPTIONS') {
    const headers = new Headers();
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    headers.set('Vary', 'Origin');
    const origin = request.headers.get('Origin');
    if (origin && isOriginAllowed(origin, env)) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'Content-Type');
      headers.set('Access-Control-Max-Age', '86400');
      return new Response(null, { status: 204, headers });
    }
    return new Response(null, { status: 403, headers });
  }

  const adminHandler = adminRouteFor(url.pathname, request.method, env);
  const isPost = request.method === 'POST' && (
    /^\/api\/track\/?$/.test(url.pathname) ||
    adminHandler === adminLoginRoute ||
    adminHandler === adminLogoutRoute
  );
  if (request.method !== 'GET' && !isPost) {
    return failure(new ApiError(405, 'method_not_allowed', 'Method not allowed'), {
      request, env, headers: { Allow: allowHeaderFor(url.pathname, env) },
    });
  }

  const rate = checkRateLimit(env, request, now);
  if (!rate.allowed) {
    return failure(new ApiError(429, 'rate_limited', 'Too many requests'), {
      request, env, headers: rate.headers,
    });
  }

  // Private console routes live under the secret ADMIN_PATH (page + API).
  if (adminHandler) {
    try {
      const res = await adminHandler({ env, request, url, now, ctx });
      return prefixResponse(res, rate.headers);
    } catch (err) {
      return prefixResponse(failure(err, { request, env }), rate.headers);
    }
  }

  let route;
  try {
    route = matchRoute(url.pathname, request.method);
  } catch (err) {
    return prefixResponse(failure(err, { request, env }), rate.headers);
  }
  if (route && route.methodNotAllowed) {
    return prefixResponse(
      failure(new ApiError(405, 'method_not_allowed', 'Method not allowed'), {
        request, env, headers: { Allow: route.allow },
      }),
      rate.headers
    );
  }
  if (!route) {
    return prefixResponse(failure(new ApiError(404, 'not_found', 'Not found'), { request, env }), rate.headers);
  }

  try {
    const res = await route.handler({ env, request, url, now, fetchImpl, trigger, ctx }, route.params);
    return prefixResponse(res, rate.headers);
  } catch (err) {
    // Never log secrets or payloads; normalizeError produces a safe message.
    if (!(err instanceof ApiError)) {
      console.warn(`[${WORKER.name}] unhandled error on ${url.pathname}: ${normalizeError(err).code}`);
    }
    return prefixResponse(failure(err, { request, env }), rate.headers);
  }
}

async function runPool(items, limit, workerFn) {
  const queue = [...items];
  const size = Math.max(1, Math.min(limit, queue.length));
  const runners = Array.from({ length: size }, async () => {
    while (queue.length) {
      const item = queue.shift();
      try {
        await workerFn(item);
      } catch {
        // Isolated per resort; other resorts still refresh.
      }
    }
  });
  await Promise.all(runners);
}

/**
 * Cron / manual refresh of all sources.
 * Cached-but-expired data is refreshed; failures keep the last valid snapshot.
 */
export async function refreshAll(env, { now = Date.now(), fetchImpl = fetch, trigger = 'cron' } = {}) {
  const results = { openMeteo: {}, snowForecast: {} };

  await runPool(RESORT_ORDER, 2, async (slug) => {
    try {
      const record = await getWeatherRecord(env, slug, {
        now,
        fetchImpl,
        trigger: `${trigger}:refresh`,
        refreshGraceMs: trigger === 'cron' ? CACHE.openMeteo.cronRefreshGraceMs : 0,
      });
      results.openMeteo[slug] = record && record.refreshFailed ? 'degraded' : 'ok';
    } catch {
      results.openMeteo[slug] = 'error';
    }
  });

  if (isSnowForecastConfigured(env)) {
    for (const slug of RESORT_ORDER) {
      const snap = await getSnowForecastSnapshot(env, slug, { now, fetchImpl, trigger: `${trigger}:refresh` });
      results.snowForecast[slug] = snap.status;
    }
  } else {
    for (const slug of RESORT_ORDER) results.snowForecast[slug] = 'credentials_required';
  }

  return results;
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
  async scheduled(event, env, ctx) {
    const work = refreshAll(env, { now: Date.now(), fetchImpl: fetch, trigger: 'cron' });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(work);
    else await work;
  },
};
