/** JSON envelope, CORS and standardized datum helpers. */

import { CORS } from '../config.js';
import { normalizeError } from './errors.js';

export function allowedOrigins(env) {
  const raw = env && env.ALLOWED_ORIGINS ? String(env.ALLOWED_ORIGINS) : CORS.defaultAllowedOrigins.join(',');
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

export function isOriginAllowed(origin, env) {
  return Boolean(origin) && allowedOrigins(env).includes(origin);
}

export function applyCors(headers, request, env) {
  const origin = request && request.headers ? request.headers.get('Origin') : null;
  if (!origin) return;
  headers.set('Vary', 'Origin');
  if (isOriginAllowed(origin, env)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    headers.set('Access-Control-Allow-Headers', 'Content-Type');
    headers.set('Access-Control-Max-Age', '86400');
  }
}

export function baseHeaders() {
  const h = new Headers();
  h.set('Content-Type', 'application/json; charset=utf-8');
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return h;
}

export function jsonResponse(body, { status = 200, headers = {}, request = null, env = null, cacheControl = 'no-store' } = {}) {
  const h = baseHeaders();
  h.set('Cache-Control', cacheControl);
  for (const [k, v] of Object.entries(headers || {})) h.set(k, v);
  applyCors(h, request, env);
  return new Response(JSON.stringify(body), { status, headers: h });
}

export function success(data, { meta = undefined, status = 200, ...opts } = {}) {
  const body = { ok: true, data };
  if (meta !== undefined) body.meta = meta;
  return jsonResponse(body, { ...opts, status });
}

export function failure(err, opts = {}) {
  const e = normalizeError(err);
  return jsonResponse(
    { ok: false, error: { code: e.code, message: e.message } },
    { ...opts, status: e.status, cacheControl: opts.cacheControl || 'no-store' }
  );
}

/**
 * Standardized data point:
 *   { value, unit, source, updatedAt, isStale }
 * Missing values stay null — never invented.
 */
export function datum(value, unit, meta = {}) {
  const v = value === undefined || value === null || (typeof value === 'number' && !Number.isFinite(value))
    ? null
    : value;
  return {
    value: v,
    unit: unit ?? null,
    source: meta.source ?? null,
    updatedAt: meta.updatedAt ?? null,
    isStale: Boolean(meta.isStale),
  };
}
