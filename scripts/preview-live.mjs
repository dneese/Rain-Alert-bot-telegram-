// Живий прев'ю: бере РЕАЛЬНІ дані Open-Meteo для локацій користувачів
// і рендерить ті самі екрани, які бот надсилає в Telegram.
//
// Запуск: node scripts/preview-live.mjs
// -> preview/live.html + текстовий вивід у консоль.

import { writeFile, mkdir } from 'node:fs/promises';
import { renderRich, renderSimple } from '../src/rich.js';
import { analyzeForecast } from '../src/forecast/analyze.js';
import { buildNowcast } from '../src/forecast/nowcast.js';
import { buildOverviewModel, collectDangerEvents, HORIZON_HOURS, kindTitle } from '../src/alerts/overview.js';
import { buildAlertModel } from '../src/alerts/soon.js';
import {
  buildDashboard, buildNowcastScreen,
} from '../src/ui/screens.js';
import { mainMenu, overviewMenu } from '../src/menu.js';
import { buildConfig } from '../src/config.js';

const LANG = 'uk';
const cfg = buildConfig({});

// Реальні локації з D1 (Дім — Львів, Локації — Галич).
const PLACES = [
  { name: 'Дім', lat: 49.825613, lon: 23.952029 },
  { name: 'Локації', lat: 49.945921, lon: 23.390492 },
];

const HOURLY_VARS = [
  'temperature_2m', 'apparent_temperature', 'precipitation', 'precipitation_probability',
  'weather_code', 'wind_speed_10m', 'wind_gusts_10m', 'visibility',
];

async function fetchOm(place) {
  const params = new URLSearchParams({
    latitude: place.lat.toFixed(4),
    longitude: place.lon.toFixed(4),
    hourly: HOURLY_VARS.join(','),
    minutely_15: 'precipitation,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,sunrise,sunset',
    current: 'temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,is_day',
    timezone: 'auto',
    forecast_days: '3',
    past_hours: '1',
    wind_speed_unit: 'kmh',
    precipitation_unit: 'mm',
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
  return res.json();
}

const now = Date.now();
const places = [];
for (const place of PLACES) {
  const data = await fetchOm(place);
  const analysis = analyzeForecast(data, { cfg, nowMs: now });
  const events = collectDangerEvents(analysis, (win) => {
    const m = analysis.windows.find((w) => w === win);
    return m ? m.metric : null;
  }, HORIZON_HOURS);
  places.push({ place, data, analysis, events });
}

const todayKey = places[0].analysis.now.dateKey;

// ---------- Огляд ----------
const overviewModel = buildOverviewModel({
  lang: LANG,
  places: places.map(({ place, analysis, events }) => ({
    name: place.name,
    temp: analysis.current && analysis.current.tempC !== null
      ? `${Math.round(analysis.current.tempC)}°` : '',
    events,
  })),
  todayKey,
  updatedAt: now,
});

// ---------- Nowcast ----------
const first = places[0];
const nowcast = buildNowcast(first.data, { cfg, nowMs: now });
const nowcastScreen = buildNowcastScreen({
  lang: LANG,
  place: first.place.name,
  nowcast,
  current: {
    tempC: first.analysis.current?.tempC ?? null,
    apparentC: first.analysis.current?.apparentC ?? null,
    gustKmh: first.analysis.current?.gustKmh ?? null,
  },
  currentSource: 'Open-Meteo',
  updatedAt: now,
});

// ---------- Дашборд ----------
const dashboard = buildDashboard({
  lang: LANG,
  locations: places.map((p, i) => ({
    id: i, name: p.place.name, lat: p.place.lat, lon: p.place.lon, is_default: i === 0 ? 1 : 0,
  })),
  rows: places.map((p, i) => ({
    name: p.place.name,
    temp: p.analysis.current?.tempC != null ? `${Math.round(p.analysis.current.tempC)}°` : '',
    risk: p.events.length
      ? `${p.events[0].severity === 3 ? '🔴' : p.events[0].severity === 2 ? '🟠' : '🟡'} ${kindTitle(p.events[0].kind || p.events[0].type, LANG)} о ${p.events[0].startHour}:00–${p.events[0].endHour + 1}:00`
      : '',
    default: i === 0,
  })),
  settings: { interval_min: 15, lead_hours: 3 },
  paused: false,
  version: '3.0.0',
  updatedAt: now,
  hasKey: false,
});

// ---------- Попередження (перша реальна подія) ----------
let alertModel = null;
const withEvents = places.find((p) => p.events.length);
if (withEvents) {
  const ev = withEvents.events[0];
  alertModel = buildAlertModel({
    kind: ev.kind || ev.type,
    win: { dateKey: ev.dateKey, startHour: ev.startHour, endHour: ev.endHour, severity: ev.severity },
    place: withEvents.place.name,
    lang: LANG,
    severity: ev.severity,
    todayKey,
    metric: ev.metric,
  });
}

// ---------- Вивід у консоль ----------
const screens = [
  ['Дашборд', dashboard],
  ['Огляд небезпечних явищ', overviewModel],
  ['Nowcast «Виходити зараз?»', nowcastScreen],
];
if (alertModel) screens.push(['Попередження', alertModel]);

for (const [title, model] of screens) {
  console.log(`\n${'='.repeat(60)}\n${title}\n${'='.repeat(60)}`);
  console.log(renderSimple(model));
}

// ---------- HTML ----------
const escHtml = (s) => String(s).replace(/&/g, '&').replace(/</g, '<').replace(/>/g, '>');

const kbHtml = (kb) => {
  if (!kb?.inline_keyboard) return '';
  return `<div class="kb">${kb.inline_keyboard.map((row) => `<div class="kb-row">${row.map((b) => `<span class="kb-btn${b.style ? ` btn-${b.style}` : ''}">${escHtml(b.text)}</span>`).join('')}</div>`).join('')}</div>`;
};

const section = (title, model, kb, simple) => `
  <section class="screen">
    <h2>${escHtml(title)}${simple ? ' <span class="tag">fallback</span>' : ''}</h2>
    <div class="bubble">${simple ? renderSimple(model) : renderRich(model)}</div>
    ${kbHtml(kb)}
  </section>`;

const items = [
  ['Дашборд (/start)', dashboard, mainMenu(LANG)],
  ['Огляд небезпечних явищ (/alerts)', overviewModel, overviewMenu(LANG)],
  ['Nowcast «Виходити зараз?» (/now)', nowcastScreen, mainMenu(LANG)],
];
if (alertModel) items.push(['Попередження', alertModel, null]);

const page = `<!doctype html>
<html lang="uk"><head><meta charset="utf-8">
<title>PogodaAlert — живий прев'ю</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; padding:24px; background:#0e1621; color:#e9edf2; font:15px/1.45 -apple-system,"Segoe UI",Roboto,sans-serif; }
  h1 { font-size:20px; margin:0 0 6px; }
  .lead { color:#7fa4c4; margin:0 0 18px; font-size:13px; }
  h2 { font-size:14px; color:#7fa4c4; margin:26px 0 8px; font-weight:600; }
  .tag { font-size:11px; color:#8ba3b8; background:#1d2b3a; padding:2px 6px; border-radius:6px; }
  .screen { max-width:460px; margin-bottom:26px; }
  .bubble { background:#182533; border-radius:14px 14px 14px 4px; padding:12px 14px; word-wrap:break-word; overflow-wrap:anywhere; }
  .bubble h1 { font-size:19px; margin:0 0 6px; } .bubble h2 { font-size:17px; margin:0 0 6px; color:#fff; }
  .bubble p { margin:4px 0; } .bubble ul { margin:4px 0; padding-left:20px; }
  .bubble footer { color:#7f91a4; font-size:12px; margin-top:10px; text-align:center; }
  .bubble details { margin:8px 0; } .bubble summary { cursor:pointer; color:#7fa4c4; }
  .bubble hr { border:0; border-top:1px solid #2b3d52; margin:10px 0; }
  .bubble aside { color:#cfd8e3; text-align:center; font-style:italic; margin:8px 0; }
  .kb { margin-top:8px; display:flex; flex-direction:column; gap:6px; }
  .kb-row { display:flex; gap:6px; }
  .kb-btn { flex:1; text-align:center; background:#2b3d52; color:#fff; border-radius:9px; padding:9px 6px; font-size:13px; }
  .kb-btn.btn-primary { background:#3b82c4; } .kb-btn.btn-success { background:#3f9e63; }
  .kb-btn.btn-danger { background:#c04f4f; } .kb-btn.btn-link { background:#3b6a91; }
  .columns { display:flex; gap:24px; flex-wrap:wrap; align-items:flex-start; }
</style></head><body>
<h1>PogodaAlert — живий прев'ю (реальні дані Open-Meteo)</h1>
<p class="lead">${new Date(now).toISOString()} · ${escHtml(todayKey)} · без карток прогнозу, без гілок, без ASCII-графіків</p>
<div class="columns">
  <div>${items.map(([t, m, k]) => section(t, m, k, false)).join('')}</div>
  <div><h2>Fallback-рендер (звичайний HTML)</h2>
  ${items.map(([t, m, k]) => section(t, m, k, true)).join('')}</div>
</div>
</body></html>`;

await mkdir(new URL('../preview/', import.meta.url), { recursive: true });
const out = new URL('../preview/live.html', import.meta.url);
await writeFile(out, page, 'utf8');
console.log(`\nГотово: ${out.pathname}`);
