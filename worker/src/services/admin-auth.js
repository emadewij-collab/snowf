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

import { ADMIN } from '../config.js';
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
  const exp = Math.floor(now / 1000) + ADMIN.sessionTtlSec;
  const payload = `v1.${exp}`;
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
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp <= 0 || exp * 1000 <= now) return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = await hmac(token, `snowf-admin-session:${payload}`);
  const actual = base64UrlToBytes(parts[2]);
  return timingSafeBytesEqual(expected, actual);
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
