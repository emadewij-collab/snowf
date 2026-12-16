/**
 * SnowF — Processing Layer: resort × day analysis bundle.
 *
 * Pure orchestration over the scoring engines:
 *   raw station payloads → analyzeLocationDay → analyzeResortDay →
 *   verdict + best window/elevation + why + confidence + technical provenance.
 *
 * No DOM, no network, no app state: the controller passes station entries in.
 * This is the exact assembly that used to live inside app.js (scoring parity is
 * guarded by tests/scoring-parity.test.mjs and tests/resort-analysis.test.mjs).
 */

import { APP, MODEL } from './config.js';
import { assessDataQuality, isNum, inSkiWindow, dayHourRows, coldSnowfall } from './weather.js';
import { analyzeLocationDay, analyzeResortDay } from './analysis.js';
import {
  decide, findBestWindow, bestElevation, explainWhy,
  confidenceFor, trendFromHourly, hourlySkiScore, sharedGridCell,
} from './recommendation.js';
import { snowOpportunity } from './comparison.js';

function validStation(st) {
  return st && !st.error && st.data ? st : null;
}

function worstDQ(dqs) {
  const order = { good: 0, limited: 1, poor: 2 };
  return dqs.slice().sort((a, b) => (order[b?.level] ?? 2) - (order[a?.level] ?? 2))[0] || { level: 'poor' };
}

/**
 * Snow opportunity for a station's first location on a given day.
 * Replicates the documented rule: only hours below freezing count as snow.
 */
export function buildOpportunity(st, day) {
  const station = validStation(st);
  if (!station) return { score: 0, label: 'نامشخص', factors: [], capped: false, freshCm: 0, probPct: 0, hasSignal: false };
  const d = station.data.daily || {};
  const g = (arr, i) => (Array.isArray(arr) && typeof arr[i] === 'number' ? arr[i] : null);
  const fresh = g(d.snowfall_sum, day) ?? 0;
  const prob = g(d.precipitation_probability_max, day) ?? 0;
  const tmax = g(d.temperature_2m_max, day);
  const gust = g(d.wind_gusts_10m_max, day) ?? 0;
  const nextMax = g(d.temperature_2m_max, day + 1);
  const coldSnow = coldSnowfall(dayHourRows(station.data, day));
  return snowOpportunity({
    freshCm: fresh,
    coldSnowCm: coldSnow,
    probPct: prob,
    tempMaxC: tmax,
    gustKmh: gust,
    persistCold: nextMax !== null && nextMax <= 1,
  });
}

/**
 * Full analysis bundle for one resort × one day.
 *
 * @param {object} args
 *   { resortId, resort, stations, day, nowHour }
 *   stations: array (one per location) of { data, updatedAt, stale, grid } | { error } | null
 *   nowHour: current Tehran hour (0–23) — for day 0 the past ski hours are skipped
 */
export function analyzeResortBundle({ resortId, resort, stations = [], day = 0, nowHour = null } = {}) {
  const fromHour = day === 0 && nowHour !== null ? nowHour : null;
  const resortMeta = resort || {};
  const locations = Array.isArray(resortMeta.locations) ? resortMeta.locations : [];

  const locs = locations.map((loc, i) => {
    const st = validStation(stations[i]);
    const dq = st ? assessDataQuality(st.data) : { missingHourly: [], missingDaily: [], level: 'poor', total: 99 };
    const a = analyzeLocationDay(st ? st.data : null, day, loc, { fromHour });
    a._dq = dq;
    a._updatedAt = st ? st.updatedAt : 0;
    a._stale = st ? !!st.stale : false;
    if (st && st.grid) a.grid = st.grid;
    return a;
  });

  const resortA = analyzeResortDay(locs, {
    resortId,
    nameFa: resortMeta.nameFa || '',
    fullNameFa: resortMeta.fullNameFa || '',
    dayIndex: day,
  });
  const bundle = { resortMeta, locs, resort: resortA, day };

  if (!resortA.failed) {
    const verdict = decide({
      ski: resortA.ski,
      safety: resortA.safety,
      minSafety: resortA.minSafety,
      minSafetyZone: resortA.minSafetyZone,
      depthCm: resortA.depthCm,
      hardStops: resortA.hardStops,
      riskBand: resortA.risk?.band,
    });
    bundle.verdict = verdict;
    bundle.verdictsByLoc = locs.map((a) =>
      a.failed ? null : decide({ ski: a.ski.score, safety: a.safety.score, depthCm: a.depthCm, hardStops: a.safety.hardStops, riskBand: a.risk.band })
    );

    const elev = bestElevation(locs);
    bundle.bestElev = elev;
    const winLoc = (elev.available && locs.find((a) => !a.failed && a.zone === elev.zone)) || locs.find((a) => !a.failed);
    const depthForHours = winLoc ? winLoc.depthCm : null;
    bundle.bestWindow = winLoc ? findBestWindow(winLoc._hours, fromHour, depthForHours) : { available: false };
    bundle.windowLoc = winLoc || null;

    bundle.timeline = winLoc
      ? winLoc._hours
          .filter((r) => inSkiWindow(r.hour))
          .map((r) => ({
            hour: r.hour,
            temp: isNum(r.temp) ? Math.round(r.temp) : null,
            wind: isNum(r.wind) ? Math.round(r.wind) : null,
            snowfall: r.snowfall,
            rain: r.rain,
            cloud: r.cloud,
            score: hourlySkiScore(r, depthForHours).score,
          }))
      : [];

    const tLoc = locs.find((a) => !a.failed && a.zone === 'summit') || winLoc;
    bundle.trend = tLoc
      ? trendFromHourly(
          tLoc._hours.filter((r) => isNum(r.hour)).map((r) => ({ hour: r.hour, score: hourlySkiScore(r, tLoc.depthCm).score })),
          nowHour
        )
      : { dir: 'unknown', label: 'روند نامشخص', detail: null };

    const rep = locs.find((a) => !a.failed && a.zone === 'summit') || locs.find((a) => !a.failed);
    bundle.why = explainWhy({
      ski: rep ? { factors: rep.ski.factors } : null,
      safety: rep ? { factors: rep.safety.factors, hardStops: rep.safety.hardStops, capApplied: rep.safety.capApplied } : null,
      snow: rep ? { label: rep.snow.label, score: rep.snow.score } : null,
      risk: resortA.risk,
      flags: resortA.flags,
      depthCm: resortA.depthCm,
    });
    bundle.skiFactors = rep ? rep.ski.factors : [];
    bundle.safetyFactors = rep ? rep.safety.factors : [];

    const missingVars = Math.min(9, locs.reduce((s, a) => s + (a._dq?.total || 0), 0));
    const stale = locs.some((a) => a._stale);
    const lateDay = locs.some((a) => !a.failed && a.lateDay);
    const contradiction = rep && isNum(rep.probMax) && rep.probMax >= 70 && (rep.fresh24hCm || 0) === 0 && (rep.precipMm || 0) === 0;
    const sharedCell = sharedGridCell(locs);
    bundle.sharedCell = sharedCell;
    bundle.confidence = confidenceFor({ dayIndex: day, missingVars, stale, contradiction, lateDay, sharedCell });
    bundle.dataQuality = worstDQ(locs.map((a) => a._dq));
    bundle.updatedAt = Math.max(...locs.map((a) => a._updatedAt || 0));
    bundle.stale = stale;
    bundle.lateDay = lateDay;

    bundle.technical = {
      source: APP.dataSource,
      model: MODEL.name,
      gridKm: MODEL.gridKm,
      sharedCell,
      stations: locs.filter((a) => !a.failed).map((a) => ({
        nameFa: a.nameFa,
        alt: a.alt,
        demAlt: a.heightCorrection?.demAlt ?? (isNum(a.grid?.elevation) ? Math.round(a.grid.elevation) : null),
        delta: a.heightCorrection?.applied ? a.heightCorrection.delta : null,
      })),
      minSafety: resortA.minSafety,
      minSafetyZone: resortA.minSafetyZone,
      dataQuality: bundle.dataQuality,
      missingCount: missingVars,
      confidenceNotes: bundle.confidence?.notes || [],
      updatedAt: bundle.updatedAt,
      stale,
    };

    bundle.snowOpp = buildOpportunity(stations[0], day);
  }

  return bundle;
}
