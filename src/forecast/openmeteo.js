// Open-Meteo: едине джерело прогнозу.
// Ключові особливості:
//  - запит одразу для кількох локацій (Open-Meteo приймає списки lat/lon);
//  - кеш у D1 (TTL 2 год, «keep» 6 год) — при недоступності API показуємо
//    останні дані з чіткою позначкою «дані не оновлені»;
//  - кеш по кластеру (0.1°) — локації поруч обслуговуються одним запитом.

import { localParts } from '../util/time.js';

const API = 'https://api.open-meteo.com/v1/forecast';

export const HOURLY_VARS = [
  'temperature_2m', 'apparent_temperature', 'precipitation', 'precipitation_probability',
  'weather_code', 'wind_speed_10m', 'wind_gusts_10m', 'visibility',
];

export const MINUTELY_VARS = ['precipitation', 'weather_code'];

export const DAILY_VARS = [
  'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_sum',
  'precipitation_probability_max', 'sunrise', 'sunset',
];

export function clusterKey(lat, lon, grid = 0.1) {
  return `${Math.round(lat / grid)}:${Math.round(lon / grid)}`;
}

export function clusterCenter(lat, lon, grid = 0.1) {
  return {
    lat: Math.round(lat / grid) * grid,
    lon: Math.round(lon / grid) * grid,
  };
}

export function cacheKeyFor(lat, lon) {
  return `fc:${lat.toFixed(3)},${lon.toFixed(3)}`;
}

function buildUrl(coords, cfg) {
  const params = new URLSearchParams({
    latitude: coords.map((c) => c.lat.toFixed(4)).join(','),
    longitude: coords.map((c) => c.lon.toFixed(4)).join(','),
    hourly: HOURLY_VARS.join(','),
    minutely_15: MINUTELY_VARS.join(','),
    daily: DAILY_VARS.join(','),
    current: 'temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,is_day',
    timezone: 'auto',
    forecast_days: String(cfg.forecast.days),
    past_hours: '1',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
  });
  return `${API}?${params.toString()}`;
}

async function fetchJson(url, timeoutMs) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Open-Meteo HTTP ${res.status}: ${body.slice(0, 120)}`);
  }
  return res.json();
}

// Завантаження прогнозу для списку координат.
// Повертає масив { lat, lon, data, fetchedAt, stale } — stale=true, якщо
// показуємо кеш (Open-Meteo недоступний).
// opts.ttlMs — перекриває стандартний TTL кешу (для ручного запиту:
// «дані не новіші за N хв — оновити»).
export async function loadForecasts(store, cfg, coords, opts = {}) {
  const results = [];
  const pending = [];
  const ttlMs = Number.isFinite(opts.ttlMs) ? opts.ttlMs : cfg.forecast.cacheTtlMs;

  for (const coord of coords) {
    const cached = await store.getCachedForecast(cacheKeyFor(coord.lat, coord.lon));
    const fresh = cached && Date.now() - cached.fetchedAt < ttlMs;
    if (fresh) {
      results.push({ ...coord, data: cached.payload, fetchedAt: cached.fetchedAt, stale: false, cached: true });
    } else {
      pending.push({ coord, cached });
    }
  }

  if (pending.length) {
    const chunks = [];
    const size = Math.max(1, cfg.forecast.maxCoordsPerRequest);
    for (let i = 0; i < pending.length; i += size) chunks.push(pending.slice(i, i + size));

    for (const chunk of chunks) {
      const url = buildUrl(chunk.map((p) => p.coord), cfg);
      let payload = null;
      for (let attempt = 0; attempt <= cfg.forecast.retries && !payload; attempt += 1) {
        try {
          payload = await fetchJson(url, cfg.forecast.timeoutMs);
        } catch (err) {
          if (attempt === cfg.forecast.retries) {
            console.warn(`[forecast] Open-Meteo failed: ${err.message}`);
          } else {
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          }
        }
      }

      const list = Array.isArray(payload) ? payload : (payload ? [payload] : []);
      for (let idx = 0; idx < chunk.length; idx += 1) {
        const item = chunk[idx];
        const data = list[idx];
        if (data) {
          const fetchedAt = Date.now();
          await store.setCachedForecast(cacheKeyFor(item.coord.lat, item.coord.lon), data, fetchedAt);
          results.push({ ...item.coord, data, fetchedAt, stale: false, cached: false });
        } else if (item.cached && Date.now() - item.cached.fetchedAt < cfg.forecast.cacheKeepMs) {
          // Stale-режим: показуємо останні дані, але позначаємо їх.
          results.push({
            ...item.coord,
            data: item.cached.payload,
            fetchedAt: item.cached.fetchedAt,
            stale: true,
            cached: true,
          });
        } else {
          results.push({ ...item.coord, data: null, fetchedAt: 0, stale: false, cached: false, unavailable: true });
        }
      }
    }
  }

  return results;
}

// Поточна погода з payload (якщо API її віддало).
export function currentOf(data) {
  if (!data || !data.current) return null;
  const c = data.current;
  const p = localParts((c.time ? Date.parse(c.time + 'Z') : Date.now()), data.utc_offset_seconds || 0);
  return {
    time: c.time,
    local: p,
    tempC: c.temperature_2m ?? null,
    apparentC: c.apparent_temperature ?? null,
    precipMm: c.precipitation ?? null,
    code: c.weather_code ?? null,
    windKmh: c.wind_speed_10m ?? null,
    gustKmh: c.wind_gusts_10m ?? null,
    isDay: c.is_day === 1 || c.is_day === true,
  };
}

export default loadForecasts;
