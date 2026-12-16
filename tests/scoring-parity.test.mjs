/**
 * Characterization / scoring parity tests.
 *
 * The redesign must not silently change the weather/scoring engines. These
 * fixtures were captured from the 3.3.0 engine BEFORE the presentation and
 * data-layer work started; any change to a score, verdict, window, risk band
 * or explanation shows up here immediately.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { analyzeLocationDay, analyzeResortDay } from '../js/analysis.js';
import { decide, findBestWindow, bestElevation, explainWhy, confidenceFor } from '../js/recommendation.js';
import { snowOpportunity } from '../js/comparison.js';
import { coldSnowfall, dayHourRows } from '../js/weather.js';
import { makePayload } from './helpers.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/scoring-baseline.json'), 'utf8'));

const ZONES = [
  { alt: 3600, nameFa: 'قله', shortFa: 'قله', zone: 'summit' },
  { alt: 3000, nameFa: 'میانی', shortFa: 'میانی', zone: 'mid' },
  { alt: 2650, nameFa: 'پایین', shortFa: 'پایین', zone: 'low' },
];

function runScenario(payload, day = 0) {
  const locs = ZONES.map((z) => analyzeLocationDay(payload, day, z));
  const resort = analyzeResortDay(locs, { resortId: 'dizin', nameFa: 'دیزین', fullNameFa: 'پیست دیزین', dayIndex: day });
  const verdict = decide({
    ski: resort.ski, safety: resort.safety, minSafety: resort.minSafety, minSafetyZone: resort.minSafetyZone,
    depthCm: resort.depthCm, hardStops: resort.hardStops, riskBand: resort.risk?.band,
  });
  const rep = locs.find((a) => !a.failed && a.zone === 'summit') || locs[0];
  const window = findBestWindow(rep._hours, null, resort.depthCm);
  const elev = bestElevation(locs);
  const why = explainWhy({
    ski: { factors: rep.ski.factors },
    safety: { factors: rep.safety.factors, hardStops: rep.safety.hardStops, capApplied: rep.safety.capApplied },
    snow: { label: rep.snow.label, score: rep.snow.score },
    risk: resort.risk, flags: resort.flags, depthCm: resort.depthCm,
  });
  const confidence = confidenceFor({ dayIndex: day, missingVars: 0, stale: false, contradiction: false, lateDay: false, sharedCell: true });
  const opp = snowOpportunity({
    freshCm: payload.daily.snowfall_sum[day],
    coldSnowCm: coldSnowfall(dayHourRows(payload, day)),
    probPct: payload.daily.precipitation_probability_max[day],
    tempMaxC: payload.daily.temperature_2m_max[day],
    gustKmh: payload.daily.wind_gusts_10m_max[day],
    persistCold: payload.daily.temperature_2m_max[day + 1] !== null && payload.daily.temperature_2m_max[day + 1] <= 1,
  });
  return {
    locs: locs.map((a) => ({
      zone: a.zone, failed: a.failed, temp: a.temp, tempMin: a.tempMin, tempMax: a.tempMax,
      wind: a.wind, gust: a.gust, visKm: a.visKm, fresh24hCm: a.fresh24hCm, depthCm: a.depthCm,
      ski: a.ski.score, safety: a.safety.score, snow: a.snow.score, snowCategory: a.snow.category,
      risk: a.risk.band,
      flags: { refreeze: a.refreeze.likely, rainOnSnow: a.rainOnSnow.active, freezingRain: a.freezingRain.likely },
    })),
    resort: {
      failed: resort.failed, ski: resort.ski, safety: resort.safety, snowScore: resort.snowScore,
      fresh24hCm: resort.fresh24hCm, depthCm: resort.depthCm, minSafety: resort.minSafety,
      minSafetyZone: resort.minSafetyZone, risk: resort.risk?.band, hardStops: resort.hardStops,
    },
    verdict: { verdict: verdict.verdict, reasons: verdict.reasons, safetyGate: verdict.safetyGate },
    window: { available: window.available, start: window.start ?? null, end: window.end ?? null, label: window.label ?? null, avgScore: window.avgScore ?? null },
    bestElev: { available: elev.available, zone: elev.zone ?? null, verdict: elev.verdict ?? null, sharedCell: elev.sharedCell ?? null },
    why, confidence,
    snowOpp: { score: opp.score, label: opp.label, hasSignal: opp.hasSignal, coldSnowCm: opp.coldSnowCm },
  };
}

const powder = makePayload({
  days: 3,
  hourly: { snowfall: (d, h) => (d === 0 && h < 6 ? 1.5 : 0) },
  daily: { snowfall_sum: (d) => (d === 0 ? 9 : 0) },
});
const storm = makePayload({
  days: 3,
  hourly: { snowfall: () => 2.5, wind_speed_10m: () => 60, wind_gusts_10m: () => 95, visibility: () => 800, temperature_2m: () => -4 },
  daily: { snowfall_sum: () => 45 },
});
const rain = makePayload({
  days: 3,
  hourly: { rain: (d, h) => (h >= 7 && h <= 16 ? 0.5 : 0), temperature_2m: () => 1.5 },
  daily: { rain_sum: () => 4, temperature_2m_max: () => 3 },
});
const fog = makePayload({ days: 3, hourly: { visibility: () => 600 } });
const refreeze = makePayload({
  days: 3,
  hourly: { temperature_2m: (d, h) => (h < 6 ? -6 : h <= 9 ? -2 : 0) },
  daily: { temperature_2m_max: (d) => (d === 0 ? 4 : 0) },
});

describe('scoring parity with 3.3.0 (characterization fixtures)', () => {
  it('powder day keeps its exact scores, verdict, window and explanations', () => {
    assert.deepEqual(runScenario(powder), BASELINE.powder);
  });
  it('storm day keeps the safety collapse and hard stops', () => {
    assert.deepEqual(runScenario(storm), BASELINE.storm);
  });
  it('rain-on-snow keeps wet surface and exact safety/ski scores', () => {
    assert.deepEqual(runScenario(rain), BASELINE.rain);
  });
  it('fog keeps caution verdict and visibility penalties', () => {
    assert.deepEqual(runScenario(fog), BASELINE.fog);
  });
  it('refreeze day 1 keeps the refrozen surface and scores', () => {
    assert.deepEqual(runScenario(refreeze, 1), BASELINE.refreezeDay1);
  });
});
