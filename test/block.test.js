// Тести синхронізації блоку карток: порядок дат, 48 год, без дублів.

import test from 'node:test';
import assert from 'node:assert/strict';
import { syncForecastBlock } from '../src/alerts/block.js';
import { buildForecastCard, textHash } from '../src/alerts/card.js';
import { FakeStore, FakeTelegram, makeConfig } from './helpers.js';

const HOUR = 3600000;

function hour(spec) {
  return {
    hour: spec.hour,
    code: spec.code === undefined ? 0 : spec.code,
    kind: spec.kind || 'clear',
    icon: spec.icon || '☀️',
    descKey: spec.descKey || 'desc_clear',
    precipMm: spec.precipMm || 0,
    precipProb: spec.precipProb === undefined ? null : spec.precipProb,
    tempC: spec.tempC === undefined ? 5 : spec.tempC,
    apparentC: spec.apparentC === undefined ? 3 : spec.apparentC,
    windKmh: spec.windKmh === undefined ? 10 : spec.windKmh,
    gustKmh: spec.gustKmh === undefined ? 15 : spec.gustKmh,
    visibility: spec.visibility === undefined ? 10000 : spec.visibility,
    isPrecip: Boolean(spec.isPrecip),
    isSnow: Boolean(spec.isSnow),
    isThunder: Boolean(spec.isThunder),
    severity: spec.severity || 0,
    severityType: spec.severityType || null,
    severityParts: spec.severityParts || [],
  };
}

function makeDay(dateKey, specs = []) {
  const hours = new Array(24).fill(null);
  for (const spec of specs) hours[spec.hour] = hour(spec);
  const maxSeverity = Math.max(0, ...specs.map((s) => s.severity || 0));
  return { dateKey, hours, maxSeverity, precipSum: 0, maxTemp: 10, minTemp: 0 };
}

function cardTexts(days, lang = 'uk') {
  const out = {};
  for (const day of days) {
    const card = buildForecastCard({
      dateKey: day.dateKey,
      day,
      locationName: 'Львів',
      lang,
      isToday: day.dateKey === days[0].dateKey,
      updatedAt: Date.now(),
    });
    out[day.dateKey] = card;
  }
  return out;
}

const location = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01 };
const keyboard = { inline_keyboard: [] };

test('перший запуск створює картки в хронологічному порядку', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const days = [
    makeDay('2026-11-26', [{ hour: 14, code: 61, kind: 'rain', isPrecip: true, precipMm: 2, severity: 1, severityType: 'rain' }]),
    makeDay('2026-11-27', [{ hour: 9, code: 63, kind: 'rain', isPrecip: true, precipMm: 4, severity: 1, severityType: 'rain' }]),
  ];

  const res = await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now,
  });

  assert.equal(res.sent.length, 2);
  assert.deepEqual(res.sent, ['2026-11-26', '2026-11-27']);
  assert.equal(tg.sent.length, 2);
  assert.match(tg.sent[0].text, /26\.11\.2026/);
  assert.match(tg.sent[1].text, /27\.11\.2026/);
  assert.equal((await store.listCards(100, 1)).length, 2);
});

test('повторний запуск не створює дублі (редагує на місці)', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const days = [
    makeDay('2026-11-26', [{ hour: 14, code: 61, kind: 'rain', isPrecip: true, precipMm: 2, severity: 1, severityType: 'rain' }]),
  ];

  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now,
  });
  assert.equal(tg.sent.length, 1);

  // Той самий прогноз через 2 години — нічого не надсилаємо і не редагуємо.
  const res2 = await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now: now + 2 * HOUR,
  });
  assert.equal(tg.sent.length, 1);
  assert.equal(tg.edited.length, 0);
  assert.equal(res2.edited.length, 0);

  // Змінився прогноз, але минуло менше 6 год — не чіпаємо чат.
  const changed = [
    makeDay('2026-11-26', [{ hour: 14, code: 65, kind: 'heavy_rain', isPrecip: true, precipMm: 12, severity: 2, severityType: 'rain' }]),
  ];
  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(changed), todayKey: '2026-11-26', threadId: null, keyboard, now: now + 3 * HOUR,
  });
  assert.equal(tg.sent.length, 1);
  assert.equal(tg.edited.length, 0);

  // Минуло 7 годин — редагуємо ту саму картку (без нового повідомлення).
  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(changed), todayKey: '2026-11-26', threadId: null, keyboard, now: now + 7 * HOUR,
  });
  assert.equal(tg.sent.length, 1);
  assert.equal(tg.edited.length, 1);
  assert.equal((await store.listCards(100, 1)).length, 1);
});

test('нова раніша дата — блок переставляється (нових дублів немає)', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);

  // Спершу є лише завтра.
  const onlyTomorrow = [makeDay('2026-11-27', [{ hour: 9, code: 61, kind: 'rain', isPrecip: true, precipMm: 1, severity: 1, severityType: 'rain' }])];
  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(onlyTomorrow), todayKey: '2026-11-27', threadId: null, keyboard, now,
  });
  assert.equal(tg.sent.length, 1);

  // Тепер з'явилася сьогоднішня дата — її треба поставити ПЕРЕД.
  const both = [
    makeDay('2026-11-26', [{ hour: 14, code: 61, kind: 'rain', isPrecip: true, precipMm: 1, severity: 1, severityType: 'rain' }]),
    makeDay('2026-11-27', [{ hour: 9, code: 61, kind: 'rain', isPrecip: true, precipMm: 1, severity: 1, severityType: 'rain' }]),
  ];
  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(both), todayKey: '2026-11-26', threadId: null, keyboard, now: now + HOUR,
  });

  assert.equal(tg.deleted.length, 1);
  assert.equal(tg.sent.length, 3);
  // останні два надсилання — сьогодні, потім завтра
  assert.match(tg.sent[1].text, /26\.11\.2026/);
  assert.match(tg.sent[2].text, /27\.11\.2026/);
  assert.equal((await store.listCards(100, 1)).length, 2);
});

test('блок старший за 36 годин пересилається (48-годинне правило Telegram)', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const days = [makeDay('2026-11-26', [{ hour: 14, code: 61, kind: 'rain', isPrecip: true, precipMm: 1, severity: 1, severityType: 'rain' }])];

  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now,
  });

  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now: now + 37 * HOUR,
  });

  assert.equal(tg.deleted.length, 1);
  assert.equal(tg.sent.length, 2);
});

test('невидатна картка (старша за 48 год) — редагуємо на місці, дубля не створюємо', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const days = [makeDay('2026-11-26', [{ hour: 14, code: 61, kind: 'rain', isPrecip: true, precipMm: 1, severity: 1, severityType: 'rain' }])];

  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now,
  });

  const firstId = tg.sent[0].message_id;
  const deadTg = new FakeTelegram({ undeletable: [firstId] });

  await syncForecastBlock({
    tg: deadTg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now: now + 48 * HOUR,
  });

  assert.equal(deadTg.sent.length, 0, 'не створюємо нову картку, бо стару не можна видалити');
  assert.equal(deadTg.deleted.length, 0);
  assert.equal(deadTg.edited.length, 1, 'редагуємо на місці');
  assert.equal((await store.listCards(100, 1)).length, 1);
});

test('видалена користувачем картка відновлюється без дублів', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const days = [makeDay('2026-11-26', [{ hour: 14, code: 61, kind: 'rain', isPrecip: true, precipMm: 1, severity: 1, severityType: 'rain' }])];

  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now,
  });

  const firstId = tg.sent[0].message_id;
  const missingTg = new FakeTelegram({ missingMessages: [firstId] });

  await syncForecastBlock({
    tg: missingTg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now: now + 8 * HOUR,
  });

  // Повідомлення зникло — рядок звільняється, наступного разу картка повернеться.
  assert.equal((await store.listCards(100, 1)).length, 0);
  assert.ok(await store.getReorderMark(100, 1), 'ставить прапор на перестановку');

  await syncForecastBlock({
    tg: missingTg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(days), todayKey: '2026-11-26', threadId: null, keyboard, now: now + 9 * HOUR,
  });
  assert.equal(missingTg.sent.length, 1);
  assert.equal((await store.listCards(100, 1)).length, 1);
});

test('дата, що зникла з прогнозу, видаляється', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const cfg = makeConfig();
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const twoDays = [
    makeDay('2026-11-26', [{ hour: 14, code: 61, kind: 'rain', isPrecip: true, precipMm: 1, severity: 1, severityType: 'rain' }]),
    makeDay('2026-11-27', [{ hour: 9, code: 61, kind: 'rain', isPrecip: true, precipMm: 1, severity: 1, severityType: 'rain' }]),
  ];
  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(twoDays), todayKey: '2026-11-26', threadId: null, keyboard, now,
  });

  const onlyToday = [twoDays[0]];
  await syncForecastBlock({
    tg, store, cfg, chatId: 100, location, lang: 'uk',
    dayTexts: cardTexts(onlyToday), todayKey: '2026-11-26', threadId: null, keyboard, now: now + HOUR,
  });

  assert.equal(tg.deleted.length, 1);
  assert.equal((await store.listCards(100, 1)).length, 1);
  assert.equal((await store.listCards(100, 1))[0].date_key, '2026-11-26');
});

test('хеш тексту стабільний і змінюється разом із вмістом', () => {
  assert.equal(textHash('abc'), textHash('abc'));
  assert.notEqual(textHash('abc'), textHash('abd'));
});
