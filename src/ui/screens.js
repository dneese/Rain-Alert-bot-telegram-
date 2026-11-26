// Екрани бота (Bot API 10.5 / Rich Messages).
//
// Дизайн-принципи (за мотивами сучасних погодних застосунків):
//  1. Відповідати на конкретне запитання: «чи можна виходити?», «коли дощ?»;
//  2. Спершу — головне (зараз / найближчий ризик), далі — деталі;
//  3. Деталі — у розкриваних блоках, щоб повідомлення лишалося легким;
//  4. Таблиці замість довгих списків — погляд за секунду;
//  5. Колір і емодзі кодують небезпеку (🟡 🟠 🔴), а не слова.

import { t } from '../i18n/index.js';
import { esc, bold, italic } from '../util/html.js';
import {
  h, p, ul, table, details, aside, footer, buttons, hr, quote, pre,
} from '../rich.js';
import { formatDate, formatStamp, rangeLabel, pad2, localParts } from '../util/time.js';
import { iconOfKind } from '../forecast/analyze.js';
import { LANG_NAMES } from '../menu.js';

export const SEV_ICON = ['', '🟡', '🟠', '🔴'];

// Шапка «коротко про стан».
export function nowcastHeadline(nowcast, lang) {
  if (!nowcast || !nowcast.available) return '';
  switch (nowcast.advice) {
    case 'storm':
      return t(lang, 'now_storm');
    case 'raining':
      return t(lang, 'now_raining');
    case 'leave_now':
      return t(lang, 'now_go_now', { min: nowcast.startsInMin });
    case 'soon':
      return t(lang, 'now_wait', { min: nowcast.startsInMin });
    default:
      return t(lang, 'now_dry');
  }
}

// Міні-графік опадів на 2 години (8 × 15 хв).
export function nowcastChart(nowcast) {
  if (!nowcast || !nowcast.bars || !nowcast.bars.length) return '';
  const chars = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
  const max = Math.max(...nowcast.bars.map((b) => b.mm), 0.01);
  const line = nowcast.bars
    .map((b) => chars[Math.min(chars.length - 1, Math.floor((b.mm / max) * (chars.length - 0.01)))])
    .join('');
  const scale = nowcast.bars
    .map((b, i) => (i % 2 === 0 ? `+${b.inMin}` : ' '.repeat(String(b.inMin).length)))
    .join(' ');
  return `${line}\n${scale}`;
}

// ---------- Дашборд ----------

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
  } else {
    blocks.push(h(3, t(lang, 'dash_locations')));
    const body = rows.length ? rows : locations.map((loc) => [
      `${loc.is_default ? '⭐ ' : ''}${esc(loc.name || '')}`, '—', '—',
    ]);
    blocks.push(table(['📍', '🌡', '⚠️'], body, { align: ['left', 'center', 'left'] }));
  }

  const notif = [
    ['🌧', settings.notify_rain], ['❄️', settings.notify_snow], ['⛈', settings.notify_storm],
    ['💨', settings.notify_wind], ['🥵', settings.notify_heat], ['🥶', settings.notify_cold],
  ].map(([icon, on]) => `${icon} ${on ? '✅' : '⛔'}`).join(' · ');

  const summary = [
    `${t(lang, 'btn_language')}: <b>${esc(LANG_NAMES[lang] || lang)}</b>`,
    `${t(lang, 'btn_interval')}: <b>${settings.interval_min || 15} хв</b>`,
    `${t(lang, 'btn_lead')}: <b>${settings.lead_hours || 3} год</b>`,
    `${t(lang, 'btn_silence')}: <b>${settings.quiet_start === null || settings.quiet_start === undefined
      ? '—' : `${pad2(settings.quiet_start)}:00–${pad2(settings.quiet_end)}:00`}</b>`,
  ].join(' · ');

  blocks.push(details(t(lang, 'dash_settings_sum'), [
    p(summary),
    p(notif),
    p(`${t(lang, 'btn_owm')}: <b>${hasKey ? esc(t(lang, 'owm_active')) : esc(t(lang, 'owm_none'))}</b>`),
    p(paused ? `<b>${esc(t(lang, 'paused_on'))}</b>` : ''),
  ]));

  blocks.push(footer(`📡 Open-Meteo${hasKey ? ' · OpenWeatherMap' : ''} · 🕒 ${esc(formatStamp(updatedAt, lang))} · v${esc(version)}`));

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
    table(['⚙️', '📄'], [
      [`🌐 ${esc(t(lang, 'btn_language'))}`, `<b>${esc(LANG_NAMES[lang] || lang)}</b>`],
      [`⏱ ${esc(t(lang, 'btn_interval'))}`, `<b>${settings.interval_min || 15} хв</b>`],
      [`⏳ ${esc(t(lang, 'btn_lead'))}`, `<b>${settings.lead_hours || 3} год</b>`],
      [`🔕 ${esc(t(lang, 'btn_silence'))}`, `<b>${esc(quiet)}</b>`],
      [`🔑 ${esc(t(lang, 'btn_owm'))}`, `<b>${hasKey ? esc(t(lang, 'owm_active')) : esc(t(lang, 'owm_none'))}</b>`],
      [`⏸ ${esc(paused ? t(lang, 'btn_resume') : t(lang, 'btn_pause'))}`,
        `<b>${paused ? '⛔' : '✅'}</b>`],
    ], { align: ['left', 'right'] }),
    p(`<i>${esc(t(lang, 'settings_notifications'))}</i>`),
  ];
}

// ---------- Локації ----------

export function buildLocationsScreen(opts) {
  const { lang, locations = [] } = opts;
  if (!locations.length) return [h(2, t(lang, 'btn_locations')), p(t(lang, 'location_list_empty'))];
  return [
    h(2, t(lang, 'btn_locations')),
    table(['📍', '⭐'], locations.map((loc) => [
      `<b>${esc(loc.name || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`)}</b>`,
      loc.is_default ? '⭐' : '',
    ]), { align: ['left', 'center'] }),
  ];
}

// ---------- Ключ OpenWeatherMap ----------

export function buildOwmScreen(opts) {
  const { lang, hasKey = false, keyMasked = '' } = opts;
  const blocks = [
    h(2, t(lang, 'owm_title')),
    p(t(lang, 'owm_intro')),
  ];
  if (hasKey) {
    blocks.push(table(['🔑', '📄'], [[`${esc(t(lang, 'btn_owm'))}`, `<b>${esc(keyMasked)}</b>`]]));
  } else {
    blocks.push(p(`<b>${esc(t(lang, 'owm_none'))}</b>`));
  }
  blocks.push(p(`<i>https://openweathermap.org/api</i>`));
  return blocks;
}

// ---------- Nowcast «Виходити зараз?» ----------

export function buildNowcastScreen(opts) {
  const { lang, place, nowcast, updatedAt = 0 } = opts;
  const blocks = [h(2, `⏱ ${t(lang, 'now_title')}`)];
  if (place) blocks.push(p(`📍 <b>${esc(place)}</b>`));

  if (!nowcast || !nowcast.available) {
    blocks.push(p(`<i>${esc(t(lang, 'now_dry'))}</i>`));
    return blocks;
  }

  const headline = nowcastHeadline(nowcast, lang);
  const tone = nowcast.advice === 'storm' || nowcast.advice === 'raining' ? '🔴' : '🟢';
  blocks.push(aside(`<b>${tone} ${esc(headline)}</b>`));

  if (nowcast.startsInMin !== null && !nowcast.rainingNow) {
    blocks.push(p(`☔ ${esc(t(lang, 'now_rain_in', { min: nowcast.startsInMin }))}`));
  }
  if (nowcast.rainingNow) {
    blocks.push(p(nowcast.endsInMin !== null
      ? `🕒 ${esc(t(lang, 'now_ends', { min: nowcast.endsInMin }))}`
      : `🕒 ${esc(t(lang, 'now_ends_unknown'))}`));
  }
  if (nowcast.totalMm > 0) {
    blocks.push(p(`💧 ${esc(t(lang, 'now_total', { value: nowcast.totalMm.toFixed(1) }))}`));
  }

  blocks.push(h(3, t(lang, 'now_chart')));
  blocks.push(pre(nowcastChart(nowcast)));
  blocks.push(footer(`📡 Open-Meteo · 🕒 ${esc(formatStamp(updatedAt, lang))}`));
  return blocks;
}

// ---------- Про бот ----------

export function buildAboutScreen(opts) {
  const { lang, version = '', settings = {}, hasKey = false } = opts;
  const interval = settings.interval_min || 15;
  return [
    h(2, `🌦 ${t(lang, 'dash_title')}`),
    p(t(lang, 'about_text', { version, interval, value: interval })),
    table(['📡', '📄'], [
      ['Open-Meteo', '<b>✅</b>'],
      ['OpenWeatherMap', `<b>${hasKey ? '✅' : '—'}</b>`],
    ], { align: ['left', 'center'] }),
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
  buildNowcastScreen, buildAboutScreen, buildHelpScreen,
};
