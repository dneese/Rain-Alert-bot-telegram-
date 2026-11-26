// Локальний прев'ю-рендер інтерфейсу бота: генерує preview/ui.html
// з рендером Rich HTML + макетом інлайн-клавіатури (як у Telegram).
//
// Запуск: node scripts/preview-ui.mjs
// (HTML відкривається у браузері, щоб оглянути дизайн без Telegram)

import { writeFile, mkdir } from 'node:fs/promises';
import { renderRich, renderSimple } from '../src/rich.js';
import {
  buildDashboard, buildSettingsScreen, buildLocationsScreen, buildOwmScreen,
  buildNowcastScreen, buildAboutScreen, buildHelpScreen,
} from '../src/ui/screens.js';
import { buildOverviewModel } from '../src/alerts/overview.js';
import { buildAlertModel } from '../src/alerts/soon.js';
import {
  mainMenu, overviewMenu, notifMenu, settingsMenu, locationsMenu, locationInfoMenu,
} from '../src/menu.js';

const LANG = 'uk';
const NOW = Date.now();
const TODAY = '2026-11-26';

const locations = [
  { id: 1, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 },
  { id: 2, name: 'Київ', lat: 50.45, lon: 30.52, is_default: 0 },
];

const settings = {
  interval_min: 15,
  lead_hours: 3,
  quiet_start: 23,
  quiet_end: 7,
  notify_rain: 1,
  notify_snow: 1,
  notify_storm: 1,
  notify_wind: 0,
  notify_heat: 1,
  notify_cold: 1,
  owm_key: 'abcdef0123456789abcdef0123456789',
};

const metric = (over = {}) => ({
  maxPrecip: 0, maxProb: null, maxGust: null,
  maxTemp: null, minTemp: null, minVisibility: null, ...over,
});

const events = [
  {
    dateKey: TODAY, startHour: 13, endHour: 17, severity: 3, kind: 'storm', type: 'storm',
    metric: metric({ maxPrecip: 8.4, maxProb: 98, maxGust: 68 }),
  },
  {
    dateKey: TODAY, startHour: 19, endHour: 21, severity: 1, kind: 'rain', type: 'rain',
    metric: metric({ maxPrecip: 1.6, maxProb: 70 }),
  },
  {
    dateKey: '2026-11-27', startHour: 10, endHour: 12, severity: 2, kind: 'snow', type: 'snow',
    metric: metric({ maxPrecip: 3.4, maxProb: 85 }),
  },
  {
    dateKey: '2026-11-28', startHour: 16, endHour: 18, severity: 2, kind: 'wind', type: 'wind',
    metric: metric({ maxGust: 58 }),
  },
];

const nowcast = {
  available: true,
  advice: 'soon',
  startsInMin: 39,
  startsAtLabel: '14:00',
  endsInMin: null,
  endsAtLabel: '',
  rainingNow: false,
  totalMm: 0.8,
  timeline: [{ startInMin: 39, endInMin: 69, mm: 0.8, from: '14:00', to: '15:00' }],
  bars: [],
};

// ---------- екрани ----------

const screens = [
  {
    title: 'Старт / дашборд (/start)',
    model: buildDashboard({
      lang: LANG,
      locations,
      rows: [
        { name: 'Львів', temp: '🌧 4°', risk: '🟠 гроза о 13:00–18:00', default: true },
        { name: 'Київ', temp: '⛈ 6°', risk: '🟡 дощ о 13:00–17:00', default: false },
      ],
      settings,
      paused: false,
      version: '3.0.0',
      updatedAt: NOW,
      hasKey: true,
    }),
    kb: mainMenu(LANG),
  },
  {
    title: 'Небезпечні явища (/alerts) — ОДНЕ повідомлення на чат',
    model: buildOverviewModel({
      lang: LANG,
      places: [
        { name: 'Львів', temp: '4°', events: events.slice(0, 3) },
        { name: 'Київ', temp: '6°', events: events.slice(3) },
      ],
      todayKey: TODAY,
      updatedAt: NOW,
    }),
    kb: overviewMenu(LANG),
  },
  {
    title: 'Виходити зараз? (/now)',
    model: buildNowcastScreen({
      lang: LANG,
      place: 'Львів',
      nowcast,
      current: { tempC: 4, apparentC: 1, gustKmh: 26 },
      currentSource: 'Open-Meteo',
      updatedAt: NOW,
    }),
    kb: {
      inline_keyboard: [
        [{ text: '🔄 Оновити', callback_data: 'now:1', style: 'primary' }],
        [{ text: '⬅️ Назад', callback_data: 'home:main' }],
      ],
    },
  },
  {
    title: 'Попередження (alert) — те, що приходить у чат',
    model: buildAlertModel({
      kind: 'storm',
      win: { dateKey: TODAY, startHour: 13, endHour: 17, severity: 3 },
      place: 'Львів',
      lang: LANG,
      severity: 3,
      todayKey: TODAY,
      metric: metric({ maxPrecip: 8.4, maxProb: 98, maxGust: 68 }),
    }),
    kb: null,
  },
  {
    title: 'Налаштування (/settings)',
    model: buildSettingsScreen({ lang: LANG, settings, paused: false, hasKey: true }),
    kb: settingsMenu(LANG, settings),
  },
  {
    title: 'Які явища сповіщати',
    model: buildSettingsScreen({ lang: LANG, settings, paused: false, hasKey: true }),
    kb: notifMenu(LANG, settings),
  },
  {
    title: 'Локації (/locations)',
    model: buildLocationsScreen({ lang: LANG, locations }),
    kb: locationsMenu(LANG, locations),
  },
  {
    title: 'Картка локації',
    model: buildLocationsScreen({ lang: LANG, locations: [locations[1]] }),
    kb: locationInfoMenu(LANG, locations[1]),
  },
  {
    title: 'Ключ OWM (/key)',
    model: buildOwmScreen({ lang: LANG, hasKey: true, keyMasked: 'abcd…wxyz' }),
    kb: mainMenu(LANG),
  },
  {
    title: 'Про бот (/about)',
    model: buildAboutScreen({ lang: LANG, version: '3.0.0', settings, hasKey: true }),
    kb: mainMenu(LANG),
  },
  {
    title: 'Довідка (/help)',
    model: buildHelpScreen({ lang: LANG, version: '3.0.0' }),
    kb: mainMenu(LANG),
  },
];

// ---------- HTML ----------

const esc = (s) => String(s)
  .replace(/&/g, '&')
  .replace(/</g, '<')
  .replace(/>/g, '>');

function kbHtml(kb) {
  if (!kb || !kb.inline_keyboard) return '';
  const rows = kb.inline_keyboard.map((row) => `<div class="kb-row">${row.map((b) => {
    const style = b.style ? ` btn-${b.style}` : '';
    return `<span class="kb-btn${style}">${esc(b.text)}</span>`;
  }).join('')}</div>`).join('');
  return `<div class="kb">${rows}</div>`;
}

function section({ title, model, kb }, simple) {
  const html = simple ? renderSimple(model) : renderRich(model);
  return `
  <section class="screen">
    <h2>${esc(title)}${simple ? ' <span class="tag">fallback (звичайний HTML)</span>' : ''}</h2>
    <div class="bubble">${html}</div>
    ${kbHtml(kb)}
  </section>`;
}

const page = `<!doctype html>
<html lang="uk"><head><meta charset="utf-8">
<title>PogodaAlert — прев'ю інтерфейсу</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; background: #0e1621; color: #e9edf2;
         font: 15px/1.45 -apple-system, "Segoe UI", Roboto, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  .lead { color: #7fa4c4; margin: 0 0 18px; font-size: 13px; }
  h2 { font-size: 14px; color: #7fa4c4; margin: 26px 0 8px; font-weight: 600; }
  .tag { font-size: 11px; color: #8ba3b8; background: #1d2b3a; padding: 2px 6px; border-radius: 6px; }
  .screen { max-width: 460px; margin-bottom: 26px; }
  .bubble { background: #182533; border-radius: 14px 14px 14px 4px; padding: 12px 14px;
            word-wrap: break-word; overflow-wrap: anywhere; }
  .bubble h1 { font-size: 19px; margin: 0 0 6px; }
  .bubble h2 { font-size: 17px; margin: 0 0 6px; color: #fff; }
  .bubble h3 { font-size: 15px; margin: 12px 0 4px; color: #fff; }
  .bubble h4, .bubble h5, .bubble h6 { font-size: 14px; margin: 10px 0 4px; color: #fff; }
  .bubble p { margin: 4px 0; }
  .bubble ul, .bubble ol { margin: 4px 0; padding-left: 20px; }
  .bubble li { margin: 2px 0; }
  .bubble footer { color: #7f91a4; font-size: 12px; margin-top: 10px; text-align: center; }
  .bubble aside { color: #cfd8e3; text-align: center; font-style: italic;
                  margin: 8px 0; padding: 0 6px; }
  .bubble pre { background: #101a26; border-radius: 8px; padding: 8px 10px;
                 font: 13px/1.3 ui-monospace, Menlo, Consolas, monospace; overflow-x: auto; }
  .bubble blockquote { margin: 8px 0; padding-left: 10px; border-left: 3px solid #3b6a91; color: #cfd8e3; }
  .bubble table { border-collapse: collapse; margin: 8px 0; width: 100%; font-size: 14px; }
  .bubble table[bordered] td, .bubble table[bordered] th { border: 1px solid #2b3d52; padding: 3px 7px; }
  .bubble table[striped] tr:nth-child(even) td { background: #1d2b3a; }
  .bubble th { color: #7fa4c4; font-weight: 600; }
  .bubble details { margin: 8px 0; }
  .bubble summary { cursor: pointer; color: #7fa4c4; }
  .bubble hr { border: 0; border-top: 1px solid #2b3d52; margin: 10px 0; }
  .bubble tg-map { display: block; height: 120px; background: #1d2b3a; border-radius: 8px; margin: 8px 0; }
  .kb { margin-top: 8px; display: flex; flex-direction: column; gap: 6px; }
  .kb-row { display: flex; gap: 6px; }
  .kb-btn { flex: 1; text-align: center; background: #2b3d52; color: #fff; border-radius: 9px;
            padding: 9px 6px; font-size: 13px; }
  .kb-btn.btn-primary { background: #3b82c4; }
  .kb-btn.btn-success { background: #3f9e63; }
  .kb-btn.btn-danger { background: #c04f4f; }
  .kb-btn.btn-link { background: #3b6a91; }
  .columns { display: flex; gap: 24px; flex-wrap: wrap; align-items: flex-start; }
</style></head>
<body>
<h1>PogodaAlert — прев'ю (Rich Messages)</h1>
<p class="lead">Бот попереджень: без карток прогнозу на кожен день, без гілок, без ASCII-графіків.</p>
<div class="columns">
  <div>${screens.map((s) => section(s, false)).join('')}</div>
  <div><h2 style="color:#7fa4c4;font-size:14px">Fallback-рендер (sendMessage)</h2>
  ${screens.slice(0, 4).map((s) => section(s, true)).join('')}</div>
</div>
</body></html>`;

await mkdir(new URL('../preview/', import.meta.url), { recursive: true });
const out = new URL('../preview/ui.html', import.meta.url);
await writeFile(out, page, 'utf8');
console.log(`Готово: ${out.pathname}`);
