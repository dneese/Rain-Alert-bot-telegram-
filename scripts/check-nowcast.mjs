// Локальна перевірка nowcast на реальних даних OWM (персональний ключ).
// Використання: node scripts/check-nowcast.mjs [lat] [lon]
import { readFileSync } from 'node:fs';
import { buildConfig } from '../src/config.js';
import { loadOwmPayload } from '../src/forecast/owm.js';
import { buildNowcast } from '../src/forecast/nowcast.js';
import { analyzeForecast } from '../src/forecast/analyze.js';
import { buildNowcastScreen } from '../src/ui/screens.js';

const cfg = buildConfig({});
const key = readFileSync(new URL('../.key.txt', import.meta.url), 'utf8').trim();
const lat = Number(process.argv[2] || 49.8256);
const lon = Number(process.argv[3] || 23.9520);

const payload = await loadOwmPayload(cfg, { lat, lon }, key);
if (!payload) {
  console.log('Немає payload від OWM');
  process.exit(1);
}

console.log('current:', JSON.stringify(payload.current));
console.log('hourly: ', payload.hourly.time[0], '..', payload.hourly.time.at(-1),
  `(${payload.hourly.time.length} год)`);

const nowcast = buildNowcast(payload, { cfg, nowMs: Date.now() });
console.log('\n=== nowcast ===');
console.log(JSON.stringify({
  rainingNow: nowcast.rainingNow,
  kind: nowcast.kind,
  nowKind: nowcast.nowKind,
  precipKind: nowcast.precipKind,
  advice: nowcast.advice,
  startsInMin: nowcast.startsInMin,
  startsAtLabel: nowcast.startsAtLabel,
  endsInMin: nowcast.endsInMin,
  endsAtLabel: nowcast.endsAtLabel,
  totalMm: nowcast.totalMm,
  timeline: nowcast.timeline,
}, null, 2));

const analysis = analyzeForecast(payload, { cfg, nowMs: Date.now() });
console.log('\n=== current ===');
console.log(JSON.stringify(analysis.current, null, 2));

console.log('\n=== екран ===');
for (const b of buildNowcastScreen({
  lang: 'uk',
  place: 'Львів',
  nowcast,
  current: analysis.current,
  currentSource: 'OpenWeatherMap',
  source: 'owm',
  updatedAt: Date.now(),
  tzOffsetSec: payload.utc_offset_seconds || 0,
})) {
  console.log(b);
}
