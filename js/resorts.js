/**
 * SnowF — Resort Data Layer.
 *
 * Single source of truth: /data/resorts.json (fetched at boot).
 * A bundled fallback copy is used if the fetch fails (e.g. file:// usage).
 * Keep the fallback in sync with data/resorts.json.
 *
 * Standardized resort shape:
 *   { id, nameFa, nameEn, fullNameFa, regionFa, coordinates: {lat, lon},
 *     elevations: {min, max}, image, imageAltFa, basics: {...},
 *     locations: [...], road: {...} }
 *
 * `demAlt` = the DEM elevation of the coordinate (Open-Meteo elevation API).
 * It must be close to `alt` (the official station altitude): Open-Meteo
 * corrects the forecast temperature to the DEM elevation of the requested
 * point, so a mismatched coordinate shifts every temperature by roughly
 * 6.5 °C per kilometre of altitude error. The residual (alt − demAlt) is
 * corrected in code — see heightCorrection() in js/weather.js.
 */

const FALLBACK = {
  tochal: {
    id: 'tochal', nameFa: 'توچال', nameEn: 'Tochal', regionFa: 'تهران', fullNameFa: 'پیست توچال',
    coordinates: { lat: 35.8885, lon: 51.4118 }, elevations: { min: 1900, max: 3740 },
    image: './assets/resorts/tochal.svg', imageAltFa: 'تصویر شماتیک کوهستان توچال',
    basics: { typeFa: 'پیست اسکی', accessFa: 'جاده ولنجک', summaryFa: 'پیست اسکی توچال در دامنه‌های جنوبی رشته‌کوه البرز و شمال تهران قرار دارد.' },
    locations: [
      { id: 'tochal-summit', nameFa: 'ایستگاه ۷ (قله)', shortFa: 'قله', zone: 'summit', alt: 3740, demAlt: 3733, lat: 35.8885, lon: 51.4118 },
      { id: 'tochal-mid', nameFa: 'ایستگاه ۵', shortFa: 'میانی', zone: 'mid', alt: 2935, demAlt: 2940, lat: 35.86, lon: 51.4065 },
      { id: 'tochal-low', nameFa: 'ایستگاه ۱', shortFa: 'پایین', zone: 'low', alt: 1900, demAlt: 1895, lat: 35.8195, lon: 51.4085 },
    ],
    road: { nameFa: 'جاده ولنجک', lat: 35.808, lon: 51.395, demAlt: 1799 },
  },
  dizin: {
    id: 'dizin', nameFa: 'دیزین', nameEn: 'Dizin', regionFa: 'البرز', fullNameFa: 'پیست دیزین',
    coordinates: { lat: 36.054, lon: 51.448 }, elevations: { min: 2650, max: 3600 },
    image: './assets/resorts/dizin.svg', imageAltFa: 'تصویر شماتیک کوهستان دیزین',
    basics: { typeFa: 'پیست اسکی', accessFa: 'جاده چالوس', summaryFa: 'پیست اسکی دیزین در ارتفاعات البرز مرکزی در استان البرز قرار دارد.' },
    locations: [
      { id: 'dizin-summit', nameFa: 'قله (سی‌چال)', shortFa: 'قله', zone: 'summit', alt: 3600, demAlt: 3527, lat: 36.054, lon: 51.448 },
      { id: 'dizin-mid', nameFa: 'پارکینگ بالا', shortFa: 'میانی', zone: 'mid', alt: 3000, demAlt: 2969, lat: 36.0428, lon: 51.4118 },
      { id: 'dizin-low', nameFa: 'پایین (هتل)', shortFa: 'پایین', zone: 'low', alt: 2650, demAlt: 2657, lat: 36.055, lon: 51.41 },
    ],
    road: { nameFa: 'جاده چالوس', lat: 36.12, lon: 51.28, demAlt: 2659 },
  },
  darbandsar: {
    id: 'darbandsar', nameFa: 'دربندسر', nameEn: 'Darbandsar', regionFa: 'تهران', fullNameFa: 'پیست دربندسر',
    coordinates: { lat: 36.043, lon: 51.465 }, elevations: { min: 2600, max: 3570 },
    image: './assets/resorts/darbandsar.svg', imageAltFa: 'تصویر شماتیک کوهستان دربندسر',
    basics: { typeFa: 'پیست اسکی', accessFa: 'جاده فشم', summaryFa: 'پیست اسکی دربندسر در منطقهٔ شمیرانات در شمال تهران قرار دارد.' },
    locations: [
      { id: 'darbandsar-summit', nameFa: 'قله', shortFa: 'قله', zone: 'summit', alt: 3570, demAlt: 3589, lat: 36.043, lon: 51.465 },
      { id: 'darbandsar-mid', nameFa: 'میان‌راه', shortFa: 'میانی', zone: 'mid', alt: 3000, demAlt: 2998, lat: 36.015, lon: 51.4585 },
      { id: 'darbandsar-low', nameFa: 'پایین', shortFa: 'پایین', zone: 'low', alt: 2600, demAlt: 2592, lat: 36.0, lon: 51.4723 },
    ],
    road: { nameFa: 'جاده فشم', lat: 35.96, lon: 51.5, demAlt: 2322 },
  },
  shemshak: {
    id: 'shemshak', nameFa: 'شمشک', nameEn: 'Shemshak', regionFa: 'تهران', fullNameFa: 'پیست شمشک',
    coordinates: { lat: 36.028, lon: 51.489 }, elevations: { min: 2550, max: 3050 },
    image: './assets/resorts/shemshak.svg', imageAltFa: 'تصویر شماتیک کوهستان شمشک',
    basics: { typeFa: 'پیست اسکی', accessFa: 'جاده شمشک', summaryFa: 'پیست اسکی شمشک در منطقهٔ شمیرانات در شمال تهران قرار دارد.' },
    locations: [
      { id: 'shemshak-summit', nameFa: 'قله', shortFa: 'قله', zone: 'summit', alt: 3050, demAlt: 3006, lat: 36.028, lon: 51.489 },
      { id: 'shemshak-mid', nameFa: 'میانی', shortFa: 'میانی', zone: 'mid', alt: 2800, demAlt: 2764, lat: 36.018, lon: 51.495 },
      { id: 'shemshak-low', nameFa: 'پایین', shortFa: 'پایین', zone: 'low', alt: 2550, demAlt: 2548, lat: 36.0055, lon: 51.49 },
    ],
    road: { nameFa: 'جاده شمشک', lat: 36.005, lon: 51.487, demAlt: 2476 },
  },
};

const RESORT_ORDER = ['tochal', 'dizin', 'darbandsar', 'shemshak'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Standardize one resort record without mutating the source.
 * Fills derived fields (elevations / coordinates) when older data omits them.
 */
export function standardizeResort(id, raw = {}) {
  const locations = Array.isArray(raw.locations) ? raw.locations : [];
  const alts = locations.map((l) => l && l.alt).filter(isNum);
  const summit = locations.find((l) => l && l.zone === 'summit') || locations[0] || {};
  const coordinates =
    raw.coordinates && isNum(raw.coordinates.lat) && isNum(raw.coordinates.lon)
      ? { lat: raw.coordinates.lat, lon: raw.coordinates.lon }
      : { lat: isNum(summit.lat) ? summit.lat : null, lon: isNum(summit.lon) ? summit.lon : null };
  const elevations =
    raw.elevations && isNum(raw.elevations.min) && isNum(raw.elevations.max)
      ? { min: raw.elevations.min, max: raw.elevations.max }
      : alts.length
        ? { min: Math.min(...alts), max: Math.max(...alts) }
        : { min: null, max: null };
  const nameFa = raw.nameFa || id;
  return {
    ...raw,
    id: raw.id || id,
    nameFa,
    nameEn: raw.nameEn || id,
    fullNameFa: raw.fullNameFa || `پیست ${nameFa}`,
    regionFa: raw.regionFa || '',
    coordinates,
    elevations,
    image: raw.image || `./assets/resorts/${id}.svg`,
    imageAltFa: raw.imageAltFa || `تصویر شماتیک کوهستان ${nameFa}`,
    basics: {
      typeFa: 'پیست اسکی',
      accessFa: raw.road?.nameFa || '',
      summaryFa: '',
      ...(raw.basics || {}),
    },
    locations,
    road: raw.road || null,
  };
}

/** Standardize a { [id]: rawResort } map. */
export function standardizeResorts(resorts = {}) {
  const out = {};
  for (const [id, raw] of Object.entries(resorts || {})) {
    if (!raw || typeof raw !== 'object') continue;
    out[id] = standardizeResort(id, raw);
  }
  return out;
}

/** Load standardized resort metadata (JSON file preferred, fallback otherwise). */
export async function loadResorts() {
  try {
    const res = await fetch('./data/resorts.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json && json.resorts && Object.keys(json.resorts).length >= 4) {
      return standardizeResorts(json.resorts);
    }
    throw new Error('bad-shape');
  } catch {
    return standardizeResorts(structuredCloneSafe(FALLBACK));
  }
}

function structuredCloneSafe(obj) {
  try {
    if (typeof structuredClone === 'function') return structuredClone(obj);
  } catch { /* fall through */ }
  return JSON.parse(JSON.stringify(obj));
}

export function resortIds(resorts) {
  const known = RESORT_ORDER.filter((id) => resorts && resorts[id]);
  const extra = resorts ? Object.keys(resorts).filter((id) => !RESORT_ORDER.includes(id)) : [];
  return [...known, ...extra];
}

export const fallbackResorts = () => standardizeResorts(structuredCloneSafe(FALLBACK));
