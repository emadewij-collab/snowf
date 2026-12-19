/** Resort metadata projection + cache freshness helpers. */

import { CACHE, SNOWFORECAST } from '../config.js';
import { RESORTS, RESORT_ORDER, findResort } from '../data/resorts.js';

export { findResort };

export function recordAgeMs(record, now) {
  if (!record) return Infinity;
  const t = Number.isFinite(record.fetchedAtMs) ? record.fetchedAtMs : Date.parse(record.fetchedAt || '');
  if (!Number.isFinite(t)) return Infinity;
  return Math.max(0, now - t);
}

export function isRecordStale(record, now, ttlMs = CACHE.openMeteo.ttlMs) {
  if (!record) return true;
  return recordAgeMs(record, now) > ttlMs;
}

export function publicLinks(slug) {
  return {
    resort: `/api/resort/${slug}`,
    forecast: `/api/forecast/${slug}`,
  };
}

export function publicStations(resort) {
  return resort.locations.map((loc) => ({
    id: loc.id,
    nameFa: loc.nameFa,
    shortFa: loc.shortFa,
    zone: loc.zone,
    alt: loc.alt,
    demAlt: loc.demAlt,
    lat: loc.lat,
    lon: loc.lon,
  }));
}

export function resortSummary(resort) {
  return {
    slug: resort.id,
    nameFa: resort.nameFa,
    nameEn: resort.nameEn,
    regionFa: resort.regionFa,
    fullNameFa: resort.fullNameFa,
    coordinates: { ...resort.coordinates },
    elevations: { ...resort.elevations },
    locations: publicStations(resort),
    links: publicLinks(resort.id),
  };
}

export function resortDetail(resort) {
  return {
    ...resortSummary(resort),
    id: resort.id,
    image: resort.image,
    imageAltFa: resort.imageAltFa,
    basics: { ...resort.basics },
    road: resort.road ? { ...resort.road, id: `${resort.id}-road` } : null,
    snowForecastSlug: SNOWFORECAST.slugs[resort.id] || null,
  };
}

export function listResortSlugs() {
  return [...RESORT_ORDER];
}

export function metadataFor(slug) {
  const r = findResort(slug);
  if (!r) return null;
  return {
    id: r.id,
    nameFa: r.nameFa,
    nameEn: r.nameEn,
    regionFa: r.regionFa,
    fullNameFa: r.fullNameFa,
    coordinates: { ...r.coordinates },
    elevations: { ...r.elevations },
  };
}

export { RESORTS, RESORT_ORDER };
