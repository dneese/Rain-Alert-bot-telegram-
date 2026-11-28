// Тести синхронізації огляду небезпечних явищ: одне повідомлення на чат,
// редагування на місці, прибирання старих карток прогнозу, без дублів.

import test from 'node:test';
import assert from 'node:assert/strict';
import { syncOverviewMessage } from '../src/alerts/block.js';
import { buildOverviewModel, collectDangerEvents, dayLabel } from '../src/alerts/overview.js';
import { renderSimple } from '../src/rich.js';
import { FakeStore, FakeTelegram, makeConfig } from './helpers.js';

const keyboard = { inline_keyboard: [] };

function model(events = [], opts = {}) {
  return buildOverviewModel({
    lang: 'uk',
    places: [{ name: 'Львів', events }],
    todayKey: '2026-11-26',
    updatedAt: Date.now(),
    ...opts,
  });
}

const rainEvent = {
  dateKey: '2026-11-26',
  startHour: 14,
  endHour: 17,
  severity: 1,
  kind: 'rain',
  type: 'rain',
  metric: { maxPrecip: 2, maxProb: 80, maxGust: null, maxTemp: null, minTemp: null, minVisibility: null },
};

test('перший запуск створює ОДНЕ повідомлення-огляд на весь чат', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  const res = await syncOverviewMessage({
    tg, store, chatId: 100, model: model([rainEvent]), keyboard, locationIds: [1],
  });
  assert.equal(res.sent, 1);
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].text, /Небезпечні явища/);
  assert.match(tg.sent[0].text, /14:00/);
  const rows = await store.listMessages(100, 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'overview');
});

test('повторний запуск редагує те саме повідомлення — дублів немає', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  await syncOverviewMessage({
    tg, store, chatId: 100, model: model([rainEvent]), keyboard, locationIds: [1],
  });
  const res = await syncOverviewMessage({
    tg, store, chatId: 100, model: model([rainEvent]), keyboard, locationIds: [1],
  });
  assert.equal(tg.sent.length, 1, 'нового повідомлення не створюємо');
  assert.equal(res.edited, 1);
  assert.equal(tg.edited.length, 1);
  assert.equal((await store.listMessages(100, 0)).length, 1);
});

test('кнопка на поточному повідомленні переносить огляд у нього, старе видаляється', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  await syncOverviewMessage({
    tg, store, chatId: 100, model: model([rainEvent]), keyboard, locationIds: [1],
  });
  const firstId = tg.sent[0].message_id;

  const res = await syncOverviewMessage({
    tg, store, chatId: 100, model: model([rainEvent]), keyboard, locationIds: [1],
    editMessageId: 777,
  });
  assert.equal(res.edited, 1);
  assert.equal(tg.sent.length, 1, 'нового повідомлення не створюємо');
  assert.equal(tg.deleted.length, 1, 'старе повідомлення-огляд видалено');
  assert.equal(tg.deleted[0].messageId, firstId);
  assert.equal(tg.edited[0].messageId, 777);
  const rows = await store.listMessages(100, 0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].message_id, 777);
});

test('старі картки прогнозу (по одній на день) видаляються', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  store.messages.push(
    { id: 1, chat_id: 100, location_id: 1, date_key: '2026-11-26', kind: 'forecast', marker: '', message_id: 501 },
    { id: 2, chat_id: 100, location_id: 1, date_key: '2026-11-27', kind: 'forecast', marker: '', message_id: 502 },
  );
  const res = await syncOverviewMessage({
    tg, store, chatId: 100, model: model([rainEvent]), keyboard, locationIds: [1],
  });
  assert.equal(res.removed, 2);
  assert.equal(tg.deleted.length, 2);
  assert.equal((await store.listCards(100, 1)).length, 0);
});

test('повідомлення, видалене користувачем, відновлюється без дублів', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  await syncOverviewMessage({
    tg, store, chatId: 100, model: model([rainEvent]), keyboard, locationIds: [1],
  });
  const firstId = tg.sent[0].message_id;
  const missingTg = new FakeTelegram({ missingMessages: [firstId] });

  const res = await syncOverviewMessage({
    tg: missingTg, store, chatId: 100, model: model([rainEvent]), keyboard, locationIds: [1],
  });
  assert.equal(res.sent, 1, 'створюємо нове повідомлення');
  assert.equal((await store.listMessages(100, 0)).length, 1);
});

test('коли небезпечних явищ немає — одне повідомлення з поясненням', async () => {
  const store = new FakeStore();
  const tg = new FakeTelegram();
  await syncOverviewMessage({
    tg, store, chatId: 100, model: model([]), keyboard, locationIds: [1],
  });
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].text, /Небезпечних явищ не прогнозується/);
});

test('назви днів: сьогодні → завтра → далі', () => {
  assert.equal(dayLabel('2026-11-26', '2026-11-26', 'uk'), 'Сьогодні (26.11)');
  assert.equal(dayLabel('2026-11-27', '2026-11-26', 'uk'), 'Завтра (27.11)');
  assert.equal(dayLabel('2026-11-28', '2026-11-26', 'uk'), 'Післязавтра (28.11)');
});

test('подібні вікна одного типу не дублюються', () => {
  const analysis = {
    nowAbs: 10,
    days: [{ dateKey: '2026-11-26', hours: [] }],
    windows: [
      { type: 'rain', severity: 1, dateKey: '2026-11-26', startHour: 14, endHour: 16, absStart: 14 },
      { type: 'rain', severity: 2, dateKey: '2026-11-26', startHour: 17, endHour: 18, absStart: 17 },
      { type: 'wind', severity: 2, dateKey: '2026-11-26', startHour: 20, endHour: 21, absStart: 20 },
    ],
  };
  const events = collectDangerEvents(analysis, null, 48);
  assert.equal(events.length, 2, 'два вікна дощу зливаються в одне');
  assert.equal(events[0].kind, 'rain');
  assert.equal(events[0].endHour, 18);
  assert.equal(events[0].severity, 2);
  assert.equal(events[1].kind, 'wind');
});

test('простий рендер огляду не містить таблиць', () => {
  const text = renderSimple(model([rainEvent]));
  assert.ok(!text.includes('<table'));
  assert.ok(!text.includes('<details'));
  assert.match(text, /дощ/);
});
