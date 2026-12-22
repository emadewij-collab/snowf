/**
 * Self-contained HTML for the private admin console.
 *
 * Served only at the secret ADMIN_PATH by the Worker. Everything is inline
 * (no CDN, no external fonts, no external scripts) so the strict CSP works
 * offline and no third party sees admin traffic.
 */

export function renderAdminConsole({ nonce }) {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
<meta name="referrer" content="no-referrer">
<title>کنسول مدیریت برف‌کو</title>
<style nonce="${nonce}">
:root {
  --navy: #16456d; --navy-deep: #0f3150; --ice: #e8f1f8; --bg: #f4f6f8;
  --surface: #ffffff; --surface-soft: #f8fafc; --border: #dbe4ec;
  --text: #14212e; --muted: #5d6f80; --ok: #1d7a4d; --ok-bg: #e6f4ec;
  --warn: #9a5b00; --warn-bg: #fff4df; --bad: #a92b24; --bad-bg: #fdecea;
  --radius: 14px; --shadow: 0 8px 24px rgba(15, 49, 80, 0.07);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  background: var(--bg); color: var(--text);
  font-family: Tahoma, "Segoe UI", system-ui, -apple-system, sans-serif;
  font-size: 14px; line-height: 1.75; min-height: 100vh;
}
.hidden { display: none !important; }
.wrap { max-width: 1120px; margin: 0 auto; padding: 18px 14px 40px; }
.panel {
  background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--radius); box-shadow: var(--shadow);
}
button, input { font-family: inherit; font-size: inherit; }
button { cursor: pointer; }
.btn {
  border: 1px solid var(--border); background: var(--surface); color: var(--navy-deep);
  border-radius: 10px; padding: 8px 14px; font-weight: 700; min-height: 40px;
}
.btn:hover { background: var(--surface-soft); }
.btn.primary { background: var(--navy); border-color: var(--navy); color: #fff; }
.btn.primary:hover { background: var(--navy-deep); }
.btn.small { padding: 4px 10px; min-height: 34px; font-size: 12px; }
.btn:disabled { opacity: 0.55; cursor: default; }
input[type="password"] {
  width: 100%; border: 1px solid var(--border); border-radius: 10px;
  padding: 10px 12px; min-height: 44px; background: var(--surface-soft);
  color: var(--text); direction: ltr; text-align: left;
}
input[type="password"]:focus { outline: 3px solid rgba(22, 69, 109, 0.2); border-color: var(--navy); }
.muted { color: var(--muted); }
.small { font-size: 12px; }

/* login */
.login-wrap { min-height: 78vh; display: flex; align-items: center; justify-content: center; }
.login-card { width: 100%; max-width: 420px; padding: 26px 22px; }
.login-card h1 { margin: 0 0 4px; font-size: 20px; color: var(--navy-deep); }
.login-card p { margin: 0 0 16px; color: var(--muted); font-size: 13px; }
.login-card label { display: block; font-weight: 700; margin-bottom: 6px; font-size: 13px; }
.login-card .btn { width: 100%; margin-top: 12px; }
.login-error { margin-top: 10px; color: var(--bad); background: var(--bad-bg); border-radius: 10px; padding: 8px 12px; font-size: 12px; }
.lock { width: 44px; height: 44px; border-radius: 12px; background: var(--ice); color: var(--navy); display: flex; align-items: center; justify-content: center; margin-bottom: 12px; }
.lock svg { width: 24px; height: 24px; }

/* header */
.top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
.brand h1 { margin: 0; font-size: 20px; color: var(--navy-deep); }
.brand p { margin: 2px 0 0; color: var(--muted); font-size: 12px; }
.top-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.updated { font-size: 11px; color: var(--muted); }
.alert { border-radius: 12px; padding: 10px 14px; margin-bottom: 12px; background: var(--bad-bg); color: var(--bad); border: 1px solid #f0c4c0; font-size: 13px; }
.alert.ok { background: var(--ok-bg); color: var(--ok); border-color: #b9dfc9; }

/* cards */
.cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-bottom: 14px; }
.stat { padding: 14px; }
.stat .label { color: var(--muted); font-size: 12px; margin-bottom: 4px; }
.stat .value { font-size: 24px; font-weight: 800; color: var(--navy-deep); line-height: 1.3; }
.stat .sub { color: var(--muted); font-size: 11px; margin-top: 2px; }
.stat.accent { background: linear-gradient(135deg, #16456d, #1c5a8c); border-color: #16456d; }
.stat.accent .label, .stat.accent .sub { color: #cfe2f2; }
.stat.accent .value { color: #fff; }

.grid { display: grid; grid-template-columns: 1fr; gap: 12px; margin-top: 12px; }
.section { padding: 14px 16px; }
.section h2 { margin: 0 0 10px; font-size: 15px; color: var(--navy-deep); }
.section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.section-head h2 { margin: 0; }

/* chart */
.chart { display: flex; align-items: flex-end; gap: 6px; height: 190px; padding: 18px 4px 0; overflow-x: auto; direction: ltr; }
.bar-col { flex: 1 1 0; min-width: 22px; display: flex; flex-direction: column; align-items: center; gap: 4px; height: 100%; justify-content: flex-end; }
.bar-val { font-size: 9px; color: var(--muted); direction: rtl; }
.bar-track { width: 100%; max-width: 26px; flex: 1 1 auto; display: flex; align-items: flex-end; background: var(--ice); border-radius: 6px 6px 3px 3px; overflow: hidden; }
.bar-fill { width: 100%; background: linear-gradient(180deg, #2e7db3, #16456d); border-radius: 6px 6px 0 0; min-height: 3px; }
.bar-label { font-size: 9px; color: var(--muted); direction: rtl; white-space: nowrap; }

/* lists */
.list { display: flex; flex-direction: column; gap: 9px; }
.row { display: flex; flex-direction: column; gap: 3px; }
.row-head { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; font-size: 13px; }
.row-head .name { font-weight: 700; overflow-wrap: anywhere; }
.row-head .count { color: var(--navy); font-weight: 800; white-space: nowrap; direction: ltr; }
.track { height: 6px; border-radius: 999px; background: var(--ice); overflow: hidden; }
.track > span { display: block; height: 100%; border-radius: 999px; background: var(--navy); }
.empty { color: var(--muted); font-size: 12px; padding: 6px 0; }

/* status */
.source { border-top: 1px solid var(--border); padding-top: 10px; margin-top: 10px; }
.source:first-of-type { border-top: 0; padding-top: 0; margin-top: 0; }
.source-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.source-name { font-weight: 800; }
.badge { display: inline-flex; align-items: center; border-radius: 999px; padding: 2px 9px; font-size: 11px; font-weight: 700; }
.badge.ok { background: var(--ok-bg); color: var(--ok); }
.badge.warn { background: var(--warn-bg); color: var(--warn); }
.badge.bad { background: var(--bad-bg); color: var(--bad); }
.badge.neutral { background: var(--ice); color: var(--navy); }
.kv { display: grid; grid-template-columns: 1fr; gap: 2px; margin-top: 4px; font-size: 12px; color: var(--muted); }
.kv b { color: var(--text); font-weight: 600; }
.note { margin-top: 10px; padding: 10px 12px; border-radius: 10px; background: var(--surface-soft); border: 1px dashed var(--border); color: var(--muted); font-size: 11px; }
.pill-row { display: flex; gap: 6px; flex-wrap: wrap; }
.pill { background: var(--surface-soft); border: 1px solid var(--border); border-radius: 999px; padding: 2px 9px; font-size: 11px; color: var(--muted); }

@media (min-width: 640px) {
  .cards { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .grid .wide { grid-column: 1 / -1; }
}
</style>
</head>
<body>
<main class="wrap">
  <section id="login-view" class="login-wrap hidden">
    <form id="login-form" class="panel login-card" autocomplete="off">
      <div class="lock" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.2" fill="currentColor"/></svg>
      </div>
      <h1>کنسول مدیریت برف‌کو</h1>
      <p>این صفحه خصوصی است؛ برای دیدن آمار وارد شوید.</p>
      <label for="admin-token">رمز ورود</label>
      <input id="admin-token" type="password" name="token" autocomplete="current-password" required>
      <button id="login-btn" class="btn primary" type="submit">ورود به کنسول</button>
      <div id="login-error" class="login-error hidden" role="alert"></div>
    </form>
  </section>

  <section id="dash-view" class="hidden">
    <header class="top">
      <div class="brand">
        <h1>کنسول مدیریت برف‌کو</h1>
        <p>آمار بازدید و وضعیت سامانه — صفحه خصوصی</p>
      </div>
      <div class="top-actions">
        <span id="updated" class="updated"></span>
        <button id="refresh-btn" class="btn small" type="button">به‌روزرسانی</button>
        <button id="logout-btn" class="btn small" type="button">خروج</button>
      </div>
    </header>

    <div id="dash-alert" class="alert hidden" role="status"></div>

    <div id="cards" class="cards"></div>

    <section class="panel section">
      <div class="section-head">
        <h2>روند بازدید ۱۴ روز اخیر</h2>
        <span class="muted small">بازدید صفحه و بازدیدکننده تقریبی</span>
      </div>
      <div id="chart" class="chart"></div>
    </section>

    <div class="grid">
      <section class="panel section">
        <h2>صفحات پربازدید (۳۰ روز)</h2>
        <div id="pages-list" class="list"></div>
      </section>
      <section class="panel section">
        <h2>پیست‌های پربازدید (۳۰ روز)</h2>
        <div id="resorts-list" class="list"></div>
      </section>
      <section class="panel section">
        <h2>منابع ورودی (۳۰ روز)</h2>
        <div id="referrers-list" class="list"></div>
      </section>
      <section class="panel section">
        <h2>دستگاه‌ها (۳۰ روز)</h2>
        <div id="devices-list" class="list"></div>
      </section>
      <section class="panel section">
        <h2>کشورها (۳۰ روز)</h2>
        <div id="countries-list" class="list"></div>
      </section>
      <section class="panel section">
        <h2>ساعت‌های پربازدید (۳۰ روز)</h2>
        <div id="hours-list" class="list"></div>
      </section>
      <section class="panel section wide">
        <div class="section-head">
          <h2>وضعیت سامانه و منابع داده</h2>
          <span id="worker-badge" class="badge neutral"></span>
        </div>
        <div id="sources"></div>
        <div class="note">
          آمار به‌صورت تجمیعی و بدون ذخیره‌ی IP خام، User-Agent یا کوکی تحلیلی نگهداری می‌شود.
          بازدیدکننده‌ی یکتا تقریبی است و نگهداری داده‌ها <span id="retention-note">۹۰</span> روز است. این صفحه در سایت عمومی لینک نشده و فقط از مسیر خصوصی Worker باز می‌شود.
        </div>
        <div class="pill-row" style="margin-top:10px">
          <span class="pill">منطقه زمانی: <span id="tz-pill">Asia/Tehran</span></span>
          <span class="pill">نگهداری: <span id="retention-pill">۹۰</span> روز</span>
          <span class="pill">KV: SNOWF_CACHE</span>
        </div>
      </section>
    </div>
  </section>
</main>

<script nonce="${nonce}">
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var loginView = $('login-view');
  var dashView = $('dash-view');
  var loginForm = $('login-form');
  var loginError = $('login-error');
  var dashAlert = $('dash-alert');
  var refreshBtn = $('refresh-btn');
  var logoutBtn = $('logout-btn');
  var state = { loading: false };
  var ADMIN_BASE = location.pathname.replace(/\\/+$/, '');

  var PAGE_LABELS = {
    home: 'خانه', resorts: 'پیست‌ها', compare: 'مقایسه',
    forecast: 'پیش‌بینی', about: 'درباره پروژه'
  };
  var RESORT_LABELS = {
    tochal: 'توچال', dizin: 'دیزین', darbandsar: 'دربندسر', shemshak: 'شمشک'
  };
  var DEVICE_LABELS = { mobile: 'موبایل', desktop: 'دسکتاپ', tablet: 'تبلت', unknown: 'نامشخص' };
  var COUNTRY_LABELS = {
    IR: 'ایران', AE: 'امارات', TR: 'ترکیه', US: 'آمریکا', CA: 'کانادا',
    DE: 'آلمان', GB: 'بریتانیا', FR: 'فرانسه', SE: 'سوئد', NL: 'هلند',
    AU: 'استرالیا', AT: 'اتریش', IT: 'ایتالیا', ES: 'اسپانیا', CH: 'سوئیس',
    JP: 'ژاپن', CN: 'چین', RU: 'روسیه', IN: 'هند', GE: 'گرجستان', QA: 'قطر',
    KW: 'کویت', SA: 'عربستان', OM: 'عمان', BH: 'بحرین', AZ: 'آذربایجان'
  };
  var STATUS_LABELS = {
    ok: 'سالم', degraded: 'ناقص / کش قدیمی', error: 'خطا', unknown: 'نامشخص',
    stale: 'قدیمی', credentials_required: 'نیازمند کلید', no_data: 'بدون داده'
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function faNum(value) {
    var n = Number(value);
    if (!isFinite(n)) n = 0;
    try { return new Intl.NumberFormat('fa-IR').format(n); }
    catch (e) { return String(n); }
  }
  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    try {
      return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' }).format(d);
    } catch (e) { return iso; }
  }
  function fmtDay(dateKey) {
    var parts = String(dateKey || '').split('-').map(Number);
    if (parts.length !== 3) return dateKey || '';
    var d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    try {
      return new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d);
    } catch (e) { return dateKey; }
  }
  function statusClass(status) {
    if (status === 'ok') return 'ok';
    if (status === 'degraded' || status === 'stale' || status === 'credentials_required') return 'warn';
    if (status === 'error') return 'bad';
    return 'neutral';
  }
  function statusLabel(status) { return STATUS_LABELS[status] || status || 'نامشخص'; }

  function showLogin(message) {
    dashView.classList.add('hidden');
    loginView.classList.remove('hidden');
    if (message) {
      loginError.textContent = message;
      loginError.classList.remove('hidden');
    } else {
      loginError.classList.add('hidden');
      loginError.textContent = '';
    }
    try { $('admin-token').focus(); } catch (e) {}
  }
  function showDash() {
    loginView.classList.add('hidden');
    dashView.classList.remove('hidden');
    loginError.classList.add('hidden');
    loginError.textContent = '';
  }
  function setDashAlert(text, ok) {
    if (!text) { dashAlert.classList.add('hidden'); return; }
    dashAlert.textContent = text;
    dashAlert.className = 'alert' + (ok ? ' ok' : '');
  }

  function api(path, options) {
    var opts = options || {};
    opts.credentials = 'same-origin';
    opts.cache = 'no-store';
    return fetch(ADMIN_BASE + path, opts).then(function (res) {
      return res.text().then(function (text) {
        var body = null;
        try { body = text ? JSON.parse(text) : null; } catch (e) {}
        if (!res.ok) {
          var err = new Error((body && body.error && body.error.message) || 'Request failed');
          err.status = res.status;
          err.code = body && body.error && body.error.code;
          throw err;
        }
        return body;
      });
    });
  }

  function renderCards(data) {
    var today = data.today || {};
    var week = data.last7 || {};
    var month = data.last30 || {};
    var all = data.allTime || {};
    var items = [
      { label: 'بازدید امروز', value: faNum(today.views), sub: 'بازدیدکننده تقریبی: ' + faNum(today.uniqueVisitors), accent: true },
      { label: 'بازدید ۷ روز اخیر', value: faNum(week.views), sub: 'بازدیدکننده تقریبی: ' + faNum(week.uniqueVisitors) },
      { label: 'بازدید ۳۰ روز اخیر', value: faNum(month.views), sub: 'بازدیدکننده تقریبی: ' + faNum(month.uniqueVisitors) },
      { label: 'کل دوره نگهداری', value: faNum(all.views), sub: faNum(all.uniqueVisitors) + ' بازدیدکننده در ' + faNum(all.activeDays) + ' روز فعال' }
    ];
    $('cards').innerHTML = items.map(function (it) {
      return '<div class="panel stat' + (it.accent ? ' accent' : '') + '">' +
        '<div class="label">' + esc(it.label) + '</div>' +
        '<div class="value">' + esc(it.value) + '</div>' +
        '<div class="sub">' + esc(it.sub) + '</div></div>';
    }).join('');
  }

  function renderChart(data) {
    var days = (data.daily || []).slice(-14);
    var max = 1;
    days.forEach(function (d) { if (Number(d.views) > max) max = Number(d.views); });
    var html = days.map(function (d) {
      var views = Number(d.views) || 0;
      var pct = Math.max(3, Math.round((views / max) * 100));
      var title = fmtDay(d.date) + ': ' + faNum(views) + ' بازدید، ' + faNum(d.uniqueVisitors) + ' بازدیدکننده تقریبی';
      return '<div class="bar-col" title="' + esc(title) + '">' +
        '<div class="bar-val">' + esc(views ? faNum(views) : '') + '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="height:' + pct + '%"></div></div>' +
        '<div class="bar-label">' + esc(fmtDay(d.date)) + '</div></div>';
    }).join('');
    $('chart').innerHTML = html || '<div class="empty">هنوز بازدیدی ثبت نشده است.</div>';
  }

  function renderList(targetId, items, labelFn, emptyText) {
    var el = $(targetId);
    if (!items || !items.length) {
      el.innerHTML = '<div class="empty">' + esc(emptyText || 'داده‌ای ثبت نشده است.') + '</div>';
      return;
    }
    var max = 1;
    items.forEach(function (it) { if (Number(it.views) > max) max = Number(it.views); });
    el.innerHTML = items.map(function (it) {
      var pct = Math.max(4, Math.round((Number(it.views) / max) * 100));
      return '<div class="row"><div class="row-head"><span class="name">' + esc(labelFn(it)) + '</span>' +
        '<span class="count">' + esc(faNum(it.views)) + '</span></div>' +
        '<div class="track"><span style="width:' + pct + '%"></span></div></div>';
    }).join('');
  }

  function renderHours(hours) {
    var list = (hours || []).map(function (count, hour) { return { hour: hour, count: Number(count) || 0 }; });
    list.sort(function (a, b) { return b.count - a.count || a.hour - b.hour; });
    list = list.filter(function (x) { return x.count > 0; }).slice(0, 6);
    renderList(
      'hours-list',
      list.map(function (x) { return { label: String(x.hour).padStart(2, '0') + ':۰۰–' + String((x.hour + 1) % 24).padStart(2, '0') + ':۰۰', views: x.count }; }),
      function (it) { return it.label; },
      'هنوز داده‌ای برای ساعت‌ها نیست.'
    );
  }

  function renderSources(data) {
    var system = data.system || {};
    var worker = system.worker || {};
    var wb = $('worker-badge');
    wb.textContent = 'Worker ' + (worker.name || 'snowf-api') + ' v' + (worker.version || '');
    wb.className = 'badge neutral';
    var sources = system.sources || [];
    $('sources').innerHTML = system.sourcesUnavailable
      ? '<div class="empty">وضعیت منابع در دسترس نیست؛ کمی بعد دوباره تلاش کنید.</div>'
      : sources.map(function (s) {
      var meta = [];
      meta.push('<div><b>نقش:</b> ' + esc(s.role || '—') + '</div>');
      meta.push('<div><b>آخرین به‌روزرسانی:</b> ' + esc(fmtDateTime(s.updatedAt)) + '</div>');
      meta.push('<div><b>آخرین تلاش:</b> ' + esc(fmtDateTime(s.lastAttemptAt)) + '</div>');
      meta.push('<div><b>آخرین موفقیت:</b> ' + esc(fmtDateTime(s.lastSuccessAt)) + '</div>');
      if (s.cache && s.cache.ttlMinutes) meta.push('<div><b>TTL کش:</b> ' + esc(faNum(s.cache.ttlMinutes)) + ' دقیقه</div>');
      if (s.lastError) meta.push('<div><b>آخرین خطا:</b> ' + esc(s.lastError) + '</div>');
      return '<div class="source"><div class="source-head">' +
        '<span class="source-name">' + esc(s.name || s.id) + '</span>' +
        '<span class="badge ' + statusClass(s.status) + '">' + esc(statusLabel(s.status)) + '</span>' +
        '</div><div class="kv">' + meta.join('') + '</div></div>';
    }).join('') || '<div class="empty">منبعی یافت نشد.</div>';
  }

  function render(data) {
    state.data = data;
    renderCards(data);
    renderChart(data);
    renderList('pages-list', data.pages, function (it) {
      if (String(it.path).indexOf('resort:') === 0) {
        var slug = String(it.path).slice(7);
        return 'جزئیات ' + (RESORT_LABELS[slug] || slug);
      }
      return PAGE_LABELS[it.path] || it.path;
    }, 'هنوز بازدیدی ثبت نشده است.');
    renderList('resorts-list', data.resorts, function (it) { return RESORT_LABELS[it.slug] || it.slug; }, 'هنوز بازدیدی از پیست‌ها ثبت نشده است.');
    renderList('referrers-list', data.referrers, function (it) {
      if (it.host === 'direct') return 'ورود مستقیم';
      if (it.host === 'other') return 'سایر دامنه‌ها';
      return it.host;
    }, 'داده‌ای ثبت نشده است.');
    renderList('devices-list', data.devices, function (it) { return DEVICE_LABELS[it.type] || it.type; }, 'داده‌ای ثبت نشده است.');
    renderList('countries-list', data.countries, function (it) { return COUNTRY_LABELS[it.code] || it.code || 'نامشخص'; }, 'داده‌ای ثبت نشده است.');
    renderHours(data.hours);
    renderSources(data);
    var retention = faNum(Number(data.retentionDays) || 90);
    if ($('retention-note')) $('retention-note').textContent = retention;
    if ($('retention-pill')) $('retention-pill').textContent = retention;
    if ($('tz-pill')) $('tz-pill').textContent = String(data.timezone || 'Asia/Tehran');
    var warnings = [];
    if (data.partial) {
      warnings.push('خواندن ' + faNum(data.failedDays) + ' روز از آمار ناموفق بود؛ اعداد نمایش‌داده‌شده ممکن است ناقص باشند.');
    }
    if (data.system && data.system.sourcesUnavailable) {
      warnings.push('خواندن وضعیت منابع داده ناموفق بود.');
    }
    if (data.today && data.today.capped) {
      warnings.push('سقف ثبت بازدید امروز (' + faNum(data.today.writeCap) + ') پر شده است؛ آمار امروز ناقص می‌ماند تا فردا.');
    }
    setDashAlert(warnings.join(' '), false);
    $('updated').textContent = 'آخرین به‌روزرسانی: ' + fmtDateTime(data.generatedAt);
  }

  function loadStats() {
    if (state.loading) return;
    state.loading = true;
    refreshBtn.disabled = true;
    setDashAlert('');
    api('/stats').then(function (body) {
      if (!body || !body.ok || !body.data) throw new Error('Bad response');
      showDash();
      render(body.data);
    }).catch(function (err) {
      if (err && err.status === 401) {
        showLogin('');
      } else {
        setDashAlert('دریافت آمار ناموفق بود. ' + (err && err.message ? err.message : ''));
        if (state.data) showDash();
        else showLogin('');
      }
    }).finally(function () {
      state.loading = false;
      refreshBtn.disabled = false;
    });
  }

  loginForm.addEventListener('submit', function (event) {
    event.preventDefault();
    var token = $('admin-token').value;
    if (!token) return;
    var btn = $('login-btn');
    btn.disabled = true;
    loginError.classList.add('hidden');
    api('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: token })
    }).then(function () {
      $('admin-token').value = '';
      return loadStats();
    }).catch(function (err) {
      var msg = 'رمز ورود نادرست است.';
      if (err && err.status === 429) msg = 'تلاش‌های ناموفق زیاد بود؛ کمی بعد دوباره تلاش کنید.';
      else if (err && err.status === 404) msg = 'کنسول روی سرور فعال نیست.';
      else if (err && err.status === 413) msg = 'درخواست ورود بیش از حد مجاز بزرگ است.';
      else if (err && err.status === 503) msg = 'ذخیره‌سازی نشست روی سرور در دسترس نیست؛ کمی بعد دوباره تلاش کنید.';
      else if (!err || !err.status) msg = 'ارتباط با سرور برقرار نشد؛ دوباره تلاش کنید.';
      showLogin(msg);
    }).finally(function () {
      btn.disabled = false;
    });
  });

  refreshBtn.addEventListener('click', function () { loadStats(); });
  logoutBtn.addEventListener('click', function () {
    api('/logout', { method: 'POST' }).catch(function () {}).finally(function () {
      state.data = null;
      showLogin('');
    });
  });

  loadStats();
})();
</script>
</body>
</html>`;
}
