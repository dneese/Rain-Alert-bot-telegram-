// Інлайн-клавіатури нового меню.
// Bot API 9.4+: InlineKeyboardButton.style — «primary» (синя),
// «success» (зелена), «danger» (червона). Використовуємо їх, щоб
// головні дії читались одразу, без легенди.

import { t, LANGS } from './i18n/index.js';

export const LANG_NAMES = {
  uk: 'Українська', en: 'English', ru: 'Русский', pl: 'Polski', de: 'Deutsch',
  fr: 'Français', es: 'Español', it: 'Italiano', pt: 'Português', nl: 'Nederlands',
  cs: 'Čeština', sk: 'Slovenčina', ro: 'Română', hu: 'Magyar', bg: 'Български',
  hr: 'Hrvatski', tr: 'Türkçe', ar: 'العربية', he: 'עברית', zh: '中文', ja: '日本語',
  ko: '한국어',
};

export const INTERVALS = [10, 15, 30, 60, 120];
export const LEADS = [1, 2, 3, 6, 12];
export const SILENCE_OPTIONS = [
  { value: 'none', label: '—' },
  { value: '23-7', label: '23:00–07:00' },
  { value: '0-8', label: '00:00–08:00' },
  { value: '22-6', label: '22:00–06:00' },
];

const btn = (text, callback_data, style) => {
  const b = { text, callback_data };
  if (style) b.style = style;
  return b;
};

const grid = (items, perRow) => {
  const rows = [];
  for (let i = 0; i < items.length; i += perRow) rows.push(items.slice(i, i + perRow));
  return rows;
};

export function mainMenu(lang) {
  return {
    inline_keyboard: [
      [btn(t(lang, 'btn_forecast'), 'home:forecast', 'primary'),
        btn(t(lang, 'btn_now'), 'home:now', 'success')],
      [btn(t(lang, 'btn_alerts'), 'home:alerts', 'danger'),
        btn(t(lang, 'btn_locations'), 'home:locations', 'success')],
      [btn(t(lang, 'btn_settings'), 'home:settings', 'primary'),
        btn(t(lang, 'btn_about'), 'home:about', 'primary')],
    ],
  };
}

export function locationButtons(locations, prefix = 'fc') {
  if (!locations.length) return [];
  return locations.map((loc) => {
    const star = loc.is_default ? '⭐ ' : '';
    const name = loc.name || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`;
    return btn(`${star}${name}`, `${prefix}:${loc.id}`);
  });
}

export function forecastMenu(lang, locations) {
  const kb = grid(locationButtons(locations), 2);
  kb.push([btn(t(lang, 'btn_refresh'), 'refresh:all', 'primary'),
    btn(t(lang, 'btn_locations'), 'home:locations', 'success')]);
  kb.push([btn(t(lang, 'btn_back'), 'home:main')]);
  return { inline_keyboard: kb };
}

export function alertsMenu(lang, locations, settings) {
  const kb = grid(locationButtons(locations), 2);
  const mark = (on) => (on ? '✅' : '⛔');
  kb.push([
    btn(`${mark(settings.notify_rain)} 🌧`, 'notif:rain'),
    btn(`${mark(settings.notify_snow)} ❄️`, 'notif:snow'),
    btn(`${mark(settings.notify_storm)} ⛈`, 'notif:storm'),
  ]);
  kb.push([
    btn(`${mark(settings.notify_wind)} 💨`, 'notif:wind'),
    btn(`${mark(settings.notify_heat)} 🥵`, 'notif:heat'),
    btn(`${mark(settings.notify_cold)} 🥶`, 'notif:cold'),
  ]);
  kb.push([btn(t(lang, 'btn_back'), 'home:main')]);
  return { inline_keyboard: kb };
}

export function locationsMenu(lang, locations) {
  const kb = [];
  for (const loc of locations) {
    const star = loc.is_default ? '⭐ ' : '';
    const name = loc.name || `${loc.lat.toFixed(2)}, ${loc.lon.toFixed(2)}`;
    kb.push([btn(`${star}${name}`, `locinfo:${loc.id}`)]);
  }
  kb.push([btn(t(lang, 'btn_add_location'), 'loc:add', 'success')]);
  kb.push([btn(t(lang, 'btn_back'), 'home:main')]);
  return { inline_keyboard: kb };
}

export function locationInfoMenu(lang, loc) {
  return {
    inline_keyboard: [
      loc.is_default ? [] : [btn(t(lang, 'btn_default'), `loc:def:${loc.id}`, 'success')],
      [btn(t(lang, 'btn_delete'), `loc:del:${loc.id}`, 'danger')],
      [btn(t(lang, 'btn_back'), 'home:locations')],
    ].filter((row) => row.length),
  };
}

export function settingsMenu(lang, settings) {
  const paused = settings.paused;
  const hasKey = Boolean(settings.owm_key);
  return {
    inline_keyboard: [
      [btn(t(lang, 'btn_language'), 'set:lang'), btn(t(lang, 'btn_interval'), 'set:int')],
      [btn(t(lang, 'btn_lead'), 'set:lead'), btn(t(lang, 'btn_silence'), 'set:sil')],
      [btn(t(lang, 'btn_notifications'), 'home:alerts', 'danger'),
        btn(`${hasKey ? '🔑' : '🔒'} ${t(lang, 'btn_owm')}`, 'set:owm', 'primary')],
      [btn(paused ? t(lang, 'btn_resume') : t(lang, 'btn_pause'), 'set:pause',
        paused ? 'success' : 'danger')],
      [btn(t(lang, 'btn_back'), 'home:main')],
    ],
  };
}

export function owmMenu(lang, hasKey) {
  const kb = [];
  if (hasKey) {
    kb.push([btn(t(lang, 'owm_replace'), 'owm:set', 'primary')]);
    kb.push([btn(t(lang, 'owm_delete'), 'owm:del', 'danger')]);
  } else {
    kb.push([btn(t(lang, 'owm_set'), 'owm:set', 'success')]);
  }
  kb.push([btn(t(lang, 'btn_back'), 'home:settings')]);
  return { inline_keyboard: kb };
}

export function languageMenu(lang, current) {
  const items = LANGS.map((code) => btn(
    `${code === current ? '✅ ' : ''}${LANG_NAMES[code] || code}`,
    `lang:${code}`,
  ));
  const kb = grid(items, 2);
  kb.push([btn(t(lang, 'btn_back'), 'home:settings')]);
  return { inline_keyboard: kb };
}

export function intervalMenu(lang, current) {
  const items = INTERVALS.map((v) => btn(`${v === current ? '✅ ' : ''}${v} хв`, `int:${v}`));
  const kb = grid(items, 3);
  kb.push([btn(t(lang, 'btn_back'), 'home:settings')]);
  return { inline_keyboard: kb };
}

export function leadMenu(lang, current) {
  const items = LEADS.map((v) => btn(`${v === current ? '✅ ' : ''}${v} год`, `lead:${v}`));
  const kb = grid(items, 3);
  kb.push([btn(t(lang, 'btn_back'), 'home:settings')]);
  return { inline_keyboard: kb };
}

export function silenceMenu(lang, current) {
  const kb = [];
  for (const opt of SILENCE_OPTIONS) {
    const active = current === opt.value
      || (current && current !== 'none' && `${current.start}-${current.end}` === opt.value);
    kb.push([btn(`${active ? '✅ ' : ''}${opt.label}`, `sil:${opt.value}`)]);
  }
  kb.push([btn(t(lang, 'btn_back'), 'home:settings')]);
  return { inline_keyboard: kb };
}

export function cardKeyboard(lang, locationId) {
  return {
    inline_keyboard: [
      [btn(t(lang, 'btn_refresh'), `refresh:${locationId}`, 'primary'),
        btn(t(lang, 'btn_now'), `now:${locationId}`, 'success')],
      [btn(t(lang, 'btn_locations'), 'home:locations', 'success')],
      [btn(t(lang, 'btn_back'), 'home:main')],
    ],
  };
}

export function backMenu(lang, target = 'home:main') {
  return { inline_keyboard: [[btn(t(lang, 'btn_back'), target)]] };
}
