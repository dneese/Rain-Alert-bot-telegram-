// Тести реального SQL-сховища (node:sqlite) — захист від регресій
// з ON CONFLICT / partial-індексами, які неможливо перевірити на FakeStore.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Store } from '../src/state/db.js';
import { makeSqliteDb } from './helpers.js';

const SCHEMA_PATH = new URL('../src/state/schema.sql', import.meta.url);

async function makeStore() {
  const db = makeSqliteDb();
  const schema = await readFile(SCHEMA_PATH, 'utf8');
  db.exec(schema);
  return { db, store: new Store(db) };
}

test('схема застосовується без помилок', async () => {
  const { db } = await makeStore();
  const tables = db.raw
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all()
    .map((r) => r.name);
  for (const t of ['users', 'locations', 'settings', 'topics', 'messages', 'sent_keys',
    'candidates', 'reorder_marks', 'forecast_cache', 'pending', 'locks', 'meta']) {
    assert.ok(tables.includes(t), `є таблиця ${t}`);
  }
});

test('upsert картки прогнозу: повторний запис не створює дубль', async () => {
  const { db, store } = await makeStore();
  const row = {
    chat_id: 100,
    location_id: 5,
    date_key: '2026-11-26',
    kind: 'forecast',
    message_id: 111,
    content_hash: 'h1',
  };
  await store.upsertMessage(row);
  await store.upsertMessage({ ...row, message_id: 222, content_hash: 'h2' });

  const rows = db.raw.prepare('SELECT * FROM messages').all();
  assert.equal(rows.length, 1, 'одна картка');
  assert.equal(rows[0].message_id, 222, 'дані оновлено');
  assert.equal(rows[0].content_hash, 'h2');
});

test('upsert попередження: той самий marker не дублюється', async () => {
  const { db, store } = await makeStore();
  const row = {
    chat_id: 100,
    location_id: 5,
    date_key: '2026-11-26',
    kind: 'alert',
    marker: 'soon:rain:2026-11-26T14:00',
    message_id: 111,
  };
  await store.upsertMessage(row);
  await store.upsertMessage({ ...row, message_id: 222 });

  const rows = db.raw.prepare('SELECT * FROM messages').all();
  assert.equal(rows.length, 1, 'одне попередження');
  assert.equal(rows[0].message_id, 222);
});

test('картка й попередження для тієї ж дати живуть окремо', async () => {
  const { db, store } = await makeStore();
  await store.upsertMessage({
    chat_id: 100, location_id: 5, date_key: '2026-11-26', kind: 'forecast', message_id: 1,
  });
  await store.upsertMessage({
    chat_id: 100, location_id: 5, date_key: '2026-11-26', kind: 'alert', marker: 'soon:x', message_id: 2,
  });
  const rows = db.raw.prepare('SELECT * FROM messages').all();
  assert.equal(rows.length, 2);
});

test('інші ON CONFLICT-запити працюють (users, settings, topics, keys, lock)', async () => {
  const { store } = await makeStore();

  await store.ensureUser(100, 'uk');
  await store.ensureUser(100, 'en');
  const user = await store.getUser(100);
  assert.equal(user.lang, 'en', 'upsert користувача оновив мову');

  await store.getSettings(100);
  await store.getSettings(100);
  await store.saveSettings(100, { interval_min: 30, lead_hours: 6 });
  const settings = await store.getSettings(100);
  assert.equal(settings.interval_min, 30);
  assert.equal(settings.lead_hours, 6);

  await store.upsertTopic(100, 'forecast', 77, 'Прогноз', 111);
  await store.upsertTopic(100, 'forecast', 88, 'Прогноз', 222);
  const topics = await store.getTopics(100);
  assert.equal(topics.forecast.thread_id, 88, 'тему оновлено');

  await store.putSentKey('k1', { chat_id: 100, location_id: 5, kind: 'rain' }, 1000);
  await store.putSentKey('k1', { chat_id: 100, location_id: 5, kind: 'rain' }, 2000);
  assert.equal((await store.getSentKey('k1')).sent_at, 2000);

  await store.putCandidate('c1', 1000, 1000);
  await store.putCandidate('c1', 1000, 2000);
  assert.equal((await store.getCandidate('c1')).created_at, 2000);

  await store.setReorderMark(100, 5);
  await store.setReorderMark(100, 5);
  assert.ok(await store.getReorderMark(100, 5));

  await store.setCachedForecast('ck', { a: 1 }, 1000);
  await store.setCachedForecast('ck', { a: 2 }, 2000);
  assert.deepEqual((await store.getCachedForecast('ck')).payload, { a: 2 });

  await store.setPending(100, 'geo', { x: 1 });
  await store.setPending(100, 'geo', { x: 2 });
  assert.equal((await store.getPending(100)).action, 'geo');

  assert.equal(await store.acquireLock('cron', 60000), true, 'мютекс захопили');
  assert.equal(await store.acquireLock('cron', 60000), false, 'мютекс вже занято');
  await store.releaseLock('cron');
  assert.equal(await store.acquireLock('cron', 60000), true, 'після звільнення мютекс вільний');
});
