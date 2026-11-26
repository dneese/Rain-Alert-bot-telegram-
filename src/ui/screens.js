// Екрани бота — простий і зрозумілий інтерфейс.
//
// Правила дизайну:
//  1. Одне повідомлення = одна думка. Без таблиць «на око», без шуму.
//  2. Спершу — відповідь (можна виходити? / що небезпечне?), далі — деталі.
//  3. Деталі — тільки якщо вони потрібні для рішення.
//  4. Емодзі кодують небезпеку (🟡 🟠 🔴), а не прикрашають текст.

import { t } from '../i18n/index.js';
import { esc } from '../util/html.js';
import { h, p, ul, details, footer } from '../rich.js';
import { formatStamp, pad2 } from '../util/time.js';
import { LANG_NAMES } from '../menu.js';

export const SEV_ICON = ['', '🟡', '🟠', '🔴'];

// ---------- Дашборд ----------

// rows: [{ name, temp, risk, default }]
export function buildDashboard(opts) {
  const {
    lang, locations = [], rows = [], settings = {}, paused = false,
    version = '', updatedAt = 0, hasKey = false,
  } = opts;

  const blocks = [];
  blocks.push(h(2, t(lang, 'dash_title')));
  blocks.push(p(`<i>${esc(t(lang, 'dash_subtitle'))}</i>`));

  if (!locations.length) {
    blocks.push(p(`<b>${esc(t(lang, 'location_needed'))}</b>`));
    return blocks;
  }

  const lines = rows.length ? rows : locations.map((loc) => ({ name: loc.name, temp: '' }));
  for (const row of lines) {
    const name = row.default ? `⭐ ${row.name}` : row.name;
    const temp = row.temp ? ` · ${row.temp}` : '';
    const risk = row.risk ? ` · ${row.risk}` : '';
    blocks.push(p(`📍 <b>${esc(name)}</b>${esc(temp)}${esc(risk)}`));
  }

  if (paused) {
    blocks.push(p(`<b>${esc(t(lang, 'paused_on'))}</b>`));
  }

  const facts = [
    `${t(lang, 'btn_interval')}: <b>${settings.interval_min || 15} хв</b>`,
    `${t(lang, 'btn_lead')}: <b>${settings.lead_hours || 3} год</b>`,
    `${t(lang, 'btn_language')}: <b>${esc(LANG_NAMES[lang] || lang)}</b>`,
    `${t(lang, 'btn_owm')}: <b>${hasKey ? esc(t(lang, 'owm_active')) : esc(t(lang, 'owm_none'))}</b>`,
  ].join(' · ');

  blocks.push(details(t(lang, 'dash_settings_sum'), [p(facts)]));
  blocks.push(footer(`📡 ${esc(t(lang, 'sources_line'))} · 🕒 ${esc(formatStamp(updatedAt, lang))} · v${esc(version)}`));

  return blocks;
}

// ---------- Налаштування ----------

export function buildSettingsScreen(opts) {
  const { lang, settings = {}, paused = false, hasKey = false } = opts;
  const quiet = settings.quiet_start === null || settings.quiet_start === undefined
    ? '—'
    : `${pad2(settings.quiet_start)}:00–${pad2(settings.quiet_end)}:00`;

  return [
    h(2, t(lang, 'settings_title')),
    p(`🌐 <b>${esc(t(lang, 'btn_language'))}</b> — ${esc(LANG_NAMES[lang] || lang)}`),
    p(`⏱ <b>${esc(t(lang, 'btn_interval'))}</b> — ${settings.interval_min || 15} хв`),
    p(`⏳ <b>${esc(t(lang, 'btn_lead'))}</b> — ${settings.lead_hours || 3} год`),
    p(`🔕 <b>${esc(t(lang, 'btn_silence'))}</b> — ${esc(quiet)}`),
    p(`🔑 <b>${esc(t(lang, 'btn_owm'))}</b> — ${hasKey ? esc(t(lang, 'owm_active')) : esc(t(lang, 'owm_none'))}`),
    p(`⏸ <b>${esc(paused ? t(lang, 'btn_resume') : t(lang, 'btn_pause'))}</b>`),
    p(`<i>${esc(t(lang, 'settings_notifications'))}</i>`),
  ];
}

// ---------- Локації ----------

export function buildLocationsScreen(opts) {
  const { lang, locations = [] } = opts;
  if (!locations.length) return [h(2, t(lang, 'btn_locations')), p(t(lang, 'location_list_empty'))];
  const blocks = [h(2, t(lang, 'btn_locations'))];
  for (const loc of locations) {
    const star = loc.is_default ? '⭐ ' : '';
    const name = loc.name || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`;
    blocks.push(p(`${star}<b>${esc(name)}</b>`));
  }
  return blocks;
}

// ---------- Ключ OpenWeatherMap ----------

export function buildOwmScreen(opts) {
  const { lang, hasKey = false, keyMasked = '' } = opts;
  const blocks = [
    h(2, t(lang, 'owm_title')),
    p(t(lang, 'owm_intro')),
  ];
  if (hasKey) {
    blocks.push(p(`🔑 <b>${esc(keyMasked)}</b> — ${esc(t(lang, 'owm_active'))}`));
  } else {
    blocks.push(p(`🔒 ${esc(t(lang, 'owm_none'))}`));
  }
  blocks.push(p(`<i>https://openweathermap.org/api</i>`));
  return blocks;
}

// ---------- Nowcast «Виходити зараз?» ----------

export function buildNowcastScreen(opts) {
  const {
    lang, place, nowcast, updatedAt = 0, current = null, currentSource = '',
  } = opts;
  const blocks = [h(2, t(lang, 'now_title'))];
  if (place) blocks.push(p(`📍 <b>${esc(place)}</b>`));

  if (!nowcast || !nowcast.available) {
    blocks.push(p(`<b>${esc(t(lang, 'now_unknown'))}</b>`));
    blocks.push(footer(`📡 ${esc(t(lang, 'sources_line'))} · 🕒 ${esc(formatStamp(updatedAt, lang))}`));
    return blocks;
  }

  // 1) Одна чітка відповідь на запитання.
  blocks.push(p(`<b>${esc(nowcastVerdict(nowcast, lang).text)}</b>`));

  // 2) Поточний стан — тільки якщо є що сказати.
  if (current) {
    const bits = [];
    const c = t(lang, 'unit_c');
    if (current.tempC !== null && current.tempC !== undefined) bits.push(`${Math.round(current.tempC)}${c}`);
    if (current.apparentC !== null && current.apparentC !== undefined) {
      bits.push(`${t(lang, 'card_now_feels')} ${Math.round(current.apparentC)}${c}`);
    }
    if (current.gustKmh !== null && current.gustKmh !== undefined) {
      bits.push(`${t(lang, 'card_now_gust')} ${Math.round(current.gustKmh)} ${t(lang, 'unit_kmh')}`);
    }
    if (bits.length) {
      const src = currentSource ? ` <i>(${esc(currentSource)})</i>` : '';
      blocks.push(p(`🌡 ${esc(bits.join(' · '))}${src}`));
    }
  }

  // 3) Опади найближчими 2 годинами — людською мовою, без графіка.
  const rain = precipLine(nowcast, lang);
  if (rain) blocks.push(p(rain));

  blocks.push(footer(`📡 ${esc(t(lang, 'sources_line'))} · 🕒 ${esc(formatStamp(updatedAt, lang))}`));
  return blocks;
}

// Рядок про опади: «Опади 14:00–16:00 · до 0.8 мм».
export function precipLine(nowcast, lang) {
  if (!nowcast) return '';
  const windows = nowcast.timeline || [];
  if (windows.length) {
    const parts = windows.slice(0, 3).map((w) => (
      `${w.from}–${w.to} · ${t(lang, 'now_precip_to')} ${w.mm.toFixed(1)} ${t(lang, 'unit_mm')}`
    ));
    return `💧 ${esc(t(lang, 'now_precip'))} ${parts.join(' · ')}`;
  }
  if (nowcast.totalMm >= 0.2) {
    return `💧 ${esc(t(lang, 'now_total', { value: nowcast.totalMm.toFixed(1) }))}`;
  }
  return '';
}

// Відповідь на «чи можна виходити?» — одне речення, без дублювання.

// Перша літера з великої — щоб речення після крапки виглядало як речення.
function cap(s) {
  const str = String(s || '');
  return str ? str.charAt(0).toLocaleUpperCase() + str.slice(1) : str;
}

export function nowcastVerdict(nowcast, lang) {
  if (!nowcast || !nowcast.available) return { text: t(lang, 'now_unknown'), tone: 'ok' };
  if (nowcast.advice === 'storm') return { text: t(lang, 'now_storm'), tone: 'bad' };

  if (nowcast.advice === 'raining') {
    if (nowcast.endsInMin !== null && nowcast.endsInMin !== undefined) {
      const at = nowcast.endsAtLabel ? ` ${t(lang, 'now_at', { time: nowcast.endsAtLabel })}` : '';
      return { text: `${t(lang, 'now_raining')}${at}`, tone: 'bad' };
    }
    return {
      text: `${t(lang, 'now_raining')}. ${cap(t(lang, 'now_ends_unknown'))}`,
      tone: 'bad',
    };
  }

  if (nowcast.startsInMin !== null && nowcast.startsInMin !== undefined) {
    const at = nowcast.startsAtLabel ? ` ${t(lang, 'now_at', { time: nowcast.startsAtLabel })}` : '';
    if (nowcast.advice === 'leave_now') {
      return { text: `${t(lang, 'now_go_now', { min: nowcast.startsInMin })}${at}`, tone: 'ok' };
    }
    return { text: `${t(lang, 'now_wait', { min: nowcast.startsInMin })}${at}`, tone: 'warn' };
  }

  return { text: t(lang, 'now_dry'), tone: 'ok' };
}

// ---------- Про бот ----------

export function buildAboutScreen(opts) {
  const { lang, version = '', settings = {}, hasKey = false } = opts;
  const interval = settings.interval_min || 15;
  return [
    h(2, `🌦 ${t(lang, 'dash_title')}`),
    p(t(lang, 'about_text', { version, interval, value: interval })),
    p(`📡 ${esc(t(lang, 'sources_line'))}`),
  ];
}

// ---------- Довідка ----------

export function buildHelpScreen(opts) {
  const { lang, version = '' } = opts;
  return [
    h(2, `🤖 ${t(lang, 'cmd_help')}`),
    p(esc(t(lang, 'help_text'))),
    footer(`v${esc(version)}`),
  ];
}

export default {
  buildDashboard, buildSettingsScreen, buildLocationsScreen, buildOwmScreen,
  buildNowcastScreen, buildAboutScreen, buildHelpScreen, nowcastVerdict, precipLine,
};
