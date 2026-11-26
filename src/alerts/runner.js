// Основний цикл перевірки прогнозу (cron) та ручне оновлення.
// Логіка карток і попереджень повторює виправлену логіку Apps Script.

import { analyzeForecast } from '../forecast/analyze.js';
import { loadForecasts, clusterKey, clusterCenter } from '../forecast/openmeteo.js';
import { loadOwmCurrent } from '../forecast/owm.js';
import { buildNowcast } from '../forecast/nowcast.js';
import { buildForecastCard } from './card.js';
import { syncForecastBlock } from './block.js';
import { processLocationAlerts } from './soon.js';
import { cardKeyboard } from '../menu.js';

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

// opts: { cfg, store, tg, now?, onlyChatId?, cards? }
// cards=true  — створює/оновлює картки прогнозу (лише за запитом користувача)
// cards=false — ТІЛЬКИ попередження про небезпечні явища (cron-режим)
export async function runForecasts(opts = {}) {
  const { cfg, store, tg } = opts;
  const now = opts.now || Date.now();
  const onlyChatId = opts.onlyChatId || null;
  const withCards = opts.cards !== false;

  const users = (await store.listEnabledUsers()).filter((u) => (
    onlyChatId === null || u.chat_id === onlyChatId
  ));
  if (!users.length) return { users: 0, locations: 0, sent: 0, edited: 0, alerts: 0, skipped: 'no_users' };

  const locations = await collectLocations(store, users);
  if (!locations.length) return { users: users.length, locations: 0, sent: 0, edited: 0, alerts: 0, skipped: 'no_locations' };

  // Налаштування та теми для кожного чату.
  const ctxByChat = new Map();
  for (const user of users) {
    const settings = await store.getSettings(user.chat_id);
    const topics = await store.getTopics(user.chat_id);
    ctxByChat.set(user.chat_id, {
      user,
      settings,
      lang: user.lang || 'uk',
      forecastThreadId: topics.forecast ? topics.forecast.thread_id : null,
      alertThreadId: topics.alerts ? topics.alerts.thread_id : null,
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

  const stats = { users: users.length, locations: locations.length, sent: 0, edited: 0, alerts: 0, errors: 0 };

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

    // Картки прогнозу створюємо ТІЛЬКИ за запитом користувача (/forecast,
    // кнопка «Оновити»). У cron-режимі бот не надсилає прогноз — лише
    // попередження про небезпечні явища.
    if (withCards) {
      const existingCards = await store.listCards(loc.chat_id, loc.id);
      const existingDates = new Set(existingCards.map((c) => c.date_key));

      const dayTexts = {};
      for (const day of analysis.days) {
        if (day.dateKey < todayKey) continue;
        const hasPrecip = day.hours.some((h) => h && h.isPrecip);
        if (!hasPrecip && !existingDates.has(day.dateKey)) continue;
        const card = buildForecastCard({
          dateKey: day.dateKey,
          day,
          locationName: loc.name || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`,
          lang,
          isToday: day.dateKey === todayKey,
          staleTs: forecast.stale ? forecast.fetchedAt : 0,
          updatedAt: forecast.stale ? 0 : forecast.fetchedAt,
          current,
          currentSnow: Boolean(current && (current.snowNow || current.kind === 'snow')),
          nowcast: day.dateKey === todayKey ? nowcast : null,
          nowHour: day.dateKey === todayKey ? analysis.now.hour : null,
        });
        dayTexts[day.dateKey] = card;
      }

      const keyboard = cardKeyboard(lang, loc.id);
      const block = await syncForecastBlock({
        tg,
        store,
        cfg,
        chatId: loc.chat_id,
        location: loc,
        lang,
        dayTexts,
        todayKey,
        threadId: ctx.forecastThreadId,
        keyboard,
        now,
      });
      stats.sent += block.sent.length;
      stats.edited += block.edited.length;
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
        alertThreadId: ctx.alertThreadId,
      }],
      analysis,
      now,
    });
    stats.alerts += alerts.filter((a) => a.sent).length;

    await store.markChecked(loc.chat_id, now);
  }

  return stats;
}

// Ручне оновлення для конкретного чату (кнопка «Оновити» або команда).
// Тут картки прогнозу створюються — це запит користувача.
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
  });
  return { ok: true, stats };
}

export { collectLocations };
