// Тести вибору джерела даних:
//   - є особистий ключ OWM → працюємо ЛИШЕ з OpenWeatherMap;
//   - немає ключа → працюємо ЛИШЕ з Open-Meteo.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig } from '../src/config.js';
import { loadSourcePayloads, cacheKeyForSource } from '../src/forecast/source.js';

class FakeStore {
  constructor() {
    this.cache = new Map();
    this.keys = [];
  }

  async getCachedForecast(key) {
    this.keys.push(key);
    return this.cache.get(key) || null;
  }

  async setCachedForecast(key, payload, fetchedAt = Date.now()) {
    this.cache.set(key, { payload, fetchedAt });
  }
}

function withFetch(handler, fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push(String(url));
    return handler(String(url));
  };
  return Promise.resolve(fn(calls)).finally(() => {
    globalThis.fetch = original;
  });
}

function jsonResponse(data) {
  return {
    ok: true,
    status: 200,
    json: async () => data,
    text: async () => JSON.stringify(data),
  };
}

const CFG = buildConfig({});
const COORD = { lat: 49.8, lon: 24.0 };

test('з ключем OWM Open-Meteo взагалі не запитується', async () => {
  await withFetch(async (url) => {
    if (url.includes('openweathermap.org/data/2.5/forecast')) {
      return jsonResponse({
        city: { timezone: 7200 },
        list: [{
          dt_txt: '2026-11-27 12:00:00',
          main: { temp: -2, feels_like: -5 },
          weather: [{ id: 600, description: 'light snow' }],
          wind: { speed: 4, gust: 8 },
          visibility: 5000,
          pop: 0.8,
          snow: { '3h': 0.6 },
        }],
      });
    }
    if (url.includes('openweathermap.org/data/2.5/weather')) {
      return jsonResponse({
        dt: 1795752000,
        timezone: 7200,
        main: { temp: -2.1, feels_like: -6, humidity: 90 },
        weather: [{ id: 600, description: 'light snow', icon: '13d' }],
        wind: { speed: 4.5, gust: 8 },
        visibility: 4000,
        snow: { '1h': 0.3 },
      });
    }
    throw new Error(`неочікуваний запит: ${url}`);
  }, async (calls) => {
    const store = new FakeStore();
    const out = await loadSourcePayloads(store, CFG, [{
      id: 1, source: 'owm', key: 'my-key', lat: COORD.lat, lon: COORD.lon, clusterKey: 'c',
    }]);
    assert.equal(calls.length, 2, 'два запити OWM (прогноз + поточний стан)');
    assert.ok(calls.every((u) => u.includes('openweathermap.org')), 'Open-Meteo не дзвонили');
    assert.equal(calls.every((u) => u.includes('appid=my-key')), true);

    const entry = out.get(1);
    assert.ok(entry, 'отримали дані');
    assert.equal(entry.source, 'owm');
    assert.equal(entry.data.hourly.weather_code[0], 71, 'сніг (WMO 71)');
    assert.equal(entry.data.utc_offset_seconds, 7200);
  });
});

test('без ключа OWM працюємо лише з Open-Meteo', async () => {
  await withFetch(async (url) => {
    if (url.includes('api.open-meteo.com')) {
      return jsonResponse({
        utc_offset_seconds: 7200,
        timezone: 'Europe/Kyiv',
        hourly: {
          time: ['2026-11-27T12:00'], temperature_2m: [1], apparent_temperature: [-2],
          precipitation: [0], precipitation_probability: [10], weather_code: [3],
          wind_speed_10m: [10], wind_gusts_10m: [20], visibility: [10000],
        },
        minutely_15: { time: [], precipitation: [], weather_code: [] },
        daily: { time: [] },
      });
    }
    throw new Error(`неочікуваний запит: ${url}`);
  }, async (calls) => {
    const store = new FakeStore();
    const out = await loadSourcePayloads(store, CFG, [{
      id: 2, source: 'om', key: '', lat: COORD.lat, lon: COORD.lon, clusterKey: 'c',
    }]);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('api.open-meteo.com'));
    assert.equal(out.get(2).source, 'om');
  });
});

test('кеш прогнозу OWM прив’язаний до ключа (зміна ключа → новий кеш)', () => {
  const a = cacheKeyForSource(49.8, 24.0, 'owm', 'key-a');
  const b = cacheKeyForSource(49.8, 24.0, 'owm', 'key-b');
  const om = cacheKeyForSource(49.8, 24.0, 'om');
  assert.notEqual(a, b, 'різні ключі → різні записи кеша');
  assert.notEqual(a, om, 'OWM і Open-Meteo — різні простори кеша');
  assert.equal(om, cacheKeyForSource(49.8, 24.0, 'om'));
});
