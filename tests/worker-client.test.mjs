/**
 * Frontend ↔ Worker client tests (pure Node, no network):
 *  - one request per resort for all its stations
 *  - station/road series mapped back to the right entry and cached locally
 *  - in-flight deduplication
 *  - graceful failure: no fabricated data, cached data served as stale
 *  - single API_BASE_URL configuration and service-worker bypass
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';

import { getForecasts, getRoadForecasts, key } from '../js/api.js';
import { cacheClear } from '../js/cache.js';
import { API_BASE_URL } from '../js/api-config.js';

class MemStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
}

globalThis.localStorage = new MemStorage();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const realFetch = globalThis.fetch;
const realDateNow = Date.now;

const UPDATED_AT = new Date().toISOString();
const UPDATED_MS = Date.parse(UPDATED_AT);

const STATIONS = [
  {
    id: 'dizin-summit',
    coordinates: { lat: 36.0489, lon: 50.9512 },
    series: {
      latitude: 36.0489, longitude: 50.9512, elevation: 3550,
      hourly: { time: ['2026-12-19T08:00'], temperature_2m: [-7], snowfall: [0.2] },
      daily: { time: ['2026-12-19'], snowfall_sum: [1.2] },
    },
  },
  {
    id: 'dizin-mid',
    coordinates: { lat: 36.0412, lon: 50.9433 },
    series: {
      latitude: 36.0412, longitude: 50.9433, elevation: 3200,
      hourly: { time: ['2026-12-19T08:00'], temperature_2m: [-5], snowfall: [0.1] },
      daily: { time: ['2026-12-19'], snowfall_sum: [0.8] },
    },
  },
];

const ROAD_SERIES = {
  latitude: 36.01, longitude: 50.92, elevation: 2700,
  hourly: { time: ['2026-12-19T08:00'], temperature_2m: [-3], snowfall: [0.0] },
  daily: { time: ['2026-12-19'], snowfall_sum: [0.0] },
};

const BACKEND_PAYLOAD = {
  ok: true,
  data: {
    resort: { slug: 'dizin', nameFa: 'دیزین' },
    weather: {
      source: 'open-meteo',
      updatedAt: UPDATED_AT,
      isStale: false,
      stations: STATIONS,
      road: { id: 'dizin-road', coordinates: { lat: 36.01, lon: 50.92 }, series: ROAD_SERIES },
    },
    snowForecast: { status: 'credentials_required', elevations: { bottom: null, middle: null, top: null } },
  },
};

const STATION_POINTS = STATIONS.map((st) => ({
  resort: 'dizin',
  stationId: st.id,
  lat: st.coordinates.lat,
  lon: st.coordinates.lon,
}));

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe('frontend Worker client', () => {
  beforeEach(() => {
    cacheClear();
    globalThis.fetch = realFetch;
    globalThis.Date.now = realDateNow;
  });

  it('uses the single API_BASE_URL config and never hardcodes the Worker URL elsewhere', () => {
    assert.equal(API_BASE_URL, 'https://snowf-api.snowf-kamand4.workers.dev');
    const config = readFileSync(join(ROOT, 'js/api-config.js'), 'utf8');
    assert.equal((config.match(/https?:\/\//g) || []).length, 1, 'API_BASE_URL must be the only backend URL');
    for (const name of readdirSync(join(ROOT, 'js')).filter((f) => f.endsWith('.js') && f !== 'api-config.js')) {
      const src = readFileSync(join(ROOT, 'js', name), 'utf8');
      assert.ok(!/snowf-api\.[a-z0-9-]+\.workers\.dev/.test(src), `${name} must not hardcode the Worker URL`);
    }
    const sw = readFileSync(join(ROOT, 'service-worker.js'), 'utf8');
    assert.ok(sw.includes("./js/api-config.js"), 'service worker must precache api-config.js');
    assert.ok(sw.includes("url.hostname.endsWith('.workers.dev')"), 'service worker must never intercept the Worker API');
  });

  it('fetches all stations of a resort in one backend call and maps each station series', async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return jsonResponse(BACKEND_PAYLOAD);
    };

    const chunks = [];
    const res = await getForecasts(STATION_POINTS, {
      force: true,
      onChunk: (idxs, entries) => chunks.push({ idxs, entries }),
    });

    assert.equal(calls.length, 1, 'one request must cover every station of the resort');
    assert.equal(calls[0], `${API_BASE_URL}/api/forecast/dizin`);
    assert.equal(res.length, 2);
    assert.equal(res[0].error, undefined);
    assert.deepEqual(res[0].data, STATIONS[0].series);
    assert.deepEqual(res[1].data, STATIONS[1].series);
    assert.equal(res[0].updatedAt, UPDATED_MS);
    assert.equal(res[0].stale, false);
    assert.equal(res[0].fromCache, false);
    assert.deepEqual(res[1].grid, { lat: 36.0412, lon: 50.9433, elevation: 3200 });
    assert.equal(chunks.length, 1);
    assert.deepEqual(chunks[0].idxs, [0, 1]);
    assert.equal(chunks[0].entries.length, 2);

    // A second call inside the TTL is served from the local cache, not the network.
    const cached = await getForecasts(STATION_POINTS);
    assert.equal(calls.length, 1);
    assert.equal(cached[0].fromCache, true);
    assert.equal(cached[0].stale, false);
    assert.deepEqual(cached[0].data, STATIONS[0].series);
  });

  it('encodes the resort slug in the backend URL', async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return jsonResponse(BACKEND_PAYLOAD);
    };
    await getForecasts([{ resort: 'dizin/test resort', stationId: 'dizin-summit', lat: 36.0489, lon: 50.9512 }], { force: true });
    assert.equal(calls[0], `${API_BASE_URL}/api/forecast/dizin%2Ftest%20resort`);
  });

  it('maps the road series and caches it under the road kind', async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return jsonResponse(BACKEND_PAYLOAD);
    };
    const roadPoints = [{ resort: 'dizin', kind: 'road', stationId: 'dizin-road', lat: 36.01, lon: 50.92 }];
    const res = await getRoadForecasts(roadPoints, { force: true });

    assert.equal(calls.length, 1);
    assert.equal(calls[0], `${API_BASE_URL}/api/forecast/dizin`);
    assert.deepEqual(res[0].data, ROAD_SERIES);
    assert.equal(res[0].stale, false);

    const cached = await getRoadForecasts(roadPoints);
    assert.equal(calls.length, 1, 'road cache must be reused within TTL');
    assert.equal(cached[0].fromCache, true);
    assert.deepEqual(cached[0].data, ROAD_SERIES);
  });

  it('deduplicates concurrent backend requests for the same resort', async () => {
    const calls = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      await gate;
      return jsonResponse(BACKEND_PAYLOAD);
    };

    const a = getForecasts(STATION_POINTS, { force: true });
    const b = getForecasts(STATION_POINTS, { force: true });
    assert.equal(calls.length, 1, 'the second call must join the in-flight request');
    release();
    const [ra, rb] = await Promise.all([a, b]);
    assert.equal(calls.length, 1);
    assert.deepEqual(ra[0].data, STATIONS[0].series);
    assert.deepEqual(rb[0].data, STATIONS[0].series);
  });

  it('returns error entries (never invented values) when the backend fails with no cache', async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return jsonResponse({ ok: false }, 404);
    };
    const chunks = [];
    const res = await getForecasts(STATION_POINTS, {
      force: true,
      onChunk: (idxs, entries) => chunks.push(entries),
    });

    assert.equal(calls.length, 1, 'a 4xx must not be retried');
    assert.deepEqual(res, [{ error: true }, { error: true }]);
    assert.deepEqual(chunks[0], [{ error: true }, { error: true }]);
  });

  it('treats a malformed backend payload as unavailable', async () => {
    globalThis.fetch = async () => jsonResponse({ ok: true, data: { weather: { stations: 'nope' } } });
    const res = await getForecasts(STATION_POINTS, { force: true });
    assert.deepEqual(res, [{ error: true }, { error: true }]);
  });

  it('falls back to the last cached data flagged stale when the backend is down', async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return calls === 1 ? jsonResponse(BACKEND_PAYLOAD) : jsonResponse({ ok: false }, 404);
    };

    // Seed the cache through the normal successful path.
    const first = await getForecasts(STATION_POINTS, { force: true });
    assert.equal(first[0].stale, false);
    assert.equal(calls, 1);

    // A forced refresh fails (404 → no retry delay) and must hand back cached data as stale.
    const chunks = [];
    const fallback = await getForecasts(STATION_POINTS, {
      force: true,
      onChunk: (idxs, entries) => chunks.push(entries),
    });

    assert.equal(calls, 2);
    for (let i = 0; i < STATION_POINTS.length; i++) {
      assert.equal(fallback[i].error, undefined);
      assert.deepEqual(fallback[i].data, STATIONS[i].series);
      assert.equal(fallback[i].stale, true, 'cached fallback must be flagged stale');
      assert.equal(fallback[i].fromCache, true);
      assert.equal(fallback[i].updatedAt, UPDATED_MS);
    }
    assert.equal(chunks.length, 1);
    assert.ok(chunks[0].every((entry) => entry.stale === true && entry.data), 'onChunk must also carry the stale flag');
  });

  it('serves an aged cache entry as stale when the backend fails', async () => {
    const { cacheSet } = await import('../js/cache.js');
    const { CACHE_TTL_MS } = await import('../js/config.js');
    const old = Date.now() - (CACHE_TTL_MS + 60_000);
    const p = STATION_POINTS[0];
    cacheSet(key(p.lat, p.lon, 'wx'), STATIONS[0].series, old);

    globalThis.fetch = async () => jsonResponse({ ok: false }, 404);
    const res = await getForecasts([p], { force: true });
    assert.equal(res[0].error, undefined);
    assert.equal(res[0].stale, true);
    assert.equal(res[0].fromCache, true);
    assert.equal(res[0].updatedAt, old);
    assert.deepEqual(res[0].data, STATIONS[0].series);
  });

  it('keeps the legacy Open-Meteo path for untagged coordinate callers', async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return jsonResponse([{ latitude: 1.5, longitude: 1.5, hourly: { time: ['t'] }, daily: { time: ['d'] } }]);
    };
    const res = await getForecasts([{ lat: 1.5, lon: 1.5 }], { force: true });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].startsWith('https://api.open-meteo.com/v1/forecast?'));
    assert.equal(res[0].data.latitude, 1.5);
    assert.equal(res[0].error, undefined);
  });
});
