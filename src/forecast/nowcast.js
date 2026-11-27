// Nowcast: «Чи можна виходити зараз?».
//
// Спирається на 15-хвилинні дані Open-Meteo (minutely_15) — це аналог
// MinuteCast у сучасних погодних застосунках: не «який прогноз на добу»,
// а конкретно «дощ почнеться за 25 хв / припиниться о 17:15».
//
// Для користувачів із власним ключем OpenWeatherMap джерело — OWM.
// У free-тарифі OWM minutely_15 немає, тож працюємо з погодинними
// даними (крок 60 хв замість 15).
//
// Важливо: Open-Meteo без ключа дає minutely_15 безкоштовно, тож nowcast
// працює для кожного користувача незалежно від його ключа OWM.

import { localParts } from '../util/time.js';
import { kindOfCode } from './analyze.js';

const HORIZON_MIN = 120;   // дивимосься на 2 години вперед
const STEP_MIN_15 = 15;    // крок minutely_15
const STEP_MIN_60 = 60;    // крок погодинних даних
// «Мокро» — це 0.2 мм на годину. Для 15-хвилинного кроку це 0.05 мм,
// для погодинного — 0.2 мм. Порівнюємо з кубовою мірою, щоб однаково
// працювало і з Open-Meteo, і з OWM.
const WET_MM_PER_HOUR = 0.2;
const WET_MM_1H = 0.2;    // для спостереження «зараз» (mm за годину)

const INTENSITY = [
  { max: 0.2, level: 0, key: 'now_light' },
  { max: 0.5, level: 1, key: 'now_moderate' },
  { max: Infinity, level: 2, key: 'now_heavy' },
];

// Види опадів, за якими визначаємо «дощ» чи «сніг».
const SNOW_KINDS = new Set(['snow', 'heavy_snow', 'sleet']);
const RAIN_KINDS = new Set(['rain', 'heavy_rain', 'drizzle', 'thunder', 'hail']);
const PRECIP_KINDS = new Set([
  'rain', 'heavy_rain', 'drizzle', 'thunder', 'hail', 'snow', 'heavy_snow', 'sleet',
]);

function localIsoToMs(iso) {
  const s = String(iso);
  const y = Number(s.slice(0, 4));
  const mo = Number(s.slice(5, 7));
  const d = Number(s.slice(8, 10));
  const h = Number(s.slice(11, 13));
  const mi = Number(s.slice(14, 16));
  if (!y || !mo || !d) return NaN;
  return Date.UTC(y, mo - 1, d, h || 0, mi || 0);
}

// Локальний час «HH:MM» із мілісекунд local-часу.
function hhmm(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function intensityLevel(mm) {
  const v = Number(mm) || 0;
  for (const item of INTENSITY) {
    if (v <= item.max) return item;
  }
  return INTENSITY[INTENSITY.length - 1];
}

// Тип опадів: 'snow' | 'rain' | 'mixed' | null — щоб не писати «дощ»,
// коли насправді сніг.
export function precipKindOf(kinds) {
  let snow = false;
  let rain = false;
  for (const k of kinds) {
    if (SNOW_KINDS.has(k)) snow = true;
    else if (RAIN_KINDS.has(k)) rain = true;
  }
  if (snow && rain) return 'mixed';
  if (snow) return 'snow';
  if (rain) return 'rain';
  return null;
}

/**
 * Повертає nowcast-структуру:
 * {
 *   available, rainingNow, kind, precipKind, startsInMin, endsInMin,
 *   totalMm, peakMm, peakIntensity, bars: [{ inMin, mm, level }],
 *   advice: 'leave_now' | 'soon' | 'dry' | 'raining' | 'storm' | 'unknown'
 * }
 */
export function buildNowcast(payload, opts = {}) {
  const nowMs = opts.nowMs || Date.now();
  const offsetSec = payload && payload.utc_offset_seconds ? payload.utc_offset_seconds : 0;
  const now = localParts(nowMs, offsetSec);
  const nowLocalMs = Date.UTC(now.year, now.month - 1, now.day, now.hour, now.minute);

  const minutely = (payload && payload.minutely_15) || null;
  const minTimes = (minutely && minutely.time) || [];

  // Крок: 15 хв для minutely_15, 60 хв — якщо працюємо з OWM.
  const stepMin = minTimes.length ? STEP_MIN_15 : STEP_MIN_60;

  const buckets = [];
  if (minTimes.length) {
    for (let i = 0; i < minTimes.length; i += 1) {
      const tMs = localIsoToMs(minTimes[i]);
      if (!Number.isFinite(tMs)) continue;
      const inMin = Math.round((tMs - nowLocalMs) / 60000);
      if (inMin < -stepMin || inMin > HORIZON_MIN) continue;
      const mm = Number(minutely.precipitation && minutely.precipitation[i]) || 0;
      const code = minutely.weather_code && minutely.weather_code[i] !== undefined
        ? minutely.weather_code[i]
        : null;
      buckets.push({ inMin, mm, code, temp: null });
    }
  } else {
    const hourly = (payload && payload.hourly) || null;
    const times = (hourly && hourly.time) || [];
    for (let i = 0; i < times.length; i += 1) {
      const tMs = localIsoToMs(times[i]);
      if (!Number.isFinite(tMs)) continue;
      const inMin = Math.round((tMs - nowLocalMs) / 60000);
      if (inMin < -stepMin || inMin > HORIZON_MIN) continue;
      const mm = Number(hourly.precipitation && hourly.precipitation[i]) || 0;
      const code = hourly.weather_code && hourly.weather_code[i] !== undefined
        ? hourly.weather_code[i]
        : null;
      const temp = hourly.temperature_2m && hourly.temperature_2m[i] !== undefined
        ? Number(hourly.temperature_2m[i]) : null;
      buckets.push({ inMin, mm, code, temp: Number.isFinite(temp) ? temp : null });
    }
  }
  buckets.sort((a, b) => a.inMin - b.inMin);

  if (!buckets.length) {
    return {
      available: false,
      rainingNow: false,
      kind: null,
      precipKind: null,
      nowKind: null,
      startsInMin: null,
      startsAtLabel: '',
      endsInMin: null,
      endsAtLabel: '',
      totalMm: 0,
      peakMm: 0,
      peakIntensity: INTENSITY[0],
      bars: [],
      timeline: [],
      advice: 'unknown',
    };
  }

  const current = buckets.find((b) => b.inMin <= 0 && b.inMin > -stepMin) || null;
  const future = buckets.filter((b) => b.inMin > 0);

  // Поріг «мокро» для цього кроку даних (0.2 мм/год).
  const wetMm = (WET_MM_PER_HOUR * stepMin) / 60;

  // Фактичне спостереження (OWM) має вищий пріоритет за прогноз.
  const observed = (payload && payload.current) || null;
  const observedMm = observed && typeof observed.precipitation === 'number'
    ? observed.precipitation : null;
  const observedCode = observed && observed.weather_code !== null && observed.weather_code !== undefined
    ? observed.weather_code : null;
  const observedKind = observedCode !== null ? kindOfCode(observedCode) : null;
  // Якщо стан спостереження каже «дощ/сніг», значить опади йдуть — навіть
  // якщо API не віддав кількість (OWM іноді не віддає rain['1h']).
  const observedPrecip = observedKind !== null && PRECIP_KINDS.has(observedKind);

  const rainingNow = observedMm !== null
    ? observedMm >= WET_MM_1H
    : (observedPrecip || Boolean(current && current.mm >= wetMm));

  let kind = null;
  const kindCode = observedCode !== null ? observedCode : (current && current.code !== null ? current.code : null);
  if (kindCode !== null) {
    const k = kindOfCode(kindCode);
    if (k !== 'clear' && k !== 'cloudy') kind = k;
  }

  // Коли почнеться опад.
  const wetFuture = future.filter((b) => b.mm >= wetMm);
  const startsInMin = wetFuture.length ? wetFuture[0].inMin : null;
  const startsAtLabel = startsInMin === null ? '' : hhmm(nowLocalMs + startsInMin * 60000);

  // Коли припиниться (якщо йде зараз).
  let endsInMin = null;
  let endsAtLabel = '';
  if (rainingNow) {
    const dry = future.find((b) => b.mm < wetMm);
    endsInMin = dry ? dry.inMin : null;
    if (dry) endsAtLabel = hhmm(nowLocalMs + dry.inMin * 60000);
  }

  const windowBuckets = buckets.filter((b) => b.inMin >= -stepMin && b.inMin <= HORIZON_MIN);
  const totalMm = Math.round(windowBuckets.reduce((sum, b) => sum + b.mm, 0) * 100) / 100;
  const peak = windowBuckets.reduce((max, b) => (b.mm > max.mm ? b : max), { mm: 0 });
  const peakIntensity = intensityLevel(peak.mm);

  // Стовпчики (залишилися для внутрішнього використання; ASCII-графіка немає).
  const bars = [];
  const barCount = Math.max(1, Math.round(HORIZON_MIN / stepMin));
  for (let k = 0; k < barCount; k += 1) {
    const at = k * stepMin;
    const bucket = windowBuckets.find((b) => b.inMin >= at && b.inMin < at + stepMin);
    const mm = bucket ? bucket.mm : 0;
    bars.push({ inMin: at, mm: Math.round(mm * 100) / 100, level: intensityLevel(mm) });
  }

  // Вікна опадів у найближчі 2 години — для текстового таймлайну.
  const timeline = [];
  for (const b of windowBuckets) {
    if (b.mm < wetMm) continue;
    const last = timeline[timeline.length - 1];
    if (last && last.endInMin === b.inMin) {
      last.endInMin = b.inMin + stepMin;
      last.mm = Math.max(last.mm, b.mm);
    } else {
      timeline.push({ startInMin: b.inMin, endInMin: b.inMin + stepMin, mm: b.mm });
    }
  }
  for (const w of timeline) {
    w.from = hhmm(nowLocalMs + w.startInMin * 60000);
    w.to = hhmm(nowLocalMs + w.endInMin * 60000);
  }

  // Тип опадів: дощ / сніг / змішаний — за кодами погоди в «мокрих» бакетах.
  const wetKinds = [];
  if (kind) wetKinds.push(kind);
  for (const b of windowBuckets) {
    if (b.mm < wetMm || b.code === null) continue;
    const k = kindOfCode(b.code);
    if (k !== 'clear' && k !== 'cloudy') wetKinds.push(k);
  }
  let precipKind = precipKindOf(wetKinds);
  if (!precipKind && kind) precipKind = precipKindOf([kind]);
  // Якщо кодів немає — орієнтуємось на температуру.
  const observedTemp = observed && typeof observed.temperature_2m === 'number'
    ? observed.temperature_2m : null;
  if (!precipKind && observedTemp !== null) {
    precipKind = observedTemp <= 0.5 ? 'snow' : 'rain';
  }

  // Температура вирішує, дощ це чи сніг: при −2 °C «дощ» у прогнозі —
  // це сніг. Беремо найнижчу температуру серед «мокрих» годин.
  const wetTemps = windowBuckets
    .filter((b) => b.mm >= wetMm && b.temp !== null && b.temp !== undefined)
    .map((b) => b.temp);
  const minWetTemp = wetTemps.length ? Math.min(...wetTemps) : observedTemp;

  // Що саме йде ЗАРАЗ (для «Уже йде …»).
  let nowKind = null;
  if (observedKind && PRECIP_KINDS.has(observedKind)) nowKind = observedKind;
  else if (current && current.code !== null) {
    const k = kindOfCode(current.code);
    if (PRECIP_KINDS.has(k)) nowKind = k;
  }
  const nowTemp = observedTemp !== null ? observedTemp
    : (current && current.temp !== null ? current.temp : null);
  if (nowKind && (nowKind === 'rain' || nowKind === 'heavy_rain' || nowKind === 'drizzle')) {
    if (nowTemp !== null && nowTemp <= 0.5) nowKind = 'snow';
    else if (nowTemp !== null && nowTemp <= 2) nowKind = 'sleet';
  }

  // Тип опадів у вікні: теж корегуємо на температуру.
  if (precipKind === 'rain' || precipKind === 'mixed') {
    if (minWetTemp !== null && minWetTemp <= 0.5) precipKind = 'snow';
    else if (minWetTemp !== null && minWetTemp <= 2) precipKind = 'mixed';
  }
  if (!precipKind && nowKind) precipKind = nowKind;

  let advice = 'dry';
  if (kind === 'thunder' || kind === 'hail') advice = 'storm';
  else if (rainingNow) advice = 'raining';
  else if (startsInMin !== null && startsInMin <= 30) advice = 'leave_now';
  else if (startsInMin !== null) advice = 'soon';
  else if (totalMm > 0) advice = 'dry';

  return {
    available: true,
    rainingNow,
    kind,
    precipKind,
    nowKind,
    startsInMin,
    startsAtLabel,
    endsInMin,
    endsAtLabel,
    totalMm,
    peakMm: Math.round(peak.mm * 100) / 100,
    peakIntensity,
    bars,
    timeline,
    advice,
    horizonMin: HORIZON_MIN,
    stepMin,
    nowLocalMs,
    utcOffsetSec: offsetSec,
  };
}

// Чи варто негайно виходити (бізнес-правило для картки «Виходити зараз?»).
export function leaveVerdict(nowcast) {
  if (!nowcast || !nowcast.available) return 'unknown';
  if (nowcast.advice === 'storm') return 'stay_home';
  if (nowcast.advice === 'raining') return 'take_umbrella';
  if (nowcast.advice === 'leave_now') return 'go_now';
  if (nowcast.advice === 'soon') return 'wait';
  return 'go';
}

export default buildNowcast;
