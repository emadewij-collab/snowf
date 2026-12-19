/**
 * SnowF — UI Layer: HTML string builders for the redesigned views.
 *
 * Pure presentation over the view models produced by js/decision.js:
 *   • no network, no scoring, no weather calculations here;
 *   • all user-facing text is Persian (RTL) and numbers use Persian digits;
 *   • missing / null values render as "—", never as a made-up 0.
 */

import { APP, RISK, VIEW, SNOWFORECAST } from './config.js';
import {
  esc, faNum, faText, fmtWindow, fmtDayMonth, fmtFull, dayLabel, fmtTime,
} from './ui.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const DASH = '—';

// ---------------------------------------------------------------- primitives
const fmtTemp = (v) =>
  isNum(v) ? `<span class="dir-ltr tnum">${faNum(Math.round(v))}°</span>` : DASH;
const fmtTempShort = (v, arrow = '') =>
  isNum(v) ? `<span class="dir-ltr tnum">${arrow}${faNum(Math.round(v))}°</span>` : DASH;
const fmtWind = (v) => (isNum(v) ? `${faNum(Math.round(v))} <span class="unit">km/h</span>` : DASH);
const fmtCm = (v) => (isNum(v) ? `${faNum(Math.round(v * 10) / 10)} <span class="unit">cm</span>` : DASH);
const fmtKm = (v) => (isNum(v) ? `${faNum(Math.round(v * 10) / 10)} <span class="unit">km</span>` : DASH);
const fmtPct = (v) => (isNum(v) ? `${faNum(Math.round(v))}٪` : DASH);

function bar(score, cls = '') {
  const pct = isNum(score) ? Math.max(0, Math.min(100, score)) : 0;
  return `<div class="bar ${cls}" aria-hidden="true"><span style="width:${pct}%"></span></div>`;
}

function statusBadge(status, { compact = false } = {}) {
  const id = status?.id || 'unknown';
  return `<span class="status-badge status-${esc(id)}${compact ? ' compact' : ''}">${esc(status?.label || 'اطلاعات کافی موجود نیست')}</span>`;
}

function statusLine(status, { small = false } = {}) {
  return `<div class="status-line${small ? ' small' : ''}">${statusBadge(status, { compact: small })}<p>${esc(status?.explanation || '')}</p></div>`;
}

function resortHref(id) {
  return `#/resorts/${encodeURIComponent(id)}`;
}

function favoriteButton(id, nameFa, favorites = []) {
  const fav = (favorites || []).includes(id);
  return `<button type="button" class="icon-btn fav-btn${fav ? ' is-fav' : ''}" data-action="toggle-fav" data-resort="${esc(id)}" aria-pressed="${fav}" aria-label="${fav ? 'حذف از علاقه‌مندی' : 'افزودن به علاقه‌مندی'} ${esc(nameFa)}" title="${fav ? 'حذف از علاقه‌مندی' : 'علاقه‌مندی'}">${fav ? '★' : '☆'}</button>`;
}

function metricBox(label, valueHtml, { cls = '', note = '' } = {}) {
  return `<div class="metric ${cls}">
    <div class="metric-label">${esc(label)}${note ? `<span class="prov-inline">${esc(note)}</span>` : ''}</div>
    <div class="metric-value tnum">${valueHtml}</div>
  </div>`;
}

// ---------------------------------------------------------------- weather pictograms
function snowflakeSvg(size = 24) {
  return `<svg viewBox="0 0 32 32" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M16 4v24M5.2 10l21.6 12M26.8 10L5.2 22"/>
    <path d="M16 8.5l-2.6-2.2M16 8.5l2.6-2.2M16 23.5l-2.6 2.2M16 23.5l2.6 2.2"/>
    <path d="M9.2 12.8l.4-3.4M9.2 12.8l-3.2-.8M22.8 19.2l-.4 3.4M22.8 19.2l3.2.8"/>
    <path d="M22.8 12.8l-.4-3.4M22.8 12.8l3.2-.8M9.2 19.2l.4 3.4M9.2 19.2l-3.2.8"/>
  </svg>`;
}

function skySvg(sky, size = 24) {
  const base = `viewBox="0 0 32 32" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  const cloud = (x = 0, y = 0, fill = '#ffffff') =>
    `<path transform="translate(${x} ${y})" d="M8 24h13.5a4.3 4.3 0 0 0 .6-8.55A5.8 5.8 0 0 0 11.2 14 4.6 4.6 0 0 0 8 24Z" fill="${fill}" stroke="currentColor"/>`;
  switch (sky) {
    case 'sunny':
      return `<svg ${base}>
        <circle cx="16" cy="16" r="5.2" fill="#f4d47c" stroke="#b78828"/>
        <path d="M16 3.5v3M16 25.5v3M3.5 16h3M25.5 16h3M7.2 7.2l2.1 2.1M22.7 22.7l2.1 2.1M24.8 7.2l-2.1 2.1M9.3 22.7l-2.1 2.1"/>
      </svg>`;
    case 'partly':
      return `<svg ${base}>
        <circle cx="21.5" cy="11.5" r="4.2" fill="#f4d47c" stroke="#b78828"/>
        <path d="M21.5 3.5v2M29 11.5h-2M27 5.5l-1.5 1.5M27 17.5l-1.5-1.5"/>
        ${cloud(-1, 1.5)}
      </svg>`;
    case 'cloudy':
      return `<svg ${base}>
        ${cloud(2, -2, '#dbeefa')}
        ${cloud(-1, 3, '#ffffff')}
      </svg>`;
    case 'snow':
      return `<svg ${base}>
        ${cloud(-1, -2)}
        <path d="M9 27v3M7.6 27.8l2.8 1.6M10.4 27.8l-2.8 1.6M16 27v3M14.6 27.8l2.8 1.6M17.4 27.8l-2.8 1.6M23 27v3M21.6 27.8l2.8 1.6M24.4 27.8l-2.8 1.6" stroke="#2b7bb9" stroke-width="1.4"/>
      </svg>`;
    case 'rain':
      return `<svg ${base}>
        ${cloud(-1, -3)}
        <path d="M10 26l-1.4 3.2M16.5 26l-1.4 3.2M23 26l-1.4 3.2" stroke="#2b7bb9" stroke-width="1.8"/>
      </svg>`;
    case 'fog':
      return `<svg ${base}>
        ${cloud(-1, -3)}
        <path d="M7 26h18M10 29.5h12"/>
      </svg>`;
    default:
      return `<svg ${base} stroke-dasharray="3 3">
        <circle cx="16" cy="16" r="10.5"/>
        <path d="M13 12.8a3.2 3.2 0 1 1 4.6 2.9c-1 .5-1.6 1.1-1.6 2.3M16 21.5v.2" stroke-dasharray="0"/>
      </svg>`;
  }
}

function skyIcon(weather, size = 24) {
  const sky = weather?.sky || 'unknown';
  const label = weather?.skyLabel || 'نامشخص';
  return `<span class="weather-icon sky-${esc(sky)}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${skySvg(sky, size)}</span>`;
}

function windSvg(weather, size = 24) {
  const bars = Math.max(0, Math.min(3, Number(weather?.windBars) || 0));
  const heights = [4, 7, 10];
  const barRects = heights
    .map((h, i) => `<rect x="${23 + i * 3}" y="${22 - h}" width="2.1" height="${h}" rx="1" fill="${i < bars ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1"/>`)
    .join('');
  return `<svg viewBox="0 0 32 32" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3.5 10h12a3 3 0 1 0-3-3"/>
    <path d="M3.5 15h15a3.2 3.2 0 1 1-3.2 3.2"/>
    <path d="M3.5 20h9"/>
    ${barRects}
  </svg>`;
}

function windIcon(weather, size = 24) {
  const label = weather?.windLabel || 'نامشخص';
  const level = weather?.windLevel || 'unknown';
  return `<span class="weather-icon wind-icon wind-${esc(level)}" role="img" aria-label="باد ${esc(label)}" title="باد ${esc(label)}">${windSvg(weather, size)}</span>`;
}

function weatherInline(weather, { size = 22, windSpeed = null, compact = false } = {}) {
  if (!weather) return '';
  const speed = isNum(windSpeed) ? ` <span class="dir-ltr tnum">${faNum(Math.round(windSpeed))}</span>` : '';
  return `<span class="weather-inline${compact ? ' compact' : ''}">
    <span class="weather-pill">${skyIcon(weather, size)}<span>${esc(weather.skyLabel || 'نامشخص')}</span></span>
    <span class="weather-pill">${windIcon(weather, size)}<span>باد ${esc(weather.windLabel || 'نامشخص')}${speed}</span></span>
  </span>`;
}

// ---------------------------------------------------------------- chrome
export function renderLastUpdate(freshness = {}, { offline = false } = {}) {
  const f = freshness || {};
  if (!f.hasData) {
    return `<span class="live-dot neutral"></span><span>داده‌ای دریافت نشده</span>`;
  }
  const time = f.latestAt ? fmtTime(f.latestAt) : DASH;
  const isOffline = offline || !!f.offline;
  if (isOffline) {
    return `<span class="live-dot warn"></span><span>آفلاین — داده‌های ذخیره‌شده (آخرین دریافت ${esc(time)})</span>`;
  }
  if (f.stale) {
    return `<span class="live-dot warn"></span><span>داده‌های ذخیره‌شده — آخرین دریافت ${esc(time)}</span>`;
  }
  const extra = f.anyError ? ' • برخی داده‌ها دریافت نشد' : '';
  return `<span class="live-dot ok"></span><span>آخرین به‌روزرسانی ${esc(time)}${extra}</span>`;
}

// ---------------------------------------------------------------- home: best pick
export function renderBestPickCard(model = {}) {
  const { bestPick, allAvoid, allUnknown, noPickStatus } = model;

  if (!bestPick && (allUnknown || !allAvoid)) {
    const st = noPickStatus || { id: 'unknown', label: 'اطلاعات کافی موجود نیست', explanation: 'داده‌ای برای این پیست در دسترس نیست؛ امتیازی اعلام نمی‌کنیم.' };
    return `<article class="card best-pick best-empty" data-state="unknown">
      <div class="eyebrow">بهترین انتخاب امروز</div>
      <h2>داده‌ای برای تصمیم‌گیری امروز موجود نیست</h2>
      ${statusLine(st)}
      <p class="muted">به‌محض دریافت داده‌ی هواشناسی، پیشنهاد امروز همین‌جا نمایش داده می‌شود. تا آن زمان امتیازی نمی‌سازیم.</p>
    </article>`;
  }

  if (!bestPick && allAvoid) {
    const st = noPickStatus || { id: 'unsuitable', label: 'شرایط نامناسب', explanation: 'برف کافی یا کیفیت مناسبی وجود ندارد؛ رفتن پیشنهاد نمی‌شود.' };
    return `<article class="card best-pick best-empty" data-state="all-avoid">
      <div class="eyebrow">بهترین انتخاب امروز</div>
      <h2>امروز هیچ پیستی شرایط مناسب ندارد</h2>
      ${statusLine(st)}
      <p class="muted">هیچ پیستی را به‌زور «بهترین» اعلام نمی‌کنیم. وضعیت هر پیست را پایین ببین یا روزهای آینده را در بخش پیش‌بینی بررسی کن.</p>
      <div class="actions"><a class="btn primary" href="#/forecast">دیدن روزهای آینده</a><a class="btn" href="#/compare">مقایسه پیست‌ها</a></div>
    </article>`;
  }

  const b = bestPick;
  const dateText = b.date ? fmtFull(b.date) : '';
  return `<article class="card best-pick status-edge-${esc(b.status.id)}" data-best-resort="${esc(b.resortId)}">
    <div class="best-pick-media">
      ${b.image ? `<img src="${esc(b.image)}" alt="${esc(b.imageAltFa || b.nameFa)}" loading="eager" decoding="async" width="640" height="360">` : ''}
    </div>
    <div class="best-pick-body">
      <div class="eyebrow">بهترین انتخاب امروز${dateText ? ` • ${esc(dateText)}` : ''}</div>
      <div class="best-pick-title">
        <h2><a href="${resortHref(b.resortId)}">${esc(b.nameFa)}</a></h2>
        <span class="muted">${b.regionFa ? esc(b.regionFa) : ''}${b.basics?.accessFa ? ` • ${esc(b.basics.accessFa)}` : ''}</span>
      </div>
      ${statusLine(b.status)}
      <div class="best-weather">${weatherInline(b.weather, { size: 22 })}</div>
      <div class="metrics-grid best-metrics">
        ${metricBox('کیفیت اسکی', faNum(b.ski), { note: 'برآورد' })}
        ${metricBox('ایمنی', faNum(b.safety), { note: 'برآورد' })}
        ${metricBox('دما', fmtTemp(b.temp), { note: 'مدل' })}
        ${metricBox('برف تازه ۲۴ ساعته', fmtCm(b.fresh24hCm), { note: 'مدل' })}
        ${metricBox('باد', fmtWind(b.wind), { note: 'مدل' })}
      </div>
      ${b.window?.available ? `<p class="best-window">بهترین بازه پیشنهادی: ${fmtWindow(b.window.label)}</p>` : ''}
      ${b.stale ? '<p class="stale-note">⚠️ این تصمیم بر اساس داده‌ی ذخیره‌شده است.</p>' : ''}
      <div class="actions">
        <a class="btn primary" href="${resortHref(b.resortId)}">جزئیات ${esc(b.nameFa)}</a>
      </div>
    </div>
  </article>`;
}

// ---------------------------------------------------------------- home / resorts list cards
function resortCard(card, { favorites = [] } = {}) {
  const c = card;
  // List thumbnails are only 92px wide; serve a web-sized PNG instead of the
  // full 960px illustration so mobile pages stay light.
  const thumb = c.image ? c.image.replace(/\.png(\?.*)?$/, '-thumb.png$1') : '';
  return `<article class="card resort-card status-edge-${esc(c.status.id)}" data-resort-card="${esc(c.resortId)}">
    <div class="resort-card-head">
      <a class="resort-thumb" href="${resortHref(c.resortId)}" aria-hidden="true" tabindex="-1">
        ${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async" width="96" height="56">` : ''}
      </a>
      <div class="resort-card-title">
        <h3><a href="${resortHref(c.resortId)}">${esc(c.nameFa)}</a></h3>
        <span class="muted">${c.regionFa ? esc(c.regionFa) : esc(c.nameEn || '')}</span>
      </div>
      ${favoriteButton(c.resortId, c.nameFa, favorites)}
    </div>
    <div class="resort-card-status">
      ${statusBadge(c.status, { compact: true })}
      <p class="status-explain">${esc(c.status.explanation)}</p>
    </div>
    <div class="resort-card-weather">${weatherInline(c.weather, { size: 18, compact: true })}</div>
    <dl class="mini-metrics">
      <div><dt>کیفیت اسکی</dt><dd class="tnum">${faNum(c.ski)}</dd></div>
      <div><dt>ایمنی</dt><dd class="tnum">${faNum(c.safety)}</dd></div>
      <div><dt>برف تازه ۲۴ساعته</dt><dd class="tnum">${isNum(c.fresh24hCm) ? `${faNum(Math.round(c.fresh24hCm * 10) / 10)} <span class="unit">cm</span>` : DASH}</dd></div>
      <div><dt>باد</dt><dd class="tnum">${isNum(c.wind) ? `${faNum(Math.round(c.wind))} <span class="unit">km/h</span>` : DASH}</dd></div>
    </dl>
  </article>`;
}

export function renderResortCardsSection(cards = [], { favorites = [], title = 'وضعیت پیست‌ها', subtitle = '', compareHref = '#/compare', compareLabel = 'مقایسه پیست‌ها' } = {}) {
  return `<div class="section-head">
      <div>
        <h2>${esc(title)}</h2>
        ${subtitle ? `<p class="muted">${esc(subtitle)}</p>` : ''}
      </div>
      ${compareHref ? `<a class="link-btn" href="${esc(compareHref)}">${esc(compareLabel)}</a>` : ''}
    </div>
    <div class="resort-grid">${(cards || []).map((c) => resortCard(c, { favorites })).join('')}</div>`;
}

// ---------------------------------------------------------------- day cards
function dayCard(d, { selected = false, mode = 'select', resortId = '' } = {}) {
  const label = dayLabel(d.dayIndex, d.date);
  const dateShort = d.date ? fmtDayMonth(d.date) : '';
  const actionAttrs = mode === 'goto'
    ? `data-action="goto-resort-day" data-resort="${esc(resortId || d.resortId)}" data-day="${d.dayIndex}"`
    : `data-action="select-day" data-day="${d.dayIndex}"`;
  const title = d.date ? fmtFull(d.date) : label;
  return `<button type="button" class="day-card${selected ? ' is-selected' : ''}${d.isBest ? ' is-best' : ''} status-edge-${esc(d.status.id)}" ${actionAttrs} aria-pressed="${selected}" title="${esc(title)}">
    <span class="day-card-head"><span class="day-card-title">${d.isBest ? '⭐ ' : ''}${esc(label)}</span><span class="day-card-date">${esc(dateShort)}</span></span>
    ${statusBadge(d.status, { compact: true })}
    <span class="day-card-weather">${weatherInline(d.weather, { size: 16, compact: true })}</span>
    <span class="day-card-metrics">
      <span class="dir-ltr tnum">🎿 ${faNum(d.ski)}</span>
      <span class="dir-ltr tnum">🛡 ${faNum(d.safety)}</span>
      <span class="dir-ltr tnum">❄️ ${isNum(d.fresh24hCm) ? faNum(Math.round(d.fresh24hCm * 10) / 10) : DASH}</span>
      <span>${fmtTempShort(d.tempMin, '↓')} ${fmtTempShort(d.tempMax, '↑')}</span>
    </span>
  </button>`;
}

export function renderHomeForecast(model = {}) {
  const forecast = model.forecast || [];
  return `<div class="section-head">
      <div>
        <h2>پیش‌بینی ${esc(model.forecastResortName || 'روزهای آینده')}</h2>
        <p class="muted">${faNum(VIEW.homeForecastDays)} روز آینده — برای جزئیات روی هر روز بزن</p>
      </div>
      <div class="head-links">
        <a class="link-btn" href="#/forecast?snow=1">کی برف میاد؟</a>
        <a class="link-btn" href="#/forecast">پیش‌بینی کامل</a>
      </div>
    </div>
    ${forecast.length
      ? `<div class="day-row">${forecast.map((d) => dayCard(d, { mode: 'goto', resortId: model.forecastResortId })).join('')}</div>`
      : '<p class="empty">داده‌ی پیش‌بینی برای روزهای آینده موجود نیست.</p>'}`;
}

// ---------------------------------------------------------------- resort detail
function provenanceBadge(kind) {
  const map = {
    model: ['مدل‌شده', 'provenance-model'],
    estimate: ['برآورد', 'provenance-estimate'],
    real: ['واقعی / اندازه‌گیری‌شده', 'provenance-real'],
  };
  const [label, cls] = map[kind] || map.estimate;
  return `<span class="provenance ${cls}">${label}</span>`;
}

function scoreBox(label, score, kind = 'estimate') {
  return `<div class="score-box">
    <div class="score-box-head"><span>${esc(label)}</span>${provenanceBadge(kind)}</div>
    <div class="score-value tnum">${faNum(score)}<span class="score-max">/۱۰۰</span></div>
    ${bar(score, score === null ? 'bar-unknown' : '')}
  </div>`;
}

function factorRows(factors = []) {
  if (!factors?.length) return '<p class="muted small">—</p>';
  return `<ul class="factor-list">${factors
    .map((f) => {
      const pts = f.points || 0;
      const cls = pts > 0 ? 'plus' : pts < 0 ? 'minus' : 'zero';
      const ptsText = pts > 0 ? `+${faNum(pts)}` : faNum(pts);
      return `<li><span>${faText(f.label)}</span><span class="factor-pts ${cls} tnum">${ptsText}</span></li>`;
    })
    .join('')}</ul>`;
}

function whyList(items = []) {
  if (!items?.length) return '<li class="muted">—</li>';
  return items.map((x) => `<li>${faText(x)}</li>`).join('');
}

function stationTable(stations = []) {
  if (!stations.length) return '<p class="muted">داده‌ای برای ایستگاه‌ها موجود نیست.</p>';
  const rows = stations.map((s) => {
    if (s.failed) {
      return `<tr>
        <td class="name-cell">ایستگاه ${faNum(s.index + 1)}</td>
        <td colspan="8" class="muted">داده دریافت نشد</td>
      </tr>`;
    }
    return `<tr>
      <td class="name-cell">${esc(s.nameFa)}<span class="sub tnum">${isNum(s.alt) ? `${faNum(s.alt)} m` : ''}</span></td>
      <td>${statusBadge(s.status, { compact: true })}</td>
      <td class="tnum">${faNum(s.ski)}</td>
      <td class="tnum">${faNum(s.safety)}</td>
      <td class="tnum">${faNum(s.snowScore)}</td>
      <td>${fmtTemp(s.temp)}</td>
      <td class="tnum">${isNum(s.wind) ? faNum(Math.round(s.wind)) : DASH}</td>
      <td class="tnum">${isNum(s.fresh24hCm) ? faNum(Math.round(s.fresh24hCm * 10) / 10) : DASH}</td>
      <td><button type="button" class="btn tiny" data-action="open-chart" data-loc="${s.index}" aria-label="نمودار ساعتی ${esc(s.nameFa)}">نمودار</button></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap">
    <table class="data-table station-table">
      <thead><tr>
        <th>ایستگاه</th><th>وضعیت</th><th>🎿</th><th>🛡</th><th>❄️</th><th>دما</th><th>باد</th><th>تازه</th><th>نمودار</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
  <p class="meta-note">🎿 کیفیت اسکی • 🛡 ایمنی • ❄️ وضعیت برف — از ۰ تا ۱۰۰ و برآوردی. ایمنی سنجش شرایط جوی است، نه پیش‌بینی رسمی بهمن.</p>`;
}

function technicalBlock(model = {}) {
  const t = model.technical;
  if (!t) return '';
  const stations = t.stations || [];
  const dq = t.dataQuality?.level || model.dataQuality?.level;
  const dqLabel = dq === 'good' ? 'خوب' : dq === 'limited' ? 'محدود' : dq === 'poor' ? 'ضعیف' : 'نامشخص';
  return `<details class="disclosure">
    <summary>جزئیات فنی محاسبه</summary>
    <div class="disclosure-body">
      <p><b>منبع داده:</b> ${esc(t.source || APP.dataSource)} — مدل <span dir="ltr">${esc(t.model || '')}</span> با شبکه‌ی حدود ${faNum(t.gridKm)} کیلومتر. ${provenanceBadge('model')}</p>
      <p><b>تصحیح ارتفاع:</b> دمای مدل با نرخ گرادیان ۶٫۵ درجه بر کیلومتر به ارتفاع واقعی هر ایستگاه منتقل می‌شود.</p>
      ${stations.length ? `<div class="table-wrap"><table class="data-table">
        <thead><tr><th>ایستگاه</th><th>ارتفاع</th><th>ارتفاع DEM</th><th>اصلاح دما</th></tr></thead>
        <tbody>${stations.map((s) => `<tr>
          <td class="name-cell">${esc(s.nameFa)}</td>
          <td class="tnum">${faNum(s.alt)} m</td>
          <td class="tnum">${isNum(s.demAlt) ? `${faNum(s.demAlt)} m` : DASH}</td>
          <td class="tnum">${s.delta === null || s.delta === undefined ? DASH : `<span class="dir-ltr">${s.delta > 0 ? '+' : '−'}${faNum(Math.abs(s.delta), 1)}°C</span>`}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : ''}
      ${t.sharedCell ? '<p><b>⚠️ محدودیت شبکه:</b> بعضی ایستگاه‌های این پیست در یک سلول شبکه‌ی مدل می‌افتند؛ باد و بارش آن‌ها یکسان است و فقط دما تفکیک می‌شود. پس «بهترین ارتفاع» در چنین پیستی نشانه‌ی داده‌ی مستقل نیست.</p>' : ''}
      ${isNum(t.minSafety) && t.minSafety < 55 ? `<p><b>کف ایمنی:</b> رأی نهایی با ضعیف‌ترین ایستگاه${t.minSafetyZone ? ` (${esc(t.minSafetyZone)})` : ''} محدود می‌شود: <span class="tnum">${faNum(t.minSafety)}/۱۰۰</span>.</p>` : ''}
      <p><b>کیفیت داده:</b> ${esc(dqLabel)}${isNum(t.missingCount) ? ` — ${faNum(t.missingCount)} متغیر کلیدی ناقص` : ''}${t.updatedAt ? ` • آخرین دریافت: ${esc(fmtTime(t.updatedAt))}${t.stale ? ' (ذخیره‌شده)' : ''}` : ''}</p>
      ${(t.confidenceNotes || []).length ? `<p><b>پایه توصیه پایین‌تر است چون:</b> ${faText(t.confidenceNotes.join(' • '))}</p>` : ''}
    </div>
  </details>`;
}

function roadCard(road, roadName = '') {
  if (!road || road.failed) return '';
  const cls = road.level === 'bad' ? 'road-bad' : road.level === 'caution' ? 'road-warn' : 'road-ok';
  const label = road.level === 'bad' ? 'نامساعد' : road.level === 'caution' ? 'احتیاط' : road.level === 'ok' ? 'عادی' : 'نامشخص';
  return `<article class="card road-card ${cls}">
    <div class="section-head"><h2>برآورد مسیر${roadName ? ` ${esc(roadName)}` : ''}</h2>${provenanceBadge('estimate')}</div>
    <p class="road-level">وضعیت جوی مسیر: <b>${esc(label)}</b></p>
    <ul class="bullet-list">${(road.notes || []).map((n) => `<li>${faText(n)}</li>`).join('')}</ul>
    <p class="meta-note">⚠️ ${esc(road.disclaimer || '')}</p>
  </article>`;
}

export function renderDetailLoading(resortName = '') {
  return `<div class="card loading-card">
    <div class="skeleton-line wide"></div>
    <div class="skeleton-line"></div>
    <p class="muted">در حال دریافت داده‌ی ${esc(resortName || 'پیست')}…</p>
  </div>`;
}

export function renderResortDetailView(model = {}, { road = null, roadName = '', favorites = [] } = {}) {
  const m = model;
  const status = m.status || { id: 'unknown', label: 'اطلاعات کافی موجود نیست', explanation: 'داده‌ای برای این پیست در دسترس نیست؛ امتیازی اعلام نمی‌کنیم.' };
  const dateText = m.date ? fmtFull(m.date) : '';
  const safe = !m.failed;
  const nameFa = m.nameFa || 'پیست';

  const hero = `<article class="card detail-hero status-edge-${esc(status.id)}" data-detail-resort="${esc(m.resortId || '')}">
    <div class="detail-hero-media">
      ${m.image ? `<img src="${esc(m.image)}" alt="${esc(m.imageAltFa || nameFa)}" loading="eager" decoding="async" width="640" height="360">` : ''}
    </div>
    <div class="detail-hero-body">
      <div class="eyebrow">${dateText ? `${esc(dateText)}` : esc(dayLabel(m.dayIndex || 0, ''))}${m.regionFa ? ` • ${esc(m.regionFa)}` : ''}</div>
      <div class="detail-title-row">
        <h1>${esc(m.fullNameFa || nameFa)}</h1>
        <div class="detail-actions">
          ${favoriteButton(m.resortId, nameFa, favorites)}
          <button type="button" class="icon-btn" data-action="share-resort" aria-label="اشتراک‌گذاری ${esc(nameFa)}" title="اشتراک‌گذاری">↗</button>
        </div>
      </div>
      ${statusLine(status)}
      <p class="meta-note">آخرین به‌روزرسانی: ${m.updatedAt ? esc(fmtTime(m.updatedAt)) : DASH}${m.stale ? ' • ⚠️ داده‌ی ذخیره‌شده' : ''}${m.partial ? ' • بعضی ایستگاه‌ها داده ندارند' : ''}</p>
      ${!safe ? `<div class="notice">داده‌ای برای این پیست دریافت نشد؛ به‌جای ساختن عدد، وضعیت را «نامشخص» نشان می‌دهیم.</div>
        <div class="actions"><button type="button" class="btn primary" data-action="retry">تلاش مجدد</button></div>` : `
      <div class="scores-grid">
        ${scoreBox('🎿 کیفیت اسکی', m.ski, 'estimate')}
        ${scoreBox('🛡 ایمنی', m.safety, 'estimate')}
        ${scoreBox('❄️ وضعیت برف', m.snowScore, 'estimate')}
      </div>
      <div class="planning-grid">
        ${metricBox('⏰ بهترین بازه', m.bestWindow?.label ? fmtWindow(m.bestWindow.label) : esc(m.bestWindowReason || DASH))}
        ${metricBox('🏔️ بهترین ارتفاع', m.bestElev?.nameFa ? esc(m.bestElev.nameFa) : DASH)}
        ${metricBox('📈 روند', m.trend?.label ? esc(m.trend.label) : 'روند نامشخص')}
        ${metricBox('❄️ فرصت برف', m.snowOpp ? `${faNum(m.snowOpp.score ?? 0)} <span class="unit">${esc(m.snowOpp.label || '')}</span>` : DASH, { note: 'برآورد' })}
      </div>
      <p class="meta-note">🎿 کیفیت اسکی = تجربه‌ی کلی • ❄️ وضعیت برف = جنس سطح • 🛡 ایمنی = سنجش ایمنی جوی (نه پیش‌بینی رسمی بهمن). اعداد برآوردی‌اند و جای تصمیم نهایی و گزارش رسمی پیست را نمی‌گیرند.</p>
      ${m.lateDay ? '<p class="notice">🌙 ساعات اسکی امروز تقریباً گذشته است؛ تحلیل بر اساس کل روز است. برای برنامه‌ریزی روزهای آینده را ببین.</p>' : ''}
      ${m.verdict?.safetyGate ? '<p class="notice danger">🛡 ایمنی اجازه‌ی توصیه‌ی مثبت نمی‌دهد؛ دلیلش را در «چرا این تصمیم؟» ببین.</p>' : ''}
      `}
    </div>
  </article>`;

  const skyHints = {
    sunny: 'آسمان صاف است',
    partly: 'کمی ابری است',
    cloudy: 'آسمان ابری است',
    snow: 'بارش برف پیش‌بینی می‌شود',
    rain: 'بارش باران پیش‌بینی می‌شود',
    fog: 'دید پایین است',
    unknown: 'وضعیت هوا نامشخص است',
  };
  const weather = safe ? `<section class="card">
    <div class="section-head">
      <h2>شرایط جوی</h2>
      ${provenanceBadge('model')}
    </div>
    <div class="weather-now">
      <div class="weather-now-item">
        <span class="weather-now-icon">${skyIcon(m.weather, 48)}</span>
        <div>
          <strong>${esc(m.weather?.skyLabel || 'نامشخص')}</strong>
          <span class="muted small">${esc(skyHints[m.weather?.sky] || skyHints.unknown)}</span>
        </div>
      </div>
      <div class="weather-now-item">
        <span class="weather-now-icon">${windIcon(m.weather, 44)}</span>
        <div>
          <strong>باد ${esc(m.weather?.windLabel || 'نامشخص')}</strong>
          <span class="muted small">${isNum(m.wind) ? `<span class="dir-ltr tnum">${faNum(Math.round(m.wind))} km/h</span>` : DASH}${isNum(m.gust) ? ` • گاست <span class="dir-ltr tnum">${faNum(Math.round(m.gust))} km/h</span>` : ''}</span>
        </div>
      </div>
    </div>
    <div class="weather-grid">
      ${metricBox('دما', fmtTemp(m.temp))}
      ${metricBox('احساس دما', fmtTemp(m.feelsLike))}
      ${metricBox('باد', fmtWind(m.wind))}
      ${metricBox('گاست باد', fmtWind(m.gust))}
      ${metricBox('دید', fmtKm(m.visKm))}
      ${metricBox('ابر', fmtPct(m.cloud))}
      ${metricBox('برف تازه ۲۴ساعته', fmtCm(m.fresh24hCm))}
      ${metricBox('عمق برف', m.depthKnown && isNum(m.depthCm) ? fmtCm(m.depthCm) : 'نامشخص')}
    </div>
    <p class="meta-note">داده‌های جوی پیش‌بینی مدل عددی Open-Meteo هستند (مدل‌شده) و اندازه‌گیری لحظه‌ای ایستگاه نیستند.</p>
  </section>` : '';

  const snow = safe ? `<section class="card">
    <div class="section-head">
      <h2>وضعیت سطح برف</h2>
      ${provenanceBadge('estimate')}
    </div>
    ${m.snowSurface
      ? `<div class="snow-surface">
          <strong>${esc(m.snowSurface.label || 'نامشخص')}</strong>
          <span class="tnum">امتیاز سطح: ${faNum(m.snowSurface.score)}</span>
        </div>`
      : '<p class="muted">وضعیت سطح برف نامشخص است.</p>'}
    <div class="flag-list">
      ${m.flags?.refreeze ? `<span class="flag warn">🧊 ${esc(m.flags.refreezeLabel || 'احتمال یخ‌زدگی شبانه')}</span>` : ''}
      ${m.flags?.rainOnSnow ? `<span class="flag bad">${faText(m.flags.rainOnSnowLabel || 'باران روی برف')}</span>` : ''}
      ${m.flags?.freezingRain ? `<span class="flag bad">${faText(m.flags.freezingRainLabel || 'احتمال باران یخ‌زده')}</span>` : ''}
    </div>
    <p class="meta-note">این وضعیت از داده‌ی مدل و قواعد فیزیکی برآورد می‌شود و اندازه‌گیری مستقیم سطح برف نیست.</p>
  </section>` : '';

  const provenance = `<section class="provenance-note" aria-label="تفکیک نوع داده">
    <div>${provenanceBadge('model')}<span>پیش‌بینی عددی هوا: دما، باد، دید، ابر و بارش.</span></div>
    <div>${provenanceBadge('estimate')}<span>مشتق از مدل: کیفیت اسکی، ایمنی، وضعیت سطح برف و ریسک جوی.</span></div>
    <div>${provenanceBadge('real')}<span>داده‌ی اندازه‌گیری‌شده‌ی زنده‌ی ایستگاه‌ها در این نسخه وجود ندارد.</span></div>
  </section>`;

  const dayRow = `<section class="card" id="detail-days" aria-label="پیش‌بینی روزهای آینده">
    <div class="section-head">
      <h2>پیش‌بینی روزهای آینده</h2>
      <span class="muted">${faNum((m.days || []).length)} روز — روی هر روز بزن</span>
    </div>
    ${(m.days || []).length
      ? `<div class="day-row">${m.days.map((d) => dayCard(d, { selected: d.dayIndex === m.dayIndex, mode: 'select' })).join('')}</div>`
      : '<p class="empty">داده‌ای برای روزهای آینده موجود نیست.</p>'}
  </section>`;

  const why = safe ? `<details class="disclosure">
    <summary>🧭 چرا این تصمیم؟</summary>
    <div class="disclosure-body">
      <div class="why-grid">
        <div><h3>✅ نقاط قوت</h3><ul class="bullet-list">${whyList(m.why?.pros)}</ul></div>
        <div><h3>⚠️ نقاط ضعف</h3><ul class="bullet-list">${whyList(m.why?.cons)}</ul></div>
        <div><h3>📌 نکات</h3><ul class="bullet-list">${whyList(m.why?.notes)}</ul></div>
      </div>
      <div class="why-grid two">
        <div><h3>عوامل کیفیت اسکی</h3>${factorRows(m.skiFactors)}</div>
        <div><h3>عوامل ایمنی</h3>${factorRows(m.safetyFactors)}</div>
      </div>
      <div class="chip-row">
        <span class="chip">🎯 پایه توصیه: <b>${esc(m.confidence?.label || 'نامشخص')}</b>${isNum(m.confidence?.pct) ? ` <span class="tnum">(${faNum(m.confidence.pct)}٪)</span>` : ''}</span>
        <span class="chip">📡 کیفیت داده: <b>${m.dataQuality?.level === 'good' ? 'خوب' : m.dataQuality?.level === 'limited' ? 'محدود' : m.dataQuality?.level === 'poor' ? 'ضعیف' : 'نامشخص'}</b></span>
        <span class="chip">⛰️ ریسک جوی: <b>${esc(m.risk?.label || 'نامشخص')}</b> (برآورد)</span>
      </div>
      <p class="meta-note">«پایه توصیه» احتمال درست بودن پیش‌بینی نیست؛ فقط کامل بودن و تازگی داده‌ها را نشان می‌دهد.</p>
      ${(m.confidence?.notes || []).length ? `<p class="meta-note">پایه پایین‌تر است چون: ${faText(m.confidence.notes.join(' • '))}</p>` : ''}
      <p class="meta-note">⚠️ ${esc(RISK.disclaimer)}</p>
    </div>
  </details>` : '';

  const stations = safe ? `<details class="disclosure">
    <summary>ایستگاه‌ها و جدول جزئیات</summary>
    <div class="disclosure-body">${stationTable(m.stations || [])}</div>
  </details>` : '';

  return `<div class="detail-view">
    <nav class="breadcrumb" aria-label="مسیر صفحه"><a href="#/resorts">پیست‌ها</a><span>/</span><span>${esc(nameFa)}</span></nav>
    ${hero}
    ${weather}
    ${snow}
    ${provenance}
    ${dayRow}
    ${why}
    ${stations}
    ${technicalBlock(m)}
    ${roadCard(road, roadName)}
  </div>`;
}

// ---------------------------------------------------------------- comparison
export function renderCompareView(model = {}) {
  const rows = model.rows || [];
  const sort = model.sort || 'default';
  const dateText = model.date ? fmtFull(model.date) : '';
  const sorts = [
    { id: 'default', label: 'پیشنهاد امروز' },
    { id: 'ski', label: 'بیشترین کیفیت اسکی' },
    { id: 'safety', label: 'بیشترین ایمنی' },
    { id: 'fresh', label: 'بیشترین برف تازه' },
    { id: 'wind', label: 'کمترین باد' },
  ];
  const sortBar = `<div class="sort-bar" role="group" aria-label="مرتب‌سازی مقایسه">
    ${sorts.map((s) => `<button type="button" class="sort-btn${sort === s.id ? ' is-active' : ''}" data-action="sort-compare" data-sort="${s.id}" aria-pressed="${sort === s.id}">${esc(s.label)}</button>`).join('')}
  </div>`;

  if (!rows.length) {
    return `<div class="section-head"><div><h2>مقایسه پیست‌ها</h2></div><a class="link-btn" href="#/resorts">بازگشت به پیست‌ها</a></div>
      <div class="card"><p class="empty">داده‌ای برای مقایسه موجود نیست.</p></div>`;
  }

  const cards = rows.map((r) => {
    const best = r.isBest || {};
    const cell = (label, valueHtml, isBest, kind = 'default') => `<div class="compare-metric${isBest ? ' is-best' : ''}${kind === 'wind' ? ' metric-wind' : ''}">
      <div class="compare-metric-label">${esc(label)}${isBest ? ' <span class="best-mark">بهترین</span>' : ''}</div>
      <div class="compare-metric-value tnum">${valueHtml}</div>
    </div>`;
    return `<article class="card compare-card status-edge-${esc(r.status.id)}" data-compare-resort="${esc(r.resortId)}">
      <div class="compare-card-head">
        <div>
          <h3><a href="${resortHref(r.resortId)}">${esc(r.nameFa)}</a></h3>
          <span class="muted">${r.regionFa ? esc(r.regionFa) : ''}</span>
        </div>
        ${statusBadge(r.status, { compact: true })}
      </div>
      <p class="status-explain">${esc(r.status.explanation)}</p>
      <div class="compare-weather">${weatherInline(r.weather, { size: 18, compact: true })}</div>
      <div class="compare-metrics">
        ${cell('❄️ برف تازه ۲۴ساعته', fmtCm(r.fresh24hCm), best.fresh)}
        ${cell('باد', `<span class="compare-wind">${windIcon(r.weather, 18)} ${fmtWind(r.wind)}</span><span class="wind-note">${esc(r.weather?.windLabel || 'نامشخص')}</span>`, best.wind, 'wind')}
        ${cell('🎿 کیفیت اسکی', faNum(r.ski), best.ski)}
        ${cell('🛡 ایمنی', faNum(r.safety), best.safety)}
      </div>
      <div class="actions"><a class="btn" href="${resortHref(r.resortId)}">جزئیات ${esc(r.nameFa)}</a></div>
    </article>`;
  }).join('');

  return `<div class="section-head">
      <div>
        <h2>مقایسه پیست‌ها</h2>
        <p class="muted">${dateText ? esc(dateText) : 'امروز'} — مقایسه‌ی برف تازه، باد، کیفیت اسکی و ایمنی</p>
      </div>
      <a class="link-btn" href="#/resorts">بازگشت به پیست‌ها</a>
    </div>
    ${sortBar}
    <div class="compare-grid">${cards}</div>
    <p class="meta-note">ایمنی سنجش شرایط جوی است و پیش‌بینی رسمی بهمن نیست. اعداد از ۰ تا ۱۰۰ و برآوردی‌اند؛ «—» یعنی داده‌ی کافی موجود نیست.</p>`;
}

// ---------------------------------------------------------------- forecast section
export function renderForecastResortSection(model = {}, { resorts = {}, order = [] } = {}) {
  const days = model.days || [];
  const switcher = order.length
    ? `<div class="resort-switcher" role="group" aria-label="انتخاب پیست">${order.map((id) => `<button type="button" class="chip-btn${id === model.selectedResortId ? ' is-active' : ''}" data-action="select-resort" data-resort="${esc(id)}" aria-pressed="${id === model.selectedResortId}">${esc(resorts[id]?.nameFa || id)}</button>`).join('')}</div>`
    : '';
  return `<div class="section-head">
      <div>
        <h2>پیش‌بینی ${esc(model.selectedResortName || 'پیست')}</h2>
        <p class="muted">۷ روز آینده — روی هر روز بزن تا جزئیات پیست باز شود</p>
      </div>
      ${model.selectedResortId ? `<a class="link-btn" href="${resortHref(model.selectedResortId)}">جزئیات کامل</a>` : ''}
    </div>
    ${switcher}
    ${days.length
      ? `<div class="day-row">${days.map((d) => dayCard(d, { mode: 'goto', resortId: model.selectedResortId })).join('')}</div>`
      : '<p class="empty">داده‌ی پیش‌بینی برای این پیست موجود نیست.</p>'}`;
}

export function renderWeekOverview(weekRows = []) {
  if (!weekRows.length) return `<div class="section-head"><h2>بهترین انتخاب هر روز</h2></div><p class="empty">داده‌ای برای هفته موجود نیست.</p>`;
  const cards = weekRows.map((row) => {
    const label = dayLabel(row.dayIndex, row.date);
    const dateShort = row.date ? fmtDayMonth(row.date) : '';
    if (row.unknown) {
      return `<article class="card week-card status-edge-unknown">
        <div class="week-card-head"><span class="day-card-title">${esc(label)}</span><span class="day-card-date">${esc(dateShort)}</span></div>
        ${statusBadge(row.status, { compact: true })}
      </article>`;
    }
    if (row.allAvoid) {
      return `<article class="card week-card status-edge-${esc(row.status.id)}">
        <div class="week-card-head"><span class="day-card-title">${esc(label)}</span><span class="day-card-date">${esc(dateShort)}</span></div>
        ${statusBadge(row.status, { compact: true })}
        <p class="status-explain">هیچ پیستی شرایط مناسب ندارد.</p>
      </article>`;
    }
    const b = row.best;
    return `<article class="card week-card status-edge-${esc(row.status.id)}">
      <div class="week-card-head"><span class="day-card-title">${esc(label)}</span><span class="day-card-date">${esc(dateShort)}</span></div>
      ${statusBadge(row.status, { compact: true })}
      <a class="week-best" href="${resortHref(b.resortId)}">${esc(b.nameFa)}</a>
      <div class="week-weather">${weatherInline(b.weather, { size: 18, compact: true })}</div>
      <div class="week-metrics tnum"><span class="dir-ltr">🎿 ${faNum(b.ski)}</span><span class="dir-ltr">🛡 ${faNum(b.safety)}</span></div>
      ${b.window?.available ? `<span class="muted small">${fmtWindow(b.window.label)}</span>` : ''}
    </article>`;
  }).join('');
  return `<div class="section-head"><div><h2>بهترین انتخاب هر روز</h2><p class="muted">هر روز فقط وقتی پیستی پیشنهاد می‌شود که شرایطش مناسب باشد</p></div></div>
    <div class="week-grid">${cards}</div>`;
}

export function renderSnowOutlook(snowDays = [], { resortName = '', horizonDays = APP.forecastDays } = {}) {
  if (!snowDays.length) {
    return `<div class="section-head"><h2>روزهای برفی پیش‌رو</h2></div>
      <div class="card"><p><b>تا ${faNum(horizonDays)} روز آینده، برف قابل توجهی برای ${esc(resortName || 'این پیست')} پیش‌بینی نمی‌شود.</b></p>
      <p class="muted">هوا ممکن است سرد بماند، اما سیگنال بارش برفی وجود ندارد؛ عددی هم به‌عنوان «روز برفی» نمی‌سازیم.</p></div>`;
  }
  const allMeasured = snowDays.every((d) => d.fresh > 0);
  const title = allMeasured ? 'بهترین روزهای برفی' : 'روزهای با احتمال برف';
  const medals = ['🥇', '🥈', '🥉'];
  const cards = snowDays.map((d, i) => {
    const label = dayLabel(d.dayIndex, d.date);
    const dateShort = d.date ? fmtDayMonth(d.date) : '';
    const medal = medals[i] || '';
    return `<button type="button" class="card snow-card status-edge-${esc(d.status.id)}" data-action="goto-resort-day" data-resort="${esc(d.resortId || '')}" data-day="${d.dayIndex}">
      <span class="day-card-head"><span class="day-card-title">${medal ? `${medal} ` : ''}${esc(label)}</span><span class="day-card-date">${esc(dateShort)}</span></span>
      <span class="snow-amount tnum">${d.fresh >= 1 ? `${faNum(d.fresh)} <span class="unit">cm برف</span>` : `<span class="dir-ltr">${faNum(d.prob)}٪</span> <span class="unit">احتمال بارش برفی</span>`}</span>
      ${d.weather ? `<span class="snow-weather">${weatherInline(d.weather, { size: 16, compact: true })}</span>` : ''}
      <span class="snow-meta tnum"><span class="dir-ltr">🎿 ${faNum(d.ski)}</span> <span class="dir-ltr">🛡 ${faNum(d.safety)}</span> <span class="dir-ltr">فرصت برف ${faNum(d.oppScore)}</span></span>
      ${statusBadge(d.status, { compact: true })}
    </button>`;
  }).join('');
  return `<div class="section-head"><div><h2>${title} ${esc(resortName)}</h2><p class="muted">بر اساس برفِ سردِ پیش‌بینی‌شده و شرایط باد و دما</p></div></div>
    <div class="snow-grid">${cards}</div>`;
}

/**
 * The interactive «کی برف میاد؟ / برف کو؟» section.
 * Answers over the full 16-day horizon, across all resorts or one resort.
 * Only days with a real snow signal (from buildForecastModel) are listed.
 */
export function renderSnowQuestion(model = {}, { open = false, scope = 'all', resorts = {}, order = [], horizonDays = APP.forecastDays } = {}) {
  const validScope = scope === 'all' || (Array.isArray(order) && order.includes(scope)) ? scope : 'all';
  const scopeName = resorts[validScope]?.nameFa || '';
  const entries = validScope === 'all'
    ? model.snowAll || []
    : (model.snowByResort || {})[validScope] || [];

  const chips = [
    `<button type="button" class="chip-btn${validScope === 'all' ? ' is-active' : ''}" data-action="snow-scope" data-scope="all" aria-pressed="${validScope === 'all'}">همه پیست‌ها</button>`,
    ...(order || []).map((id) => `<button type="button" class="chip-btn${validScope === id ? ' is-active' : ''}" data-action="snow-scope" data-scope="${esc(id)}" aria-pressed="${validScope === id}">${esc(resorts[id]?.nameFa || id)}</button>`),
  ].join('');

  let answer = '';
  if (open) {
    if (!entries.length) {
      const target = validScope === 'all' ? 'هیچ‌کدام از پیست‌ها' : esc(scopeName || 'این پیست');
      const noData = model.snowScanned === 0;
      answer = `<div class="snow-summary">
        <span class="snow-summary-icon">${snowflakeSvg(28)}</span>
        <div>
          ${noData
            ? `<strong>داده‌ای برای بررسی بارش برف در ${faNum(horizonDays)} روز آینده در دسترس نیست.</strong>
               <p class="muted small">بدون داده‌ی هواشناسی نمی‌توان گفت برف می‌آید یا نه؛ به‌جای حدس زدن، «نامشخص» می‌ماند.</p>`
            : `<strong>تا ${faNum(horizonDays)} روز آینده برای ${target} برف قابل توجهی پیش‌بینی نمی‌شود.</strong>
               <p class="muted small">هوا ممکن است سرد بماند، اما سیگنال بارش برفی وجود ندارد؛ عددی هم به‌عنوان «روز برفی» نمی‌سازیم.</p>`}
        </div>
      </div>`;
    } else {
      const nearest = entries[0];
      const nearestLabel = dayLabel(nearest.dayIndex, nearest.date);
      const nearestDate = nearest.date ? fmtDayMonth(nearest.date) : '';
      const nearestWhere = validScope === 'all' ? ` — ${esc(nearest.resortName || '')}` : '';
      const nearestText = nearest.fresh >= 0.5
        ? `نزدیک‌ترین برف: ${esc(nearestLabel)}${nearestDate ? ` ${esc(nearestDate)}` : ''}${nearestWhere} — ${faNum(nearest.fresh)} سانتی‌متر برف`
        : `نزدیک‌ترین احتمال برف: ${esc(nearestLabel)}${nearestDate ? ` ${esc(nearestDate)}` : ''}${nearestWhere} — ${faNum(nearest.prob)}٪ احتمال بارش برفی`;
      const cards = entries.slice(0, 6).map((d, i) => {
        const label = dayLabel(d.dayIndex, d.date);
        const dateShort = d.date ? fmtDayMonth(d.date) : '';
        const isNearest = i === 0;
        return `<button type="button" class="card snow-card${isNearest ? ' is-nearest' : ''} status-edge-${esc(d.status?.id || 'unknown')}" data-action="goto-resort-day" data-resort="${esc(d.resortId || '')}" data-day="${d.dayIndex}">
          <span class="day-card-head"><span class="day-card-title">${isNearest ? '❄️ ' : ''}${esc(label)}</span><span class="day-card-date">${esc(dateShort)}</span></span>
          ${validScope === 'all' ? `<span class="snow-resort">${esc(d.resortName || '')}</span>` : ''}
          ${d.weather ? `<span class="snow-weather">${weatherInline(d.weather, { size: 16, compact: true })}</span>` : ''}
          <span class="snow-amount tnum">${d.fresh >= 0.5 ? `${faNum(d.fresh)} <span class="unit">cm برف</span>` : `<span class="dir-ltr">${faNum(d.prob)}٪</span> <span class="unit">احتمال بارش برفی</span>`}</span>
          <span class="snow-meta tnum">${isNum(d.ski) ? `<span class="dir-ltr">🎿 ${faNum(d.ski)}</span>` : ''}${isNum(d.safety) ? ` <span class="dir-ltr">🛡 ${faNum(d.safety)}</span>` : ''} <span class="dir-ltr">فرصت برف ${faNum(d.oppScore)}</span></span>
          ${statusBadge(d.status, { compact: true })}
        </button>`;
      }).join('');
      answer = `<div class="snow-summary">
        <span class="snow-summary-icon">${snowflakeSvg(28)}</span>
        <div>
          <strong>${nearestText}</strong>
          <p class="muted small">${entries.length > 6 ? `${faNum(entries.length - 6)} روز برفی دیگر هم در ${faNum(horizonDays)} روز آینده هست.` : 'فقط روزهایی که سیگنال واقعی بارش برف دارند نمایش داده می‌شوند.'}</p>
        </div>
      </div>
      <div class="snow-grid">${cards}</div>`;
    }
  }

  return `<div class="card snow-question${open ? ' is-open' : ''}">
    <div class="snow-question-head">
      <span class="snow-question-icon" aria-hidden="true">${snowflakeSvg(28)}</span>
      <div class="snow-question-title">
        <h2>کی برف میاد؟ <span class="snow-badge">برف کو؟</span></h2>
        <p class="muted">تا ${faNum(horizonDays)} روز آینده کدام روز و کدام پیست برفی است؟</p>
      </div>
      <button type="button" class="btn primary" data-action="toggle-snow" aria-expanded="${open}" aria-controls="snow-answer">${open ? 'بستن' : 'بزن ببین کی برف میاد'}</button>
    </div>
    <div id="snow-answer" class="snow-answer${open ? '' : ' hidden'}" aria-live="polite">
      ${open ? `<div class="resort-switcher" role="group" aria-label="انتخاب پیست برای پیش‌بینی برف">${chips}</div>${answer}` : ''}
    </div>
  </div>`;
}

/**
 * Official free Snow-Forecast.com embeddable widget for one resort.
 * Loaded only after a user click (privacy / no third-party cookies on page load)
 * and never used as numeric input for SnowF scores.
 */
export function renderSnowForecastPanel(resortId, { nameFa = '', open = false, offline = false } = {}) {
  const slug = SNOWFORECAST.slugs?.[resortId] || '';
  const label = nameFa || resortId || 'پیست';
  if (!slug) {
    return `<div class="card snow-forecast-panel">
      <div class="sf-head">
        <div class="sf-title"><h2>منبع دوم: <span class="dir-ltr">Snow-Forecast.com</span></h2></div>
      </div>
      <p class="muted small">برای این پیست ویجت رایگان Snow-Forecast تعریف نشده است.</p>
    </div>`;
  }
  const widgetUrl = `${SNOWFORECAST.origin}/resorts/${encodeURIComponent(slug)}/forecasts/widget/${SNOWFORECAST.elevation}/${SNOWFORECAST.units}`;
  const fullUrl = `${SNOWFORECAST.origin}/resorts/${encodeURIComponent(slug)}/6day/mid?utm_source=embeddable&utm_medium=widget&utm_campaign=${encodeURIComponent(slug)}`;
  const showFrame = !!open && !offline;
  let body;
  if (showFrame) {
    body = `<div class="sf-widget-wrap" dir="ltr" lang="en">
        <iframe class="sf-widget-frame" src="${esc(widgetUrl)}" title="${esc(`پیش‌بینی Snow-Forecast برای ${label}`)}" width="100%" height="380" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>
      </div>
      <p class="sf-attribution"><a href="${esc(fullUrl)}" target="_blank" rel="noopener noreferrer">مشاهده پیش‌بینی کامل ${esc(label)} در <span class="dir-ltr">Snow-Forecast.com</span></a></p>`;
  } else if (offline) {
    body = `<div class="snow-summary">
        <div>
          <strong>ویجت Snow-Forecast به اینترنت نیاز دارد.</strong>
          <p class="muted small">در حالت آفلاین داده‌های ذخیره‌شده‌ی Open-Meteo نمایش داده می‌شوند؛ این منبع مستقل بارگذاری نمی‌شود.</p>
        </div>
      </div>`;
  } else {
    body = `<p class="muted small sf-intro">این ویجت رسمی و رایگان <span class="dir-ltr">Snow-Forecast.com</span> است و مستقل از Open-Meteo بارگذاری می‌شود؛ خرابی یا قطع آن روی پیش‌بینی اصلی و امتیازها اثری ندارد. نمودار شش‌روزه‌ی برف و بارش را برای سه ارتفاع نشان می‌دهد. چون ویجت رایگان داده‌ی عددی قابل‌خواندن در اختیار برنامه نمی‌گذارد، اختلاف عددی با Open-Meteo محاسبه نمی‌شود و در امتیازدهی ادغام نمی‌شود.</p>`;
  }
  return `<div class="card snow-forecast-panel${showFrame ? ' is-open' : ''}" data-sf-resort="${esc(resortId)}">
    <div class="sf-head">
      <div class="sf-title">
        <h2>منبع دوم: <span class="dir-ltr">Snow-Forecast.com</span> <span class="snow-badge">ویجت رایگان</span></h2>
        <p class="muted">${esc(label)} — سه ارتفاع، شش روز، برف و بارش</p>
      </div>
      <button type="button" class="btn" data-action="toggle-snow-forecast" aria-expanded="${showFrame}" aria-controls="sf-widget-slot">${showFrame ? 'بستن Snow-Forecast' : 'نمایش از Snow-Forecast'}</button>
    </div>
    <div id="sf-widget-slot" class="sf-widget-slot" aria-live="polite">${body}</div>
  </div>`;
}
