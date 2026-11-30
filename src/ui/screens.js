// Екрани бота — компактний мобільний дизайн.
//
// Правила дизайну:
//  1. Одне повідомлення = одна думка.
//  2. Компактно для мобільного екрана (мінімум прокручування).
//  3. Спершу — відповідь, далі — деталі.
//  4. Емодзі кодують небезпеку (🟡 🟠 🟢 🔴), а не прикрашають текст.

import { t } from '../i18n/index.js';
import { esc } from '../util/html.js';
import { h, p, ul, details, footer } from '../rich.js';
import { formatStamp, pad2 } from '../util/time.js';
import { LANG_NAMES } from '../menu.js';

export const SEV_ICON = ['', '🟡', '🟠', '🔴'];

// Назва джерела, яке РЕАЛЬНО використали для цього екрана.
export function sourceLabel(lang, source) {
  return t(lang, source === 'owm' ? 'source_owm' : 'source_om');
}

// Рядок «📡 Джерела: …» для футера.
function sourceLine(lang, source) {
  return `📡 ${t(lang, 'sources_line', { source: sourceLabel(lang, source) })}`;
}

// Короткий футер (без дублювання джерела на кожному екрані).
function shortFooter(lang, source, updatedAt, tzOffsetSec = 0, version = '') {
  const ver = version ? ` · v${esc(version)}` : '';
  return `${sourceLine(lang, source)} · 🕒 ${esc(formatStamp(updatedAt, lang, tzOffsetSec))}${ver}`;
}

// ---------- Дашборд ----------

export function buildDashboard(opts) {
  const {
    lang, locations = [], rows = [], settings = {}, paused = false,
    version = '', updatedAt = 0, hasKey = false, source = 'om', tzOffsetSec = 0,
  } = opts;

  const blocks = [];
  blocks.push(h(2, t(lang, 'dash_title')));

  if (!locations.length) {
    blocks.push(p(`<b>${esc(t(lang, 'location_needed'))}</b>`));
    blocks.push(footer(shortFooter(lang, source, updatedAt, tzOffsetSec, version)));
    return blocks;
  }

  const lines = rows.length ? rows : locations.map((loc) => ({ name: loc.name, temp: '' }));
  for (const row of lines) {
    const star = row.default ? '⭐ ' : '';
    const name = esc(row.name);
    const temp = row.temp ? ` · ${esc(row.temp)}` : '';
    const risk = row.risk ? ` · ${esc(row.risk)}` : '';
    blocks.push(p(`${star}<b>${name}</b>${temp}${risk}`));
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
  blocks.push(footer(shortFooter(lang, source, updatedAt, tzOffsetSec, version)));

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
  return blocks;
}

// ---------- Nowcast «Виходити зараз?» ----------

export function buildNowcastScreen(opts) {
  const {
    lang, place, nowcast, updatedAt = 0, current = null, currentSource = '', source = 'om',
    tzOffsetSec = 0,
  } = opts;
  const blocks = [h(2, t(lang, 'now_title'))];
  if (place) blocks.push(p(`📍 <b>${esc(place)}</b>`));

  if (!nowcast || !nowcast.available) {
    blocks.push(p(`<b>${esc(t(lang, 'now_unknown'))}</b>`));
    blocks.push(footer(shortFooter(lang, source, updatedAt, tzOffsetSec)));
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
    // Вітер: показуємо швидкість. Пориви — лише якщо вони справді сильні
    // (від 50 км/год), інакше це плутає ("34 км/год поривів" — це не вітер).
    if (current.windKmh !== null && current.windKmh !== undefined) {
      bits.push(`${t(lang, 'card_now_wind')} ${Math.round(current.windKmh)} ${t(lang, 'unit_kmh')}`);
    }
    if (current.gustKmh !== null && current.gustKmh !== undefined && current.gustKmh >= GUST_MIN_KMH) {
      bits.push(`${t(lang, 'card_now_gust')} ${Math.round(current.gustKmh)} ${t(lang, 'unit_kmh')}`);
    }
    if (bits.length) {
      blocks.push(p(`🌡 ${esc(bits.join(' · '))}`));
    }
  }

  // 3) Опади найближчими 2 годинами — людською мовою, без графіка.
  const rain = precipLine(nowcast, lang);
  if (rain) blocks.push(p(rain));

  blocks.push(footer(shortFooter(lang, source, updatedAt, tzOffsetSec)));
  return blocks;
}

// Поріг, з якого показуємо пориви. Нижче — це не «небезпечний вітер»,
// а нормальний шум, і такий рядок лише плутає («пориви 34 км/год»).
const GUST_MIN_KMH = 50;

// Рядок про опади: «Опади 14:00–16:00 · до 0.8 мм».
export function precipLine(nowcast, lang) {
  if (!nowcast) return '';
  const windows = nowcast.timeline || [];
  const kind = nowcast.precipKind;
  const icon = (kind === 'snow' || kind === 'heavy_snow') ? '❄️'
    : (kind === 'mixed' || kind === 'sleet') ? '🧊' : '💧';
  if (windows.length) {
    const parts = windows.slice(0, 3).map((w) => (
      `${w.from}–${w.to} · ${t(lang, 'now_precip_to')} ${w.mm.toFixed(1)} ${t(lang, 'unit_mm')}`
    ));
    return `${icon} ${esc(t(lang, 'now_precip'))} ${parts.join(' · ')}`;
  }
  if (nowcast.totalMm >= 0.2) {
    return `${icon} ${esc(t(lang, 'now_total', { value: nowcast.totalMm.toFixed(1) }))}`;
  }
  return '';
}

// Відповідь на «чи можна виходити?» — одне речення, без дублювання.

// Перша літера з великої — щоб речення після крапки виглядало як речення.
function cap(s) {
  const str = String(s || '');
  return str ? str.charAt(0).toLocaleUpperCase() + str.slice(1) : str;
}

// Що саме йде: дощ / сніг / мокрий сніг.
export function precipWord(nowcast, lang) {
  const kind = (nowcast && (nowcast.nowKind || nowcast.precipKind)) || null;
  if (kind === 'snow' || kind === 'heavy_snow') return t(lang, 'precip_snow');
  if (kind === 'mixed' || kind === 'sleet') return t(lang, 'precip_mixed');
  return t(lang, 'precip_rain');
}

export function nowcastVerdict(nowcast, lang) {
  if (!nowcast || !nowcast.available) return { text: t(lang, 'now_unknown'), tone: 'ok' };
  if (nowcast.advice === 'storm') return { text: t(lang, 'now_storm'), tone: 'bad' };

  if (nowcast.advice === 'raining') {
    if (nowcast.endsInMin !== null && nowcast.endsInMin !== undefined) {
      const at = nowcast.endsAtLabel ? ` ${t(lang, 'now_at', { time: nowcast.endsAtLabel })}` : '';
      return { text: `${t(lang, 'now_raining', { what: precipWord(nowcast, lang) })}${at}`, tone: 'bad' };
    }
    return {
      text: `${t(lang, 'now_raining', { what: precipWord(nowcast, lang) })}. ${cap(t(lang, 'now_ends_unknown'))}`,
      tone: 'bad',
    };
  }

  if (nowcast.startsInMin !== null && nowcast.startsInMin !== undefined) {
    const at = nowcast.startsAtLabel ? ` ${t(lang, 'now_at', { time: nowcast.startsAtLabel })}` : '';
    if (nowcast.advice === 'leave_now') {
      return {
        text: `${t(lang, 'now_go_now', { what: precipWord(nowcast, lang), min: nowcast.startsInMin })}${at}`,
        tone: 'ok',
      };
    }
    return { text: `${t(lang, 'now_wait', { min: nowcast.startsInMin })}${at}`, tone: 'warn' };
  }

  return { text: t(lang, 'now_dry'), tone: 'ok' };
}

// ---------- Про бот ----------

export function buildAboutScreen(opts) {
  const { lang, version = '', settings = {}, hasKey = false, source = 'om', updatedAt = 0, tzOffsetSec = 0 } = opts;
  const interval = settings.interval_min || 15;
  return [
    h(2, `🌦 ${t(lang, 'dash_title')}`),
    p(t(lang, 'about_text', { version, interval, value: interval })),
    p(sourceLine(lang, source)),
    footer(shortFooter(lang, source, updatedAt, tzOffsetSec, version)),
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
