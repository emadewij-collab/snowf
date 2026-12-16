/**
 * SnowF — tiny hash router (pure).
 *
 * Four main sections: خانه (#/home), پیست‌ها (#/resorts), پیش‌بینی (#/forecast),
 * درباره پروژه (#/about). Sub-routes: resort detail (#/resorts/<id>) and
 * comparison (#/compare). Hash routing works on static hosts (GitHub Pages)
 * without any server rewrite.
 */

function parseDay(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export function parseRoute(hash = '') {
  const raw = String(hash || '').replace(/^#\/?/, '').trim();
  if (!raw) return { name: 'home' };
  const [pathPart, queryPart = ''] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean).map((s) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  });
  const head = (segments[0] || '').toLowerCase();
  const query = new URLSearchParams(queryPart);

  if (head === 'home' || head === '') return { name: 'home' };
  if (head === 'resorts' || head === 'resort') {
    const day = parseDay(query.get('day'));
    if (segments[1]) {
      const route = { name: 'resort', resortId: segments[1] };
      if (day !== null) route.day = day;
      return route;
    }
    return { name: 'resorts' };
  }
  if (head === 'compare') {
    const day = parseDay(query.get('day'));
    return day !== null ? { name: 'compare', day } : { name: 'compare' };
  }
  if (head === 'forecast') {
    const day = parseDay(query.get('day'));
    const out = { name: 'forecast' };
    if (day !== null) out.day = day;
    if (query.get('resort')) out.resortId = query.get('resort');
    if (query.get('snow') === '1') out.snow = true;
    return out;
  }
  if (head === 'about') return { name: 'about' };
  return { name: 'home' };
}

export function routeToHash(route = { name: 'home' }) {
  const withDay = (head, extra = '') => {
    const params = new URLSearchParams();
    if (Number.isInteger(route.day) && route.day >= 0) params.set('day', String(route.day));
    for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v);
    const q = params.toString();
    return q ? `${head}?${q}` : head;
  };
  switch (route.name) {
    case 'resorts':
      return '#/resorts';
    case 'resort':
      return route.resortId
        ? withDay(`#/resorts/${encodeURIComponent(route.resortId)}`)
        : '#/resorts';
    case 'compare':
      return withDay('#/compare');
    case 'forecast':
      return withDay('#/forecast', { resort: route.resortId || '', snow: route.snow ? '1' : '' });
    case 'about':
      return '#/about';
    case 'home':
    default:
      return '#/home';
  }
}

/** Which main navigation item owns a route. */
export function navSectionFor(route = { name: 'home' }) {
  if (route.name === 'resort' || route.name === 'resorts' || route.name === 'compare') return 'resorts';
  if (route.name === 'forecast') return 'forecast';
  if (route.name === 'about') return 'about';
  return 'home';
}
