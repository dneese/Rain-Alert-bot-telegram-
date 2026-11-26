// Інтеграційні тести обробки апдейтів: /start, /now, /key, налаштування,
// fallback на довільний текст.

import test from 'node:test';
import assert from 'node:assert/strict';
import { handleUpdate } from '../src/app.js';
import { FakeStore, FakeTelegram, makeConfig } from './helpers.js';

const cfg = makeConfig();

function makeEnv(opts = {}) {
  const store = new FakeStore({
    users: opts.users || [{ chat_id: 100, lang: 'uk', enabled: 1 }],
    locations: opts.locations || [{
      id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1,
    }],
    settings: opts.settings || [[100, {
      chat_id: 100, interval_min: 15, lead_hours: 3, quiet_start: null, quiet_end: null,
      notify_rain: 1, notify_snow: 1, notify_storm: 1, notify_wind: 1,
      notify_heat: 1, notify_cold: 1,
    }]],
  });
  const tg = new FakeTelegram();
  return { cfg, store, tg };
}

function msg(text, chatId = 100) {
  return {
    message_id: 1,
    chat: { id: chatId },
    from: { id: chatId, language_code: 'uk' },
    text,
  };
}

test('/start показує дашборд із головним меню', async () => {
  const env = makeEnv();
  const res = await handleUpdate(env, { message: msg('/start') });
  assert.equal(res.handled, 'command');
  assert.equal(res.command, 'start');
  assert.equal(env.tg.sent.length, 1);
  const sent = env.tg.sent[0];
  assert.match(sent.text, /PogodaAlert/);
  assert.ok(sent.reply_markup && sent.reply_markup.inline_keyboard.length >= 3);
  // Головна кнопка «Виходити зараз?» має бути в меню.
  const flat = sent.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(flat.includes('home:now'));
  assert.ok(flat.includes('home:alerts'));
});

test('/now показує nowcast-екран і надсилає чернетку', async () => {
  const env = makeEnv();
  const res = await handleUpdate(env, { message: msg('/now') });
  assert.equal(res.handled, 'command');
  assert.equal(res.command, 'now');
  assert.equal(env.tg.drafts.length, 1, 'чернетку надіслано');
  const sent = env.tg.sent[env.tg.sent.length - 1];
  assert.match(sent.text, /Чи можна виходити/);
  assert.match(sent.text, /Львів/);
});

test('/key показує екран OpenWeatherMap без ключа', async () => {
  const env = makeEnv();
  const res = await handleUpdate(env, { message: msg('/key') });
  assert.equal(res.command, 'key');
  const sent = env.tg.sent[env.tg.sent.length - 1];
  assert.match(sent.text, /OpenWeatherMap/);
  assert.match(sent.text, /не задано/);
});

test('кнопка «Ввести ключ» переводить бота в очікування ключа', async () => {
  const env = makeEnv();
  const res = await handleUpdate(env, {
    callback_query: {
      id: 'cb1',
      from: { id: 100 },
      message: { message_id: 55, chat: { id: 100 } },
      data: 'owm:set',
    },
  });
  assert.equal(res.handled, 'callback_query');
  const pending = await env.store.getPending(100);
  assert.ok(pending);
  assert.equal(pending.action, 'owm_key');
});

test('введений ключ зберігається після успішної перевірки', async () => {
  const env = makeEnv();
  // Підміняємо запит до OWM: ключ приймається.
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      main: { temp: 5, feels_like: 3, humidity: 80 },
      weather: [{ id: 500, description: 'light rain' }],
      wind: { speed: 5, gust: 8 },
      rain: { '1h': 0.4 },
      snow: { '1h': 0 },
      dt: 1795700000,
    }),
  });
  try {
    await env.store.setPending(100, 'owm_key', null);
    const res = await handleUpdate(env, { message: msg('abcdef0123456789abcdef0123456789') });
    assert.equal(res.handled, 'text');
    const key = await env.store.getOwmKey(100);
    assert.equal(key, 'abcdef0123456789abcdef0123456789');
    assert.equal(await env.store.getPending(100), null, 'pending очищено');
    const sent = env.tg.sent[env.tg.sent.length - 1];
    assert.match(sent.text, /Ключ збережено/);
  } finally {
    globalThis.fetch = original;
  }
});

test('невірний ключ не зберігається', async () => {
  const env = makeEnv();
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  try {
    await env.store.setPending(100, 'owm_key', null);
    await handleUpdate(env, { message: msg('bad-key') });
    assert.equal(await env.store.getOwmKey(100), '');
    const sent = env.tg.sent[env.tg.sent.length - 1];
    assert.match(sent.text, /не прийняв/);
  } finally {
    globalThis.fetch = original;
  }
});

test('довільний текст показує дашборд, якщо локація вже є', async () => {
  const env = makeEnv();
  const res = await handleUpdate(env, { message: msg('привіт') });
  assert.equal(res.handled, 'fallback_home');
  const sent = env.tg.sent[env.tg.sent.length - 1];
  assert.match(sent.text, /PogodaAlert/);
});

test('довільний текст просить геолокацію, якщо локацій немає', async () => {
  const env = makeEnv({ locations: [] });
  const res = await handleUpdate(env, { message: msg('привіт') });
  assert.equal(res.handled, 'fallback_location');
  const sent = env.tg.sent[env.tg.sent.length - 1];
  assert.match(sent.text, /геолокац/);
  assert.ok(sent.reply_markup.keyboard);
});

test('перемикання мови зберігає вибір', async () => {
  const env = makeEnv();
  await handleUpdate(env, {
    callback_query: {
      id: 'cb2',
      from: { id: 100 },
      message: { message_id: 56, chat: { id: 100 } },
      data: 'lang:de',
    },
  });
  const user = await env.store.getUser(100);
  assert.equal(user.lang, 'de');
});

test('/pause вимикає сповіщення, /settings показує стан', async () => {
  const env = makeEnv();
  await handleUpdate(env, { message: msg('/pause') });
  const user = await env.store.getUser(100);
  assert.equal(user.enabled, 0);

  await handleUpdate(env, { message: msg('/settings') });
  const sent = env.tg.sent[env.tg.sent.length - 1];
  assert.match(sent.text, /Налаштування/);
});
