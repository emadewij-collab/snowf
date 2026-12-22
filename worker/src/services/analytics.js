/**
 * Privacy-friendly, aggregate-only page analytics stored in KV.
 *
 * What IS stored per day:
 *   - aggregate counters (views, page keys, resort views, referrer hostnames,
 *     device class, country code, hour of day)
 *   - a 4096-bit Bloom-style bitset for approximate unique-visitor estimates
 *
 * What is NEVER stored:
 *   - raw IP addresses, user agents, cookies, full URLs or query strings
 *
 * The bitset is seeded with salted SHA-256 of (secret salt + IP + UA), so
 * the same visitor maps to the same bits across days without storing any
 * identifier. Estimates are approximate by design.
 */

import { ANALYTICS, CORS, KV_KEYS } from '../config.js';
import { RESORT_ORDER } from '../data/resorts.js';
import { readJson } from './cache.js';

const TZ = 'Asia/Tehran';
const BITSET_BYTES = ANALYTICS.bitsetBytes;
const BITSET_BITS = BITSET_BYTES * 8;
const RESORT_IDS = new Set(RESORT_ORDER);
const PAGE_KEYS = new Set(ANALYTICS.pages);
const BOT_RE = /bot|crawler|spider|slurp|bingpreview|curl|wget|python|headless|monitor|uptime|facebookexternalhit|whatsapp|preview/i;

function dailyWriteCap(env) {
  const n = Number(env && env.ANALYTICS_DAILY_WRITE_CAP);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : ANALYTICS.dailyWriteCap;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = (() => {
  const map = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) map[B64.charCodeAt(i)] = i;
  return map;
})();

export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[c & 63] : '=';
  }
  return out;
}

export function base64ToBytes(str) {
  const s = String(str || '');
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const outLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_LOOKUP[clean.charCodeAt(i) & 127] ?? -1;
    const c1 = i + 1 < clean.length ? B64_LOOKUP[clean.charCodeAt(i + 1) & 127] ?? -1 : -1;
    const c2 = i + 2 < clean.length ? B64_LOOKUP[clean.charCodeAt(i + 2) & 127] ?? -1 : -1;
    const c3 = i + 3 < clean.length ? B64_LOOKUP[clean.charCodeAt(i + 3) & 127] ?? -1 : -1;
    if (c0 < 0 || c1 < 0) break;
    if (p < outLen) out[p++] = (c0 << 2) | (c1 >> 4);
    if (c2 >= 0 && p < outLen) out[p++] = ((c1 & 15) << 4) | (c2 >> 2);
    if (c3 >= 0 && p < outLen) out[p++] = ((c2 & 3) << 6) | c3;
  }
  return out;
}

export function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return base64ToBytes(s + pad);
}

const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });

/** YYYY-MM-DD in Asia/Tehran (the site's audience timezone). */
export function tehranDateKey(ms) {
  const parts = dateFmt.formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function tehranHour(ms) {
  const h = Number(hourFmt.format(new Date(ms)));
  return Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 0;
}

export function shiftDateKey(key, deltaDays) {
  const [y, m, d] = String(key).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function dateRangeKeys(now, days) {
  const today = tehranDateKey(now);
  const out = [];
  for (let i = days - 1; i >= 0; i--) out.push(shiftDateKey(today, -i));
  return out;
}

export function normalizeTrackedPath(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw || raw.length > 40) return null;
  if (raw.startsWith('resort:')) {
    const slug = raw.slice('resort:'.length);
    return RESORT_IDS.has(slug) ? `resort:${slug}` : null;
  }
  return PAGE_KEYS.has(raw) ? raw : null;
}

function ownHostnames(env) {
  const raw = env && env.ALLOWED_ORIGINS
    ? String(env.ALLOWED_ORIGINS)
    : CORS.defaultAllowedOrigins.join(',');
  const hosts = new Set();
  for (const part of raw.split(',')) {
    const s = part.trim();
    if (!s) continue;
    try {
      const u = new URL(s);
      if (u.hostname) hosts.add(u.hostname.toLowerCase());
    } catch { /* ignore malformed configured origins */ }
  }
  return hosts;
}

export function normalizeReferrer(raw, env = null) {
  const s = String(raw || '').trim();
  if (!s) return 'direct';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'direct';
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host) return 'direct';
    if (ownHostnames(env).has(host)) return 'direct';
    return host.slice(0, 80);
  } catch {
    return 'direct';
  }
}

export function deviceFromUserAgent(ua) {
  const s = String(ua || '');
  if (!s) return 'unknown';
  if (/ipad|tablet|playbook|silk/i.test(s)) return 'tablet';
  if (/mobi|android|iphone|ipod/i.test(s)) return 'mobile';
  return 'desktop';
}

export function isBotUserAgent(ua) {
  const s = String(ua || '');
  return !s || BOT_RE.test(s);
}

function countryFromRequest(request) {
  let raw = '';
  try {
    if (request && request.cf && request.cf.country) raw = String(request.cf.country);
  } catch { /* ignore */ }
  if (!raw && request && request.headers) raw = request.headers.get('CF-IPCountry') || '';
  const code = raw.toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : 'unknown';
}

function normalizeNumMap(value, maxKeys = ANALYTICS.maxMapKeys) {
  // Null-prototype maps keep hostnames like "__proto__" as ordinary keys.
  const entries = [];
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) {
      const n = Number(v);
      if (k && Number.isFinite(n) && n > 0) entries.push([String(k).slice(0, 80), Math.trunc(n)]);
    }
  }
  entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const out = Object.create(null);
  for (const [k, n] of entries.slice(0, Math.max(0, Number(maxKeys) || 0))) out[k] = n;
  return out;
}

export function normalizeDayDoc(raw, date) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const views = Number(src.views);
  const hours = new Array(24).fill(0);
  if (Array.isArray(src.hours)) {
    for (let i = 0; i < 24; i++) {
      const n = Number(src.hours[i]);
      if (Number.isFinite(n) && n > 0) hours[i] = Math.trunc(n);
    }
  }
  let bits = typeof src.visitorsBits === 'string' ? base64ToBytes(src.visitorsBits) : new Uint8Array(0);
  if (bits.length !== BITSET_BYTES) bits = new Uint8Array(BITSET_BYTES);
  return {
    date: date || (typeof src.date === 'string' ? src.date : ''),
    views: Number.isFinite(views) && views > 0 ? Math.trunc(views) : 0,
    pages: normalizeNumMap(src.pages, ANALYTICS.maxMapKeys),
    resorts: normalizeNumMap(src.resorts, ANALYTICS.maxMapKeys),
    referrers: normalizeNumMap(src.referrers, ANALYTICS.maxReferrerKeys),
    devices: normalizeNumMap(src.devices, ANALYTICS.maxMapKeys),
    countries: normalizeNumMap(src.countries, ANALYTICS.maxMapKeys),
    hours,
    visitorsBits: bytesToBase64(bits),
    firstAt: typeof src.firstAt === 'string' ? src.firstAt : null,
    lastAt: typeof src.lastAt === 'string' ? src.lastAt : null,
  };
}

async function visitorBits(env, request) {
  const ip = (request.headers.get('CF-Connecting-IP') || 'unknown').slice(0, 80);
  const ua = (request.headers.get('User-Agent') || '').slice(0, 300);
  const salt = (env && (env.ANALYTICS_SALT || env.ADMIN_TOKEN)) || 'snowf-local-analytics';
  const data = new TextEncoder().encode(`${salt}|${ip}|${ua}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  const bits = new Uint8Array(BITSET_BYTES);
  const i1 = ((digest[0] << 8) | digest[1]) % BITSET_BITS;
  const i2 = ((digest[2] << 8) | digest[3]) % BITSET_BITS;
  bits[i1 >> 3] |= 1 << (i1 & 7);
  bits[i2 >> 3] |= 1 << (i2 & 7);
  return bits;
}

function orBits(target, sourceBytes) {
  for (let i = 0; i < BITSET_BYTES; i++) target[i] |= sourceBytes[i] || 0;
}

export function estimateUniques(bits) {
  if (!bits || bits.length !== BITSET_BYTES) return 0;
  let zeros = 0;
  for (let i = 0; i < bits.length; i++) {
    let b = bits[i];
    for (let j = 0; j < 8; j++) {
      if ((b & (1 << j)) === 0) zeros += 1;
    }
  }
  if (zeros >= BITSET_BITS) return 0;
  if (zeros <= 0) return Math.round(BITSET_BITS / 2);
  // Two bits are set per visitor; linear counting with k=2 expected fill.
  return Math.max(0, Math.round(-(BITSET_BITS / 2) * Math.log(zeros / BITSET_BITS)));
}

function mergeCounts(target, source, factor = 1) {
  for (const [k, v] of Object.entries(source || {})) {
    const n = Number(v) * factor;
    if (Number.isFinite(n) && n > 0) target[k] = (target[k] || 0) + Math.trunc(n);
  }
}

function aggregate(docs) {
  const totals = {
    views: 0,
    pages: Object.create(null),
    resorts: Object.create(null),
    referrers: Object.create(null),
    devices: Object.create(null),
    countries: Object.create(null),
    hours: new Array(24).fill(0),
    activeDays: 0,
  };
  const bits = new Uint8Array(BITSET_BYTES);
  for (const doc of docs) {
    const n = Number(doc.views) || 0;
    totals.views += n;
    if (n > 0) totals.activeDays += 1;
    mergeCounts(totals.pages, doc.pages);
    mergeCounts(totals.resorts, doc.resorts);
    mergeCounts(totals.referrers, doc.referrers);
    mergeCounts(totals.devices, doc.devices);
    mergeCounts(totals.countries, doc.countries);
    for (let i = 0; i < 24; i++) totals.hours[i] += Number(doc.hours && doc.hours[i]) || 0;
    orBits(bits, base64ToBytes(doc.visitorsBits));
  }
  totals.uniqueVisitors = estimateUniques(bits);
  return totals;
}

function sortedEntries(map, { limit = 10, keyName = 'key' } = {}) {
  return Object.entries(map || {})
    .map(([key, views]) => ({ [keyName]: key, views: Number(views) || 0 }))
    .filter((e) => e.views > 0)
    .sort((a, b) => b.views - a.views || String(a[keyName]).localeCompare(String(b[keyName])))
    .slice(0, limit);
}

/**
 * Track one page view. Returns { recorded: false, reason } for bots or
 * invalid paths so callers never treat ignored noise as a server error.
 */
export async function recordPageView(env, request, { path, referrer } = {}, { now = Date.now() } = {}) {
  const ns = env && env.SNOWF_CACHE;
  if (!ns || typeof ns.get !== 'function' || typeof ns.put !== 'function') {
    return { recorded: false, reason: 'kv_unbound' };
  }
  const ua = (request && request.headers && request.headers.get('User-Agent')) || '';
  if (isBotUserAgent(ua)) return { recorded: false, reason: 'bot' };
  const page = normalizeTrackedPath(path);
  if (!page) return { recorded: false, reason: 'invalid_path' };

  const date = tehranDateKey(now);
  const key = KV_KEYS.analyticsDay(date);
  let existing;
  try {
    existing = await readJson(env, key);
  } catch {
    return { recorded: false, reason: 'kv_read_failed' };
  }
  const doc = normalizeDayDoc(existing, date);
  // One write per recorded view; leave the rest of the daily KV write quota
  // for weather refresh and status records. Reads stay cheap and free.
  if (doc.views >= dailyWriteCap(env)) {
    return { recorded: false, reason: 'daily_cap' };
  }
  const add = (map, k, maxKeys = Infinity) => {
    if (!k) return;
    if (Number.isFinite(maxKeys) && !Object.prototype.hasOwnProperty.call(map, k) && Object.keys(map).length >= maxKeys) {
      k = 'other';
    }
    map[k] = (map[k] || 0) + 1;
  };

  doc.views += 1;
  add(doc.pages, page, ANALYTICS.maxMapKeys);
  if (page.startsWith('resort:')) add(doc.resorts, page.slice('resort:'.length), ANALYTICS.maxMapKeys);
  add(doc.referrers, normalizeReferrer(referrer, env), ANALYTICS.maxReferrerKeys);
  add(doc.devices, deviceFromUserAgent(ua), ANALYTICS.maxMapKeys);
  add(doc.countries, countryFromRequest(request), ANALYTICS.maxMapKeys);
  doc.hours[tehranHour(now)] += 1;

  const bits = base64ToBytes(doc.visitorsBits);
  orBits(bits, await visitorBits(env, request));
  doc.visitorsBits = bytesToBase64(bits);

  const iso = new Date(now).toISOString();
  if (!doc.firstAt) doc.firstAt = iso;
  doc.lastAt = iso;

  try {
    await ns.put(key, JSON.stringify(doc), { expirationTtl: ANALYTICS.retentionDays * 24 * 60 * 60 });
  } catch {
    // Quota exhaustion or same-key contention must never surface as a 500 to
    // the public beacon; the frontend already ignores failures.
    return { recorded: false, reason: 'kv_write_failed' };
  }
  return { recorded: true, page, date };
}

/** Build the dashboard payload: today/week/month/90-day totals + breakdowns. */
export async function buildAnalyticsStats(env, { now = Date.now() } = {}) {
  const retention = ANALYTICS.retentionDays;
  const keys = dateRangeKeys(now, retention);
  // One transient KV read failure must not take the whole dashboard down:
  // treat that day as missing and report the partial result to the console.
  const loaded = await Promise.all(keys.map(async (date) => {
    try {
      return { raw: await readJson(env, KV_KEYS.analyticsDay(date)), failed: false };
    } catch {
      return { raw: null, failed: true };
    }
  }));
  const failedDays = loaded.filter((r) => r.failed).length;
  const rawDocs = loaded.map((r) => r.raw);
  const docs = rawDocs.map((raw, i) => normalizeDayDoc(raw, keys[i]));
  const byDate = new Map(keys.map((date, i) => [date, docs[i]]));

  const slice = (n) => keys.slice(-n).map((d) => byDate.get(d));
  const summarize = (list) => {
    const agg = aggregate(list);
    return { views: agg.views, uniqueVisitors: agg.uniqueVisitors };
  };

  const todayKey = tehranDateKey(now);
  const todayDocs = [byDate.get(todayKey) || normalizeDayDoc(null, todayKey)];
  const last7 = slice(7);
  const last30 = slice(30);
  const agg30 = aggregate(last30);
  const aggAll = aggregate(docs);
  const writeCap = dailyWriteCap(env);

  return {
    generatedAt: new Date(now).toISOString(),
    timezone: TZ,
    retentionDays: retention,
    partial: failedDays > 0,
    failedDays,
    limits: { dailyWriteCap: writeCap },
    privacy: {
      rawIpStored: false,
      rawUserAgentStored: false,
      cookiesUsedForAnalytics: false,
      uniqueMethod: 'approximate_bitset',
    },
    today: {
      date: todayKey,
      ...summarize(todayDocs),
      writeCap,
      capped: todayDocs[0].views >= writeCap,
    },
    last7: summarize(last7),
    last30: summarize(last30),
    allTime: { days: retention, views: aggAll.views, uniqueVisitors: aggAll.uniqueVisitors, activeDays: aggAll.activeDays },
    daily: last30.map((doc) => {
      const one = aggregate([doc]);
      return { date: doc.date, views: doc.views, uniqueVisitors: one.uniqueVisitors };
    }),
    pages: sortedEntries(agg30.pages, { keyName: 'path', limit: 10 }),
    resorts: sortedEntries(agg30.resorts, { keyName: 'slug', limit: 10 }),
    referrers: sortedEntries(agg30.referrers, { keyName: 'host', limit: 10 }),
    devices: sortedEntries(agg30.devices, { keyName: 'type', limit: 5 }),
    countries: sortedEntries(agg30.countries, { keyName: 'code', limit: 10 }),
    hours: agg30.hours,
  };
}
