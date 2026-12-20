/**
 * SnowF — anonymous aggregate page-view beacon.
 *
 * Sends only a stable page key (e.g. "home", "resorts", "resort:dizin") and,
 * on the first tracked view, the referrer origin (scheme + host only; never the
 * path or query). No cookies, no raw IDs, no query strings and never any
 * user-typed content. Failures are ignored so analytics can never affect the
 * actual app.
 */

import { API_BASE_URL } from './api-config.js';

let lastTracked = '';

export function pageKeyFromRoute(route = {}) {
  const name = route && route.name ? String(route.name) : 'home';
  if (name === 'resort') {
    return route.resortId ? `resort:${String(route.resortId).toLowerCase()}` : 'resorts';
  }
  if (['home', 'resorts', 'compare', 'forecast', 'about'].includes(name)) return name;
  return 'home';
}

/** Reduce an arbitrary referrer URL to its origin (scheme + host), or ''. */
export function safeReferrerOrigin(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin;
  } catch {
    return '';
  }
}

export function trackPageView(route) {
  try {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    if (!/^https?:$/.test(window.location.protocol)) return;
    const host = window.location.hostname;
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (!API_BASE_URL) return;

    const path = pageKeyFromRoute(route);
    if (!path || path === lastTracked) return;

    // document.referrer stays the original entry URL for the whole SPA
    // session, so only the first tracked view may carry attribution.
    const firstView = !lastTracked;
    lastTracked = path;

    const body = JSON.stringify({
      path,
      referrer: firstView ? safeReferrerOrigin(document.referrer) : '',
    });
    fetch(`${API_BASE_URL}/api/track`, {
      method: 'POST',
      mode: 'cors',
      // text/plain keeps this a simple CORS request (no preflight).
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics must never break the app.
  }
}

/** Test-only helper to reset module-level de-duplication. */
export function resetTrackerForTests() {
  lastTracked = '';
}
