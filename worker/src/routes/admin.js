/**
 * Private admin console routes (served by the Worker, never linked publicly).
 *
 *   GET  <ADMIN_PATH>        — self-contained HTML console (login + dashboard)
 *   POST <ADMIN_PATH>/login  — exchange ADMIN_TOKEN for an HttpOnly session cookie
 *   POST <ADMIN_PATH>/logout — clear the session cookie
 *   GET  <ADMIN_PATH>/stats  — aggregate analytics + source status (auth required)
 *
 * Every route returns 404 when the admin secrets are not configured, and the
 * HTML path itself is secret (ADMIN_PATH). Data endpoints additionally require
 * a valid signed session cookie or Authorization: Bearer <ADMIN_TOKEN>.
 */

import { ADMIN, ANALYTICS, WORKER } from '../config.js';
import { ApiError } from '../utils/errors.js';
import { isOriginAllowed, success, failure } from '../utils/response.js';
import { adminPath, verifyAdminToken, createSessionCookie, clearSessionCookie, revokeAdminSessions, isAdminAuthenticated, checkAdminLoginLimit } from '../services/admin-auth.js';
import { buildAnalyticsStats } from '../services/analytics.js';
import { buildSources } from '../services/sources.js';
import { renderAdminConsole } from '../admin/console.js';

function configured(env) {
  return Boolean(env && env.ADMIN_TOKEN && adminPath(env));
}

function randomNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function adminPageRoute({ env, request }) {
  if (!configured(env)) {
    return failure(new ApiError(404, 'not_found', 'Not found'), { request, env });
  }
  const nonce = randomNonce();
  const html = renderAdminConsole({ nonce });
  const headers = new Headers();
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store, max-age=0');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'none'; font-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
  );
  return new Response(html, { status: 200, headers });
}

export async function adminLoginRoute({ env, request, url, now }) {
  if (!configured(env)) throw new ApiError(404, 'not_found', 'Not found');

  // The console page is same-origin with this endpoint, so browser requests
  // from the console carry the Worker origin; reject explicitly foreign origins.
  const origin = request.headers.get('Origin');
  const sameOrigin = origin && url && origin === url.origin;
  if (origin && !sameOrigin && !isOriginAllowed(origin, env)) {
    throw new ApiError(403, 'origin_not_allowed', 'Origin not allowed');
  }

  const limit = checkAdminLoginLimit(request, env, now);
  if (!limit.allowed) {
    return failure(new ApiError(429, 'rate_limited', 'Too many attempts'), {
      request,
      env,
      headers: { 'Retry-After': String(limit.retryAfterSec) },
    });
  }

  let body = {};
  try {
    const raw = await request.text();
    if (raw && raw.length <= 2048) body = JSON.parse(raw);
  } catch {
    body = {};
  }
  const token = body && typeof body.token === 'string' ? body.token : '';
  if (!(await verifyAdminToken(env, token))) {
    throw new ApiError(401, 'invalid_credentials', 'Invalid credentials');
  }

  const cookie = await createSessionCookie(env, now);
  if (!cookie) throw new ApiError(503, 'storage_unavailable', 'Session storage is unavailable');
  return success(
    { authenticated: true, expiresAt: new Date(now + ADMIN.sessionTtlSec * 1000).toISOString() },
    { request, env, headers: { 'Set-Cookie': cookie } }
  );
}

export async function adminLogoutRoute({ env, request, url, now = Date.now() }) {
  if (!configured(env)) throw new ApiError(404, 'not_found', 'Not found');
  const origin = request.headers.get('Origin');
  const sameOrigin = origin && url && origin === url.origin;
  if (origin && !sameOrigin && !isOriginAllowed(origin, env)) {
    throw new ApiError(403, 'origin_not_allowed', 'Origin not allowed');
  }
  // Record the revocation timestamp so a copied cookie stops working even if
  // the browser copy is not cleared. The cookie is cleared either way.
  const revoked = await revokeAdminSessions(env, now);
  return success(
    { authenticated: false, revoked },
    { request, env, headers: { 'Set-Cookie': clearSessionCookie(env) } }
  );
}

export async function adminStatsRoute({ env, request, now }) {
  if (!configured(env)) throw new ApiError(404, 'not_found', 'Not found');
  if (!(await isAdminAuthenticated(request, env, now))) {
    throw new ApiError(401, 'unauthorized', 'Authentication required');
  }

  const [stats, sources] = await Promise.all([
    buildAnalyticsStats(env, { now }),
    buildSources(env, now),
  ]);

  return success(
    {
      ...stats,
      system: {
        worker: { name: WORKER.name, version: WORKER.version },
        kv: { bound: Boolean(env && env.SNOWF_CACHE && typeof env.SNOWF_CACHE.get === 'function') },
        sources: sources.map((s) => ({
          id: s.id,
          name: s.name,
          role: s.role,
          configured: s.configured,
          available: s.available,
          status: s.status,
          updatedAt: s.updatedAt,
          isStale: s.isStale,
          lastAttemptAt: s.lastAttemptAt,
          lastSuccessAt: s.lastSuccessAt,
          lastError: s.lastError,
          cache: s.cache,
        })),
        analyticsRetentionDays: ANALYTICS.retentionDays,
      },
    },
    { request, env }
  );
}
