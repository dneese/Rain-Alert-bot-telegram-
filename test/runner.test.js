// Інтеграційний тест цикла прогнозу: кластеризація, картки, порядок дат,
// дедуплікація попереджень, stale-дані.

import test from 'node:test';
import assert from 'node:assert/strict';
import { runForecasts } from '../src/alerts/runner.js';
import { cacheKeyFor } from '../src/forecast/openmeteo.js';
import { FakeStore, FakeTelegram, makeConfig } from './helpers.js';

const HOUR = 3600000;

function dateKey(ms) {
  const d = new Date(ms + 2 * 3600000); // Europe/Kyiv (UTC+2 у листопаді)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// Мінімальний payload Open-Meteo на 3 доби з опадами в першій добі.
function makePayload(now, { temp, rainHour = 14, rainMm = 2 } = {}) {
  const days = [0, 1, 2].map((offset) => dateKey(now + offset * 24 * HOUR));
  const times = [];
  const tempC = [];
  const apparent = [];
  const precip = [];
  const prob = [];
  const codes = [];
  const wind = [];
  const gust = [];
  const vis = [];
  for (const day of days) {
    for (let h = 0; h < 24; h += 1) {
      times.push(`${day}T${String(h).padStart(2, '0')}:00`);
      tempC.push(temp);
      apparent.push(temp - 2);
      const isRain = day === days[0] && h === rainHour;
      precip.push(isRain ? rainMm : 0);
      prob.push(isRain ? 80 : 0);
      codes.push(isRain ? 61 : 0);
      wind.push(10);
      gust.push(15);
      vis.push(10000);
    }
  }
  return {
    utc_offset_seconds: 7200,
    timezone: 'Europe/Kyiv',
    hourly: {
      time: times,
      temperature_2m: tempC,
      apparent_temperature: apparent,
      precipitation: precip,
      precipitation_probability: prob,
      weather_code: codes,
      wind_speed_10m: wind,
      wind_gusts_10m: gust,
      visibility: vis,
    },
    minutely_15: { time: [], precipitation: [], weather_code: [] },
    daily: { time: days },
    current: {
      time: `${days[0]}T12:00`,
      temperature_2m: temp,
      apparent_temperature: temp - 2,
      precipitation: 0,
      weather_code: 0,
      wind_speed_10m: 10,
      wind_gusts_10m: 15,
      is_day: 1,
    },
  };
}

function withFetchMock(payloadForLat, fetchLog) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    fetchLog.push(target);
    const parsed = new URL(target);
    const lat = Number(parsed.searchParams.get('latitude'));
    const payload = payloadForLat(lat);
    if (!payload) {
      return { ok: false, status: 500, text: async () => 'no payload', json: async () => ({}) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    };
  };
  return () => { globalThis.fetch = original; };
}

const cfg = makeConfig();

test('прогноз для кожної локації береться з її власного кластера', async () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const latA = 49.84;
  const lonA = 24.01;
  const latB = 50.45;
  const lonB = 30.52;

  const store = new FakeStore({
    users: [{ chat_id: 100, lang: 'uk', enabled: 1 }],
    locations: [
      { id: 1, chat_id: 100, name: 'Львів', lat: latA, lon: lonA, is_default: 1 },
      { id: 2, chat_id: 100, name: 'Київ', lat: latB, lon: lonB, is_default: 0 },
    ],
  });
  // Локація B має свіжий кеш — loadForecasts поверне її ПЕРШОЮ,
  // тому індексне мапування дало б змішування прогнозів.
  // Ключ кешу — від центру кластера (округлення до 0.1°).
  store.cache.set(cacheKeyFor(50.5, 30.5), {
    payload: makePayload(now, { temp: 22 }),
    fetchedAt: Date.now(),
  });

  const tg = new FakeTelegram();
  const fetchLog = [];
  const restore = withFetchMock((lat) => (lat < 50 ? makePayload(now, { temp: 11 }) : null), fetchLog);

  try {
    await runForecasts({ cfg, store, tg, now });
  } finally {
    restore();
  }

  const texts = tg.sent.map((m) => m.text);
  const lviv = texts.find((x) => x.includes('Львів'));
  const kyiv = texts.find((x) => x.includes('Київ'));
  assert.ok(lviv, 'є картка для Львова');
  assert.ok(kyiv, 'є картка для Києва');
  assert.match(lviv, /11°C/, 'у картці Львова — температура з його прогнозу');
  assert.match(kyiv, /22°C/, 'у картці Києва — температура з його прогнозу');
  assert.equal(fetchLog.length, 1, 'робимо один запит Open-Meteo (для локації без кешу)');
});

test('cron-режим НЕ надсилає картки прогнозу — лише попередження', async () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const store = new FakeStore({
    users: [{ chat_id: 100, lang: 'uk', enabled: 1 }],
    locations: [{ id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 }],
    settings: [[100, {
      chat_id: 100, interval_min: 15, lead_hours: 6, quiet_start: null, quiet_end: null,
      notify_rain: 1, notify_snow: 1, notify_storm: 1, notify_wind: 1, notify_heat: 1, notify_cold: 1,
    }]],
  });
  const tg = new FakeTelegram();
  const fetchLog = [];
  const restore = withFetchMock(() => makePayload(now, { temp: 11, rainHour: 14, rainMm: 3 }), fetchLog);

  try {
    await runForecasts({ cfg, store, tg, now, cards: false });
    await runForecasts({ cfg, store, tg, now: now + 15 * 60000, cards: false });

    const cards = await store.listCards(100, 1);
    assert.equal(cards.length, 0, 'жодної картки прогнозу не створено');
    const alerts = tg.sent.filter((m) => /наближається/.test(m.text));
    assert.equal(alerts.length, 1, 'попередження про дощ надіслано один раз');
  } finally {
    restore();
  }
});

test('картки створюються один раз і редагуються на місці', async () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const store = new FakeStore({
    users: [{ chat_id: 100, lang: 'uk', enabled: 1 }],
    locations: [{ id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 }],
  });
  const tg = new FakeTelegram();
  const fetchLog = [];
  const restore = withFetchMock(() => makePayload(now, { temp: 11 }), fetchLog);

  try {
    await runForecasts({ cfg, store, tg, now });
    const firstCount = tg.sent.length;
    assert.ok(firstCount >= 1, 'створено картки');

    // Повторний запуск через 2 години — без дублів.
    await runForecasts({ cfg, store, tg, now: now + 2 * HOUR });
    assert.equal(tg.sent.length, firstCount, 'дублів не створюємо');
  } finally {
    restore();
  }

  const cards = await store.listCards(100, 1);
  assert.ok(cards.length >= 1);
  assert.ok(cards.every((c) => c.date_key >= '2026-11-26'));
});

test('попередження «заздалегідь» не дублюються між запусками', async () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const store = new FakeStore({
    users: [{ chat_id: 100, lang: 'uk', enabled: 1 }],
    locations: [{ id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 }],
    settings: [[100, {
      chat_id: 100, interval_min: 15, lead_hours: 6, quiet_start: null, quiet_end: null,
      notify_rain: 1, notify_snow: 1, notify_storm: 1, notify_wind: 1, notify_heat: 1, notify_cold: 1,
    }]],
  });
  const tg = new FakeTelegram();
  const fetchLog = [];
  const restore = withFetchMock(() => makePayload(now, { temp: 11, rainHour: 14, rainMm: 3 }), fetchLog);

  try {
    // Перший запуск — кандидат, другий (через 15 хв) — попередження.
    await runForecasts({ cfg, store, tg, now });
    await runForecasts({ cfg, store, tg, now: now + 15 * 60000 });
    const alertsAfterSecond = tg.sent.filter((m) => /наближається/.test(m.text));
    assert.equal(alertsAfterSecond.length, 1, 'попередження надіслано один раз');

    // Третій запуск — дубля немає.
    await runForecasts({ cfg, store, tg, now: now + 30 * 60000 });
    const alertsAfterThird = tg.sent.filter((m) => /наближається/.test(m.text));
    assert.equal(alertsAfterThird.length, 1, 'дубль попередження не надсилаємо');
  } finally {
    restore();
  }
});
