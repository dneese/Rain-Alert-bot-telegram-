// Основний цикл перевірки прогнозу (cron) та ручне оновлення.
// Логіка карток і попереджень повторює виправлену логіку Apps Script.

import { analyzeForecast } from '../forecast/analyze.js';
import { loadForecasts, clusterKey, clusterCenter } from '../forecast/openmeteo.js';
import { loadOwmCurrent } from '../forecast/owm.js';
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

// Поточний стан з двох джерел: Open-Meteo — основне, OWM — доповнення.
export function mergeCurrent(om, owm) {
  if (!om && !owm) return null;
  if (!om) {
    return {
      tempC: owm.tempC ?? null,
      apparentC: owm.feelsLikeC ?? null,
      precipMm: owm.precipMm ?? null,
      code: owm.code ?? null,
      kind: owm.code === 71 || owm.code === 73 || owm.code === 75 || owm.code === 77 ? 'snow' : 'rain',
      windKmh: owm.windKmh ?? null,
      gustKmh: owm.gustKmh ?? null,
      snowNow: (owm.snowMm || 0) > 0,
      provider: 'owm',
    };
  }
  const out = { ...om };
  if (owm) {
    out.snowNow = (owm.snowMm || 0) > 0;
    if (!out.precipMm && owm.precipMm) out.precipMm = owm.precipMm;
    out.owmDescription = owm.description;
  }
  return out;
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

  // Кластеризація координат: nearby локації — один запит Open-Meteo.
  const clusters = new Map();
  for (const loc of locations) {
    const key = clusterKey(loc.lat, loc.lon, cfg.forecast.clusterGrid);
    if (!clusters.has(key)) {
      const center = clusterCenter(loc.lat, loc.lon, cfg.forecast.clusterGrid);
      clusters.set(key, { key, ...center });
    }
  }

  const forecasts = await loadForecasts(store, cfg, [...clusters.values()]);
  // Мапимо по ключу кластера (не за індексом!): loadForecasts може повернути
  // результати в іншому порядку (кешовані — першими).
  const forecastByCluster = new Map();
  for (const f of forecasts) {
    if (f && f.key) forecastByCluster.set(f.key, f);
  }

  // OpenWeatherMap — персональний ключ кожного користувача.
  // Без ключа працюємо лише на Open-Meteo. Запити групуються за парою
  // (ключ, кластер), щоб не дублювати запити для спільних локацій.
  const owmByUserCluster = new Map();
  const owmKeyByChat = new Map();
  const chatsWithKey = new Set();
  for (const [chatId, ctx] of ctxByChat) {
    const key = ctx.settings && ctx.settings.owm_key ? String(ctx.settings.owm_key) : '';
    owmKeyByChat.set(chatId, key);
    if (key) chatsWithKey.add(chatId);
  }
  if (chatsWithKey.size) {
    const wanted = new Map(); // `${key}|${clusterKey}` -> { key, lat, lon, clusterKey }
    for (const loc of locations) {
      const key = owmKeyByChat.get(loc.chat_id);
      if (!key) continue;
      const cluster = clusters.get(clusterKey(loc.lat, loc.lon, cfg.forecast.clusterGrid));
      if (!cluster) continue;
      const mapKey = `${key}|${cluster.key}`;
      if (!wanted.has(mapKey)) {
        wanted.set(mapKey, { key, lat: cluster.lat, lon: cluster.lon, clusterKey: cluster.key });
      }
    }
    for (const entry of wanted.values()) {
      const res = await loadOwmCurrent(cfg, [{
        key: entry.clusterKey, lat: entry.lat, lon: entry.lon,
      }], entry.key);
      const data = res.get(entry.clusterKey);
      if (data) owmByUserCluster.set(`${entry.key}|${entry.clusterKey}`, data);
    }
  }

  const stats = { users: users.length, locations: locations.length, sent: 0, edited: 0, alerts: 0, removed: 0, errors: 0 };
  const overviewByChat = new Map();

  for (const loc of locations) {
    const key = clusterKey(loc.lat, loc.lon, cfg.forecast.clusterGrid);
    const forecast = forecastByCluster.get(key);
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

    // Поточний стан: Open-Meteo — основне, OWM доповнює (дощ уже йде?).
    const owmKey = owmKeyByChat.get(loc.chat_id) || '';
    const owm = owmKey
      ? (owmByUserCluster.get(`${owmKey}|${key}`) || null)
      : null;
    const current = mergeCurrent(analysis.current, owm);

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
  });
  return { ok: true, stats };
}

export { collectLocations };
