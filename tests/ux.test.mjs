import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import {
  faNum,
  fmtWindow,
  renderHero,
  renderForecastStrip,
  renderAnalysisWeek,
  renderResortDetail,
} from '../js/ui.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const day = (over = {}) => ({
  resortId: 'dizin',
  nameFa: 'دیزین',
  rank: 1,
  date: '2026-12-02',
  ski: 46,
  safety: 77,
  snowScore: 55,
  fresh24hCm: 6,
  wind: 12,
  visKm: 10,
  windowLabel: '13:00 تا 16:00',
  verdict: { verdict: 'caution', icon: '🟡', label: 'قابل اسکی با احتیاط' },
  ...over,
});

const station = {
  nameFa: 'قله', shortFa: 'قله', zone: 'summit', alt: 3600,
  failed: false, temp: -5, tempMin: -7, tempMax: -4, feelsLike: -9,
  wind: 12, gust: 20, windDir: 'شمال', visKm: 41, cloud: 40, humidity: 50,
  fresh24hCm: 6, depthCm: 41, depthKnown: true, precipMm: 0, probMax: 10,
  snowRateMax: 0, cape: 0, li: 2, uv: 3, sunrise: '06:45', sunset: '18:10',
  ski: { score: 46, factors: [] }, safety: { score: 77, factors: [], hardStops: [], flags: [] },
  snow: { score: 55, label: 'خیس', factors: [] }, risk: { band: 'low', label: 'کم', icon: '🟢', drivers: [] },
  refreeze: { likely: false }, rainOnSnow: { active: false }, freezingRain: { likely: false },
  windLoading: false, freezingReading: { text: null, cold: null },
  lens: { fa: 'شفاف', vlt: '80-95%', when: 'شب' }, lift: 'وضعیت نامشخص',
};

describe('Persian number rendering', () => {
  it('uses the Persian decimal separator, never the Latin dot', () => {
    assert.equal(faNum(-3.5, 1), '−۳٫۵');
    assert.equal(faNum(3.14), '۳٫۱');
    assert.ok(!faNum(3.14).includes('.'));
  });

  it('formats a time window as two isolated LTR values in reading order', () => {
    const html = fmtWindow('13:00 تا 16:00');
    assert.ok(html.includes('از '));
    assert.ok(html.includes(' تا '));
    assert.equal((html.match(/class="dir-ltr tnum"/g) || []).length, 2);
    assert.ok(html.indexOf('۱۳:۰۰') < html.indexOf('۱۶:۰۰'), 'start must come before end');
    assert.ok(!html.includes('13:00'), 'raw Latin times must not leak');
  });
});

describe('hero: one answer, one comparison table', () => {
  it('shows the three scores and a window, without the old blend "/۱۰"', () => {
    const html = renderHero({ mode: 'today', ranked: [day()], dateLabel: 'امروز' });
    assert.ok(html.includes('hero-compare'), 'the comparison table must exist');
    assert.ok(html.includes('🎿 کیفیت اسکی'));
    assert.ok(html.includes('🛡 ایمنی'));
    assert.ok(html.includes('❄️ وضعیت برف'));
    assert.ok(!html.includes('شاخص اولویت'), 'the unexplained blend must be gone');
    assert.ok(html.includes('dir-ltr tnum'), 'the window must be bidi-isolated');
  });

  it('is honest when every resort is rated avoid (no contradiction)', () => {
    const avoid = { verdict: 'avoid', icon: '🔴', label: 'نامناسب', reasons: ['دید بحرانی'] };
    const html = renderHero({
      mode: 'tomorrow',
      ranked: [day({ rank: 1, verdict: avoid }), day({ resortId: 'tochal', nameFa: 'توچال', rank: 2, verdict: avoid })],
      dateLabel: 'فردا',
    });
    assert.ok(html.includes('هیچ پیستی شرایط مناسب ندارد'));
    assert.ok(!html.includes('هیچ پیست پیشنهادی نمی‌شود'), 'the old contradictory copy must be gone');
    assert.ok(html.includes('hero-compare'), 'the table is still shown for transparency');
    assert.equal((html.match(/<tr/g) || []).length, 3, 'header + two resorts');
  });
});

describe('forecast rail is the day selector', () => {
  it('renders every day as a tab and marks the selected one', () => {
    const html = renderForecastStrip([
      { dayIndex: 0, label: 'امروز', dateShort: '۱۱ آذر', verdict: 'caution', ski: 46, safety: 77, fresh: 6, tmin: -7, tmax: -4 },
      { dayIndex: 1, label: 'فردا', dateShort: '۱۲ آذر', verdict: 'avoid', ski: 31, safety: 58, fresh: 0, tmin: -9, tmax: -5 },
    ], 1);
    assert.equal((html.match(/role="tab"/g) || []).length, 2);
    assert.ok(html.includes('aria-selected="true"'));
    assert.ok(html.includes('data-action="select-day"'));
    assert.ok(html.includes('<span class="dir-ltr">↓−۹°</span>'), 'negative temps must be isolated');
  });
});

describe('resort detail: one why block, compact stations', () => {
  const html = renderResortDetail({
    resort: { nameFa: 'دیزین', fullNameFa: 'پیست دیزین' },
    analysis: { ski: 46, safety: 77, snowScore: 55, fresh24hCm: 6, locations: [station] },
    verdict: { verdict: 'caution', icon: '🟡', label: 'قابل اسکی با احتیاط', reasons: [] },
    verdictsByLoc: [{ verdict: 'caution', icon: '🟡', label: 'قابل اسکی با احتیاط', reasons: [] }],
    bestWindow: { available: true, label: '13:00 تا 16:00', avgScore: 70, why: [] },
    bestElev: { available: false, reason: 'نامشخص' },
    why: { pros: ['x'], cons: [], notes: [] },
    confidence: { label: 'بالا', pct: 80, notes: [] },
    trend: { label: 'پایدار', detail: null },
    snowOpp: { score: 17, label: 'کم' },
    timeline: [],
    stale: false,
    updatedAt: Date.now(),
    lateDay: false,
    technical: { stations: [] },
    technicalLabel: '۱۱ آذر',
    dateLabel: 'امروز',
    dataQuality: { level: 'good' },
    risk: { band: 'low', label: 'کم', icon: '🟢' },
    minSafety: 77,
    minSafetyZone: 'قله',
    skiFactors: [],
    safetyFactors: [],
  });

  it('has exactly one "why this decision" disclosure', () => {
    assert.equal((html.match(/🧭 چرا این تصمیم؟/g) || []).length, 1);
  });

  it('shows a compact station table and keeps the big cards collapsed', () => {
    assert.ok(html.includes('station-table'));
    assert.ok(html.includes('جزئیات هر ایستگاه'));
    assert.ok(html.includes('<span class="dir-ltr tnum">−۵°</span>'), 'signed temps must be LTR');
  });

  it('keeps technical provenance collapsed', () => {
    const visible = html.split('<details')[0];
    assert.ok(!visible.includes('جزئیات فنی محاسبه'));
    assert.ok(html.includes('جزئیات فنی محاسبه'));
  });

  it('renders the week table as a collapsed disclosure', () => {
    const week = renderAnalysisWeek({
      resortName: 'دیزین',
      days: [{ dayIndex: 0, label: 'امروز', dateShort: '۱۱ آذر', verdict: 'caution', ski: 46, safety: 77, fresh: 6, windowLabel: '13:00 تا 16:00' }],
    });
    assert.ok(week.trimStart().startsWith('<details'));
    assert.ok(week.includes('جدول هفته'));
    assert.ok(week.includes('dir-ltr tnum'));
  });
});

describe('page structure', () => {
  it('removed the duplicate best-pick and day-selector sections', () => {
    const html = read('index.html');
    assert.ok(!html.includes('id="best-pick"'));
    assert.ok(!html.includes('id="day-selector-wrap"'));
    assert.ok(!html.includes('id="day-selector"'));
  });

  it('has a single forecast rail above the resort detail', () => {
    const html = read('index.html');
    const forecast = html.indexOf('id="forecast"');
    const detail = html.indexOf('id="resort-detail"');
    assert.ok(forecast > 0 && detail > forecast, 'forecast must come before the detail');
  });
});
