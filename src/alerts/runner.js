// Основний цикл перевірки прогнозу (cron) та ручне оновлення.
// Логіка карток і попереджень повторює виправлену логіку Apps Script.

import { analyzeForecast } from '../forecast/analyze.js';
import { clusterKey, clusterCenter } from '../forecast/openmeteo.js';
import { loadSourcePayloads } from '../forecast/source.js';
import { buildNowcast } from '../forecast/nowcast.js';
import { buildOverviewModel, collectDangerEvents, HORIZON_HOURS } from './overview.js';
import { syncOverviewMessage, cleanupLegacyCards } from './block.js';
import { processLocationAlerts, windowMetric } from './soon.js';
import { overviewMenu } from '../menu.js';

async function collectLocations(store, users) {
  const chatIds = new Set(users.map((u) => u.chat_id));
  const all = await store.listAllLocations();
  return all.filter((loc) => chatIds.has(loc.chat_id));
}

// Поточний стан із payload (джерело вже визначене користувачем).
export function mergeCurrent(payload) {
  if (!payload || !payload.current) return null;
  const c = payload.current;
  return {
    tempC: c.temperature_2m ?? null,
    apparentC: c.apparent_temperature ?? null,
    precipMm: c.precipitation ?? null,
    code: c.weather_code ?? null,
    kind: null,
    windKmh: c.wind_speed_10m ?? null,
    gustKmh: c.wind_gusts_10m ?? null,
    provider: payload.source || 'om',
  };
}

// opts: { cfg, store, tg, now?, onlyChatId?, cards?, editMessageId? }
// cards=true  — створює/оновлює огляд небезпечних явищ (лише за запитом)
// cards=false — ТІЛЬКИ попередження про небезпечні явища (cron-режим)
export async function runForecasts(opts = {}) {
  const { cfg, store, tg } = opts;
  const now = opts.now || Date.now();
  const onlyChatId = opts.onlyChatId || null;
  const withCards = opts.cards !== false;
  const editMessageId = opts.editMessageId || null;

  const users = (await store.listEnabledUsers()).filter((u) => (
    onlyChatId === null || u.chat_id === onlyChatId
  ));
  if (!users.length) return { users: 0, locations: 0, sent: 0, edited: 0, alerts: 0, skipped: 'no_users' };

  const locations = await collectLocations(store, users);
  if (!locations.length) return { users: users.length, locations: 0, sent: 0, edited: 0, alerts: 0, skipped: 'no_locations' };

  // Налаштування для кожного чату.
  const ctxByChat = new Map();
  for (const user of users) {
    const settings = await store.getSettings(user.chat_id);
    ctxByChat.set(user.chat_id, {
      user,
      settings,
      lang: user.lang || 'uk',
    });
  }

  // Кластеризація координат: nearby локації — один запит джерела.
  const clusters = new Map();
  for (const loc of locations) {
    const key = clusterKey(loc.lat, loc.lon, cfg.forecast.clusterGrid);
    if (!clusters.has(key)) {
      const center = clusterCenter(loc.lat, loc.lon, cfg.forecast.clusterGrid);
      clusters.set(key, { key, ...center });
    }
  }

  // Джерело для кожного чату: є персональний ключ OWM → тільки OWM.
  const sourceByChat = new Map();
  const owmKeyByChat = new Map();
  for (const [chatId, ctx] of ctxByChat) {
    const key = ctx.settings && ctx.settings.owm_key ? String(ctx.settings.owm_key) : '';
    owmKeyByChat.set(chatId, key);
    sourceByChat.set(chatId, key ? 'owm' : 'om');
  }

  const requests = locations.map((loc) => {
    const cluster = clusters.get(clusterKey(loc.lat, loc.lon, cfg.forecast.clusterGrid));
    const source = sourceByChat.get(loc.chat_id) || 'om';
    return {
      id: loc.id,
      source,
      key: owmKeyByChat.get(loc.chat_id) || '',
      lat: cluster.lat,
      lon: cluster.lon,
      clusterKey: cluster.key,
      force: opts.forceRefresh === true,
      // Ручний запит: оновлюємо, якщо дані старші за 15 хв.
      forceMs: opts.forceRefresh === true ? cfg.forecast.manualRefreshMs : undefined,
    };
  });

  const payloads = await loadSourcePayloads(store, cfg, requests);

  const stats = { users: users.length, locations: locations.length, sent: 0, edited: 0, alerts: 0, removed: 0, errors: 0 };
  const overviewByChat = new Map();

  for (const loc of locations) {
    const key = clusterKey(loc.lat, loc.lon, cfg.forecast.clusterGrid);
    const entry = payloads.get(loc.id);
    const forecast = entry
      ? { data: entry.data, fetchedAt: entry.fetchedAt, stale: entry.stale }
      : null;
    if (!forecast || !forecast.data) {
      console.warn(`[runner] немає даних для локації ${loc.id} (${loc.lat}, ${loc.lon})`);
      stats.errors += 1;
      continue;
    }

    const ctx = ctxByChat.get(loc.chat_id);
    if (!ctx) continue;
    const { settings, lang } = ctx;

    const analysis = analyzeForecast(forecast.data, { cfg, nowMs: now });
    const todayKey = analysis.now.dateKey;

    // Поточний стан — із того самого джерела, що й прогноз.
    const current = mergeCurrent(forecast.data);
    const source = entry.source || 'om';

    // Nowcast (15-хв): «чи можна виходити зараз?»
    const nowcast = buildNowcast(forecast.data, { cfg, nowMs: now });

    // Огляд небезпечних явищ створюємо ТІЛЬКИ за запитом користувача
    // (/alerts, «🔄 Оновити»). У cron-режимі бот не надсилає огляд —
    // лише попередження про небезпечні явища.
    if (withCards) {
      const events = collectDangerEvents(analysis, windowMetric, HORIZON_HOURS);
      if (!overviewByChat.has(loc.chat_id)) {
        overviewByChat.set(loc.chat_id, {
          lang,
          places: [],
          todayKey,
          updatedAt: forecast.stale ? 0 : forecast.fetchedAt,
          stale: Boolean(forecast.stale),
          source,
          tzOffsetSec: forecast.data.utc_offset_seconds || 0,
          locationIds: [],
        });
      }
      const bucket = overviewByChat.get(loc.chat_id);
      bucket.places.push({
        name: loc.name || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`,
        temp: current && current.tempC !== null && current.tempC !== undefined
          ? `${Math.round(current.tempC)}°`
          : '',
        events,
      });
      bucket.locationIds.push(loc.id);
    }

    const alerts = await processLocationAlerts({
      tg,
      store,
      cfg,
      location: loc,
      subscribers: [{
        chatId: loc.chat_id,
        lang,
        settings,
      }],
      analysis,
      now,
    });
    stats.alerts += alerts.filter((a) => a.sent).length;

    await store.markChecked(loc.chat_id, now);
  }

  // Огляд небезпечних явищ — одне повідомлення на чат.
  if (withCards) {
    for (const [chatId, bucket] of overviewByChat.entries()) {
      const model = buildOverviewModel({
        lang: bucket.lang,
        places: bucket.places,
        todayKey: bucket.todayKey,
        updatedAt: bucket.updatedAt,
        stale: bucket.stale,
        source: bucket.source,
        tzOffsetSec: bucket.tzOffsetSec,
      });
      const block = await syncOverviewMessage({
        tg,
        store,
        chatId,
        model,
        keyboard: overviewMenu(bucket.lang),
        locationIds: bucket.locationIds,
        editMessageId,
        now,
      });
      stats.sent += block.sent;
      stats.edited += block.edited;
    }
  } else {
    // Cron-режим: огляд не надсилаємо, але прибираємо старі картки
    // прогнозу (по одному повідомленню на день), щоб у чаті не лишилося
    // сміття від попередньої версії бота.
    const locationIdsByChat = new Map();
    for (const loc of locations) {
      if (!locationIdsByChat.has(loc.chat_id)) locationIdsByChat.set(loc.chat_id, []);
      locationIdsByChat.get(loc.chat_id).push(loc.id);
    }
    for (const [chatId, ids] of locationIdsByChat.entries()) {
      stats.removed += await cleanupLegacyCards(tg, store, chatId, ids);
    }
  }

  return stats;
}

// Ручне оновлення для конкретного чату (кнопка «Оновити» або команда).
// Тут створюється огляд небезпечних явищ — це запит користувача.
// env: { cfg, store, tg }
export async function refreshChat(env, chatId, opts = {}) {
  const { cfg, store, tg } = env;
  const user = await store.getUser(chatId);
  if (!user) return { ok: false, reason: 'no_user' };
  await store.updateUser(chatId, { enabled: 1 });
  const stats = await runForecasts({
    cfg, store, tg,
    now: opts.now || Date.now(),
    onlyChatId: chatId,
    cards: true,
    editMessageId: opts.editMessageId || null,
    // Ручний запит («/alerts», «Оновити») — оновлюємо дані, якщо вони
    // старші за 15 хв, щоб не показувати прогноз зранку ввечері.
    forceRefresh: opts.forceRefresh !== false,
  });
  return { ok: true, stats };
}

export { collectLocations };
