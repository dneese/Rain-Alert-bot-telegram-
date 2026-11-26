// Nowcast: «Чи можна виходити зараз?».
//
// Спирається на 15-хвилинні дані Open-Meteo (minutely_15) — це аналог
// MinuteCast у сучасних погодних застосунках: не «який прогноз на добу»,
// а конкретно «дощ почнеться за 25 хв / припиниться о 17:15».
//
// Важливо: Open-Meteo без ключа дає minutely_15 безкоштовно, тож nowcast
// працює для кожного користувача незалежно від його ключа OWM.

import { localParts } from '../util/time.js';
import { kindOfCode } from './analyze.js';

const HORIZON_MIN = 120;   // дивимосься на 2 години вперед
const STEP_MIN = 15;       // крок minutely_15
const WET_MM = 0.05;       // від скільки мм вважаємо «мокро»

const INTENSITY = [
  { max: 0.2, level: 0, key: 'now_light' },
  { max: 0.5, level: 1, key: 'now_moderate' },
  { max: Infinity, level: 2, key: 'now_heavy' },
];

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

export function intensityLevel(mm) {
  const v = Number(mm) || 0;
  for (const item of INTENSITY) {
    if (v <= item.max) return item;
  }
  return INTENSITY[INTENSITY.length - 1];
}

/**
 * Повертає nowcast-структуру:
 * {
 *   available, rainingNow, kind, startsInMin, endsInMin,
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
  const times = (minutely && minutely.time) || [];
  if (!times.length) {
    return {
      available: false,
      rainingNow: false,
      kind: null,
      startsInMin: null,
      endsInMin: null,
      totalMm: 0,
      peakMm: 0,
      peakIntensity: INTENSITY[0],
      bars: [],
      advice: 'unknown',
    };
  }

  const buckets = [];
  for (let i = 0; i < times.length; i += 1) {
    const tMs = localIsoToMs(times[i]);
    if (!Number.isFinite(tMs)) continue;
    const inMin = Math.round((tMs - nowLocalMs) / 60000);
    if (inMin < -STEP_MIN || inMin > HORIZON_MIN) continue;
    const mm = Number(minutely.precipitation && minutely.precipitation[i]) || 0;
    const code = minutely.weather_code && minutely.weather_code[i] !== undefined
      ? minutely.weather_code[i]
      : null;
    buckets.push({ inMin, mm, code });
  }
  buckets.sort((a, b) => a.inMin - b.inMin);

  const current = buckets.find((b) => b.inMin <= 0 && b.inMin > -STEP_MIN) || null;
  const future = buckets.filter((b) => b.inMin > 0);

  const rainingNow = Boolean(current && current.mm >= WET_MM);
  let kind = null;
  if (current && current.code !== null) {
    const k = kindOfCode(current.code);
    if (k !== 'clear' && k !== 'cloudy') kind = k;
  }

  // Коли почнеться опад.
  const wetFuture = future.filter((b) => b.mm >= WET_MM);
  const startsInMin = wetFuture.length ? wetFuture[0].inMin : null;

  // Коли припиниться (якщо йде зараз).
  let endsInMin = null;
  if (rainingNow) {
    const dry = future.find((b) => b.mm < WET_MM);
    endsInMin = dry ? dry.inMin : null;
  }

  const windowBuckets = buckets.filter((b) => b.inMin >= -STEP_MIN && b.inMin <= HORIZON_MIN);
  const totalMm = Math.round(windowBuckets.reduce((sum, b) => sum + b.mm, 0) * 100) / 100;
  const peak = windowBuckets.reduce((max, b) => (b.mm > max.mm ? b : max), { mm: 0 });
  const peakIntensity = intensityLevel(peak.mm);

  // Стовпчики для міні-графіка (8 × 15 хв = 2 години).
  const bars = [];
  for (let k = 0; k < 8; k += 1) {
    const at = k * STEP_MIN;
    const bucket = windowBuckets.find((b) => b.inMin >= at && b.inMin < at + STEP_MIN);
    const mm = bucket ? bucket.mm : 0;
    bars.push({ inMin: at, mm: Math.round(mm * 100) / 100, level: intensityLevel(mm) });
  }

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
    startsInMin,
    endsInMin,
    totalMm,
    peakMm: Math.round(peak.mm * 100) / 100,
    peakIntensity,
    bars,
    advice,
    horizonMin: HORIZON_MIN,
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
