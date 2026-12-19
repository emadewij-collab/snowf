/**
 * Standardized weather + snow-forecast response builders.
 *
 * Every data point exposed by the API is wrapped as:
 *   { value, unit, source, updatedAt, isStale }
 * Missing values are null. Each station also carries the raw Open-Meteo
 * payload in `series` so the existing SnowF frontend scoring engine can run
 * unchanged on byte-for-byte identical inputs.
 */

import { CACHE, OPEN_METEO, SNOWFORECAST } from '../config.js';
import { datum } from '../utils/response.js';
import { widgetInfo, isSnowForecastConfigured } from '../providers/snow-forecast.js';
import { isRecordStale } from './resort.js';

const CURRENT_FIELDS = [
  ['apparentTemperature', 'apparent_temperature', '°C'],
  ['relativeHumidity', 'relative_humidity_2m', '%'],
  ['precipitationProbability', 'precipitation_probability', '%'],
  ['precipitation', 'precipitation', 'mm'],
  ['rain', 'rain', 'mm'],
  ['snowfall', 'snowfall', 'cm'],
  ['snowDepth', 'snow_depth', 'm'],
  ['cloudCover', 'cloud_cover', '%'],
  ['visibility', 'visibility', 'm'],
  ['windSpeed', 'wind_speed_10m', 'km/h'],
  ['windGusts', 'wind_gusts_10m', 'km/h'],
  ['windDirection', 'wind_direction_10m', '°'],
  ['cape', 'cape', 'J/kg'],
  ['liftedIndex', 'lifted_index', '°C'],
  ['freezingLevel', 'freezing_level_height', 'm'],
  ['isDay', 'is_day', 'boolean'],
];

const DAILY_FIELDS = [
  ['weatherCode', 'weather_code', 'wmo'],
  ['temperatureMax', 'temperature_2m_max', '°C'],
  ['temperatureMin', 'temperature_2m_min', '°C'],
  ['apparentTemperatureMax', 'apparent_temperature_max', '°C'],
  ['apparentTemperatureMin', 'apparent_temperature_min', '°C'],
  ['precipitationSum', 'precipitation_sum', 'mm'],
  ['rainSum', 'rain_sum', 'mm'],
  ['snowfallSum', 'snowfall_sum', 'cm'],
  ['precipitationHours', 'precipitation_hours', 'h'],
  ['precipitationProbabilityMax', 'precipitation_probability_max', '%'],
  ['windSpeedMax', 'wind_speed_10m_max', 'km/h'],
  ['windGustsMax', 'wind_gusts_10m_max', 'km/h'],
  ['windDirectionDominant', 'wind_direction_10m_dominant', '°'],
  ['sunrise', 'sunrise', 'iso-time'],
  ['sunset', 'sunset', 'iso-time'],
  ['uvIndexMax', 'uv_index_max', 'index'],
];

/** Local hour string (Y-m-dTHH:00) in Asia/Tehran, matching Open-Meteo times. */
export function localHourString(now, timeZone = OPEN_METEO.timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const get = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  const hour = String(Number(get('hour')) % 24).padStart(2, '0');
  return `${get('year')}-${get('month')}-${get('day')}T${hour}:00`;
}

/** Index of the latest hourly step at or before "now" (Asia/Tehran). */
export function currentHourIndex(times, now) {
  if (!Array.isArray(times) || !times.length) return -1;
  const target = localHourString(now);
  let idx = -1;
  for (let i = 0; i < times.length; i++) {
    if (typeof times[i] === 'string' && times[i] <= target) idx = i;
    else if (typeof times[i] === 'string' && times[i] > target) break;
  }
  return idx >= 0 ? idx : 0;
}

function unitFor(units, varName, fallback) {
  return units && units[varName] ? units[varName] : fallback;
}

export function normalizeSeriesStation(station, meta, now) {
  const series = station && station.series ? station.series : null;
  const hourly = (series && series.hourly) || {};
  const daily = (series && series.daily) || {};
  const hourlyUnits = (series && series.hourly_units) || {};
  const dailyUnits = (series && series.daily_units) || {};
  const idx = currentHourIndex(hourly.time, now);

  const current = {
    time: datum(Array.isArray(hourly.time) && idx >= 0 ? hourly.time[idx] : null, 'local-iso-time', meta),
    temperature: datum(
      Array.isArray(hourly.temperature_2m) && idx >= 0 ? hourly.temperature_2m[idx] : null,
      unitFor(hourlyUnits, 'temperature_2m', '°C'),
      meta
    ),
  };
  for (const [key, varName, fallbackUnit] of CURRENT_FIELDS) {
    const arr = hourly[varName];
    const value = Array.isArray(arr) && idx >= 0 ? arr[idx] : null;
    current[key] = datum(value, unitFor(hourlyUnits, varName, fallbackUnit), meta);
  }

  const dailyRows = [];
  if (Array.isArray(daily.time)) {
    daily.time.forEach((dateStr, i) => {
      const row = { date: datum(dateStr, 'date', meta) };
      for (const [key, varName, fallbackUnit] of DAILY_FIELDS) {
        const arr = daily[varName];
        row[key] = datum(Array.isArray(arr) ? arr[i] : null, unitFor(dailyUnits, varName, fallbackUnit), meta);
      }
      dailyRows.push(row);
    });
  }

  return {
    id: station.id ?? null,
    nameFa: station.nameFa ?? null,
    shortFa: station.shortFa ?? null,
    zone: station.zone ?? null,
    alt: station.alt ?? null,
    demAlt: station.demAlt ?? null,
    coordinates: {
      lat: station.lat ?? (series ? series.latitude ?? null : null),
      lon: station.lon ?? (series ? series.longitude ?? null : null),
    },
    source: meta.source,
    updatedAt: meta.updatedAt,
    isStale: meta.isStale,
    timezone: (series && series.timezone) || OPEN_METEO.timezone,
    model: OPEN_METEO.model,
    current,
    daily: dailyRows,
    // Raw Open-Meteo payload kept for SnowF's unchanged scoring engine.
    // Units for raw arrays live in series.hourly_units / series.daily_units.
    series,
  };
}

export function buildWeatherSection(record, now = Date.now()) {
  if (!record || !record.data) return null;
  const updatedAt = record.fetchedAt;
  const isStale = isRecordStale(record, now);
  const meta = { source: 'open-meteo', updatedAt, isStale };
  const stations = (record.data.stations || []).map((s) => normalizeSeriesStation(s, meta, now));
  const roadStation = record.data.road ? normalizeSeriesStation(record.data.road, meta, now) : null;
  return {
    source: 'open-meteo',
    updatedAt,
    isStale,
    timezone: OPEN_METEO.timezone,
    model: OPEN_METEO.model,
    stations,
    road: roadStation,
  };
}

export function buildSnowForecastSection(resort, snapshot, env, now = Date.now()) {
  const widget = widgetInfo(resort.id);
  const configured = isSnowForecastConfigured(env);
  const record = snapshot && snapshot.record ? snapshot.record : null;
  const status = snapshot && snapshot.status ? snapshot.status : configured ? 'no_data' : 'credentials_required';
  const widgetOut = widget
    ? {
        slug: widget.slug,
        url: widget.widgetUrl,
        attributionUrl: widget.attributionUrl,
        requiresInternet: true,
        note: 'Official free embeddable widget. It is loaded client-side only and its numeric data is not machine-readable, so it is not merged into Open-Meteo scores.',
      }
    : null;
  const base = {
    source: SNOWFORECAST.id,
    name: SNOWFORECAST.name,
    configured,
    available: false,
    status,
    requiresCredentials: !configured,
    updatedAt: null,
    isStale: false,
    elevations: { bottom: null, middle: null, top: null },
    widget: widgetOut,
    error: snapshot && snapshot.error ? snapshot.error : null,
  };
  if (!record || !record.data) return base;

  const updatedAt = record.fetchedAt;
  const isStale = isRecordStale(record, now, CACHE.snowForecast.ttlMs);
  const meta = { source: 'snow-forecast', updatedAt, isStale };
  const elevations = {};
  for (const elevation of ['bottom', 'middle', 'top']) {
    const raw = record.data.elevations ? record.data.elevations[elevation] : null;
    if (!raw || !Array.isArray(raw.days)) {
      elevations[elevation] = null;
      continue;
    }
    elevations[elevation] = {
      days: raw.days.map((day) => ({
        date: datum(day.date, 'date', meta),
        snow: datum(day.snowCm, 'cm', meta),
        rain: datum(day.rainMm, 'mm', meta),
      })),
    };
  }
  return {
    ...base,
    available: true,
    status: base.status === 'ok' || base.status === 'degraded' ? base.status : 'ok',
    updatedAt,
    isStale,
    elevations,
  };
}

export function buildForecastData(resort, record, snowSnapshot, env, now = Date.now()) {
  return {
    resort: {
      slug: resort.id,
      nameFa: resort.nameFa,
      nameEn: resort.nameEn,
      regionFa: resort.regionFa,
      coordinates: { ...resort.coordinates },
      elevations: { ...resort.elevations },
    },
    weather: buildWeatherSection(record, now),
    snowForecast: buildSnowForecastSection(resort, snowSnapshot, env, now),
  };
}
