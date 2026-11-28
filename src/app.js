// Обробка апдейтів Telegram: команди, кнопки, геолокація, ключі API.
//
// Весь інтерфейс — Rich Messages (Bot API 10.5): дашборд, картки, налаштування.

import { t, normalizeLang } from './i18n/index.js';
import {
  mainMenu, notifMenu, locationsMenu, locationInfoMenu,
  settingsMenu, languageMenu, intervalMenu, leadMenu, silenceMenu, backMenu, owmMenu,
} from './menu.js';
import { refreshChat } from './alerts/runner.js';
import { kindTitle } from './alerts/overview.js';
import {
  buildDashboard, buildSettingsScreen, buildLocationsScreen, buildOwmScreen,
  buildNowcastScreen, buildAboutScreen, buildHelpScreen, SEV_ICON,
} from './ui/screens.js';
import { analyzeForecast, iconOfKind } from './forecast/analyze.js';
import { buildNowcast } from './forecast/nowcast.js';
import { clusterKey, clusterCenter } from './forecast/openmeteo.js';
import { cacheKeyForSource, loadSourcePayloads } from './forecast/source.js';
import { verifyOwmKey } from './forecast/owm.js';
import { rangeLabel } from './util/time.js';

const PHENOMENA = {
  rain: 'notify_rain', snow: 'notify_snow', storm: 'notify_storm',
  wind: 'notify_wind', heat: 'notify_heat', cold: 'notify_cold',
};

// ---------- Допоміжники ----------

function placeName(loc) {
  return loc.name || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`;
}

function maskKey(key) {
  if (!key) return '';
  const s = String(key);
  if (s.length <= 8) return `${s.slice(0, 2)}…`;
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

// Актуальний стан по локаціях — із кешу прогнозу в D1 (без запиту до API).
async function dashboardRows(store, cfg, locations, lang = 'uk', source = 'om', owmKey = '') {
  const rows = [];
  let updatedAt = 0;
  let tzOffsetSec = 0;
  for (const loc of locations) {
    const center = clusterCenter(loc.lat, loc.lon, cfg.forecast.clusterGrid);
    const cached = await store.getCachedForecast(cacheKeyForSource(center.lat, center.lon, source, owmKey));
    let temp = '';
    let risk = '';
    if (cached && cached.payload) {
      if (cached.fetchedAt > updatedAt) updatedAt = cached.fetchedAt;
      if (!tzOffsetSec && cached.payload.utc_offset_seconds) {
        tzOffsetSec = cached.payload.utc_offset_seconds;
      }
      const analysis = analyzeForecast(cached.payload, { cfg, nowMs: Date.now() });
      const cur = analysis.current;
      if (cur && cur.tempC !== null && cur.tempC !== undefined) {
        temp = `${iconOfKind(cur.kind)} ${Math.round(cur.tempC)}°`;
      }
      const win = analysis.windows.find((w) => w.absStart >= analysis.nowAbs);
      if (win) {
        risk = `${SEV_ICON[win.severity] || '🟡'} ${kindTitle(win.type, lang)} ${t(lang, 'dash_next')} ${rangeLabel(win.startHour, Math.min(win.endHour + 1, 24))}`;
      } else {
        risk = `✅ ${t(lang, 'dash_safe')}`;
      }
    }
    rows.push({
      name: placeName(loc),
      temp,
      risk,
      default: Boolean(loc.is_default),
    });
  }
  return { rows, updatedAt, tzOffsetSec };
}

// Nowcast для конкретної локації. На ручний запит («/now») дані
// ОБОВ'ЯЗКОВО оновлюються, якщо вони старші за 15 хв — інакше користувач
// бачить ранковий прогноз у вечір.
async function nowcastForLocation(env, loc, opts = {}) {
  const { store, cfg } = env;
  const settings = await store.getSettings(opts.chatId || loc.chat_id);
  const owmKey = settings && settings.owm_key ? String(settings.owm_key) : '';
  const source = owmKey ? 'owm' : 'om';
  const center = clusterCenter(loc.lat, loc.lon, cfg.forecast.clusterGrid);

  const minAge = opts.fresh ? cfg.forecast.manualRefreshMs : cfg.forecast.cacheTtlMs;
  const payloads = await loadSourcePayloads(store, cfg, [{
    id: loc.id,
    source,
    key: owmKey,
    lat: center.lat,
    lon: center.lon,
    clusterKey: center.key,
    force: true,
    forceMs: minAge,
  }]);

  const entry = payloads.get(loc.id);
  const payload = entry ? entry.data : null;
  if (!payload) return null;
  const analysis = analyzeForecast(payload, { cfg, nowMs: Date.now() });
  return {
    nowcast: buildNowcast(payload, { cfg, nowMs: Date.now() }),
    current: analysis.current || null,
    currentSource: source === 'owm' ? t(langOf(opts), 'source_owm') : t(langOf(opts), 'source_om'),
    source,
    updatedAt: entry.fetchedAt,
    tzOffsetSec: payload.utc_offset_seconds || 0,
  };
}

function langOf(opts) {
  return (opts && opts.lang) || 'uk';
}

async function homeModel(env, chatId, lang) {
  const { store, cfg } = env;
  const locations = await store.listLocations(chatId);
  const settings = await store.getSettings(chatId);
  const user = await store.getUser(chatId);
  const source = settings.owm_key ? 'owm' : 'om';
  const { rows, updatedAt, tzOffsetSec } = await dashboardRows(
    store, cfg, locations, lang, source, settings.owm_key || '',
  );
  return buildDashboard({
    lang,
    locations,
    rows,
    settings,
    paused: Boolean(user && !user.enabled),
    version: cfg.version,
    updatedAt,
    hasKey: Boolean(settings.owm_key),
    source,
    tzOffsetSec,
  });
}

async function sendMain(env, chatId, lang) {
  const { tg } = env;
  const model = await homeModel(env, chatId, lang);
  await tg.sendModel(chatId, model, { reply_markup: mainMenu(lang) });
}

// Відповідь «⏱ Виходити зараз?»:
//  1) показуємо чернетку «Thinking…» (поки рахуємо nowcast),
//  2) надсилаємо фінальний rich-екран (чернетка зникає автоматично).
async function answerNowcast(env, chatId, lang, loc, opts = {}) {
  const { tg } = env;
  // Чернетку надсилаємо тільки коли створюємо НОВЕ повідомлення.
  // Коли редагуємо існуюче (opts.edit + opts.messageId) — чернетка не потрібна,
  // інакше в чаті залишається й чернетка, і результат.
  if (!(opts.edit && opts.messageId)) {
    await tg.sendThinkingDraft(chatId);
  }
  // Ручний запит → свіжі дані (старіші за 15 хв — оновлюємо).
  const result = await nowcastForLocation(env, loc, { chatId, lang, fresh: true });
  const model = buildNowcastScreen({
    lang,
    place: placeName(loc),
    nowcast: result ? result.nowcast : null,
    current: result ? result.current : null,
    currentSource: result ? result.currentSource : '',
    source: result ? result.source : 'om',
    updatedAt: result ? result.updatedAt : 0,
    tzOffsetSec: result ? result.tzOffsetSec : 0,
  });
  const markup = {
    inline_keyboard: [
      [{ text: t(lang, 'btn_refresh'), callback_data: `now:${loc.id}`, style: 'primary' }],
      [{ text: t(lang, 'btn_back'), callback_data: 'home:main' }],
    ],
  };
  if (opts.edit && opts.messageId) {
    try {
      await tg.editModel(chatId, opts.messageId, model, { reply_markup: markup });
      return model;
    } catch (err) {
      const desc = String(err.description || '').toLowerCase();
      if (desc.includes('not modified')) return model;
    }
  }
  await tg.sendModel(chatId, model, { reply_markup: markup });
  return model;
}

async function handleStart(env, chatId, lang) {
  const { store } = env;
  await store.ensureUser(chatId, lang);
  const user = await store.getUser(chatId);
  const userLang = user.lang || lang;
  await sendMain(env, chatId, userLang);
}

// ---------- Команди ----------

async function handleCommand(env, chatId, command, lang) {
  const { store, tg, cfg } = env;
  const user = await store.getUser(chatId);
  const userLang = user && user.lang ? user.lang : lang;

  switch (command) {
    case 'start': {
      await handleStart(env, chatId, userLang);
      return true;
    }
    case 'alerts': {
      const locations = await store.listLocations(chatId);
      if (!locations.length) {
        await tg.sendMessage(chatId, t(userLang, 'location_needed'), {
          reply_markup: { keyboard: [[{ text: '📍', request_location: true }]], one_time_keyboard: true },
        });
        return true;
      }
      // Одне повідомлення з оглядом небезпечних явищ (створюється або
      // редагується на місці — чат не засмічується).
      await refreshChat(env, chatId);
      return true;
    }
    case 'now': {
      const locations = await store.listLocations(chatId);
      if (!locations.length) {
        await tg.sendMessage(chatId, t(userLang, 'location_needed'), {
          reply_markup: { keyboard: [[{ text: '📍', request_location: true }]], one_time_keyboard: true },
        });
        return true;
      }
      const loc = locations.find((l) => l.is_default) || locations[0];
      await answerNowcast(env, chatId, userLang, loc);
      return true;
    }
    case 'locations': {
      const locations = await store.listLocations(chatId);
      const model = buildLocationsScreen({ lang: userLang, locations });
      await tg.sendModel(chatId, model, { reply_markup: locationsMenu(userLang, locations) });
      return true;
    }
    case 'settings': {
      const settings = await store.getSettings(chatId);
      const user = await store.getUser(chatId);
      const model = buildSettingsScreen({
        lang: userLang,
        settings,
        paused: Boolean(user && !user.enabled),
        hasKey: Boolean(settings.owm_key),
      });
      await tg.sendModel(chatId, model, {
        reply_markup: settingsMenu(userLang, { ...settings, paused: user && !user.enabled }),
      });
      return true;
    }
    case 'key': {
      const settings = await store.getSettings(chatId);
      const model = buildOwmScreen({
        lang: userLang,
        hasKey: Boolean(settings.owm_key),
        keyMasked: maskKey(settings.owm_key),
      });
      await tg.sendModel(chatId, model, { reply_markup: owmMenu(userLang, Boolean(settings.owm_key)) });
      return true;
    }
    case 'pause': {
      await store.updateUser(chatId, { enabled: 0 });
      await tg.sendMessage(chatId, t(userLang, 'paused_on'), { reply_markup: mainMenu(userLang) });
      return true;
    }
    case 'help': {
      const model = buildHelpScreen({ lang: userLang, version: cfg.version });
      await tg.sendModel(chatId, model, { reply_markup: mainMenu(userLang) });
      return true;
    }
    default:
      return false;
  }
}

// ---------- Геолокація та текст ----------

async function handleLocationMessage(env, chatId, location, lang) {
  const { store, tg } = env;
  const pending = await store.getPending(chatId);
  const user = await store.getUser(chatId);
  const userLang = user && user.lang ? user.lang : lang;

  if (pending && pending.action === 'location_name') {
    const payload = JSON.parse(pending.payload || '{}');
    await store.addLocation(chatId, payload.name, payload.lat, payload.lon, true);
    await store.clearPending(chatId);
    const locations = await store.listLocations(chatId);
    await tg.sendMessage(chatId, t(userLang, 'location_saved', { place: payload.name }), {
      reply_markup: locationsMenu(userLang, locations),
    });
    return;
  }

  // Якщо користувач натиснув «Додати локацію», але ім'я не вказано —
  // просимо назву, а не зберігаємо null.
  if (pending && pending.action === 'add_location') {
    let name = null;
    if (pending.payload) {
      try { name = JSON.parse(pending.payload).name; } catch (e) { name = null; }
    }
    if (!name) {
      await store.setPending(chatId, 'location_name', JSON.stringify({ lat: location.latitude, lon: location.longitude }), 30 * 60 * 1000);
      await tg.sendMessage(chatId, t(userLang, 'location_ask_name'), {
        reply_markup: backMenu(userLang),
      });
      return;
    }
    await store.addLocation(chatId, name, location.latitude, location.longitude, true);
    await store.clearPending(chatId);
    const locations = await store.listLocations(chatId);
    await tg.sendMessage(chatId, t(userLang, 'location_saved', { place: name }), {
      reply_markup: locationsMenu(userLang, locations),
    });
    return;
  }

  // Немає очікування — зберігаємо з координатами як ім'ям.
  const fallbackName = `${location.latitude.toFixed(2)}, ${location.longitude.toFixed(2)}`;
  await store.addLocation(chatId, fallbackName, location.latitude, location.longitude, true);
  const locations = await store.listLocations(chatId);
  await tg.sendMessage(chatId, t(userLang, 'location_saved', { place: fallbackName }), {
    reply_markup: locationsMenu(userLang, locations),
  });
}

async function handleTextInput(env, chatId, text, lang) {
  const { store, tg } = env;
  const pending = await store.getPending(chatId);
  if (!pending) return false;
  const user = await store.getUser(chatId);
  const userLang = user && user.lang ? user.lang : lang;

  // Введення особистого ключа OpenWeatherMap.
  if (pending.action === 'owm_key') {
    const key = text.trim().replace(/\s+/g, '');
    const locations = await store.listLocations(chatId);
    const loc = locations.find((l) => l.is_default) || locations[0];
    const check = await verifyOwmKey(
      key,
      loc ? loc.lat : 49.84,
      loc ? loc.lon : 24.01,
      env.cfg.owm.timeoutMs,
    );
    if (!check.ok) {
      await tg.sendMessage(chatId, t(userLang, 'owm_invalid'), { reply_markup: backMenu(userLang, 'set:owm') });
      return true;
    }
    await store.setOwmKey(chatId, key);
    await store.clearPending(chatId);
    await tg.sendMessage(chatId, t(userLang, 'owm_saved'), {
      reply_markup: mainMenu(userLang),
    });
    return true;
  }

  if (pending.action === 'location_name') {
    const payload = JSON.parse(pending.payload || '{}');
    const name = text.trim().slice(0, 64);
    await store.addLocation(chatId, name, payload.lat, payload.lon, true);
    await store.clearPending(chatId);
    const locations = await store.listLocations(chatId);
    await tg.sendMessage(chatId, t(userLang, 'location_saved', { place: name }), {
      reply_markup: locationsMenu(userLang, locations),
    });
    return true;
  }

  if (pending.action === 'coords') {
    const parts = text.split(',').map((p) => parseFloat(p.trim()));
    if (parts.length === 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
      const name = `${parts[0].toFixed(2)}, ${parts[1].toFixed(2)}`;
      await store.addLocation(chatId, name, parts[0], parts[1], true);
      await store.clearPending(chatId);
      const locations = await store.listLocations(chatId);
      await tg.sendMessage(chatId, t(userLang, 'location_saved', { place: name }), {
        reply_markup: locationsMenu(userLang, locations),
      });
      return true;
    }
    await tg.sendMessage(chatId, t(userLang, 'location_ask_geo'), { reply_markup: backMenu(userLang) });
    return true;
  }

  return false;
}

// ---------- Callback-кнопки ----------

async function handleCallback(env, callback) {
  const { store, tg, cfg } = env;
  const chatId = callback.message ? callback.message.chat.id : callback.from.id;
  const data = callback.data || '';
  const user = await store.getUser(chatId);
  const lang = user && user.lang ? user.lang : 'uk';
  const settings = await store.getSettings(chatId);
  const locations = await store.listLocations(chatId);

  const answer = async (text) => {
    try {
      await tg.answerCallbackQuery(callback.id, text || '');
    } catch (err) {
      // callback міг протухнути — не критично
    }
  };

  const edit = async (model, markup) => {
    if (!callback.message) return;
    try {
      await tg.editModel(chatId, callback.message.message_id, model, { reply_markup: markup });
    } catch (err) {
      const desc = String(err.description || '').toLowerCase();
      if (!desc.includes('not modified')) {
        await tg.sendModel(chatId, model, { reply_markup: markup });
      }
    }
  };

  const editText = async (text, markup) => {
    if (!callback.message) return;
    try {
      await tg.editMessageText(chatId, callback.message.message_id, text, { reply_markup: markup });
    } catch (err) {
      const desc = String(err.description || '').toLowerCase();
      if (!desc.includes('not modified')) {
        await tg.sendMessage(chatId, text, { reply_markup: markup });
      }
    }
  };

  const [action, arg, arg2] = data.split(':');

  if (action === 'home') {
    if (arg === 'alerts') {
      if (!locations.length) return editText(t(lang, 'location_needed'), mainMenu(lang));
      await answer('');
      // Огляд редагується ПРЯМО в цьому повідомленні — у чаті лишається
      // одне повідомлення, а не потік.
      await refreshChat(env, chatId, {
        editMessageId: callback.message ? callback.message.message_id : null,
      });
      return null;
    }
    if (arg === 'now') {
      const loc = locations.find((l) => l.is_default) || locations[0];
      if (!loc) return editText(t(lang, 'location_needed'), mainMenu(lang));
      await answerNowcast(env, chatId, lang, loc, {
        edit: Boolean(callback.message),
        messageId: callback.message ? callback.message.message_id : null,
      });
      return null;
    }
    if (arg === 'notif') {
      const model = buildSettingsScreen({
        lang,
        settings,
        paused: Boolean(user && !user.enabled),
        hasKey: Boolean(settings.owm_key),
      });
      return edit(model, notifMenu(lang, settings));
    }
    if (arg === 'locations') {
      const model = buildLocationsScreen({ lang, locations });
      return edit(model, locationsMenu(lang, locations));
    }
    if (arg === 'settings') {
      const u = await store.getUser(chatId);
      const model = buildSettingsScreen({
        lang,
        settings,
        paused: Boolean(u && !u.enabled),
        hasKey: Boolean(settings.owm_key),
      });
      return edit(model, settingsMenu(lang, { ...settings, paused: u && !u.enabled }));
    }
    if (arg === 'about') {
      const u = await store.getUser(chatId);
      const model = buildAboutScreen({
        lang,
        version: cfg.version,
        settings,
        hasKey: Boolean(settings.owm_key),
        source: settings.owm_key ? 'owm' : 'om',
      });
      return edit(model, mainMenu(lang));
    }
    const home = await homeModel(env, chatId, lang);
    return edit(home, mainMenu(lang));
  }

  if (action === 'now') {
    const loc = locations.find((l) => String(l.id) === String(arg));
    if (!loc) return editText(t(lang, 'error_generic'), mainMenu(lang));
    await answer(t(lang, 'btn_now'));
    await answerNowcast(env, chatId, lang, loc, {
      edit: Boolean(callback.message),
      messageId: callback.message ? callback.message.message_id : null,
    });
    return null;
  }

  if (action === 'refresh') {
    await answer(t(lang, 'forecast_updated_ok'));
    await refreshChat(env, chatId, {
      editMessageId: callback.message ? callback.message.message_id : null,
    });
    return null;
  }

  if (action === 'loc') {
    if (arg === 'add') {
      await store.setPending(chatId, 'add_location', JSON.stringify({ name: null }));
      await tg.sendMessage(chatId, t(lang, 'location_ask_geo'), {
        reply_markup: {
          keyboard: [[{ text: '📍', request_location: true }]],
          one_time_keyboard: true,
          resize_keyboard: true,
        },
      });
      return answer('');
    }
    if (arg === 'def') {
      const loc = locations.find((l) => String(l.id) === String(arg2));
      if (loc) {
        await store.setDefaultLocation(chatId, loc.id);
        await answer(t(lang, 'location_default', { place: loc.name || '' }));
      }
      const updated = await store.listLocations(chatId);
      return edit(buildLocationsScreen({ lang, locations: updated }), locationsMenu(lang, updated));
    }
    if (arg === 'del') {
      const loc = locations.find((l) => String(l.id) === String(arg2));
      if (loc) {
        const cards = await store.listCards(chatId, loc.id);
        for (const card of cards) {
          if (card.message_id && card.state !== 'dead') {
            await tg.deleteMessage(chatId, card.message_id);
          }
        }
        await store.deleteLocation(chatId, loc.id);
        await answer(t(lang, 'location_deleted', { place: loc.name || '' }));
      }
      const updated = await store.listLocations(chatId);
      return edit(buildLocationsScreen({ lang, locations: updated }), locationsMenu(lang, updated));
    }
  }

  if (action === 'locinfo') {
    const loc = locations.find((l) => String(l.id) === String(arg));
    if (!loc) return editText(t(lang, 'error_generic'), mainMenu(lang));
    return editText(placeName(loc), locationInfoMenu(lang, loc));
  }

  if (action === 'set') {
    if (arg === 'lang') return editText(t(lang, 'btn_language'), languageMenu(lang, lang));
    if (arg === 'int') return editText(t(lang, 'btn_interval'), intervalMenu(lang, settings.interval_min));
    if (arg === 'lead') return editText(t(lang, 'btn_lead'), leadMenu(lang, settings.lead_hours));
    if (arg === 'sil') {
      const current = settings.quiet_start === null || settings.quiet_start === undefined
        ? 'none'
        : `${settings.quiet_start}-${settings.quiet_end}`;
      return editText(t(lang, 'btn_silence'), silenceMenu(lang, current));
    }
    if (arg === 'owm') {
      const model = buildOwmScreen({
        lang,
        hasKey: Boolean(settings.owm_key),
        keyMasked: maskKey(settings.owm_key),
      });
      return edit(model, owmMenu(lang, Boolean(settings.owm_key)));
    }
    if (arg === 'pause') {
      const u = await store.getUser(chatId);
      const paused = u && !u.enabled;
      await store.updateUser(chatId, { enabled: paused ? 1 : 0 });
      await answer(paused ? t(lang, 'paused_off') : t(lang, 'paused_on'));
      const updated = await store.getSettings(chatId);
      const u2 = await store.getUser(chatId);
      const model = buildSettingsScreen({
        lang,
        settings: updated,
        paused: Boolean(u2 && !u2.enabled),
        hasKey: Boolean(updated.owm_key),
      });
      return edit(model, settingsMenu(lang, { ...updated, paused: u2 && !u2.enabled }));
    }
  }

  if (action === 'owm') {
    if (arg === 'set') {
      await store.setPending(chatId, 'owm_key', null);
      await answer('');
      return tg.sendMessage(chatId, t(lang, 'owm_ask'), {
        reply_markup: backMenu(lang, 'set:owm'),
      });
    }
    if (arg === 'del') {
      await store.setOwmKey(chatId, '');
      await answer(t(lang, 'owm_deleted'));
      const updated = await store.getSettings(chatId);
      const model = buildSettingsScreen({
        lang,
        settings: updated,
        paused: false,
        hasKey: false,
      });
      return edit(model, settingsMenu(lang, updated));
    }
  }

  if (action === 'lang') {
    const code = normalizeLang(arg);
    await store.updateUser(chatId, { lang: code });
    await answer(t(code, 'lang_changed', { value: code }));
    return editText(t(code, 'settings_title'), mainMenu(code));
  }

  if (action === 'int') {
    const value = parseInt(arg, 10);
    if (!Number.isNaN(value)) {
      await store.saveSettings(chatId, { interval_min: value });
      await answer(t(lang, 'interval_changed', { value }));
    }
    const updated = await store.getSettings(chatId);
    return editText(t(lang, 'settings_interval', { value: `${updated.interval_min} хв` }), settingsMenu(lang, updated));
  }

  if (action === 'lead') {
    const value = parseInt(arg, 10);
    if (!Number.isNaN(value)) {
      await store.saveSettings(chatId, { lead_hours: value });
      await answer(t(lang, 'lead_changed', { value }));
    }
    const updated = await store.getSettings(chatId);
    return editText(t(lang, 'settings_lead', { value: updated.lead_hours }), settingsMenu(lang, updated));
  }

  if (action === 'sil') {
    if (arg === 'none') {
      await store.saveSettings(chatId, { quiet_start: null, quiet_end: null });
      await answer(t(lang, 'silence_cleared'));
    } else {
      const [start, end] = arg.split('-').map(Number);
      await store.saveSettings(chatId, { quiet_start: start, quiet_end: end });
      await answer(t(lang, 'silence_set', { value: `${String(start).padStart(2, '0')}:00–${String(end).padStart(2, '0')}:00` }));
    }
    const updated = await store.getSettings(chatId);
    return editText(t(lang, 'settings_silence', {
      value: updated.quiet_start === null ? '—' : `${updated.quiet_start}:00–${updated.quiet_end}:00`,
    }), settingsMenu(lang, updated));
  }

  if (action === 'notif') {
    const field = PHENOMENA[arg];
    if (field) {
      const current = settings[field] ? 1 : 0;
      await store.saveSettings(chatId, { [field]: current ? 0 : 1 });
      await answer(t(lang, 'notify_set', { value: `${arg}: ${current ? '⛔' : '✅'}` }));
    }
    const updated = await store.getSettings(chatId);
    return editText(t(lang, 'settings_notifications'), notifMenu(lang, updated));
  }

  await answer('');
  return null;
}

// ---------- Точка входу ----------

export async function handleUpdate(env, update) {
  try {
    if (update.callback_query) {
      await handleCallback(env, update.callback_query);
      return { handled: 'callback_query' };
    }
    if (update.message) {
      const message = update.message;
      const chatId = message.chat.id;
      const fromLang = (message.from && message.from.language_code) || 'uk';
      const lang = normalizeLang(fromLang);

      if (message.text && message.text.startsWith('/')) {
        const [rawCommand] = message.text.split(/\s+/);
        const command = rawCommand.split('@')[0].slice(1).toLowerCase();
        const handled = await handleCommand(env, chatId, command, lang);
        if (handled) return { handled: 'command', command };
      }

      if (message.location) {
        await handleLocationMessage(env, chatId, message.location, lang);
        return { handled: 'location' };
      }

      if (message.text) {
        const handled = await handleTextInput(env, chatId, message.text, lang);
        if (handled) return { handled: 'text' };
      }

      const user = await env.store.getUser(chatId);
      const userLang = user && user.lang ? user.lang : lang;
      const known = await env.store.listLocations(chatId);
      if (!known.length) {
        // Немає локацій — просимо геолокацію.
        await env.tg.sendMessage(chatId, t(userLang, 'location_needed'), {
          reply_markup: {
            keyboard: [[{ text: '📍', request_location: true }]],
            one_time_keyboard: true,
            resize_keyboard: true,
          },
        });
        return { handled: 'fallback_location' };
      }
      // Локації є — показуємо дашборд, щоб не губити користувача.
      const model = await homeModel(env, chatId, userLang);
      await env.tg.sendModel(chatId, model, { reply_markup: mainMenu(userLang) });
      return { handled: 'fallback_home' };
    }
  } catch (err) {
    console.error('[app] помилка обробки апдейту:', err && err.stack ? err.stack : err);
    try {
      const chatId = (update.message && update.message.chat.id)
        || (update.callback_query && update.callback_query.message
          && update.callback_query.message.chat.id);
      if (chatId) await env.tg.sendMessage(chatId, t('uk', 'error_generic'));
    } catch (sendErr) {
      console.error('[app] не вдалося показати помилку:', sendErr.message);
    }
    return { handled: 'error' };
  }
  return { handled: 'none' };
}

export default handleUpdate;
