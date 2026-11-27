// Аналіз кешованого прогнозу: що саме прогнозувалося на ранок 27.11.
import { readFileSync } from 'node:fs';
import { analyzeForecast } from '../src/forecast/analyze.js';
import { findSoonWindow, findDangerWindows, windowMetric } from '../src/alerts/soon.js';
import { buildConfig } from '../src/config.js';

const cfg = buildConfig({});
const buf = readFileSync('.fc.json');
const raw = (buf[0] === 0xff && buf[1] === 0xfe)
  ? buf.subarray(2).toString('utf16le')
  : buf.toString('utf8');
const json = JSON.parse(raw.replace(/^[^\[{]*/, ''));
const payload = JSON.parse(json[0].results[0].payload);

const day = payload.hourly.time.filter((t) => t.startsWith('2026-11-27'));
console.log('=== Годинний прогноз 27.11 (Львів) ===');
for (const t of day) {
  const i = payload.hourly.time.indexOf(t);
  const m15 = (payload.minutely_15?.time || []).filter((x) => x.slice(0, 10) === '2026-11-27' && x.slice(11, 13) === t.slice(11, 13));
  const mm = (payload.minutely_15?.precipitation || []).filter((_, k) => m15.includes(payload.minutely_15.time[k]));
  console.log(
    `${t.slice(11, 16)}  code=${String(payload.hourly.weather_code[i]).padStart(2)}`
    + `  precip=${payload.hourly.precipitation[i]}mm`
    + `  prob=${payload.hourly.precipitation_probability[i]}%`
    + `  temp=${payload.hourly.temperature_2m[i]}`
    + `  apparent=${payload.hourly.apparent_temperature[i]}`
    + `  gust=${payload.hourly.wind_gusts_10m[i]}`
    + `  m15_sum=${Number(mm.reduce((a, b) => a + (b || 0), 0).toFixed(2))}`,
  );
}

// minutely_15 діапазон
const m15t = payload.minutely_15?.time || [];
console.log(`\nminutely_15: ${m15t.length} точок, ${m15t[0] || '-'} .. ${m15t[m15t.length - 1] || '-'}`);

// Що бачив бот о 07:00 / 07:15 / 07:45
for (const hhmm of ['2026-11-27T07:00', '2026-11-27T07:15', '2026-11-27T07:45', '2026-11-27T06:45']) {
  const nowMs = Date.parse(`${hhmm}:00+02:00`);
  const a = analyzeForecast(payload, { cfg, nowMs });
  const soon = findSoonWindow(a, 1); // lead_hours = 1 у налаштуваннях чату
  const soon3 = findSoonWindow(a, 3);
  const danger = findDangerWindows(a, 24);
  console.log(`\n--- ${hhmm} (local) ---`);
  console.log('  windows:', a.windows.map((w) => `${w.type} ${w.dateKey} ${w.startHour}-${w.endHour} sev${w.severity} abs${w.absStart}`).join(' | ') || '(немає)');
  console.log('  soon(lead=1):', soon ? `${soon.type} ${soon.startHour}->${soon.hoursUntil}h` : 'null');
  console.log('  soon(lead=3):', soon3 ? `${soon3.type} ${soon3.startHour}->${soon3.hoursUntil}h` : 'null');
  console.log('  danger:', danger.map((d) => `${d.type} ${d.startHour}h sev${d.severity}`).join(', ') || 'null');
  console.log('  nowAbs:', a.nowAbs, 'now.hour:', a.now.hour);
}
