// Показує, як виглядає повідомлення-попередження на реальних даних OWM.
import { readFileSync } from 'node:fs';
import { buildConfig } from '../src/config.js';
import { analyzeForecast } from '../src/forecast/analyze.js';
import { findSoonWindow, windowMetric, buildAlertModel } from '../src/alerts/soon.js';
import { renderRich } from '../src/rich.js';

function readJsonBom(file) {
  const buf = readFileSync(file);
  const raw = (buf[0] === 0xff && buf[1] === 0xfe)
    ? buf.subarray(2).toString('utf16le')
    : buf.toString('utf8');
  return JSON.parse(raw.replace(/^[^\[{]*/, ''));
}

const cfg = buildConfig({});
const rows = readJsonBom(new URL('../.owm-cache.json', import.meta.url));
const payload = JSON.parse(rows[0].results[0].payload);

const now = Date.now();
const analysis = analyzeForecast(payload, { cfg, nowMs: now });
const soon = findSoonWindow(analysis, 1);
if (!soon) {
  console.log('Вікна опадів немає.');
  process.exit(0);
}

const cur = analysis.current || {};
const precipNow = Boolean(
  (cur.precipMm !== null && cur.precipMm !== undefined && cur.precipMm > 0)
  || ['drizzle', 'rain', 'heavy_rain', 'snow', 'heavy_snow', 'sleet', 'thunder', 'hail'].includes(cur.kind),
);
const state = !soon.ongoing ? 'future' : (precipNow ? 'now' : 'expected');

const model = buildAlertModel({
  kind: soon.kind,
  win: soon,
  place: 'Львів',
  lang: 'uk',
  severity: soon.severity,
  metric: windowMetric(analysis, soon),
  todayKey: analysis.now.dateKey,
  ongoing: Boolean(soon.ongoing),
  state,
});

console.log('--- модель ---');
for (const b of model) console.log(JSON.stringify(b));
console.log('\n--- текст ---');
console.log(renderRich(model));
