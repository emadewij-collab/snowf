/**
 * Redesign tests: decision/status presentation, standardized resort data,
 * processing-layer bundle assembly, router, views, and the new UI/PWA shell.
 *
 * These tests are additive: the legacy ux/consistency/api/scoring tests remain
 * untouched and keep guarding backwards compatibility.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';

import {
  STATUS_DEFS, STATUS_ORDER, statusFor, presentResortDay, freshnessFromStations,
  buildHomeModel, buildResortDetailModel, buildCompareModel, buildForecastModel,
  sortComparisonRows, describeWeather, describeWind,
} from '../js/decision.js';
import { decide } from '../js/recommendation.js';
import { analyzeResortBundle, buildOpportunity } from '../js/resort-analysis.js';
import { analyzeLocationDay, analyzeResortDay } from '../js/analysis.js';
import { standardizeResort, fallbackResorts, resortIds } from '../js/resorts.js';
import { parseRoute, routeToHash, navSectionFor } from '../js/router.js';
import { SNOWFORECAST } from '../js/config.js';
import { fmtFull, formatClock } from '../js/ui.js';
import * as V from '../js/views.js';
import { makePayload } from './helpers.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const readJson = (p) => JSON.parse(read(p));

// ------------------------------------------------------------------ fixtures
function fakeLocation(over = {}) {
  return {
    zone: 'summit', nameFa: 'قله', shortFa: 'قله', alt: 3600,
    failed: false, temp: -6, tempMin: -8, tempMax: -4, feelsLike: -9,
    wind: 12, gust: 20, visKm: 10, cloud: 30, humidity: 50,
    fresh24hCm: 4, depthCm: 40, depthKnown: true,
    ski: { score: 80, factors: [] },
    safety: { score: 90, factors: [], hardStops: [], flags: [], capApplied: false },
    snow: { score: 60, label: 'تازه', category: 'fresh', factors: [] },
    risk: { band: 'low', label: 'کم', icon: '🟢', drivers: [] },
    refreeze: { likely: false }, rainOnSnow: { active: false }, freezingRain: { likely: false },
    _hours: [],
    ...over,
  };
}

function fakeBundle(over = {}) {
  const {
    ski = 80, safety = 90, riskBand = 'low', failed = false,
    date = '2026-12-16', day = 0, stale = false, snowOpp = null,
    ...rest
  } = over;
  if (failed) {
    return {
      resort: { resortId: 'dizin', nameFa: 'دیزین', failed: true, dayIndex: day },
      locs: [], day, ...rest,
    };
  }
  const loc = fakeLocation({
    ski: { score: ski, factors: [] },
    safety: { score: safety, factors: [], hardStops: [], flags: [], capApplied: false },
    risk: { band: riskBand, label: 'کم', icon: '🟢', drivers: [] },
  });
  const verdict = decide({ ski, safety, riskBand });
  return {
    resort: {
      resortId: 'dizin', nameFa: 'دیزین', fullNameFa: 'پیست دیزین', dayIndex: day, date,
      failed: false, partial: false, ski, safety, snowScore: 60, fresh24hCm: 4,
      depthCm: 40, depthKnown: true, minSafety: safety, minSafetyZone: 'قله',
      wind: 12, gust: 20, visKm: 10,
      risk: { band: riskBand, label: 'کم', icon: '🟢', drivers: [] },
      hardStops: [],
    },
    locs: [loc],
    verdict,
    verdictsByLoc: [verdict],
    bestWindow: { available: true, label: '08:00 تا 12:00' },
    bestElev: { available: true, zone: 'summit', nameFa: 'قله' },
    why: { pros: ['کیفیت خوب'], cons: [], notes: [] },
    confidence: { label: 'بالا', pct: 80, notes: [] },
    trend: { label: 'پایدار' },
    snowOpp: snowOpp || { hasSignal: false, score: 0, label: 'برفی پیش‌بینی نمی‌شود', coldSnowCm: 0, probPct: 0 },
    skiFactors: [], safetyFactors: [],
    dataQuality: { level: 'good' }, technical: { source: 'Open-Meteo', model: 'best_match', gridKm: 11, stations: [], updatedAt: Date.now() },
    updatedAt: Date.now(), stale, lateDay: false, day,
    ...rest,
  };
}

const RESORTS = {
  tochal: { id: 'tochal', nameFa: 'توچال', regionFa: 'تهران', image: './assets/resorts/tochal.png', basics: {} },
  dizin: { id: 'dizin', nameFa: 'دیزین', regionFa: 'البرز', image: './assets/resorts/dizin.png', basics: {} },
  darbandsar: { id: 'darbandsar', nameFa: 'دربندسر', regionFa: 'تهران', image: './assets/resorts/darbandsar.png', basics: {} },
  shemshak: { id: 'shemshak', nameFa: 'شمشک', regionFa: 'تهران', image: './assets/resorts/shemshak.png', basics: {} },
};
const ORDER = ['tochal', 'dizin', 'darbandsar', 'shemshak'];

// ------------------------------------------------------------------ statuses
describe('six user-facing recommendation statuses', () => {
  it('defines exactly the six requested statuses, each with a one-line explanation', () => {
    assert.deepEqual(STATUS_ORDER, ['excellent', 'suitable', 'acceptable', 'unsuitable', 'doNotRecommend', 'unknown']);
    const labels = STATUS_ORDER.map((id) => STATUS_DEFS[id].label);
    assert.deepEqual(labels, [
      'عالی برای اسکی', 'مناسب برای اسکی', 'قابل قبول',
      'شرایط نامناسب', 'توصیه نمی‌شود', 'اطلاعات کافی موجود نیست',
    ]);
    for (const id of STATUS_ORDER) {
      assert.ok(STATUS_DEFS[id].explanation.length > 10, `${id} needs an explanation`);
    }
  });

  it('maps the unchanged verdict engine without relaxing any gate', () => {
    assert.equal(statusFor({ verdict: 'go', ski: 80, safety: 90 }).id, 'excellent');
    assert.equal(statusFor({ verdict: 'go', ski: 60, safety: 70 }).id, 'suitable');
    // High ski cannot compensate for lower safety.
    assert.equal(statusFor({ verdict: 'go', ski: 95, safety: 70 }).id, 'suitable');
    assert.equal(statusFor({ verdict: 'caution', ski: 60, safety: 60 }).id, 'acceptable');
    assert.equal(statusFor({ verdict: 'avoid', ski: 20, safety: 90 }).id, 'unsuitable');
    assert.equal(statusFor({ verdict: 'avoid', ski: 20, safety: 30, riskBand: 'low' }).id, 'unsuitable');
  });

  it('uses the safety gate to distinguish "do not recommend" from "unsuitable"', () => {
    const gated = decide({ ski: 90, safety: 30 });
    assert.equal(gated.verdict, 'avoid');
    assert.equal(gated.safetyGate, true);
    assert.equal(statusFor({ verdict: gated, ski: 90, safety: 30 }).id, 'doNotRecommend');

    const thin = decide({ ski: 90, safety: 90, depthCm: 2 });
    assert.equal(thin.verdict, 'avoid');
    assert.equal(thin.safetyGate, false);
    assert.equal(statusFor({ verdict: thin, ski: 90, safety: 90 }).id, 'unsuitable');
  });

  it('never invents a status or score for missing/failed data', () => {
    assert.equal(statusFor({ failed: true }).id, 'unknown');
    assert.equal(statusFor({}).id, 'unknown');
    assert.equal(statusFor({ ski: null, safety: null }).id, 'unknown');

    const card = presentResortDay(RESORTS.dizin, null);
    assert.equal(card.failed, true);
    assert.equal(card.status.id, 'unknown');
    assert.equal(card.ski, null);
    assert.equal(card.safety, null);
    assert.equal(card.temp, null);
    assert.equal(card.fresh24hCm, null);
    assert.equal(card.wind, null);
  });

  it('derives the status from decide() when only numeric scores are provided', () => {
    assert.equal(statusFor({ ski: 85, safety: 90 }).id, 'excellent');
    assert.equal(statusFor({ ski: 45, safety: 70 }).id, 'acceptable');
    assert.equal(statusFor({ ski: 20, safety: 70 }).id, 'unsuitable');
    assert.equal(statusFor({ ski: 85, safety: 35 }).id, 'doNotRecommend');
  });
});

// ------------------------------------------------------------------ home / best pick
describe('home model: honest best pick', () => {
  it('never crowns a resort when every resort is unsuitable', () => {
    const bundles = {
      tochal: fakeBundle({ ski: 20, safety: 90 }),
      dizin: fakeBundle({ ski: 25, safety: 90 }),
      darbandsar: fakeBundle({ ski: 10, safety: 90 }),
      shemshak: fakeBundle({ ski: 15, safety: 90 }),
    };
    const model = buildHomeModel({
      resorts: RESORTS, order: ORDER, getDayBundle: (id) => bundles[id],
    });
    assert.equal(model.bestPick, null);
    assert.equal(model.allAvoid, true);
    assert.equal(model.allUnknown, false);
    assert.equal(model.cards.length, 4);
    assert.equal(model.cards[0].status.id, 'unsuitable');

    const html = V.renderBestPickCard(model);
    assert.ok(html.includes('امروز هیچ پیستی شرایط مناسب ندارد'));
    assert.ok(html.includes('شرایط نامناسب'));
    assert.ok(!html.includes('data-best-resort'));
  });

  it('returns the unknown state (no scores) when no data is available', () => {
    const model = buildHomeModel({
      resorts: RESORTS, order: ORDER, getDayBundle: () => null,
    });
    assert.equal(model.bestPick, null);
    assert.equal(model.allUnknown, true);
    for (const card of model.cards) {
      assert.equal(card.status.id, 'unknown');
      assert.equal(card.ski, null);
      assert.equal(card.safety, null);
    }
    const html = V.renderBestPickCard(model);
    assert.ok(html.includes('اطلاعات کافی موجود نیست'));
    assert.ok(html.includes('داده‌ای برای تصمیم‌گیری امروز موجود نیست'));
  });

  it('picks the highest-ranked suitable resort and shows all essential fields', () => {
    const bundles = {
      tochal: fakeBundle({ ski: 60, safety: 70 }),
      dizin: fakeBundle({ ski: 88, safety: 92 }),
      darbandsar: fakeBundle({ ski: 55, safety: 70 }),
      shemshak: fakeBundle({ ski: 50, safety: 70 }),
    };
    const model = buildHomeModel({
      resorts: RESORTS, order: ORDER, getDayBundle: (id, day) => (day === 0 ? bundles[id] : null),
    });
    assert.equal(model.bestPick.resortId, 'dizin');
    assert.equal(model.bestPick.status.id, 'excellent');
    const html = V.renderBestPickCard(model);
    assert.ok(html.includes('دیزین'));
    assert.ok(html.includes('./assets/resorts/dizin.png'));
    assert.ok(html.includes('عالی برای اسکی'));
    assert.ok(html.includes('کیفیت اسکی'));
    assert.ok(html.includes('ایمنی'));
    assert.ok(html.includes('دما'));
    assert.ok(html.includes('برف تازه ۲۴ ساعته'));
    assert.ok(html.includes('باد'));
    assert.ok(html.includes('8:00') || html.includes('۰۸:۰۰'));
  });

  it('builds four essential resort cards and a short 5-day forecast', () => {
    const bundles = {};
    for (const id of ORDER) {
      bundles[id] = {};
      for (let d = 0; d < 7; d++) bundles[id][d] = fakeBundle({ day: d, ski: 80 - d, safety: 90 });
    }
    const getDayBundle = (id, day) => bundles[id]?.[day] || null;
    const model = buildHomeModel({ resorts: RESORTS, order: ORDER, getDayBundle });
    assert.equal(model.cards.length, 4);
    assert.equal(model.forecast.length, 5);
    const cardsHtml = V.renderResortCardsSection(model.cards, { favorites: ['dizin'] });
    assert.equal((cardsHtml.match(/data-resort-card=/g) || []).length, 4);
    assert.ok(cardsHtml.includes('data-action="toggle-fav"'));
    const forecastHtml = V.renderHomeForecast(model);
    assert.equal((forecastHtml.match(/data-action="goto-resort-day"/g) || []).length, 5);
  });
});

// ------------------------------------------------------------------ detail / compare / forecast
describe('resort detail model and view', () => {
  it('renders scores, weather, snow surface, provenance labels and a 5–7 day card row', () => {
    const bundles = {};
    for (let d = 0; d < 7; d++) bundles[d] = fakeBundle({ day: d, ski: 82, safety: 92 });
    const model = buildResortDetailModel({
      resort: RESORTS.dizin, getDayBundle: (id, d) => bundles[d] || null, dayIndex: 0,
    });
    assert.equal(model.days.length, 7);
    assert.equal(model.status.id, 'excellent');
    const html = V.renderResortDetailView(model, {
      road: { failed: false, level: 'ok', notes: ['مسیر باز است'], disclaimer: 'برآورد جوی' },
      roadName: 'جاده چالوس',
      favorites: ['dizin'],
    });
    assert.ok(html.includes('عالی برای اسکی'));
    assert.ok(html.includes('شرایط جوی'));
    assert.ok(html.includes('وضعیت سطح برف'));
    assert.ok(html.includes('مدل‌شده'));
    assert.ok(html.includes('برآورد'));
    assert.ok(html.includes('واقعی / اندازه‌گیری‌شده'));
    assert.ok(html.includes('data-action="select-day"'));
    assert.equal((html.match(/data-action="select-day"/g) || []).length, 7);
    assert.ok(html.includes('برآورد مسیر جاده چالوس'));
    assert.ok(!html.includes('شاخص اولویت'));
  });

  it('shows the unknown status and no fabricated numbers when data failed', () => {
    const model = buildResortDetailModel({
      resort: RESORTS.dizin,
      getDayBundle: () => fakeBundle({ failed: true }),
      dayIndex: 0,
    });
    assert.equal(model.failed, true);
    assert.equal(model.status.id, 'unknown');
    assert.equal(model.ski, null);
    assert.equal(model.safety, null);
    const html = V.renderResortDetailView(model, {});
    assert.ok(html.includes('اطلاعات کافی موجود نیست'));
    assert.ok(html.includes('داده‌ای برای این پیست دریافت نشد'));
    assert.ok(html.includes('data-action="retry"'));
    assert.ok(!html.includes('scores-grid'));
  });
});

describe('comparison model and view', () => {
  const bundles = {
    tochal: fakeBundle({ ski: 60, safety: 70 }),
    dizin: fakeBundle({ ski: 85, safety: 90 }),
    darbandsar: fakeBundle({ ski: 75, safety: 95 }),
    shemshak: fakeBundle({ ski: 40, safety: 60 }),
  };
  const base = {
    resorts: RESORTS, order: ORDER, getDayBundle: (id) => bundles[id], day: 0,
  };

  it('supports sorting by ski quality and safety with missing values last', () => {
    const bySki = buildCompareModel({ ...base, sort: 'ski' });
    assert.deepEqual(bySki.rows.map((r) => r.resortId), ['dizin', 'darbandsar', 'tochal', 'shemshak']);
    const bySafety = buildCompareModel({ ...base, sort: 'safety' });
    assert.deepEqual(bySafety.rows.map((r) => r.resortId), ['darbandsar', 'dizin', 'tochal', 'shemshak']);

    const rows = [
      { resortId: 'a', ski: 80, safety: 70, rank: 1 },
      { resortId: 'b', ski: null, safety: 95, rank: 2 },
      { resortId: 'c', ski: 90, safety: null, rank: 3 },
    ];
    assert.deepEqual(sortComparisonRows(rows, 'ski').map((r) => r.resortId), ['c', 'a', 'b']);
    assert.deepEqual(sortComparisonRows(rows, 'safety').map((r) => r.resortId), ['b', 'a', 'c']);
  });

  it('renders fresh snow, wind, ski quality and safety without a complex table', () => {
    const model = buildCompareModel({ ...base, sort: 'safety' });
    const html = V.renderCompareView(model);
    assert.ok(html.includes('مقایسه پیست‌ها'));
    assert.ok(html.includes('برف تازه ۲۴ساعته'));
    assert.ok(html.includes('باد'));
    assert.ok(html.includes('کیفیت اسکی'));
    assert.ok(html.includes('ایمنی'));
    assert.ok(html.includes('data-sort="ski"'));
    assert.ok(html.includes('data-sort="safety"'));
    assert.ok(html.includes('aria-pressed="true"'));
    assert.ok(!html.includes('<table'), 'comparison must use compact cards, not a big table');
  });
});

describe('forecast model and view', () => {
  it('shows 7 days for the selected resort and never crowns an all-unsuitable day', () => {
    const getDayBundle = (id, day) => {
      if (day >= 7) return null;
      if (day === 2) return fakeBundle({ day });
      if (day === 3) return fakeBundle({ day, ski: 20, safety: 90 });
      return fakeBundle({ day, ski: 55, safety: 60 });
    };
    const model = buildForecastModel({ resorts: RESORTS, order: ORDER, getDayBundle, selectedResort: 'tochal' });
    assert.equal(model.selectedResortId, 'tochal');
    assert.equal(model.selectedResortName, 'توچال');
    assert.equal(model.days.length, 7);
    const day2 = model.weekRows.find((r) => r.dayIndex === 2);
    assert.equal(day2.best.resortId, 'tochal');
    const day3 = model.weekRows.find((r) => r.dayIndex === 3);
    assert.equal(day3.best, null);
    assert.equal(day3.allAvoid, true);

    const html = V.renderForecastResortSection(model, { resorts: RESORTS, order: ORDER });
    assert.ok(html.includes('data-action="select-resort"'));
    assert.ok(html.includes('data-action="goto-resort-day"'));
    const week = V.renderWeekOverview(model.weekRows);
    assert.ok(week.includes('هیچ پیستی شرایط مناسب ندارد.'));
  });

  it('only lists snow days with a real snow signal', () => {
    const noSignal = buildForecastModel({
      resorts: RESORTS, order: ORDER,
      getDayBundle: (id, day) => fakeBundle({ day, snowOpp: { hasSignal: false, score: 10, coldSnowCm: 0, probPct: 0 } }),
    });
    assert.equal(noSignal.snowDays.length, 0);
    const withSnow = buildForecastModel({
      resorts: RESORTS, order: ORDER,
      getDayBundle: (id, day) => fakeBundle({
        day,
        snowOpp: { hasSignal: true, score: 44, coldSnowCm: day === 1 ? 8 : 1, probPct: 80 },
      }),
    });
    assert.ok(withSnow.snowDays.length > 0);
    assert.equal(withSnow.snowDays[0].fresh, 8);
    const html = V.renderSnowOutlook(withSnow.snowDays, { resortName: 'توچال', horizonDays: 7 });
    assert.ok(html.includes('برف'));
  });
});

// ------------------------------------------------------------------ new v3.5 features
describe('weather conditions and wind pictograms', () => {
  it('maps real model values to truthful sky conditions and wind levels', () => {
    assert.equal(describeWeather({ cloud: 10, temp: -5, wind: 8 }).sky, 'sunny');
    assert.equal(describeWeather({ cloud: 55, temp: -5 }).sky, 'partly');
    assert.equal(describeWeather({ cloud: 95, temp: -5 }).sky, 'cloudy');
    assert.equal(describeWeather({ cloud: 95, snowRateMax: 0.8, temp: -6 }).sky, 'snow');
    assert.equal(describeWeather({ cloud: 95, rainMm: 2, temp: 2 }).sky, 'rain');
    assert.equal(describeWeather({ cloud: 60, visKm: 1, temp: -5 }).sky, 'fog');
    assert.equal(describeWeather({}).sky, 'unknown');
    assert.equal(describeWeather({ cloud: null }).sky, 'unknown');
    assert.equal(describeWeather({ cloud: 95, precipMm: 2 }).sky, 'cloudy', 'precip without temp must not be guessed as rain');

    assert.equal(describeWind(null).level, 'unknown');
    assert.equal(describeWind(8).level, 'calm');
    assert.equal(describeWind(18).level, 'light');
    assert.equal(describeWind(24).level, 'moderate');
    assert.equal(describeWind(32).level, 'strong');
    assert.equal(describeWind(44).level, 'veryStrong');
    assert.equal(describeWind(60).level, 'storm');
    assert.equal(describeWind(60).bars, 3);
  });

  it('presenter never invents a sky condition for failed data', () => {
    const failed = presentResortDay(RESORTS.tochal, fakeBundle({ failed: true }), { dayIndex: 0 });
    assert.equal(failed.weather.sky, 'unknown');
    assert.equal(failed.weather.windLevel, 'unknown');
    const ok = presentResortDay(RESORTS.tochal, fakeBundle({ day: 0 }), { dayIndex: 0 });
    assert.equal(ok.weather.sky, 'sunny');
    assert.equal(ok.weather.windLabel, 'آرام');
  });

  it('renders shape-based inline SVG icons (not emoji-only) across views', () => {
    const getDayBundle = () => fakeBundle({ day: 0 });
    const home = buildHomeModel({ resorts: RESORTS, order: ORDER, getDayBundle });
    const best = V.renderBestPickCard(home);
    assert.ok(best.includes('weather-icon sky-'));
    assert.ok(best.includes('wind-icon'));
    assert.ok(best.includes('<svg'));
    assert.ok(best.includes('aria-label="آفتابی"'));
    const cards = V.renderResortCardsSection(home.cards, { favorites: [] });
    assert.ok(cards.includes('resort-card-weather'));
    assert.ok(cards.includes('sky-sunny'));

    const detail = V.renderResortDetailView(buildResortDetailModel({
      resort: RESORTS.tochal, getDayBundle, dayIndex: 0,
    }));
    assert.ok(detail.includes('weather-now'));
    assert.ok(detail.includes('weather-icon sky-'));

    const compare = V.renderCompareView(buildCompareModel({
      resorts: RESORTS, order: ORDER, getDayBundle, day: 0,
    }));
    assert.ok(compare.includes('compare-weather'));
    assert.ok(compare.includes('wind-icon'));

    const forecast = V.renderForecastResortSection(buildForecastModel({
      resorts: RESORTS, order: ORDER, getDayBundle, selectedResort: 'tochal',
    }), { resorts: RESORTS, order: ORDER });
    assert.ok(forecast.includes('day-card-weather'));
    assert.ok(forecast.includes('weather-icon sky-'));
  });
});

describe('«کی برف میاد؟» interactive snow section', () => {
  const snowBundle = (day, coldSnowCm, resortId = 'dizin') => {
    const b = fakeBundle({
      day,
      snowOpp: { hasSignal: true, score: 50, coldSnowCm, probPct: 80 },
      resort: {
        ...fakeBundle({ day }).resort,
        resortId,
        nameFa: resortId === 'tochal' ? 'توچال' : 'دیزین',
      },
    });
    return b;
  };

  it('collects per-resort and chronological all-resort snow signals over 16 days', () => {
    const getDayBundle = (id, day) => {
      if (day > 15) return null;
      if (id === 'tochal' && day === 4) return snowBundle(day, 6, 'tochal');
      if (id === 'dizin' && day === 1) return snowBundle(day, 8, 'dizin');
      if (id === 'dizin' && day === 3) return snowBundle(day, 2, 'dizin');
      return fakeBundle({ day });
    };
    const model = buildForecastModel({
      resorts: RESORTS, order: ORDER, getDayBundle, selectedResort: 'tochal',
      snowHorizonDays: 16,
    });
    assert.equal(model.snowByResort.tochal.length, 1);
    assert.equal(model.snowByResort.dizin.length, 2);
    assert.equal(model.snowAll.length, 3);
    assert.deepEqual(model.snowAll.map((e) => e.dayIndex), [1, 3, 4]);
    assert.equal(model.snowAll[0].resortId, 'dizin');
    assert.equal(model.snowDays.length, 1, 'legacy top-3 stays selected-resort only');
  });

  it('opens on click, shows scope chips, and the nearest snow answer', () => {
    const getDayBundle = (id, day) => {
      if (id === 'dizin' && day === 1) return snowBundle(day, 8, 'dizin');
      if (id === 'tochal' && day === 4) return snowBundle(day, 6, 'tochal');
      return fakeBundle({ day });
    };
    const model = buildForecastModel({
      resorts: RESORTS, order: ORDER, getDayBundle, selectedResort: 'dizin',
      snowHorizonDays: 16,
    });
    const closed = V.renderSnowQuestion(model, {
      open: false, scope: 'all', resorts: RESORTS, order: ORDER,
    });
    assert.ok(closed.includes('کی برف میاد؟'));
    assert.ok(closed.includes('data-action="toggle-snow"'));
    assert.ok(closed.includes('aria-expanded="false"'));
    assert.ok(closed.includes('snow-answer hidden'));
    assert.ok(!closed.includes('data-action="goto-resort-day"'));

    const open = V.renderSnowQuestion(model, {
      open: true, scope: 'all', resorts: RESORTS, order: ORDER,
    });
    assert.ok(open.includes('aria-expanded="true"'));
    assert.ok(open.includes('data-action="snow-scope"'));
    assert.ok(open.includes('data-scope="all"'));
    assert.ok(open.includes('data-scope="dizin"'));
    assert.ok(open.includes('data-action="goto-resort-day"'));
    assert.ok(open.includes('نزدیک‌ترین برف'));
    assert.ok(open.includes('۸ سانتی‌متر'));

    const scoped = V.renderSnowQuestion(model, {
      open: true, scope: 'tochal', resorts: RESORTS, order: ORDER,
    });
    assert.ok(scoped.includes('data-resort="tochal"'));
    assert.ok(!scoped.includes('data-resort="dizin"'));
  });

  it('answers honestly when no real snow signal exists', () => {
    const model = buildForecastModel({
      resorts: RESORTS, order: ORDER,
      getDayBundle: (id, day) => fakeBundle({ day, snowOpp: { hasSignal: false, score: 10, coldSnowCm: 0, probPct: 0 } }),
      selectedResort: 'dizin',
    });
    assert.equal(model.snowAll.length, 0);
    const html = V.renderSnowQuestion(model, {
      open: true, scope: 'all', resorts: RESORTS, order: ORDER, horizonDays: 16,
    });
    assert.ok(html.includes('برف قابل توجهی پیش‌بینی نمی‌شود'));
    assert.ok(!html.includes('data-action="goto-resort-day"'));
    assert.ok(!html.includes('snow-card'));

    const noData = buildForecastModel({
      resorts: RESORTS, order: ORDER,
      getDayBundle: () => null,
    });
    assert.equal(noData.snowScanned, 0);
    const noDataHtml = V.renderSnowQuestion(noData, {
      open: true, scope: 'all', resorts: RESORTS, order: ORDER, horizonDays: 16,
    });
    assert.ok(noDataHtml.includes('داده‌ای برای بررسی بارش برف'));
    assert.ok(!noDataHtml.includes('برف قابل توجهی پیش‌بینی نمی‌شود'));
  });

  it('home forecast links to the snow question and router round-trips it', () => {
    const home = V.renderHomeForecast({ forecast: [], forecastResortName: 'توچال', forecastResortId: 'tochal' });
    assert.ok(home.includes('href="#/forecast?snow=1"'));
    assert.ok(home.includes('کی برف میاد؟'));
    assert.deepEqual(parseRoute('#/forecast?snow=1'), { name: 'forecast', snow: true });
    assert.deepEqual(parseRoute('#/forecast?resort=tochal&snow=1'), { name: 'forecast', resortId: 'tochal', snow: true });
    assert.equal(routeToHash({ name: 'forecast', resortId: 'tochal', snow: true }), '#/forecast?resort=tochal&snow=1');
  });
});

describe('Snow-Forecast free embed (independent second source)', () => {
  it('maps every resort to its verified Snow-Forecast slug', () => {
    assert.deepEqual(SNOWFORECAST.slugs, {
      tochal: 'Tochal', dizin: 'Dizin', darbandsar: 'Darbandsar', shemshak: 'Shemshak',
    });
    assert.equal(SNOWFORECAST.elevation, 'mid');
    assert.equal(SNOWFORECAST.units, 'm');
  });

  it('renders a click-to-load widget with the required attribution link', () => {
    const closed = V.renderSnowForecastPanel('dizin', { nameFa: 'دیزین' });
    assert.ok(closed.includes('Snow-Forecast.com'));
    assert.ok(closed.includes('data-action="toggle-snow-forecast"'));
    assert.ok(closed.includes('aria-expanded="false"'));
    assert.ok(!closed.includes('<iframe'));
    assert.ok(closed.includes('محاسبه نمی‌شود'));
    assert.ok(closed.includes('ادغام نمی‌شود'));

    const open = V.renderSnowForecastPanel('dizin', { nameFa: 'دیزین', open: true });
    assert.ok(open.includes('aria-expanded="true"'));
    assert.ok(open.includes('src="https://www.snow-forecast.com/resorts/Dizin/forecasts/widget/mid/m"'));
    assert.ok(open.includes('loading="lazy"'));
    assert.ok(open.includes('href="https://www.snow-forecast.com/resorts/Dizin/6day/mid?utm_source=embeddable&amp;utm_medium=widget&amp;utm_campaign=Dizin"'));
    assert.ok(open.includes('target="_blank"'));
    assert.ok(open.includes('rel="noopener noreferrer"'));
    assert.ok(open.includes('مشاهده پیش‌بینی کامل دیزین'));
    assert.ok(open.includes('Snow-Forecast.com'));

    for (const [id, slug] of Object.entries(SNOWFORECAST.slugs)) {
      const html = V.renderSnowForecastPanel(id, { nameFa: id, open: true });
      assert.ok(html.includes(`/resorts/${slug}/forecasts/widget/mid/m`), `wrong widget url for ${id}`);
      assert.ok(html.includes(`utm_campaign=${slug}`), `wrong attribution campaign for ${id}`);
    }
  });

  it('stays independent: no iframe offline or for unknown resorts, and never intercepted by the SW', () => {
    const offline = V.renderSnowForecastPanel('tochal', { nameFa: 'توچال', open: true, offline: true });
    assert.ok(offline.includes('به اینترنت نیاز دارد'));
    assert.ok(!offline.includes('<iframe'));

    const unknown = V.renderSnowForecastPanel('unknown', { nameFa: 'ناشناس', open: true });
    assert.ok(!unknown.includes('<iframe'));
    assert.ok(unknown.includes('تعریف نشده'));

    const app = read('js/app.js');
    assert.ok(app.includes('renderSnowForecastPanel'));
    assert.ok(app.includes("action === 'toggle-snow-forecast'"));
    assert.ok(app.includes('snowForecastOpen'));
    const sw = read('service-worker.js');
    assert.ok(sw.includes("url.hostname === 'www.snow-forecast.com'"));
    const html = read('index.html');
    assert.ok(html.includes('id="snow-forecast-panel"'));
    assert.ok(html.includes('Snow-Forecast.com'));
  });
});

describe('polished, smaller resort imagery', () => {
  const css = read('css/components.css');

  it('shrinks resort thumbnails, best-pick media and detail hero', () => {
    assert.ok(/\.resort-thumb\s*\{[^}]*width:\s*92px;[^}]*height:\s*52px;/s.test(css));
    assert.ok(/\.best-pick-media\s*\{[^}]*max-height:\s*155px;/s.test(css));
    assert.ok(/\.best-pick-media\s*\{[^}]*max-width:\s*220px;/s.test(css));
    assert.ok(/\.detail-hero-media\s*\{[^}]*aspect-ratio:\s*5 \/ 2;/s.test(css));
    assert.ok(/\.detail-hero-media\s*\{[^}]*max-height:\s*180px;/s.test(css) === false, 'hero media must keep its full illustration ratio');
    assert.ok(!/min-height:\s*280px/.test(css), 'the old oversized hero must be gone');
  });

  it('ships four optimized local PNG scenes with bounded dimensions', () => {
    for (const id of ['tochal', 'dizin', 'darbandsar', 'shemshak']) {
      const file = join(ROOT, `assets/resorts/${id}.png`);
      assert.ok(existsSync(file), `missing ${id}.png`);
      const buf = readFileSync(file);
      assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      assert.equal(width, 960, `${id}.png should be web-sized at 960px wide`);
      assert.ok(height >= 300 && height <= 600, `${id}.png has unexpected height ${height}`);
      assert.ok(buf.length <= 600 * 1024, `${id}.png is too heavy (${buf.length} bytes)`);
      const thumbFile = join(ROOT, `assets/resorts/${id}-thumb.png`);
      assert.ok(existsSync(thumbFile), `missing ${id}-thumb.png`);
      const thumb = readFileSync(thumbFile);
      assert.deepEqual([...thumb.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      assert.equal(thumb.readUInt32BE(16), 320, `${id}-thumb.png should be 320px wide`);
      assert.ok(thumb.readUInt32BE(20) >= 80 && thumb.readUInt32BE(20) <= 200);
      assert.ok(thumb.length <= 100 * 1024, `${id}-thumb.png is too heavy (${thumb.length} bytes)`);
      // Legacy SVG scenes stay deployed as a fallback for clients running an
      // older cached JS module (before the PNG switch) until their worker updates.
      const legacy = read(`assets/resorts/${id}.svg`);
      assert.ok(legacy.startsWith('<svg'), `${id}.svg fallback is missing or invalid`);
      assert.ok(!/<script|<image|href="https?:/i.test(legacy), `${id}.svg fallback must stay self-contained`);
    }
  });
});

// ------------------------------------------------------------------ freshness / data layer
describe('freshness labels', () => {
  it('labels no-data, stale and offline states explicitly', () => {
    assert.ok(V.renderLastUpdate({ hasData: false }).includes('داده‌ای دریافت نشده'));
    const staleHtml = V.renderLastUpdate({ hasData: true, latestAt: Date.now(), stale: true });
    assert.ok(staleHtml.includes('داده‌های ذخیره‌شده'));
    assert.ok(staleHtml.includes('آخرین دریافت'));
    const offlineHtml = V.renderLastUpdate({ hasData: true, latestAt: Date.now() }, { offline: true });
    assert.ok(offlineHtml.includes('آفلاین'));
  });

  it('formats dates in the natural Persian order (weekday, day, month, year)', () => {
    const full = fmtFull('2026-12-16');
    assert.match(full, /^چهارشنبه ۲۵ آذر ۱۴۰۵$/);
    const clock = formatClock(new Date('2026-12-16T12:00:00+03:30'), 'Asia/Tehran');
    assert.equal(clock.date, full);
  });

  it('summarizes station freshness without touching scores', () => {
    const now = Date.now();
    const wx = {
      tochal: [{ data: {}, updatedAt: now, stale: false }],
      dizin: [{ error: true }, null],
    };
    const f = freshnessFromStations(wx, ['tochal', 'dizin']);
    assert.equal(f.hasData, true);
    assert.equal(f.latestAt, now);
    assert.equal(f.anyError, true);
  });
});

describe('standardized resort data layer', () => {
  it('every resort in data/resorts.json has standard metadata and an existing image', () => {
    const json = readJson('data/resorts.json').resorts;
    assert.equal(Object.keys(json).length, 4);
    for (const [id, r] of Object.entries(json)) {
      assert.equal(r.id, id);
      assert.ok(r.nameFa && r.nameEn && r.fullNameFa && r.regionFa);
      assert.equal(typeof r.coordinates.lat, 'number');
      assert.equal(typeof r.coordinates.lon, 'number');
      assert.ok(r.elevations.min < r.elevations.max);
      assert.ok(r.image.startsWith('./assets/resorts/'));
      assert.ok(existsSync(join(ROOT, r.image)), `missing image ${r.image}`);
      assert.ok(r.imageAltFa);
      assert.ok(r.basics && r.basics.typeFa && r.basics.summaryFa);
      assert.ok(Array.isArray(r.locations) && r.locations.length >= 3);
      for (const loc of r.locations) {
        assert.ok(loc.id && loc.zone && loc.nameFa);
        assert.equal(typeof loc.alt, 'number');
        assert.equal(typeof loc.demAlt, 'number');
      }
    }
  });

  it('bundled fallback is standardized too and preserves the fixed resort order', () => {
    const fb = fallbackResorts();
    assert.deepEqual(resortIds(fb), ['tochal', 'dizin', 'darbandsar', 'shemshak']);
    for (const r of Object.values(fb)) {
      assert.ok(r.id && r.nameEn && r.coordinates && r.elevations && r.image && r.basics.accessFa);
      assert.ok(existsSync(join(ROOT, r.image)));
    }
  });

  it('standardizeResort fills missing metadata without mutating the input', () => {
    const raw = {
      nameFa: 'تست', locations: [{ zone: 'summit', alt: 3000, lat: 36, lon: 51 }, { zone: 'low', alt: 2500, lat: 36.1, lon: 51.1 }],
    };
    const out = standardizeResort('test', raw);
    assert.equal(raw.id, undefined);
    assert.equal(out.id, 'test');
    assert.equal(out.nameEn, 'test');
    assert.deepEqual(out.elevations, { min: 2500, max: 3000 });
    assert.deepEqual(out.coordinates, { lat: 36, lon: 51 });
    assert.equal(out.image, './assets/resorts/test.png');
  });
});

// ------------------------------------------------------------------ processing layer
describe('resort-analysis bundle (Processing Layer)', () => {
  const ZONES = [
    { id: 'summit', alt: 3600, nameFa: 'قله', shortFa: 'قله', zone: 'summit', lat: 36.054, lon: 51.448 },
    { id: 'mid', alt: 3000, nameFa: 'میانی', shortFa: 'میانی', zone: 'mid', lat: 36.0428, lon: 51.4118 },
    { id: 'low', alt: 2650, nameFa: 'پایین', shortFa: 'پایین', zone: 'low', lat: 36.055, lon: 51.41 },
  ];
  const payload = makePayload({
    days: 4,
    hourly: { snowfall: (d, h) => (d === 0 && h < 6 ? 1.5 : 0), temperature_2m: () => -5 },
    daily: { snowfall_sum: (d) => (d === 0 ? 9 : 0) },
  });
  const resort = { id: 'dizin', nameFa: 'دیزین', fullNameFa: 'پیست دیزین', locations: ZONES };
  const stations = ZONES.map(() => ({ data: payload, updatedAt: Date.now(), stale: false, grid: { lat: 36.05, lon: 51.44, elevation: 3600 } }));

  it('matches the direct engine pipeline for scores, verdict and opportunity', () => {
    const b = analyzeResortBundle({ resortId: 'dizin', resort, stations, day: 0, nowHour: 8 });
    const locs = ZONES.map((z) => analyzeLocationDay(payload, 0, z, { fromHour: 8 }));
    const direct = analyzeResortDay(locs, { resortId: 'dizin', nameFa: 'دیزین', fullNameFa: 'پیست دیزین', dayIndex: 0 });
    assert.equal(b.resort.ski, direct.ski);
    assert.equal(b.resort.safety, direct.safety);
    assert.equal(b.resort.snowScore, direct.snowScore);
    assert.equal(b.resort.fresh24hCm, direct.fresh24hCm);
    assert.equal(b.resort.depthCm, direct.depthCm);
    assert.equal(b.resort.minSafety, direct.minSafety);
    assert.deepEqual(b.resort.hardStops, direct.hardStops);
    assert.equal(b.verdict.verdict, decide({
      ski: direct.ski, safety: direct.safety, minSafety: direct.minSafety,
      minSafetyZone: direct.minSafetyZone, depthCm: direct.depthCm,
      hardStops: direct.hardStops, riskBand: direct.risk?.band,
    }).verdict);

    const directOpp = buildOpportunity(stations[0], 0);
    assert.equal(b.snowOpp.score, directOpp.score);
    assert.equal(b.snowOpp.hasSignal, directOpp.hasSignal);
    assert.ok(b.bestWindow && b.technical && b.technical.source === 'Open-Meteo');
    assert.equal(b.technical.stations.length, 3);
  });

  it('returns a failed bundle when no station data exists (and the presenter invents nothing)', () => {
    const b = analyzeResortBundle({ resortId: 'dizin', resort, stations: [null, { error: true }, null], day: 0, nowHour: 8 });
    assert.equal(b.resort.failed, true);
    assert.equal(b.verdict, undefined);
    const card = presentResortDay(resort, b, { dayIndex: 0 });
    assert.equal(card.failed, true);
    assert.equal(card.status.id, 'unknown');
    assert.equal(card.ski, null);
    assert.equal(card.safety, null);
  });
});

// ------------------------------------------------------------------ router
describe('hash router', () => {
  it('parses the four main sections plus detail/compare/forecast day', () => {
    assert.deepEqual(parseRoute(''), { name: 'home' });
    assert.deepEqual(parseRoute('#/home'), { name: 'home' });
    assert.deepEqual(parseRoute('#/resorts'), { name: 'resorts' });
    assert.deepEqual(parseRoute('#/resorts/dizin'), { name: 'resort', resortId: 'dizin' });
    assert.deepEqual(parseRoute('#/resorts/dizin?day=2'), { name: 'resort', resortId: 'dizin', day: 2 });
    assert.deepEqual(parseRoute('#/compare'), { name: 'compare' });
    assert.deepEqual(parseRoute('#/compare?day=1'), { name: 'compare', day: 1 });
    assert.equal(parseRoute('#/forecast?resort=tochal').name, 'forecast');
    assert.deepEqual(parseRoute('#/about'), { name: 'about' });
  });

  it('round-trips routes and maps sub-routes to the right nav section', () => {
    assert.equal(routeToHash({ name: 'home' }), '#/home');
    assert.equal(routeToHash({ name: 'resorts' }), '#/resorts');
    assert.equal(routeToHash({ name: 'resort', resortId: 'dizin', day: 2 }), '#/resorts/dizin?day=2');
    assert.equal(routeToHash({ name: 'compare' }), '#/compare');
    assert.equal(routeToHash({ name: 'forecast', resortId: 'tochal' }), '#/forecast?resort=tochal');
    assert.equal(navSectionFor({ name: 'home' }), 'home');
    assert.equal(navSectionFor({ name: 'resorts' }), 'resorts');
    assert.equal(navSectionFor({ name: 'resort' }), 'resorts');
    assert.equal(navSectionFor({ name: 'compare' }), 'resorts');
    assert.equal(navSectionFor({ name: 'forecast' }), 'forecast');
    assert.equal(navSectionFor({ name: 'about' }), 'about');
  });
});

// ------------------------------------------------------------------ shell / PWA / design
describe('redesigned shell, styling and PWA', () => {
  const html = read('index.html');

  it('has exactly the four main navigation sections in desktop and mobile navs', () => {
    const desktop = html.match(/<nav class="main-nav desktop-nav"[\s\S]*?<\/nav>/)?.[0] || '';
    const bottom = html.match(/<nav class="main-nav bottom-nav"[\s\S]*?<\/nav>/)?.[0] || '';
    for (const [label, href] of [['خانه', '#/home'], ['پیست‌ها', '#/resorts'], ['پیش‌بینی', '#/forecast'], ['درباره پروژه', '#/about']]) {
      assert.ok(desktop.includes(label) && desktop.includes(`href="${href}"`), `desktop nav missing ${label}`);
      assert.ok(bottom.includes(label) && bottom.includes(`href="${href}"`), `bottom nav missing ${label}`);
    }
    assert.equal((desktop.match(/<a /g) || []).length, 4);
    assert.equal((bottom.match(/<a /g) || []).length, 4);
  });

  it('contains the required views and home sections', () => {
    for (const id of ['view-home', 'view-resorts', 'view-forecast', 'view-about', 'home-best-pick', 'home-resorts', 'home-forecast', 'resorts-list', 'compare-panel', 'resort-detail', 'forecast', 'forecast-week', 'snow-panel', 'snow-forecast-panel']) {
      assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
    }
    assert.ok(html.includes('امروز کجا اسکی کنیم؟'));
    assert.ok(!html.includes('id="live-clock"'));
    assert.ok(!html.includes('id="best-pick"'));
  });

  it('does not load Tailwind, Lucide or theme switches and uses only Vazirmatn', () => {
    assert.ok(!html.includes('cdn.tailwindcss.com'));
    assert.ok(!html.includes('lucide'));
    assert.ok(!html.includes('theme-btn'));
    const css = ['css/themes.css', 'css/main.css', 'css/components.css'].map(read).join('\n');
    assert.ok(!/tailwind|lucide/i.test(html + css));
    const families = [...css.matchAll(/font-family:\s*([^;]+);/g)]
      .map((m) => m[1].trim())
      .filter((f) => f !== 'inherit');
    assert.ok(families.length > 0);
    for (const f of families) assert.ok(f.includes('Vazirmatn'), `unexpected font: ${f}`);
    assert.ok(!/linear-gradient|radial-gradient/i.test(css), 'decorative gradients must be gone');
    assert.ok(!/aurora-particle|snow-particle/.test(css));
  });

  it('uses the minimal palette and distinct status colours', () => {
    const themes = read('css/themes.css');
    for (const token of ['--navy', '--ice', '--bg:', '--surface:', '--ok:', '--warn:', '--bad:']) {
      assert.ok(themes.includes(token), `missing design token ${token}`);
    }
    const components = read('css/components.css');
    for (const cls of ['status-excellent', 'status-suitable', 'status-acceptable', 'status-unsuitable', 'status-doNotRecommend', 'status-unknown']) {
      assert.ok(components.includes(`.${cls}`), `missing status style ${cls}`);
    }
  });

  it('service worker precaches the new modules and illustrative resort assets', () => {
    const sw = read('service-worker.js');
    for (const p of [
      './js/resort-analysis.js', './js/decision.js', './js/router.js', './js/views.js',
      './js/analytics.js',
      './assets/resorts/tochal.png', './assets/resorts/dizin.png',
      './assets/resorts/darbandsar.png', './assets/resorts/shemshak.png',
      './assets/resorts/tochal-thumb.png', './assets/resorts/dizin-thumb.png',
      './assets/resorts/darbandsar-thumb.png', './assets/resorts/shemshak-thumb.png',
    ]) {
      assert.ok(sw.includes(`'${p}'`), `service worker missing ${p}`);
    }
    assert.ok(sw.includes("snowf-v14"));
    assert.ok(sw.includes('Promise.allSettled'), 'precache must tolerate a failed asset on mobile');
    assert.ok(sw.includes('self.skipWaiting()'), 'new worker must activate without waiting for all tabs to close');
  });

  it('manifest uses the redesign colours and keeps all icons', () => {
    const manifest = readJson('manifest.json');
    assert.equal(manifest.theme_color, '#16456d');
    assert.equal(manifest.background_color, '#f4f6f8');
    assert.equal(manifest.dir, 'rtl');
    assert.equal(manifest.icons.length, 3);
  });
});
