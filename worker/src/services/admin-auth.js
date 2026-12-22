/**
 * Admin authentication helpers for the private SnowF console.
 *
 * Secrets (never committed):
 *   ADMIN_TOKEN  — login password/token, also signs session cookies
 *   ADMIN_PATH   — unguessable secret path where the console HTML is served
 *
 * Unauthenticated visitors never see analytics data. The console is not linked
 * from the public site and unknown paths return a normal 404.
 */

import { ADMIN, KV_KEYS } from '../config.js';
import { bytesToBase64Url, base64UrlToBytes } from './analytics.js';

const enc = new TextEncoder();
const loginBuckets = new Map();
let lastLoginSweep = 0;

function timingSafeBytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function sha256(str) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(String(str))));
}

export async function verifyAdminToken(env, candidate) {
  const expected = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : '';
  if (!expected || typeof candidate !== 'string' || !candidate || candidate.length > 512) return false;
  const [a, b] = await Promise.all([sha256(candidate), sha256(expected)]);
  return timingSafeBytesEqual(a, b);
}

async function hmac(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return new Uint8Array(sig);
}

function parseCookie(header, name) {
  const raw = String(header || '');
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

/**
 * Timestamp (ms) before which session cookies are revoked, or null when KV
 * is unavailable (callers fail closed). A missing key means "nothing revoked".
 */
async function readRevokedAt(env) {
  const ns = env && env.SNOWF_CACHE;
  if (!ns || typeof ns.get !== 'function') return null;
  try {
    const raw = await ns.get(KV_KEYS.adminSessionRevokedAt());
    if (raw === null || raw === undefined || raw === '') return 0;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
  } catch {
    return null;
  }
}

/**
 * Invalidate every session cookie issued before `now`. One KV write per
 * logout; eventual consistency means edge caches may accept old copies for
 * up to ~60 seconds, while a new login is always valid immediately.
 */
export async function revokeAdminSessions(env, now = Date.now()) {
  const ns = env && env.SNOWF_CACHE;
  if (!ns || typeof ns.get !== 'function' || typeof ns.put !== 'function') return false;
  try {
    await ns.put(KV_KEYS.adminSessionRevokedAt(), String(now));
    return true;
  } catch {
    return false;
  }
}

export function adminPath(env) {
  const raw = env && env.ADMIN_PATH ? String(env.ADMIN_PATH).trim() : '';
  if (!raw || raw.length > 200) return null;
  let p = raw.startsWith('/') ? raw : `/${raw}`;
  if (p.length > 1) p = p.replace(/\/+$/, '');
  if (p.length < 2) return null;
  // Only plain URL-safe path segments; no query/hash/encoded tricks.
  if (!/^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*$/.test(p)) return null;
  // Never let a misconfigured secret path shadow the public API.
  if (p === '/api' || p.startsWith('/api/')) return null;
  return p;
}

export function isAdminPagePath(pathname, env) {
  const p = adminPath(env);
  if (!p) return false;
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return normalized === p;
}

export async function createSessionCookie(env, now = Date.now()) {
  // Verify session storage is reachable before issuing a cookie that could
  // never be validated. The read value itself is not needed here.
  const revokedAt = await readRevokedAt(env);
  if (revokedAt === null) return null;
  const exp = Math.floor(now / 1000) + ADMIN.sessionTtlSec;
  const payload = `v2.${exp}.${Math.floor(now)}`;
  const sig = bytesToBase64Url(await hmac(env.ADMIN_TOKEN, `snowf-admin-session:${payload}`));
  const path = adminPath(env) || '/';
  return `${ADMIN.cookieName}=${payload}.${sig}; Path=${path}; HttpOnly; Secure; SameSite=Strict; Max-Age=${ADMIN.sessionTtlSec}`;
}

export function clearSessionCookie(env) {
  const path = adminPath(env) || '/';
  return `${ADMIN.cookieName}=; Path=${path}; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export async function isAdminAuthenticated(request, env, now = Date.now()) {
  const token = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : '';
  if (!token || !request || !request.headers) return false;

  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    if (await verifyAdminToken(env, auth.slice('Bearer '.length).trim())) return true;
  }

  const cookie = parseCookie(request.headers.get('Cookie'), ADMIN.cookieName);
  if (!cookie) return false;
  const parts = cookie.split('.');
  if (parts.length !== 4 || parts[0] !== 'v2') return false;
  const exp = Number(parts[1]);
  const issuedAt = Number(parts[2]);
  if (!Number.isFinite(exp) || exp <= 0 || exp * 1000 <= now) return false;
  if (!Number.isFinite(issuedAt) || issuedAt <= 0) return false;
  const payload = `${parts[0]}.${parts[1]}.${parts[2]}`;
  const expected = await hmac(token, `snowf-admin-session:${payload}`);
  const actual = base64UrlToBytes(parts[3]);
  if (!timingSafeBytesEqual(expected, actual)) return false;
  // Logout records a revocation timestamp; any cookie issued at or before it
  // is rejected. A cookie issued by a later login is always newer and valid.
  const revokedAt = await readRevokedAt(env);
  return revokedAt !== null && issuedAt > revokedAt;
}

export function checkAdminLoginLimit(request, env, now = Date.now()) {
  const max = Number(env && env.ADMIN_LOGIN_MAX) || ADMIN.loginMaxAttempts;
  const windowMs = ADMIN.loginWindowMs;
  const ip = (request && request.headers && request.headers.get('CF-Connecting-IP')) || 'unknown';

  if (now - lastLoginSweep > windowMs) {
    lastLoginSweep = now;
    for (const [k, b] of loginBuckets) if (now >= b.resetAt) loginBuckets.delete(k);
  }
  let bucket = loginBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    loginBuckets.set(ip, bucket);
  }
  bucket.count += 1;
  if (bucket.count > max) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function resetAdminLoginLimiter() {
  loginBuckets.clear();
  lastLoginSweep = 0;
}
