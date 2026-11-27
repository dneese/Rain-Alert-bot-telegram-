// Перевірка: чому не було попередження о 07:00 про погоду на 08:00.
// Використовує кешований прогноз (.fc.json) і проганяє аналіз із
// НОВИМИ порогами на момент 07:00 за київським часом.
import { readFileSync } from 'node:fs';
import { buildConfig } from '../src/config.js';
import { analyzeForecast } from '../src/forecast/analyze.js';
import { findSoonWindow, windowMetric, inQuietHours } from '../src/alerts/soon.js';

function readJsonBom(file) {
  const buf = readFileSync(file);
  const raw = (buf[0] === 0xff && buf[1] === 0xfe)
    ? buf.subarray(2).toString('utf16le')
    : buf.toString('utf8');
  return JSON.parse(raw.replace(/^[^\[{]*/, ''));
}

const cfg = buildConfig({});
const cached = readJsonBom(new URL('../.fc.json', import.meta.url));
const payload = JSON.parse(cached[0].results[0].payload);

// 07:00 за київським часом (UTC+2) = 05:00 UTC.
const at = Date.parse('2026-11-27T05:00:00Z');

const analysis = analyzeForecast(payload, { cfg, nowMs: at });
console.log('зараз:', analysis.now.dateKey, analysis.now.hhmm, '| nowAbs =', analysis.nowAbs);
console.log('пороги:', JSON.stringify(cfg.thresholds));

console.log('\n=== вікна (сніг/дощ/гроза) ===');
for (const w of analysis.windows) {
  if (!['rain', 'snow', 'storm'].includes(w.type)) continue;
  const m = windowMetric(analysis, w);
  console.log(
    `${w.type} ${w.dateKey} ${String(w.startHour).padStart(2, '0')}:00–${String(w.endHour + 1).padStart(2, '0')}:00`,
    `sev=${w.severity} absStart=${w.absStart} hoursUntil=${w.absStart - analysis.nowAbs}`,
    `precip=${m.maxPrecip}mm`,
  );
}

const settings = { lead_hours: 1, quiet_start: 23, quiet_end: 7 };
console.log('\nquiet hours на 07:00?', inQuietHours(settings, analysis.now.hour));
const soon = findSoonWindow(analysis, settings.lead_hours);
console.log('findSoonWindow(lead=1):', soon
  ? `${soon.kind} ${soon.startHour}:00–${soon.endHour + 1}:00 sev=${soon.severity}`
  : 'null (попередження НЕ надіслано)');

console.log('\n=== порівняння зі старими порогами ===');
const oldCfg = buildConfig({
  RAIN_THRESHOLD_MM: '0.5', RAIN_ORANGE_MM_H: '7', RED_RAIN_MM_H: '15',
  SNOW_YELLOW_CM_H: '1', SNOW_ORANGE_CM_H: '3', SNOW_RED_CM_H: '6',
});
const oldAnalysis = analyzeForecast(payload, { cfg: oldCfg, nowMs: at });
const oldSoon = findSoonWindow(oldAnalysis, settings.lead_hours);
console.log('старі пороги:', oldSoon
  ? `${oldSoon.kind} ${oldSoon.startHour}:00 sev=${oldSoon.severity}`
  : 'null (попередження НЕ надіслано)');
