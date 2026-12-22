/**
 * Analytics + private admin console tests (pure Node, no network).
 *  - aggregate-only tracking: no raw IP / UA / full URL stored
 *  - path/origin/bot validation
 *  - admin path hiding, token login, signed HttpOnly cookie, logout, rate limit
 *  - stats endpoint auth + breakdown payload
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { handleRequest } from '../worker/src/index.js';
import { resetRateLimiter } from '../worker/src/utils/rate-limit.js';
import { ADMIN, ANALYTICS } from '../worker/src/config.js';
import { resetAdminLoginLimiter, adminPath } from '../worker/src/services/admin-auth.js';
import {
  bytesToBase64, base64ToBytes, normalizeTrackedPath, normalizeReferrer,
  normalizeDayDoc, recordPageView, buildAnalyticsStats, tehranDateKey, estimateUniques,
} from '../worker/src/services/analytics.js';
import { pageKeyFromRoute, safeReferrerOrigin } from '../js/analytics.js';

const PROD_ORIGIN = 'https://emadewij-collab.github.io';
const ADMIN_BASE = '/ops-secret-path-987';
const T0 = Date.parse('2026-12-16T10:30:00Z'); // 14:00 Asia/Tehran
const T1 = T0 + 24 * 60 * 60 * 1000;

class FakeKV {
  constructor() { this.map = new Map(); this.putOptions = new Map(); this.failPut = false; }
  async get(key) { return this.map.has(key) ? this.map.get(key) : null; }
  async put(key, value, options) {
    if (this.failPut) throw new Error('kv write quota exhausted');
    this.map.set(key, String(value));
    this.putOptions.set(key, options || null);
  }
  async delete(key) { this.map.delete(key); }
  keys() { return [...this.map.keys()]; }
}

function makeEnv(extra = {}) {
  return {
    SNOWF_CACHE: new FakeKV(),
    ALLOWED_ORIGINS: PROD_ORIGIN,
    RATE_LIMIT_PER_MIN: '100000',
    ADMIN_TOKEN: 'test-admin-token-123',
    ADMIN_PATH: '/ops-secret-path-987',
    ANALYTICS_SALT: 'test-analytics-salt',
    ADMIN_LOGIN_MAX: '100',
    ...extra,
  };
}

function makeRequest(path, { method = 'GET', body, headers = {} } = {}) {
  const h = new Headers(headers);
  return new Request(`https://snowf-api.example${path}`, { method, headers: h, body });
}

async function call(env, path, opts = {}, now = T0) {
  const res = await handleRequest(makeRequest(path, opts), env, {}, { now });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { res, body, text };
}

const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

function trackHeaders(extra = {}) {
  return {
    Origin: PROD_ORIGIN,
    'Content-Type': 'text/plain;charset=UTF-8',
    'User-Agent': MOBILE_UA,
    'CF-Connecting-IP': '203.0.113.10',
    'CF-IPCountry': 'IR',
    ...extra,
  };
}

beforeEach(() => {
  resetRateLimiter();
  resetAdminLoginLimiter();
});

describe('analytics helpers', () => {
  it('round-trips base64 for arbitrary bytes', () => {
    const bytes = new Uint8Array(512);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 73 + 19) & 255;
    const encoded = bytesToBase64(bytes);
    const decoded = base64ToBytes(encoded);
    assert.equal(decoded.length, bytes.length);
    assert.deepEqual([...decoded], [...bytes]);
    assert.equal(base64ToBytes('').length, 0);
    assert.equal(base64ToBytes('YQ==')[0], 97);
    assert.equal(base64ToBytes('YWI=').length, 2);
    assert.equal(estimateUniques(new Uint8Array(512)), 0);
  });

  it('accepts only known page keys and normalizes referrers', () => {
    assert.equal(normalizeTrackedPath('home'), 'home');
    assert.equal(normalizeTrackedPath('resorts'), 'resorts');
    assert.equal(normalizeTrackedPath('resort:Dizin'), 'resort:dizin');
    assert.equal(normalizeTrackedPath('resort:unknown'), null);
    assert.equal(normalizeTrackedPath('https://evil.example/'), null);
    assert.equal(normalizeTrackedPath(''), null);
    assert.equal(normalizeTrackedPath('x'.repeat(100)), null);
    assert.equal(normalizeReferrer(''), 'direct');
    assert.equal(normalizeReferrer('https://emadewij-collab.github.io/snowf/'), 'direct');
    assert.equal(normalizeReferrer('https://www.google.com/search?q=snow'), 'google.com');
    assert.equal(normalizeReferrer('javascript:alert(1)'), 'direct');
  });

  it('maps frontend routes to stable page keys', () => {
    assert.equal(pageKeyFromRoute({ name: 'home' }), 'home');
    assert.equal(pageKeyFromRoute({ name: 'resort', resortId: 'dizin', day: 2 }), 'resort:dizin');
    assert.equal(pageKeyFromRoute({ name: 'resort' }), 'resorts');
    assert.equal(pageKeyFromRoute({ name: 'compare' }), 'compare');
    assert.equal(pageKeyFromRoute({ name: 'forecast', resortId: 'tochal' }), 'forecast');
    assert.equal(pageKeyFromRoute({ name: 'about' }), 'about');
    assert.equal(pageKeyFromRoute({ name: 'weird' }), 'home');
  });

  it('sends only the referrer origin, never path or query', () => {
    assert.equal(safeReferrerOrigin('https://www.google.com/search?q=secret#x'), 'https://www.google.com');
    assert.equal(safeReferrerOrigin('http://example.org:8080/a/b?token=1'), 'http://example.org:8080');
    assert.equal(safeReferrerOrigin('javascript:alert(1)'), '');
    assert.equal(safeReferrerOrigin('not a url'), '');
    assert.equal(safeReferrerOrigin(''), '');
    assert.equal(safeReferrerOrigin(null), '');
  });

  it('loads the analytics module lazily so it cannot block app boot', () => {
    const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
    assert.ok(app.includes("import('./analytics.js')"), 'analytics must be loaded dynamically');
    assert.ok(!/^import\s+[^;]*analytics\.js/m.test(app), 'no static analytics import may remain');
  });

  it('keeps special hostname keys as ordinary referrer counters', () => {
    const doc = normalizeDayDoc(JSON.parse('{"referrers":{"__proto__":2,"constructor":1}}'), '2026-12-16');
    assert.equal(doc.referrers['__proto__'], 2);
    assert.equal(doc.referrers.constructor, 1);
  });

  it('keeps referrer maps bounded and treats configured own origins as direct', () => {
    const raw = {};
    for (let i = 0; i < ANALYTICS.maxReferrerKeys + 50; i++) raw[`h${i}.example`] = 1000 - i;
    const doc = normalizeDayDoc({ referrers: raw }, '2026-12-16');
    assert.equal(Object.keys(doc.referrers).length, ANALYTICS.maxReferrerKeys);
    assert.ok(doc.referrers['h0.example'] > 0);
    assert.equal(doc.referrers[`h${ANALYTICS.maxReferrerKeys + 49}.example`], undefined);

    assert.equal(normalizeReferrer('https://emadewij-collab.github.io/snowf/'), 'direct');
    assert.equal(
      normalizeReferrer('https://www.custom.example/path', { ALLOWED_ORIGINS: 'https://custom.example' }),
      'direct'
    );
    assert.equal(normalizeReferrer('https://other.example/path', { ALLOWED_ORIGINS: 'https://custom.example' }), 'other.example');
  });

  it('folds referrers beyond the daily key cap into other', async () => {
    const env = makeEnv();
    const req = () => makeRequest('/api/track', { method: 'POST', headers: trackHeaders() });
    for (let i = 0; i < ANALYTICS.maxReferrerKeys + 5; i++) {
      const result = await recordPageView(
        env,
        req(),
        { path: 'home', referrer: `https://site${i}.example/page` },
        { now: T0 + i }
      );
      assert.equal(result.recorded, true);
    }
    const doc = JSON.parse(env.SNOWF_CACHE.map.get('analytics:day:2026-12-16'));
    assert.equal(doc.views, ANALYTICS.maxReferrerKeys + 5);
    assert.ok(Object.keys(doc.referrers).length <= ANALYTICS.maxReferrerKeys + 1);
    assert.ok(doc.referrers.other >= 1, 'tail referrers must be folded into other');
  });

  it('uses Asia/Tehran dates and hours', () => {
    assert.equal(tehranDateKey(T0), '2026-12-16');
    // 2026-12-16T21:00Z is already 2026-12-17 00:30 in Tehran.
    assert.equal(tehranDateKey(Date.parse('2026-12-16T21:00:00Z')), '2026-12-17');
  });
});

describe('POST /api/track (anonymous aggregate analytics)', () => {
  it('records aggregate counts without storing IP, UA or full referrer', async () => {
    const env = makeEnv();
    const first = await call(env, '/api/track', {
      method: 'POST',
      headers: trackHeaders(),
      body: JSON.stringify({ path: 'home', referrer: 'https://www.google.com/search?q=secret-query' }),
    }, T0);
    assert.equal(first.res.status, 202);
    assert.equal(first.body.ok, true);
    assert.equal(first.body.data.recorded, true);

    const key = 'analytics:day:2026-12-16';
    assert.ok(env.SNOWF_CACHE.map.has(key));
    const storedRaw = env.SNOWF_CACHE.map.get(key);
    const doc = JSON.parse(storedRaw);
    assert.equal(doc.views, 1);
    assert.equal(doc.pages.home, 1);
    assert.equal(doc.referrers['google.com'], 1);
    assert.equal(doc.devices.mobile, 1);
    assert.equal(doc.countries.IR, 1);
    assert.equal(doc.hours[14], 1);
    assert.ok(doc.visitorsBits && doc.visitorsBits.length > 10);
    assert.ok(env.SNOWF_CACHE.putOptions.get(key).expirationTtl > 80 * 86400);

    // Privacy: no raw IP, UA, query string or full URL stored anywhere.
    assert.equal(storedRaw.includes('203.0.113.10'), false);
    assert.equal(storedRaw.includes('iPhone'), false);
    assert.equal(storedRaw.includes('secret-query'), false);
    assert.equal(storedRaw.includes('google.com/search'), false);

    // Same visitor on another page is still one approximate unique visitor.
    await call(env, '/api/track', {
      method: 'POST', headers: trackHeaders(),
      body: JSON.stringify({ path: 'resort:dizin', referrer: '' }),
    }, T0 + 60 * 1000);
    const second = JSON.parse(env.SNOWF_CACHE.map.get(key));
    assert.equal(second.views, 2);
    assert.equal(second.resorts.dizin, 1);
    assert.equal(second.referrers.direct, 1);

    // A different desktop visitor increases unique estimate to 2.
    await call(env, '/api/track', {
      method: 'POST',
      headers: trackHeaders({ 'User-Agent': DESKTOP_UA, 'CF-Connecting-IP': '203.0.113.20', 'CF-IPCountry': 'DE' }),
      body: JSON.stringify({ path: 'home', referrer: 'https://example.org/post' }),
    }, T0 + 2 * 60 * 1000);
    const stats = await buildAnalyticsStats(env, { now: T0 + 5 * 60 * 1000 });
    assert.equal(stats.today.date, '2026-12-16');
    assert.equal(stats.today.views, 3);
    assert.equal(stats.today.uniqueVisitors, 2);
    assert.equal(stats.last7.views, 3);
    assert.equal(stats.last30.views, 3);
    assert.equal(stats.allTime.views, 3);
    assert.equal(stats.pages.find((p) => p.path === 'home').views, 2);
    assert.equal(stats.resorts.find((r) => r.slug === 'dizin').views, 1);
    assert.equal(stats.devices.find((d) => d.type === 'mobile').views, 2);
    assert.equal(stats.countries.find((c) => c.code === 'DE').views, 1);
  });

  it('ignores bots, invalid paths, foreign origins and malformed bodies', async () => {
    const env = makeEnv();
    const bot = await call(env, '/api/track', {
      method: 'POST',
      headers: trackHeaders({ 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' }),
      body: JSON.stringify({ path: 'home' }),
    }, T0);
    assert.equal(bot.res.status, 202);
    assert.equal(bot.body.data.recorded, false);
    assert.equal(env.SNOWF_CACHE.keys().length, 0);

    const badPath = await call(env, '/api/track', {
      method: 'POST', headers: trackHeaders(),
      body: JSON.stringify({ path: 'resort:nope' }),
    }, T0);
    assert.equal(badPath.res.status, 202);
    assert.equal(badPath.body.data.recorded, false);

    const badOrigin = await call(env, '/api/track', {
      method: 'POST', headers: trackHeaders({ Origin: 'https://evil.example' }),
      body: JSON.stringify({ path: 'home' }),
    }, T0);
    assert.equal(badOrigin.res.status, 403);
    assert.equal(badOrigin.body.error.code, 'origin_not_allowed');

    const noOrigin = await call(env, '/api/track', {
      method: 'POST', headers: trackHeaders({ Origin: '' }),
      body: JSON.stringify({ path: 'home' }),
    }, T0);
    assert.equal(noOrigin.res.status, 403);

    const badJson = await call(env, '/api/track', {
      method: 'POST', headers: trackHeaders(), body: '{bad',
    }, T0);
    assert.equal(badJson.res.status, 400);
    assert.equal(env.SNOWF_CACHE.keys().length, 0);
  });

  it('rejects oversized request bodies before storing or verifying them', async () => {
    const env = makeEnv();
    const huge = JSON.stringify({ path: 'home', pad: 'x'.repeat(ANALYTICS.maxBodyChars + 100) });
    const track = await call(env, '/api/track', {
      method: 'POST', headers: trackHeaders(), body: huge,
    }, T0);
    assert.equal(track.res.status, 413);
    assert.equal(track.body.error.code, 'payload_too_large');
    assert.equal(env.SNOWF_CACHE.keys().length, 0);

    const login = await call(env, ADMIN_BASE + '/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'x'.repeat(2049),
    }, T0);
    assert.equal(login.res.status, 413);
    assert.equal(login.body.error.code, 'payload_too_large');
  });

  it('returns partial stats when a daily KV read fails', async () => {
    const env = makeEnv();
    await recordPageView(env, makeRequest('/api/track', { method: 'POST', headers: trackHeaders() }), { path: 'home' }, { now: T0 });
    await recordPageView(env, makeRequest('/api/track', { method: 'POST', headers: trackHeaders() }), { path: 'home' }, { now: T1 });
    const originalGet = env.SNOWF_CACHE.get.bind(env.SNOWF_CACHE);
    env.SNOWF_CACHE.get = async (key) => {
      if (key === 'analytics:day:2026-12-16') throw new Error('KV temporarily unavailable');
      return originalGet(key);
    };
    const stats = await buildAnalyticsStats(env, { now: T1 + 1000 });
    assert.equal(stats.partial, true);
    assert.equal(stats.failedDays, 1);
    assert.equal(stats.today.views, 1);
    assert.equal(stats.last7.views, 1);
  });

  it('tracks multiple days and ORs daily bitsets for period uniques', async () => {
    const env = makeEnv();
    const req = (ua, ip) => makeRequest('/api/track', {
      method: 'POST',
      headers: trackHeaders({ 'User-Agent': ua, 'CF-Connecting-IP': ip }),
    });
    assert.equal((await recordPageView(env, req(MOBILE_UA, '198.51.100.1'), { path: 'home' }, { now: T0 })).recorded, true);
    assert.equal((await recordPageView(env, req(MOBILE_UA, '198.51.100.1'), { path: 'resorts' }, { now: T1 })).recorded, true);
    assert.equal((await recordPageView(env, req(DESKTOP_UA, '198.51.100.2'), { path: 'forecast' }, { now: T1 })).recorded, true);
    const stats = await buildAnalyticsStats(env, { now: T1 + 1000 });
    assert.equal(stats.today.views, 2);
    assert.equal(stats.today.uniqueVisitors, 2);
    assert.equal(stats.last7.views, 3);
    assert.equal(stats.last7.uniqueVisitors, 2);
    assert.equal(stats.allTime.activeDays, 2);
    assert.equal(stats.daily.length, 30);
    const last = stats.daily[stats.daily.length - 1];
    assert.equal(last.date, '2026-12-17');
    assert.equal(last.views, 2);
  });

  it('caps daily writes and never turns a KV write failure into a 500', async () => {
    const env = makeEnv({ ANALYTICS_DAILY_WRITE_CAP: '2' });
    const send = () => call(env, '/api/track', {
      method: 'POST', headers: trackHeaders(),
      body: JSON.stringify({ path: 'home', referrer: '' }),
    }, T0);

    assert.equal((await send()).body.data.recorded, true);
    assert.equal((await send()).body.data.recorded, true);
    const capped = await send();
    assert.equal(capped.res.status, 202);
    assert.equal(capped.body.data.recorded, false);

    const key = 'analytics:day:2026-12-16';
    assert.equal(JSON.parse(env.SNOWF_CACHE.map.get(key)).views, 2);
    const stats = await buildAnalyticsStats(env, { now: T0 });
    assert.equal(stats.today.views, 2);
    assert.equal(stats.today.capped, true);
    assert.equal(stats.today.writeCap, 2);
    assert.equal(stats.limits.dailyWriteCap, 2);

    const failing = makeEnv();
    failing.SNOWF_CACHE.failPut = true;
    const failed = await call(failing, '/api/track', {
      method: 'POST', headers: trackHeaders(),
      body: JSON.stringify({ path: 'home', referrer: '' }),
    }, T0);
    assert.equal(failed.res.status, 202);
    assert.equal(failed.body.data.recorded, false);
  });
});

describe('private admin console', () => {
  it('rejects reserved or malformed ADMIN_PATH values', async () => {
    assert.equal(adminPath({ ADMIN_PATH: '/api/health' }), null);
    assert.equal(adminPath({ ADMIN_PATH: '/api' }), null);
    assert.equal(adminPath({ ADMIN_PATH: '/ops secret' }), null);
    assert.equal(adminPath({ ADMIN_PATH: '/ops?x=1' }), null);
    assert.equal(adminPath({ ADMIN_PATH: '/ops/secret/' }), '/ops/secret');
    assert.equal(adminPath({ ADMIN_PATH: 'ops-secret' }), '/ops-secret');
    // A misconfigured reserved path must not shadow public endpoints.
    const shadow = makeEnv({ ADMIN_PATH: '/api/health' });
    const health = await call(shadow, '/api/health');
    assert.equal(health.res.status, 200);
    assert.equal(health.text.includes('کنسول مدیریت'), false);
  });

  it('serves the console only at ADMIN_PATH with noindex + CSP, and 404 otherwise', async () => {
    const env = makeEnv();
    const page = await call(env, env.ADMIN_PATH);
    assert.equal(page.res.status, 200);
    assert.match(page.res.headers.get('Content-Type'), /text\/html/);
    assert.match(page.res.headers.get('Cache-Control'), /no-store/);
    assert.match(page.res.headers.get('X-Robots-Tag'), /noindex/);
    assert.equal(page.res.headers.get('X-Frame-Options'), 'DENY');
    assert.equal(page.res.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
    assert.equal(page.res.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
    assert.match(page.res.headers.get('Strict-Transport-Security'), /max-age=/);
    const csp = page.res.headers.get('Content-Security-Policy');
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'nonce-[A-Za-z0-9_-]+'/);
    assert.ok(page.text.includes('کنسول مدیریت برف‌کو'));
    assert.ok(page.text.includes('noindex'));
    assert.equal(page.text.includes('test-admin-token-123'), false);

    // Inline console script must remain syntactically valid.
    const script = page.text.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1];
    assert.doesNotThrow(() => new vm.Script(script));
    assert.ok(page.text.includes('ذخیره‌سازی نشست روی سرور در دسترس نیست'), 'console must explain a 503 login failure');

    const wrong = await call(env, '/admin');
    assert.equal(wrong.res.status, 404);
    const missingPath = await call(makeEnv({ ADMIN_PATH: '' }), '/ops-secret-path-987');
    assert.equal(missingPath.res.status, 404);
    const missingToken = await call(makeEnv({ ADMIN_TOKEN: '' }), env.ADMIN_PATH);
    assert.equal(missingToken.res.status, 404);
  });

  it('requires the token to log in, issues a signed HttpOnly cookie and clears it on logout', async () => {
    const env = makeEnv();
    const bad = await call(env, ADMIN_BASE + '/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    assert.equal(bad.res.status, 401);
    assert.equal(bad.res.headers.get('Set-Cookie'), null);
    assert.equal(bad.text.includes('test-admin-token-123'), false);

    const good = await call(env, ADMIN_BASE + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://snowf-api.example' },
      body: JSON.stringify({ token: env.ADMIN_TOKEN }),
    });
    assert.equal(good.res.status, 200);
    assert.equal(good.body.data.authenticated, true);
    const setCookie = good.res.headers.get('Set-Cookie');
    assert.ok(setCookie && setCookie.startsWith('snowf_admin='));
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, new RegExp(`Path=${ADMIN_BASE}`));
    assert.match(setCookie, new RegExp(`Max-Age=${ADMIN.sessionTtlSec}`));
    assert.equal(setCookie.includes(env.ADMIN_TOKEN), false);
    assert.equal(good.text.includes(env.ADMIN_TOKEN), false);

    const cookie = setCookie.split(';')[0];
    const stats = await call(env, ADMIN_BASE + '/stats', { headers: { Cookie: cookie } });
    assert.equal(stats.res.status, 200);
    assert.equal(stats.body.ok, true);
    assert.equal(stats.body.data.system.worker.name, 'snowf-api');
    assert.equal(stats.body.data.system.kv.bound, true);
    assert.equal(stats.body.data.privacy.rawIpStored, false);
    assert.equal(stats.body.data.system.sources.length, 2);

    // Tampered cookie is rejected.
    const tampered = await call(env, ADMIN_BASE + '/stats', { headers: { Cookie: cookie + 'x' } });
    assert.equal(tampered.res.status, 401);

    const logout = await call(env, ADMIN_BASE + '/logout', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://snowf-api.example' } });
    assert.equal(logout.res.status, 200);
    assert.match(logout.res.headers.get('Set-Cookie'), /Max-Age=0/);
    assert.equal(logout.body.data.revoked, true);

    // Logout bumps the KV epoch: a copied cookie stops working server-side.
    const copied = await call(env, ADMIN_BASE + '/stats', { headers: { Cookie: cookie } });
    assert.equal(copied.res.status, 401);

    // A fresh login after logout is valid again.
    const again = await call(env, ADMIN_BASE + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://snowf-api.example' },
      body: JSON.stringify({ token: env.ADMIN_TOKEN }),
    }, T0 + 1000);
    assert.equal(again.res.status, 200);
    const againCookie = again.res.headers.get('Set-Cookie').split(';')[0];
    const againStats = await call(env, ADMIN_BASE + '/stats', { headers: { Cookie: againCookie } }, T0 + 2000);
    assert.equal(againStats.res.status, 200);

    const foreign = await call(env, ADMIN_BASE + '/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ token: env.ADMIN_TOKEN }),
    });
    assert.equal(foreign.res.status, 403);
    // The old predictable paths no longer exist.
    assert.equal((await call(env, '/api/admin/stats')).res.status, 404);
    assert.equal((await call(env, '/api/admin/login', { method: 'POST' })).res.status, 405);
  });

  it('requires a valid session to revoke and rejects cross-origin admin mutations', async () => {
    const env = makeEnv();
    const login = await call(env, ADMIN_BASE + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://snowf-api.example' },
      body: JSON.stringify({ token: env.ADMIN_TOKEN }),
    });
    assert.equal(login.res.status, 200);
    const cookie = login.res.headers.get('Set-Cookie').split(';')[0];

    // The public frontend origin is not allowed to log in or log out the console.
    const frontendLogin = await call(env, ADMIN_BASE + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PROD_ORIGIN },
      body: JSON.stringify({ token: env.ADMIN_TOKEN }),
    });
    assert.equal(frontendLogin.res.status, 403);
    const frontendLogout = await call(env, ADMIN_BASE + '/logout', {
      method: 'POST', headers: { Origin: PROD_ORIGIN, Cookie: cookie },
    });
    assert.equal(frontendLogout.res.status, 403);

    // An unauthenticated logout clears the cookie but does not revoke server sessions.
    const anonLogout = await call(env, ADMIN_BASE + '/logout', {
      method: 'POST', headers: { Origin: 'https://snowf-api.example' },
    });
    assert.equal(anonLogout.res.status, 200);
    assert.equal(anonLogout.body.data.revoked, false);
    assert.match(anonLogout.res.headers.get('Set-Cookie'), /Max-Age=0/);
    assert.equal((await call(env, ADMIN_BASE + '/stats', { headers: { Cookie: cookie } })).res.status, 200);

    const validLogout = await call(env, ADMIN_BASE + '/logout', {
      method: 'POST', headers: { Origin: 'https://snowf-api.example', Cookie: cookie },
    });
    assert.equal(validLogout.res.status, 200);
    assert.equal(validLogout.body.data.revoked, true);
    assert.equal((await call(env, ADMIN_BASE + '/stats', { headers: { Cookie: cookie } })).res.status, 401);
  });

  it('serves admin stats with a warning if source-status reads fail', async () => {
    const env = makeEnv();
    const login = await call(env, ADMIN_BASE + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://snowf-api.example' },
      body: JSON.stringify({ token: env.ADMIN_TOKEN }),
    });
    const cookie = login.res.headers.get('Set-Cookie').split(';')[0];
    const originalGet = env.SNOWF_CACHE.get.bind(env.SNOWF_CACHE);
    env.SNOWF_CACHE.get = async (key) => {
      if (String(key).startsWith('weather:resort:')) throw new Error('KV temporarily unavailable');
      return originalGet(key);
    };
    const res = await call(env, ADMIN_BASE + '/stats', { headers: { Cookie: cookie } });
    assert.equal(res.res.status, 200);
    assert.equal(res.body.data.system.sourcesUnavailable, true);
    assert.deepEqual(res.body.data.system.sources, []);
    assert.equal(res.body.data.partial, false);
  });

  it('protects stats with auth and supports Bearer tokens; rate-limits login attempts', async () => {
    const env = makeEnv();
    const anon = await call(env, ADMIN_BASE + '/stats');
    assert.equal(anon.res.status, 401);
    assert.equal(anon.body.error.code, 'unauthorized');

    const wrongBearer = await call(env, ADMIN_BASE + '/stats', { headers: { Authorization: 'Bearer nope' } });
    assert.equal(wrongBearer.res.status, 401);

    const ok = await call(env, ADMIN_BASE + '/stats', { headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}` } });
    assert.equal(ok.res.status, 200);
    assert.equal(ok.body.data.today.views, 0);
    assert.equal(ok.body.data.daily.length, 30);
    assert.equal(ok.body.data.hours.length, 24);
    assert.equal(ok.body.data.limits.dailyWriteCap, ANALYTICS.dailyWriteCap);
    assert.ok(ok.body.data.limits.dailyWriteCap <= 500, 'daily write cap must leave room for the weather cron');

    const envLow = makeEnv({ ADMIN_LOGIN_MAX: '2' });
    const attempt = () => call(envLow, ADMIN_BASE + '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.77' },
      body: JSON.stringify({ token: 'bad' }),
    });
    assert.equal((await attempt()).res.status, 401);
    assert.equal((await attempt()).res.status, 401);
    const limited = await attempt();
    assert.equal(limited.res.status, 429);
    assert.equal(limited.body.error.code, 'rate_limited');
    assert.ok(Number(limited.res.headers.get('Retry-After')) >= 1);
  });
});
