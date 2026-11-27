// Тести попереджень «заздалегідь»: дедуплікація, зсув вікна, тиша, сніг.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findSoonWindow, findDangerWindows, processLocationAlerts, inQuietHours, windowMetric,
} from '../src/alerts/soon.js';
import { analyzeForecast } from '../src/forecast/analyze.js';
import { FakeStore, FakeTelegram, makeConfig } from './helpers.js';

const MIN = 60000;

function makePayload(opts = {}) {
  const date = opts.date || '2026-11-26';
  const hours = [];
  for (let h = 0; h < 24; h += 1) {
    hours.push({
      time: `${date}T${String(h).padStart(2, '0')}:00`,
      temperature_2m: 5,
      apparent_temperature: 3,
      precipitation: 0,
      precipitation_probability: 0,
      weather_code: 0,
      wind_speed_10m: 8,
      wind_gusts_10m: 12,
      visibility: 10000,
    });
  }
  return {
    utc_offset_seconds: 7200,
    timezone: 'Europe/Kyiv',
    hourly: {
      time: hours.map((h) => h.time),
      temperature_2m: hours.map((h) => h.temperature_2m),
      apparent_temperature: hours.map((h) => h.apparent_temperature),
      precipitation: hours.map((h) => h.precipitation),
      precipitation_probability: hours.map((h) => h.precipitation_probability),
      weather_code: hours.map((h) => h.weather_code),
      wind_speed_10m: hours.map((h) => h.wind_speed_10m),
      wind_gusts_10m: hours.map((h) => h.wind_gusts_10m),
      visibility: hours.map((h) => h.visibility),
    },
    minutely_15: { time: [], precipitation: [], weather_code: [] },
    daily: { time: [date] },
    current: {
      time: `${date}T12:00`, temperature_2m: 5, apparent_temperature: 3,
      precipitation: opts.nowRaining ? 0.4 : 0,
      weather_code: opts.nowRaining ? 71 : 0,
      wind_speed_10m: 8, wind_gusts_10m: 12, visibility: 10000, is_day: 1,
    },
  };
}

function withRain(payload, startHour, endHour, mm = 2, code = 61) {
  for (let h = startHour; h <= endHour; h += 1) {
    const idx = payload.hourly.time.indexOf(`${payload.daily.time[0]}T${String(h).padStart(2, '0')}:00`);
    if (idx >= 0) {
      payload.hourly.precipitation[idx] = mm;
      payload.hourly.weather_code[idx] = code;
      payload.hourly.precipitation_probability[idx] = 80;
    }
  }
  return payload;
}

function analysisAt(payload, hour = 12) {
  const now = Date.parse(`${payload.daily.time[0]}T${String(hour).padStart(2, '0')}:00:00Z`) - 7200000;
  return analyzeForecast(payload, { cfg: makeConfig(), nowMs: now });
}

test('знаходить найближче вікно з опадами в межах lead-вікна', () => {
  const payload = withRain(makePayload(), 15, 17);
  const analysis = analysisAt(payload, 12);
  const soon = findSoonWindow(analysis, 3);
  assert.ok(soon);
  assert.equal(soon.kind, 'rain');
  assert.equal(soon.startHour, 15);
  assert.equal(soon.endHour, 17);
});

test('опади за межами lead-вікна не попереджують', () => {
  const payload = withRain(makePayload(), 20, 22);
  const analysis = analysisAt(payload, 12);
  assert.equal(findSoonWindow(analysis, 3), null);
});

test('вітер і гроза шукаються серед небезпечних явищ', () => {
  const payload = makePayload();
  const idx = payload.hourly.time.indexOf('2026-11-26T15:00');
  payload.hourly.wind_gusts_10m[idx] = 80;
  payload.hourly.weather_code[idx] = 95;
  payload.hourly.precipitation[idx] = 6;
  const analysis = analysisAt(payload, 12);
  const dangers = findDangerWindows(analysis, 24);
  assert.ok(dangers.length >= 1);
  assert.ok(dangers.some((d) => d.type === 'wind' && d.severity === 2));
});

test('метрика вікна враховує максимальні опади', () => {
  const payload = withRain(makePayload(), 15, 17, 4);
  const analysis = analysisAt(payload, 12);
  const soon = findSoonWindow(analysis, 3);
  const metric = windowMetric(analysis, soon);
  assert.equal(metric.maxPrecip, 4);
});

test('попередження: спочатку кандидат, потім надсилання, далі — дубль відсікається', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const payload = withRain(makePayload(), 15, 17);
  const analysis = analysisAt(payload, 12);
  const location = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01 };
  const subscribers = [{
    chatId: 100, lang: 'uk', settings: { lead_hours: 3, quiet_start: null, quiet_end: null }, alertThreadId: null,
  }];

  const base = Date.UTC(2026, 10, 26, 10, 0, 0);

  // Перший запуск — тільки кандидат.
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base });
  assert.equal(tg.sent.length, 0);

  // Другий запуск через 15 хвилин — повідомлення надіслано.
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base + 15 * MIN });
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].text, /Дощ наближається/);
  assert.match(tg.sent[0].text, /15:00/);

  // Третій запуск — дубль не надсилаємо.
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base + 30 * MIN });
  assert.equal(tg.sent.length, 1);
});

test('зсув прогнозу на ту саму годину не дублює попередження', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const location = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01 };
  const subscribers = [{
    chatId: 100, lang: 'uk', settings: { lead_hours: 3, quiet_start: null, quiet_end: null }, alertThreadId: null,
  }];
  const base = Date.UTC(2026, 10, 26, 10, 0, 0);

  const first = analysisAt(withRain(makePayload(), 15, 17), 12);
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis: first, now: base });
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis: first, now: base + 15 * MIN });
  assert.equal(tg.sent.length, 1);

  // Прогноз зрушився на 1 годину (15:00 -> 16:00) — це те саме вікно.
  const shifted = analysisAt(withRain(makePayload(), 16, 18), 12);
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis: shifted, now: base + 20 * MIN });
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis: shifted, now: base + 40 * MIN });
  assert.equal(tg.sent.length, 1, 'не нагадуємо двічі про той самий дощ');
});

test('нове вікно опадів — окреме попередження', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const location = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01 };
  const subscribers = [{
    chatId: 100, lang: 'uk', settings: { lead_hours: 6, quiet_start: null, quiet_end: null }, alertThreadId: null,
  }];
  const base = Date.UTC(2026, 10, 26, 8, 0, 0);

  const morning = analysisAt(withRain(makePayload(), 10, 11), 8);
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis: morning, now: base });
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis: morning, now: base + 15 * MIN });
  assert.equal(tg.sent.length, 1);

  // Другий дощ увечері — інше вікно, значить інше попередження.
  const eveningPayload = withRain(makePayload(), 19, 20);
  const evening = analysisAt(eveningPayload, 14);
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis: evening, now: base + 20 * MIN });
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis: evening, now: base + 40 * MIN });
  assert.equal(tg.sent.length, 2);
});

test('сніг не називається дощем', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const payload = withRain(makePayload(), 15, 17, 2, 71);
  const analysis = analysisAt(payload, 12);
  const location = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01 };
  const subscribers = [{
    chatId: 100, lang: 'uk', settings: { lead_hours: 3, quiet_start: null, quiet_end: null }, alertThreadId: null,
  }];
  const base = Date.UTC(2026, 10, 26, 10, 0, 0);
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base });
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base + 15 * MIN });
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].text, /Сніг наближається/);
  assert.doesNotMatch(tg.sent[0].text, /Дощ наближається/);
});

test('у тихий час попередження не надсилаються', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const payload = withRain(makePayload(), 15, 17);
  const analysis = analysisAt(payload, 12);
  const location = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01 };
  const subscribers = [{
    chatId: 100, lang: 'uk', settings: { lead_hours: 3, quiet_start: 11, quiet_end: 13 }, alertThreadId: null,
  }];
  const base = Date.UTC(2026, 10, 26, 10, 0, 0);
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base });
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base + 15 * MIN });
  assert.equal(tg.sent.length, 0);
});

test('опади, які вже тривають — попередження теж надсилається', async () => {
  // Реальна ситуація: опади почалися о 04:00, а користувач спить до 07:00
  // (тихий час). О 07:00 бот має сказати, що опади йдуть.
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const payload = withRain(makePayload(), 4, 10, 0.5, 71);
  const analysis = analysisAt(payload, 7);
  const location = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01 };
  const subscribers = [{
    chatId: 100, lang: 'uk', settings: { lead_hours: 1, quiet_start: 23, quiet_end: 7 }, alertThreadId: null,
  }];
  const base = Date.UTC(2026, 10, 26, 5, 0, 0); // 07:00 за київським часом

  const soon = findSoonWindow(analysis, 1);
  assert.ok(soon, 'триваюче вікно опадів знайдено');
  assert.equal(soon.ongoing, true);

  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base });
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base + 15 * MIN });
  assert.equal(tg.sent.length, 1);
  // Спостереження опадів не показує → чесніше «очікується», ніж «уже йде».
  assert.match(tg.sent[0].text, /Очікується: сніг/);
  assert.match(tg.sent[0].text, /04:00/);
});

test('опади, які реально йдуть — «уже йде»', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const payload = withRain(makePayload({ nowRaining: true }), 4, 10, 0.5, 71);
  const analysis = analysisAt(payload, 7);
  const location = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01 };
  const subscribers = [{
    chatId: 100, lang: 'uk', settings: { lead_hours: 1, quiet_start: 23, quiet_end: 7 }, alertThreadId: null,
  }];
  const base = Date.UTC(2026, 10, 26, 5, 0, 0);

  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base });
  await processLocationAlerts({ tg, store, cfg, location, subscribers, analysis, now: base + 15 * MIN });
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].text, /Сніг уже йде/);
});

test('перевірка тихих годин (ніч)', () => {
  assert.equal(inQuietHours({ quiet_start: 23, quiet_end: 7 }, 2), true);
  assert.equal(inQuietHours({ quiet_start: 23, quiet_end: 7 }, 12), false);
  assert.equal(inQuietHours({ quiet_start: 0, quiet_end: 8 }, 3), true);
  assert.equal(inQuietHours({ quiet_start: null, quiet_end: null }, 3), false);
});
