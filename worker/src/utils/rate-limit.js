/**
 * Lightweight per-isolate fixed-window rate limiter.
 *
 * Cloudflare Workers have no built-in shared rate limiter without extra
 * services; limiting per isolate raises the bar against request floods while
 * keeping the Worker free and dependency-free.
 */

import { RATE_LIMIT } from '../config.js';

const buckets = new Map();
let lastSweep = 0;

export function checkRateLimit(env, request, now = Date.now()) {
  const max = Number(env && env.RATE_LIMIT_PER_MIN) || RATE_LIMIT.maxRequests;
  const windowMs = RATE_LIMIT.windowMs;
  const ip = (request && request.headers && request.headers.get('CF-Connecting-IP')) || 'unknown';
  const key = `${ip}`;

  if (now - lastSweep > windowMs) {
    lastSweep = now;
    for (const [k, b] of buckets) {
      if (now >= b.resetAt) buckets.delete(k);
    }
  }

  let bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  const remaining = Math.max(0, max - bucket.count);
  const headers = {
    'X-RateLimit-Limit': String(max),
    'X-RateLimit-Remaining': String(remaining),
  };
  if (bucket.count > max) {
    headers['Retry-After'] = String(Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)));
    return { allowed: false, headers };
  }
  return { allowed: true, headers };
}

/** Test-only helper to isolate rate-limit state between cases. */
export function resetRateLimiter() {
  buckets.clear();
  lastSweep = 0;
}
