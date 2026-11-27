// Перевірка на реальних даних з кеша D1: чи знайде бот вікно опадів
// і чи створить кандидат на попередження.
import { readFileSync } from 'node:fs';
import { buildConfig } from '../src/config.js';
import { analyzeForecast } from '../src/forecast/analyze.js';
import { findSoonWindow, windowMetric } from '../src/alerts/soon.js';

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
console.log('зараз (UTC):', new Date(now).toISOString());
console.log('локально:', analysis.now.dateKey, analysis.now.hhmm, '| nowAbs =', analysis.nowAbs);
console.log('current:', JSON.stringify(analysis.current));

console.log('\n=== вікна опадів ===');
for (const w of analysis.windows) {
  if (!['rain', 'snow', 'storm'].includes(w.type)) continue;
  const m = windowMetric(analysis, w);
  const hoursUntil = w.absStart - analysis.nowAbs;
  console.log(
    `${w.type} ${w.dateKey} ${String(w.startHour).padStart(2, '0')}:00–${String(w.endHour + 1).padStart(2, '0')}:00`,
    `sev=${w.severity} hoursUntil=${hoursUntil}`,
    `precip=${m.maxPrecip}mm`,
  );
}

for (const lead of [1, 3, 12]) {
  const soon = findSoonWindow(analysis, lead);
  console.log(`lead=${lead} год →`, soon
    ? `${soon.kind} ${soon.startHour}:00–${soon.endHour + 1}:00 sev=${soon.severity} ongoing=${soon.ongoing}`
    : 'null (попередження не надіслано)');
}
