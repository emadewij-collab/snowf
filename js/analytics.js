/**
 * SnowF — anonymous aggregate page-view beacon.
 *
 * Sends only a stable page key (e.g. "home", "resorts", "resort:dizin") and
 * the document referrer to the SnowF Worker. No cookies, no raw IDs, no query
 * strings and never any user-typed content. Failures are ignored so analytics
 * can never affect the actual app.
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
    lastTracked = path;

    const body = JSON.stringify({ path, referrer: document.referrer || '' });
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
