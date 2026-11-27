// Вибір джерела даних.
//
// Правило: якщо в користувача є ВЛАСНИЙ ключ OpenWeatherMap — працюємо
// ЛИШЕ з OpenWeatherMap (поточний стан + прогноз). Open-Meteo для нього
// взагалі не запитується.
// Якщо ключа немає — працюємо з Open-Meteo (без ключа, безкоштовно).
//
// Обидва джерела повертають payload у СПІЛЬНІЙ формі Open-Meteo,
// тому analyzeForecast()/buildNowcast() працюють без змін.

import { loadForecasts, cacheKeyFor } from './openmeteo.js';
import { loadOwmPayload } from './owm.js';

// Ключ кеша залежить від джерела: ті самі координати з різних
// джерел — різні дані.
//   Open-Meteo — старий ключ «fc:lat,lon» (щоб не злетіли старі записи),
//   OpenWeatherMap — окремий простір «fc:owm:<hash>:lat,lon».
//   Хеш ключа входить у кеш-ключ: якщо користувач змінив API-ключ,
//   старі дані не підмішуються під новим ключем.
export function cacheKeyForSource(lat, lon, source = 'om', owmKey = '') {
  if (source === 'owm') return `fc:owm:${hashKey(owmKey)}:${lat.toFixed(3)},${lon.toFixed(3)}`;
  return cacheKeyFor(lat, lon);
}

// Короткий стабільний хеш рядка (djb2).
export function hashKey(str) {
  const s = String(str || '');
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/**
 * Завантажує дані для набору запитів.
 * requests: [{ id, source: 'om'|'owm', key (owm), lat, lon, clusterKey, force? }]
 * Повертає Map: id → { data, fetchedAt, stale, source }
 */
export async function loadSourcePayloads(store, cfg, requests) {
  const out = new Map();

  const omReqs = requests.filter((r) => r.source !== 'owm');
  const owmReqs = requests.filter((r) => r.source === 'owm');

  // --- Open-Meteo ---
  if (omReqs.length) {
    const coords = omReqs.map((r) => ({ key: r.clusterKey, lat: r.lat, lon: r.lon }));
    // Ручний запит: оновлюємо, якщо дані старші за forceMs.
    const forced = omReqs.filter((r) => r.force);
    const ttlMs = forced.length
      ? Math.min(...forced.map((r) => (Number.isFinite(r.forceMs) ? r.forceMs : 0)))
      : undefined;
    const forecasts = await loadForecasts(store, cfg, coords, { ttlMs });
    const byKey = new Map();
    for (const f of forecasts) if (f && f.key) byKey.set(f.key, f);
    for (const r of omReqs) {
      const f = byKey.get(r.clusterKey);
      if (!f || !f.data) continue;
      out.set(r.id, {
        data: f.data, fetchedAt: f.fetchedAt, stale: Boolean(f.stale), source: 'om',
      });
    }
  }

  // --- OpenWeatherMap (персональний ключ) ---
  for (const r of owmReqs) {
    if (!r.key) continue;
    const cacheKey = cacheKeyForSource(r.lat, r.lon, 'owm', r.key);
    const cached = await store.getCachedForecast(cacheKey);
    const age = cached ? Date.now() - cached.fetchedAt : Infinity;
    const ttl = r.force ? (r.forceMs || 0) : cfg.owm.cacheTtlMs;

    if (cached && cached.payload && age < ttl) {
      out.set(r.id, {
        data: cached.payload, fetchedAt: cached.fetchedAt, stale: false, source: 'owm',
      });
      continue;
    }

    const payload = await loadOwmPayload(cfg, { lat: r.lat, lon: r.lon }, r.key);
    if (payload && payload.hourly && payload.hourly.time && payload.hourly.time.length) {
      const fetchedAt = Date.now();
      await store.setCachedForecast(cacheKey, payload, fetchedAt);
      out.set(r.id, { data: payload, fetchedAt, stale: false, source: 'owm' });
    } else if (cached && cached.payload && age < cfg.owm.cacheKeepMs) {
      out.set(r.id, {
        data: cached.payload, fetchedAt: cached.fetchedAt, stale: true, source: 'owm',
      });
    }
  }

  return out;
}

export default loadSourcePayloads;
