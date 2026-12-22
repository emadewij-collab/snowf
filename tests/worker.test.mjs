/**
 * Cloudflare Worker backend tests (pure Node, no network):
 *  - metadata/variable parity with the frontend
 *  - standardized response shape (value/unit/source/updatedAt/isStale)
 *  - KV caching, TTL, last-valid retention on upstream failure, cooldowns
 *  - Snow-Forecast provider: credentials_required by default, adapter-ready
 *    when configured, never leaks secrets
 *  - CORS, rate limiting, routing errors, cron refresh
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';

import workerDefault, { handleRequest, refreshAll } from '../worker/src/index.js';
import { RESORTS, RESORT_ORDER } from '../worker/src/data/resorts.js';
import { OPEN_METEO, CACHE, KV_KEYS, SNOWFORECAST } from '../worker/src/config.js';
import { resetRateLimiter } from '../worker/src/utils/rate-limit.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const PROD_ORIGIN = 'https://emadewij-collab.github.io';

class FakeKV {
  constructor() { this.map = new Map(); }
  async get(key) { return this.map.has(key) ? this.map.get(key) : null; }
  async put(key, value) { this.map.set(key, String(value)); }
  async delete(key) { this.map.delete(key); }
  keys() { return [...this.map.keys()]; }
}

function makeTimes() {
  const times = [];
  for (const day of ['2026-12-16', '2026-12-17']) {
    for (let h = 0; h < 24; h++) times.push(`${day}T${String(h).padStart(2, '0')}:00`);
  }
  return times;
}

function makeOpenMeteoPayload(lat, lon, { omit = [], omitDaily = [] } = {}) {
  const times = makeTimes();
  const hourly = { time: times };
  const hourlyValues = {
    temperature_2m: (i) => 100 + i,
    relative_humidity_2m: () => 60,
    apparent_temperature: (i) => 95 + i,
    precipitation_probability: () => 10,
    precipitation: () => 0.5,
    rain: () => 0.1,
    snowfall: () => 0.2,
    snow_depth: () => 1.2,
    cloud_cover: () => 40,
    visibility: () => 10000,
    wind_speed_10m: () => 12,
    wind_direction_10m: () => 200,
    wind_gusts_10m: () => 25,
    cape: () => 0,
    lifted_index: () => 2,
    freezing_level_height: () => 2800,
    is_day: (i) => (i % 24 >= 6 && i % 24 < 18 ? 1 : 0),
  };
  for (const [k, fn] of Object.entries(hourlyValues)) {
    if (!omit.includes(k)) hourly[k] = times.map((_, i) => fn(i));
  }
  const hourly_units = {
    time: 'iso8601', temperature_2m: '°C', relative_humidity_2m: '%', apparent_temperature: '°C',
    precipitation_probability: '%', precipitation: 'mm', rain: 'mm', snowfall: 'cm', snow_depth: 'm',
    cloud_cover: '%', visibility: 'm', wind_speed_10m: 'km/h', wind_direction_10m: '°',
    wind_gusts_10m: 'km/h', cape: 'J/kg', lifted_index: '°C', freezing_level_height: 'm', is_day: '',
  };
  const daily = {
    time: ['2026-12-16', '2026-12-17'],
    weather_code: [3, 71],
    temperature_2m_max: [105, 106],
    temperature_2m_min: [95, 96],
    apparent_temperature_max: [100, 101],
    apparent_temperature_min: [90, 91],
    precipitation_sum: [1.2, 2.3],
    rain_sum: [0.1, 0.2],
    snowfall_sum: [0.8, 1.5],
    precipitation_hours: [3, 4],
    precipitation_probability_max: [20, 30],
    wind_speed_10m_max: [14, 15],
    wind_gusts_10m_max: [28, 30],
    wind_direction_10m_dominant: [180, 190],
    sunrise: ['2026-12-16T07:05', '2026-12-17T07:06'],
    sunset: ['2026-12-16T16:55', '2026-12-17T16:56'],
    uv_index_max: [3, 2],
  };
  for (const k of omitDaily) delete daily[k];
  const daily_units = {
    time: 'iso8601', weather_code: 'wmo code', temperature_2m_max: '°C', temperature_2m_min: '°C',
    apparent_temperature_max: '°C', apparent_temperature_min: '°C', precipitation_sum: 'mm',
    rain_sum: 'mm', snowfall_sum: 'cm', precipitation_hours: 'h', precipitation_probability_max: '%',
    wind_speed_10m_max: 'km/h', wind_gusts_10m_max: 'km/h', wind_direction_10m_dominant: '°',
    sunrise: 'iso8601', sunset: 'iso8601', uv_index_max: '',
  };
  return {
    latitude: Number(lat),
    longitude: Number(lon),
    generationtime_ms: 0.1,
    utc_offset_seconds: 12600,
    timezone: 'Asia/Tehran',
    timezone_abbreviation: '+0330',
    elevation: 3000,
    hourly_units,
    hourly,
    daily_units,
    daily,
  };
}

const SNOW_PAYLOAD = {
  elevations: {
    bottom: { days: [{ date: '2026-12-16', snowCm: 12, rainMm: 1 }, { date: '2026-12-17', snowCm: 4, rainMm: 0 }] },
    middle: { days: [{ date: '2026-12-16', snowCm: 18, rainMm: 0 }] },
    top: { days: [{ date: '2026-12-16', snowCm: 24, rainMm: 0 }] },
  },
};

function createFakeFetch() {
  const state = {
    calls: [],
    failOpenMeteo: false,
    failSnow: false,
    snowPayload: SNOW_PAYLOAD,
    omitHourly: [],
    omitDaily: [],
  };
  const fetchImpl = async (url, opts = {}) => {
    const text = String(url);
    state.calls.push({ url: text, headers: opts.headers || {} });
    const u = new URL(text);
    if (u.hostname.endsWith('snow-forecast.com')) {
      if (state.failSnow) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => state.snowPayload };
    }
    if (state.failOpenMeteo) throw new TypeError('fetch failed');
    const lats = (u.searchParams.get('latitude') || '').split(',').map(Number);
    const lons = (u.searchParams.get('longitude') || '').split(',').map(Number);
    const payloads = lats.map((lat, i) => makeOpenMeteoPayload(lat, lons[i], {
      omit: state.omitHourly, omitDaily: state.omitDaily,
    }));
    return { ok: true, status: 200, json: async () => (payloads.length === 1 ? payloads[0] : payloads) };
  };
  return { fetchImpl, state };
}

function makeEnv(extra = {}) {
  return {
    SNOWF_CACHE: new FakeKV(),
    ALLOWED_ORIGINS: PROD_ORIGIN,
    RATE_LIMIT_PER_MIN: '100000',
    OPEN_METEO_RETRIES: '0',
    ...extra,
  };
}

function req(path, { method = 'GET', origin = PROD_ORIGIN, headers = {} } = {}) {
  const h = new Headers(headers);
  if (origin) h.set('Origin', origin);
  return new Request(`https://snowf-api.example${path}`, { method, headers: h });
}

const T0 = Date.parse('2026-12-16T10:30:00Z'); // 14:00 Asia/Tehran

async function callJson(env, path, { fetchImpl, now = T0, ...reqOpts } = {}) {
  const res = await handleRequest(req(path, reqOpts), env, {}, { now, fetchImpl });
  const body = await res.json();
  return { res, body };
}

beforeEach(() => {
  resetRateLimiter();
});

describe('worker metadata parity with the frontend', () => {
  it('keeps resort coordinates, elevations and stations identical to data/resorts.json', () => {
    const json = JSON.parse(read('data/resorts.json')).resorts;
    assert.deepEqual(RESORT_ORDER, ['tochal', 'dizin', 'darbandsar', 'shemshak']);
    for (const [slug, ref] of Object.entries(json)) {
      const w = RESORTS[slug];
      assert.ok(w, `worker missing resort ${slug}`);
      assert.deepEqual(w.coordinates, ref.coordinates);
      assert.deepEqual(w.elevations, ref.elevations);
      assert.equal(w.nameFa, ref.nameFa);
      assert.equal(w.nameEn, ref.nameEn);
      assert.equal(w.locations.length, ref.locations.length);
      ref.locations.forEach((loc, i) => {
        const wl = w.locations[i];
        for (const field of ['id', 'zone', 'alt', 'demAlt', 'lat', 'lon']) {
          assert.equal(wl[field], loc[field], `${slug}/${loc.id}.${field} drifted`);
        }
      });
      assert.equal(w.road.lat, ref.road.lat);
      assert.equal(w.road.lon, ref.road.lon);
      assert.equal(w.road.demAlt, ref.road.demAlt);
    }
  });

  it('requests exactly the same Open-Meteo variables as the frontend client', () => {
    const api = read('js/api.js');
    const extract = (name) => {
      const m = api.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
      assert.ok(m, `cannot find ${name} in js/api.js`);
      return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    };
    assert.deepEqual(OPEN_METEO.hourlyVars, extract('HOURLY_VARS'));
    assert.deepEqual(OPEN_METEO.dailyVars, extract('DAILY_VARS'));
    assert.deepEqual(OPEN_METEO.roadHourlyVars, extract('ROAD_HOURLY_VARS'));
    assert.equal(OPEN_METEO.model, 'best_match');
    assert.equal(OPEN_METEO.timezone, 'Asia/Tehran');
    assert.equal(OPEN_METEO.forecastDays, 16);
    assert.equal(OPEN_METEO.roadDays, 2);
  });
});

describe('GET /api/forecast/:slug', () => {
  it('returns standardized values, preserves raw series, and keeps Snow-Forecast independent', async () => {
    const env = makeEnv();
    const { fetchImpl, state } = createFakeFetch();
    const { res, body } = await callJson(env, '/api/forecast/dizin', { fetchImpl });

    assert.equal(res.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.data.resort.slug, 'dizin');
    const weather = body.data.weather;
    assert.equal(weather.source, 'open-meteo');
    assert.equal(weather.isStale, false);
    assert.equal(weather.updatedAt, new Date(T0).toISOString());
    assert.equal(weather.stations.length, 3);
    assert.deepEqual(weather.stations.map((s) => s.id), ['dizin-summit', 'dizin-mid', 'dizin-low']);

    const summit = weather.stations[0];
    const expected = {
      value: 114, unit: '°C', source: 'open-meteo', updatedAt: new Date(T0).toISOString(), isStale: false,
    };
    assert.deepEqual(summit.current.temperature, expected);
    assert.equal(summit.current.time.value, '2026-12-16T14:00');
    assert.equal(summit.current.snowfall.unit, 'cm');
    assert.equal(summit.current.snowDepth.unit, 'm');
    assert.equal(summit.daily.length, 2);
    assert.deepEqual(summit.daily[0].snowfallSum, { value: 0.8, unit: 'cm', source: 'open-meteo', updatedAt: weather.updatedAt, isStale: false });
    assert.equal(summit.daily[0].date.value, '2026-12-16');
    // Raw Open-Meteo series must be unchanged for the frontend scoring engine.
    assert.equal(summit.series.hourly.temperature_2m[14], 114);
    assert.equal(summit.series.timezone, 'Asia/Tehran');
    assert.equal(summit.series.daily.temperature_2m_max[0], 105);

    assert.equal(weather.road.id, 'dizin-road');
    assert.ok(weather.road.series.hourly.time.length > 0);

    // Free Snow-Forecast: credentials_required, explicit null elevations, no scraping.
    const sf = body.data.snowForecast;
    assert.equal(sf.configured, false);
    assert.equal(sf.available, false);
    assert.equal(sf.status, 'credentials_required');
    assert.deepEqual(sf.elevations, { bottom: null, middle: null, top: null });
    assert.equal(sf.widget.url, 'https://www.snow-forecast.com/resorts/Dizin/forecasts/widget/mid/m');
    assert.ok(sf.widget.attributionUrl.includes('utm_source=embeddable'));
    assert.equal(sf.updatedAt, null);

    // Only Open-Meteo was called (chunk of 2 + single + road = 3); never Snow-Forecast.
    assert.equal(state.calls.length, 3);
    assert.ok(state.calls.every((c) => c.url.includes('api.open-meteo.com')));
    assert.ok(state.calls.every((c) => c.url.includes('models=best_match')));
  });

  it('returns null (never invented values) for missing provider fields', async () => {
    const env = makeEnv();
    const { fetchImpl, state } = createFakeFetch();
    state.omitHourly = ['visibility'];
    state.omitDaily = ['snowfall_sum'];
    const { body } = await callJson(env, '/api/forecast/tochal', { fetchImpl });
    const st = body.data.weather.stations[0];
    assert.equal(st.current.visibility.value, null);
    assert.equal(st.current.visibility.unit, 'm');
    assert.equal(st.current.visibility.source, 'open-meteo');
    assert.equal(st.daily[0].snowfallSum.value, null);
    assert.equal(st.daily[0].snowfallSum.unit, 'cm');
  });

  it('reuses KV cache within TTL and serves last valid stale data when upstream fails', async () => {
    const env = makeEnv();
    const { fetchImpl, state } = createFakeFetch();
    const first = await callJson(env, '/api/forecast/dizin', { fetchImpl, now: T0 });
    assert.equal(first.res.status, 200);
    assert.equal(state.calls.length, 3);

    // Within TTL: zero upstream calls, same updatedAt.
    const cached = await callJson(env, '/api/forecast/dizin', { fetchImpl, now: T0 + 5 * 60 * 1000 });
    assert.equal(cached.res.status, 200);
    assert.equal(state.calls.length, 3);
    assert.equal(cached.body.data.weather.updatedAt, first.body.data.weather.updatedAt);

    // Past TTL with upstream outage: last valid data is kept and flagged stale.
    state.failOpenMeteo = true;
    const stale = await callJson(env, '/api/forecast/dizin', { fetchImpl, now: T0 + 31 * 60 * 1000 });
    assert.equal(stale.res.status, 200);
    assert.equal(stale.body.ok, true);
    assert.equal(stale.body.data.weather.isStale, true);
    assert.equal(stale.body.data.weather.updatedAt, first.body.data.weather.updatedAt);
    assert.equal(stale.body.data.weather.stations[0].current.temperature.value, 114);
    assert.equal(stale.body.data.weather.stations[0].current.temperature.isStale, true);
    assert.equal(stale.body.data.weather.stations[0].current.temperature.updatedAt, first.body.data.weather.updatedAt);
    const callsAfterFailure = state.calls.length;
    assert.ok(callsAfterFailure > 3);

    // Cooldown: a request right after the failure does not hammer Open-Meteo again.
    const duringCooldown = await callJson(env, '/api/forecast/dizin', { fetchImpl, now: T0 + 31 * 60 * 1000 + 5000 });
    assert.equal(duringCooldown.res.status, 200);
    assert.equal(duringCooldown.body.data.weather.isStale, true);
    assert.equal(state.calls.length, callsAfterFailure);

    // Source overview reports degradation with the old success timestamp retained.
    const sources = await callJson(env, '/api/sources', { fetchImpl, now: T0 + 31 * 60 * 1000 + 5000 });
    const om = sources.body.data.sources.find((s) => s.id === 'open-meteo');
    assert.equal(om.status, 'degraded');
    assert.equal(om.available, true);
    assert.equal(om.isStale, true);
    assert.ok(om.lastError);
    assert.ok(om.lastSuccessAt);
    assert.equal(om.resorts.find((r) => r.slug === 'dizin').status, 'stale');
    const health = await callJson(env, '/api/health', { fetchImpl, now: T0 + 31 * 60 * 1000 + 5000 });
    assert.equal(health.body.data.status, 'degraded');
    assert.equal(health.body.data.kv.bound, true);
  });

  it('returns a clean 503 when the upstream is down and KV has no valid snapshot', async () => {
    const env = makeEnv();
    const { fetchImpl, state } = createFakeFetch();
    state.failOpenMeteo = true;
    const { res, body } = await callJson(env, '/api/forecast/shemshak', { fetchImpl });
    assert.equal(res.status, 503);
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'upstream_unavailable');
    assert.equal(JSON.stringify(body).includes('fetch failed'), false, 'internal error details must not leak');
    assert.equal(Boolean(env.SNOWF_CACHE.map.get(KV_KEYS.weather('shemshak'))), false, 'no fake snapshot is stored');

    const sources = await callJson(env, '/api/sources', { fetchImpl });
    const om = sources.body.data.sources.find((s) => s.id === 'open-meteo');
    assert.equal(om.available, false);
    assert.equal(om.status, 'error');
    assert.ok(om.lastError);
  });

  it('returns 404 for unknown resorts and supports case-insensitive slugs', async () => {
    const env = makeEnv();
    const { fetchImpl } = createFakeFetch();
    const nope = await callJson(env, '/api/forecast/unknown', { fetchImpl });
    assert.equal(nope.res.status, 404);
    assert.equal(nope.body.error.code, 'resort_not_found');
    const upper = await callJson(env, '/api/forecast/DIZIN', { fetchImpl });
    assert.equal(upper.res.status, 200);
    assert.equal(upper.body.data.resort.slug, 'dizin');
  });
});

describe('Snow-Forecast provider (architecture ready, no unauthorized access)', () => {
  const snowEnv = () => makeEnv({
    SNOWFORECAST_API_KEY: 'test-secret-key-123',
    SNOWFORECAST_FEED_URL_TEMPLATE: 'https://www.snow-forecast.com/feeds/{slug}.json',
  });

  it('normalizes an authorized feed into standardized elevations and caches it for 4 hours', async () => {
    const env = snowEnv();
    const { fetchImpl, state } = createFakeFetch();
    const { res, body } = await callJson(env, '/api/forecast/dizin', { fetchImpl, now: T0 });
    assert.equal(res.status, 200);
    const sf = body.data.snowForecast;
    assert.equal(sf.configured, true);
    assert.equal(sf.available, true);
    assert.equal(sf.status, 'ok');
    assert.equal(sf.updatedAt, new Date(T0).toISOString());
    assert.equal(sf.isStale, false);
    assert.equal(sf.elevations.bottom.days.length, 2);
    assert.deepEqual(sf.elevations.bottom.days[0].snow, {
      value: 12, unit: 'cm', source: 'snow-forecast', updatedAt: new Date(T0).toISOString(), isStale: false,
    });
    assert.deepEqual(sf.elevations.middle.days[0].rain, {
      value: 0, unit: 'mm', source: 'snow-forecast', updatedAt: new Date(T0).toISOString(), isStale: false,
    });
    // Missing elevation stays null, not fabricated.
    const partial = JSON.parse(JSON.stringify(SNOW_PAYLOAD));
    delete partial.elevations.top;
    state.snowPayload = partial;
    const env2 = snowEnv();
    const second = await callJson(env2, '/api/forecast/dizin', { fetchImpl, now: T0 });
    assert.deepEqual(second.body.data.snowForecast.elevations.top, null);

    // Secret is sent to the snow-forecast feed over HTTPS only.
    const snowCall = state.calls.find((c) => c.url.includes('snow-forecast.com'));
    assert.ok(snowCall);
    assert.equal(snowCall.url, 'https://www.snow-forecast.com/feeds/Dizin.json');
    assert.equal(snowCall.headers.Authorization, 'Bearer test-secret-key-123');
    // Secret never appears in API responses or KV status records.
    assert.equal(JSON.stringify(body).includes('test-secret-key-123'), false);
    for (const key of env.SNOWF_CACHE.keys()) {
      if (key.startsWith('source:status')) {
        assert.equal(String(env.SNOWF_CACHE.map.get(key)).includes('test-secret-key-123'), false);
      }
    }

    // Cached within 4h: no additional snow-fetch calls.
    const snowCallsBefore = state.calls.filter((c) => c.url.includes('snow-forecast.com')).length;
    const cached = await callJson(env, '/api/forecast/dizin', { fetchImpl, now: T0 + 60 * 60 * 1000 });
    assert.equal(cached.body.data.snowForecast.isStale, false);
    assert.equal(state.calls.filter((c) => c.url.includes('snow-forecast.com')).length, snowCallsBefore);

    // Past 4h with Snow-Forecast down: keep last valid stale forecast, flag it.
    state.failSnow = true;
    const stale = await callJson(env, '/api/forecast/dizin', { fetchImpl, now: T0 + CACHE.snowForecast.ttlMs + 60 * 1000 });
    assert.equal(stale.res.status, 200);
    const sfStale = stale.body.data.snowForecast;
    assert.equal(sfStale.available, true);
    assert.equal(sfStale.isStale, true);
    assert.equal(sfStale.status, 'degraded');
    assert.equal(sfStale.updatedAt, new Date(T0).toISOString());
    assert.equal(sfStale.elevations.bottom.days[0].snow.isStale, true);
    assert.equal(sfStale.elevations.bottom.days[0].snow.value, 12);
    // Open-Meteo data remains untouched and not merged with Snow-Forecast.
    assert.equal(stale.body.data.weather.stations[0].current.temperature.source, 'open-meteo');

    const sources = await callJson(env, '/api/sources', { fetchImpl, now: T0 + CACHE.snowForecast.ttlMs + 60 * 1000 });
    const sfSource = sources.body.data.sources.find((s) => s.id === 'snow-forecast');
    assert.equal(sfSource.configured, true);
    assert.ok(sfSource.lastError);
    assert.equal(sfSource.available, true);
  });

  it('refuses to send credentials to a non-snow-forecast host', async () => {
    const env = makeEnv({
      SNOWFORECAST_API_KEY: 'test-secret-key-123',
      SNOWFORECAST_FEED_URL_TEMPLATE: 'https://evil.example/{slug}.json',
    });
    const { fetchImpl, state } = createFakeFetch();
    const { res, body } = await callJson(env, '/api/forecast/dizin', { fetchImpl });
    assert.equal(res.status, 200);
    assert.equal(body.data.snowForecast.available, false);
    assert.equal(body.data.snowForecast.status, 'error');
    assert.ok(body.data.snowForecast.error.includes('snowforecast_config_invalid'));
    assert.equal(state.calls.some((c) => c.url.includes('evil.example')), false);
    assert.equal(JSON.stringify(body).includes('test-secret-key-123'), false);
  });

  it('keeps free widget metadata for every verified resort slug', () => {
    assert.deepEqual(SNOWFORECAST.slugs, {
      tochal: 'Tochal', dizin: 'Dizin', darbandsar: 'Darbandsar', shemshak: 'Shemshak',
    });
  });
});

describe('cron refresh + other endpoints', () => {
  it('refreshAll populates all four resorts, skips fresh cache, and reports Snow-Forecast status', async () => {
    const env = makeEnv();
    const { fetchImpl, state } = createFakeFetch();
    const results = await refreshAll(env, { now: T0, fetchImpl, trigger: 'cron' });
    for (const slug of RESORT_ORDER) {
      assert.equal(results.openMeteo[slug], 'ok');
      assert.equal(results.snowForecast[slug], 'credentials_required');
    }
    assert.equal(state.calls.length, 12); // 4 resorts × (2 station chunks + 1 road)
    const weatherKeys = env.SNOWF_CACHE.keys().filter((k) => k.startsWith('weather:resort:'));
    assert.equal(weatherKeys.length, 4);

    // A subsequent cron run within TTL issues zero upstream requests.
    await refreshAll(env, { now: T0 + 10 * 60 * 1000, fetchImpl, trigger: 'cron' });
    assert.equal(state.calls.length, 12);

    // A forecast request served from KV also issues zero upstream requests.
    const forecast = await callJson(env, '/api/forecast/dizin', { fetchImpl, now: T0 + 10 * 60 * 1000 });
    assert.equal(forecast.res.status, 200);
    assert.equal(forecast.body.data.weather.isStale, false);
    assert.equal(state.calls.length, 12);

    // After TTL a cron refresh fetches again.
    await refreshAll(env, { now: T0 + CACHE.openMeteo.ttlMs + 60 * 1000, fetchImpl, trigger: 'cron' });
    assert.equal(state.calls.length, 24);

    const resorts = await callJson(env, '/api/resorts', { fetchImpl, now: T0 + CACHE.openMeteo.ttlMs + 60 * 1000 });
    assert.equal(resorts.res.status, 200);
    assert.equal(resorts.body.data.count, 4);
    assert.equal(resorts.body.data.resorts.length, 4);
    const dizin = resorts.body.data.resorts.find((r) => r.slug === 'dizin');
    assert.equal(dizin.weather.available, true);
    assert.equal(dizin.coordinates.lat, 36.054);

    const detail = await callJson(env, '/api/resort/dizin', { fetchImpl });
    assert.equal(detail.res.status, 200);
    assert.equal(detail.body.data.resort.slug, 'dizin');
    assert.equal(detail.body.data.resort.locations.length, 3);
    assert.equal(detail.body.data.snowForecast.status, 'credentials_required');
    assert.equal(detail.body.data.snowForecast.widget.url, 'https://www.snow-forecast.com/resorts/Dizin/forecasts/widget/mid/m');

    const missing = await callJson(env, '/api/resort/nope', { fetchImpl });
    assert.equal(missing.res.status, 404);
  });

  it('the scheduled handler runs refresh through ctx.waitUntil', async () => {
    const env = makeEnv();
    const { fetchImpl } = createFakeFetch();
    // scheduled uses global fetch; stub it briefly for this isolated call.
    const realFetch = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try {
      let waited = null;
      await workerDefault.scheduled({}, env, { waitUntil: (p) => { waited = p; } });
      assert.ok(waited && typeof waited.then === 'function');
      await waited;
      assert.equal(env.SNOWF_CACHE.keys().filter((k) => k.startsWith('weather:resort:')).length, 4);
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal(typeof workerDefault.fetch, 'function');
  });
});

describe('security: CORS, rate limiting, errors, headers', () => {
  it('allows CORS only for the configured frontend origin', async () => {
    const env = makeEnv();
    const good = await callJson(env, '/api/health', { origin: PROD_ORIGIN });
    assert.equal(good.res.headers.get('Access-Control-Allow-Origin'), PROD_ORIGIN);
    assert.equal(good.res.headers.get('Vary'), 'Origin');
    assert.equal(good.res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(good.res.headers.get('Referrer-Policy'), 'no-referrer');
    assert.match(good.res.headers.get('Strict-Transport-Security'), /max-age=/);

    const bad = await callJson(env, '/api/health', { origin: 'https://evil.example' });
    assert.equal(bad.res.headers.get('Access-Control-Allow-Origin'), null);

    const noOrigin = await callJson(env, '/api/health', { origin: null });
    assert.equal(noOrigin.res.headers.get('Access-Control-Allow-Origin'), null);

    const preflightGood = await handleRequest(req('/api/forecast/dizin', { method: 'OPTIONS', origin: PROD_ORIGIN }), env, {});
    assert.equal(preflightGood.status, 204);
    assert.equal(preflightGood.headers.get('Access-Control-Allow-Origin'), PROD_ORIGIN);
    assert.equal(preflightGood.headers.get('Access-Control-Allow-Methods'), 'GET, POST, OPTIONS');

    const preflightBad = await handleRequest(req('/api/forecast/dizin', { method: 'OPTIONS', origin: 'https://evil.example' }), env, {});
    assert.equal(preflightBad.status, 403);
    assert.equal(preflightBad.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(preflightBad.headers.get('Vary'), 'Origin');
  });

  it('rate-limits excessive requests with 429 and Retry-After', async () => {
    const env = makeEnv({ RATE_LIMIT_PER_MIN: '2' });
    const { fetchImpl } = createFakeFetch();
    const r1 = await callJson(env, '/api/health', { fetchImpl, headers: { 'CF-Connecting-IP': '1.2.3.4' } });
    const r2 = await callJson(env, '/api/health', { fetchImpl, headers: { 'CF-Connecting-IP': '1.2.3.4' } });
    const r3 = await callJson(env, '/api/health', { fetchImpl, headers: { 'CF-Connecting-IP': '1.2.3.4' } });
    assert.equal(r1.res.status, 200);
    assert.equal(r2.res.status, 200);
    assert.equal(r3.res.status, 429);
    assert.equal(r3.body.ok, false);
    assert.equal(r3.body.error.code, 'rate_limited');
    assert.ok(Number(r3.res.headers.get('Retry-After')) >= 1);
    assert.equal(r3.res.headers.get('X-RateLimit-Limit'), '2');
    assert.equal(r3.res.headers.get('X-RateLimit-Remaining'), '0');
    // A different client is unaffected.
    const other = await callJson(env, '/api/health', { fetchImpl, headers: { 'CF-Connecting-IP': '5.6.7.8' } });
    assert.equal(other.res.status, 200);
  });

  it('returns standard error envelopes and rejects unsupported methods/paths', async () => {
    const env = makeEnv();
    const notFound = await callJson(env, '/api/does-not-exist');
    assert.equal(notFound.res.status, 404);
    assert.equal(notFound.body.ok, false);
    assert.equal(notFound.body.error.code, 'not_found');

    const post = await handleRequest(req('/api/health', { method: 'POST' }), env, {});
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('Allow'), 'GET, OPTIONS');
    const postBody = await post.json();
    assert.equal(postBody.ok, false);
    assert.equal(postBody.error.code, 'method_not_allowed');

    const getTrack = await callJson(env, '/api/track');
    assert.equal(getTrack.res.status, 405);
    assert.equal(getTrack.res.headers.get('Allow'), 'POST, OPTIONS');
    const putTrack = await handleRequest(req('/api/track', { method: 'PUT' }), env, {});
    assert.equal(putTrack.status, 405);
    assert.equal(putTrack.headers.get('Allow'), 'POST, OPTIONS');

    const health = await callJson(env, '/api/health');
    assert.equal(health.res.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.data.worker, 'snowf-api');
    assert.equal(health.body.data.kv.bound, true);
    const om = health.body.data.sources.find((s) => s.id === 'open-meteo');
    const sf = health.body.data.sources.find((s) => s.id === 'snow-forecast');
    assert.equal(om.available, false);
    assert.equal(om.status, 'unknown');
    assert.equal(sf.status, 'credentials_required');
    assert.equal(sf.configured, false);
  });

  it('reports unhealthy when KV is not bound', async () => {
    const env = { ALLOWED_ORIGINS: PROD_ORIGIN, RATE_LIMIT_PER_MIN: '100' };
    const res = await handleRequest(req('/api/health'), env, {}, { now: T0 });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.data.status, 'unhealthy');
    assert.equal(body.data.kv.bound, false);
  });
});
