// Аналіз прогнозу: погодні явища, інтенсивність, рівні небезпеки,
// вікна (для попереджень «заздалегідь»).

import { localParts } from '../util/time.js';

export const KIND_BY_CODE = {
  0: 'clear', 1: 'cloudy', 2: 'cloudy', 3: 'overcast',
  45: 'fog', 48: 'fog',
  51: 'drizzle', 53: 'drizzle', 55: 'drizzle',
  56: 'sleet', 57: 'sleet',
  61: 'rain', 63: 'rain', 65: 'heavy_rain',
  66: 'sleet', 67: 'sleet',
  71: 'snow', 73: 'snow', 75: 'heavy_snow', 77: 'snow',
  80: 'rain', 81: 'rain', 82: 'heavy_rain',
  85: 'snow', 86: 'heavy_snow',
  95: 'thunder', 96: 'hail', 99: 'hail',
};

export const ICON_BY_KIND = {
  clear: '☀️', cloudy: '⛅', overcast: '☁️', fog: '🌫', drizzle: '💧',
  rain: '🌧', heavy_rain: '🌊', snow: '❄️', heavy_snow: '❄️', sleet: '🧊',
  thunder: '⛈', hail: '⛈',
};

export const DESC_KEY_BY_KIND = {
  clear: 'desc_clear', cloudy: 'desc_cloudy', overcast: 'desc_overcast', fog: 'desc_fog',
  drizzle: 'desc_drizzle', rain: 'desc_rain', heavy_rain: 'desc_heavy_rain',
  snow: 'desc_snow', heavy_snow: 'desc_heavy_snow', sleet: 'desc_sleet',
  thunder: 'desc_thunder', hail: 'desc_hail',
};

const PRECIP_KINDS = new Set(['drizzle', 'rain', 'heavy_rain', 'snow', 'heavy_snow', 'sleet']);

export function kindOfCode(code) {
  return KIND_BY_CODE[code] || 'cloudy';
}

export function iconOfKind(kind) {
  return ICON_BY_KIND[kind] || '⛅';
}

function num(v) {
  return typeof v === 'number' && isFinite(v) ? v : null;
}

// Сума опадів за годину з 15-хвилинних даних (minutely_15).
// Важливо: порівнюємо ДАТУ і ГОДИНУ, а не тільки годину — інакше
// опади попередньої доби потрапляли у «правильну» годину.
export function sumMinutely15(minutely, dateKey, hour) {
  if (!minutely || !minutely.time) return { precipMm: 0, code: null, count: 0 };
  let precipMm = 0;
  let code = null;
  let count = 0;
  const times = minutely.time;
  for (let i = 0; i < times.length; i += 1) {
    const t = times[i];
    if (t.slice(0, 10) !== dateKey) continue;
    if (parseInt(t.slice(11, 13), 10) !== hour) continue;
    const mm = num(minutely.precipitation && minutely.precipitation[i]);
    if (mm) precipMm += mm;
    const wmo = num(minutely.weather_code && minutely.weather_code[i]);
    if (wmo !== null && (code === null || kindOfCode(wmo) !== 'clear')) code = wmo;
    count += 1;
  }
  return { precipMm: Math.round(precipMm * 100) / 100, code, count };
}

function severityFor(precipMm, kind, apparentC, gustKmh, visibility, cfg) {
  const th = cfg.thresholds;
  const parts = [];

  const snowCm = (precipMm || 0) * 1.2; // 1 мм ≈ 1.2 см снігу
  if (kind === 'snow' || kind === 'heavy_snow') {
    let sev = 0;
    if (snowCm >= th.snowRedCm) sev = 3;
    else if (snowCm >= th.snowOrangeCm) sev = 2;
    else if (snowCm >= th.snowCm) sev = 1;
    // Навіть сніг у сліди — це подія, про яку треба попередити
    // («очікується сніг»), просто рівень небезпеки мінімальний.
    else if ((precipMm || 0) > 0) sev = 1;
    if (sev) parts.push({ type: 'snow', severity: sev });
  } else if (kind === 'thunder' || kind === 'hail') {
    parts.push({ type: 'storm', severity: kind === 'hail' ? 3 : 2 });
  } else if (PRECIP_KINDS.has(kind)) {
    let sev = 0;
    if ((precipMm || 0) >= th.rainRedMm) sev = 3;
    else if ((precipMm || 0) >= th.rainOrangeMm) sev = 2;
    else if ((precipMm || 0) >= th.rainMm) sev = 1;
    else if ((precipMm || 0) > 0) sev = 1;
    if (sev) parts.push({ type: 'rain', severity: sev });
  }

  if (gustKmh !== null) {
    let sev = 0;
    if (gustKmh >= th.windRedKmh) sev = 3;
    else if (gustKmh >= th.windOrangeKmh) sev = 2;
    else if (gustKmh >= th.windYellowKmh) sev = 1;
    if (sev) parts.push({ type: 'wind', severity: sev });
  }

  if (apparentC !== null) {
    if (apparentC >= th.heatRedC) parts.push({ type: 'heat', severity: 3 });
    else if (apparentC >= th.heatOrangeC) parts.push({ type: 'heat', severity: 2 });
    else if (apparentC >= th.heatYellowC) parts.push({ type: 'heat', severity: 1 });
    if (apparentC <= th.coldRedC) parts.push({ type: 'cold', severity: 3 });
    else if (apparentC <= th.coldOrangeC) parts.push({ type: 'cold', severity: 2 });
    else if (apparentC <= th.coldYellowC) parts.push({ type: 'cold', severity: 1 });
  }

  if (visibility !== null) {
    if (visibility <= 200) parts.push({ type: 'fog', severity: 2 });
    else if (visibility <= th.fogM) parts.push({ type: 'fog', severity: 1 });
  }

  let best = { type: null, severity: 0 };
  for (const part of parts) {
    if (part.severity > best.severity) best = part;
  }
  return { severity: best.severity, type: best.type, all: parts };
}

// Основний аналіз payload Open-Meteo.
export function analyzeForecast(data, opts) {
  const cfg = opts.cfg;
  const nowMs = opts.nowMs || Date.now();
  const utcOffsetSec = data && data.utc_offset_seconds ? data.utc_offset_seconds : 0;
  const now = localParts(nowMs, utcOffsetSec);

  const hourly = (data && data.hourly) || {};
  const times = hourly.time || [];
  const daily = (data && data.daily) || {};

  const days = [];
  const byDate = new Map();
  for (let i = 0; i < times.length; i += 1) {
    const iso = times[i];
    const dateKey = iso.slice(0, 10);
    const hour = parseInt(iso.slice(11, 13), 10);
    const code = num(hourly.weather_code ? hourly.weather_code[i] : null);
    const kind = kindOfCode(code);
    const precipMm = num(hourly.precipitation ? hourly.precipitation[i] : null) || 0;
    const precipProb = num(hourly.precipitation_probability ? hourly.precipitation_probability[i] : null);
    const tempC = num(hourly.temperature_2m ? hourly.temperature_2m[i] : null);
    const apparentC = num(hourly.apparent_temperature ? hourly.apparent_temperature[i] : null);
    const windKmh = num(hourly.wind_speed_10m ? hourly.wind_speed_10m[i] : null);
    const gustKmh = num(hourly.wind_gusts_10m ? hourly.wind_gusts_10m[i] : null);
    const visibility = num(hourly.visibility ? hourly.visibility[i] : null);

    const m15 = sumMinutely15(data.minutely_15, dateKey, hour);
    const effectivePrecip = Math.max(precipMm, m15.precipMm);
    const effectiveKind = (kind === 'clear' && m15.code !== null) ? kindOfCode(m15.code) : kind;

    const sev = severityFor(effectivePrecip, effectiveKind, apparentC, gustKmh, visibility, cfg);

    let day = byDate.get(dateKey);
    if (!day) {
      day = { dateKey, hours: new Array(24).fill(null), maxTemp: null, minTemp: null, precipSum: 0, maxSeverity: 0 };
      byDate.set(dateKey, day);
      days.push(day);
    }
    day.hours[hour] = {
      hour,
      code,
      kind: effectiveKind,
      icon: iconOfKind(effectiveKind),
      descKey: DESC_KEY_BY_KIND[effectiveKind] || 'desc_cloudy',
      precipMm: effectivePrecip,
      precipProb,
      tempC,
      apparentC,
      windKmh,
      gustKmh,
      visibility,
      isPrecip: PRECIP_KINDS.has(effectiveKind),
      isSnow: effectiveKind === 'snow' || effectiveKind === 'heavy_snow',
      isThunder: effectiveKind === 'thunder' || effectiveKind === 'hail',
      severity: sev.severity,
      severityType: sev.type,
      severityParts: sev.all,
    };
    day.precipSum = Math.round((day.precipSum + effectivePrecip) * 100) / 100;
    if (tempC !== null) {
      day.maxTemp = day.maxTemp === null ? tempC : Math.max(day.maxTemp, tempC);
      day.minTemp = day.minTemp === null ? tempC : Math.min(day.minTemp, tempC);
    }
    if (sev.severity > day.maxSeverity) day.maxSeverity = sev.severity;
  }

  // Денні підсумки з daily-блоку (якщо hourly-день відсутній).
  if (daily.time) {
    for (let i = 0; i < daily.time.length; i += 1) {
      const dateKey = daily.time[i].slice(0, 10);
      const day = byDate.get(dateKey);
      if (!day) continue;
      const maxT = num(daily.temperature_2m_max ? daily.temperature_2m_max[i] : null);
      const minT = num(daily.temperature_2m_min ? daily.temperature_2m_min[i] : null);
      if (maxT !== null) day.maxTemp = maxT;
      if (minT !== null) day.minTemp = minT;
    }
  }

  days.sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));

  // Абсолютний індекс години (для порівняння «через скільки годин»).
  const dayIndexByDate = new Map(days.map((d, idx) => [d.dateKey, idx]));
  const nowDayIndex = dayIndexByDate.has(now.dateKey) ? dayIndexByDate.get(now.dateKey) : 0;
  const nowAbs = nowDayIndex * 24 + now.hour;

  // Вікна небезпеки (безперервні).
  const windows = [];
  const types = ['rain', 'snow', 'storm', 'wind', 'heat', 'cold', 'fog'];
  for (const type of types) {
    let run = null;
    for (let d = 0; d < days.length; d += 1) {
      const day = days[d];
      for (let h = 0; h < 24; h += 1) {
        const hourData = day.hours[h];
        const part = hourData && hourData.severityParts
          ? hourData.severityParts.find((p) => p.type === type)
          : null;
        if (part) {
          if (!run || run.dateKey !== day.dateKey || run.endHour + 1 !== h) {
            if (run) windows.push(run);
            run = {
              type, dateKey: day.dateKey, startHour: h, endHour: h,
              severity: part.severity, absStart: d * 24 + h, absEnd: d * 24 + h,
            };
          } else {
            run.endHour = h;
            run.absEnd = d * 24 + h;
            if (part.severity > run.severity) run.severity = part.severity;
          }
        } else if (run) {
          windows.push(run);
          run = null;
        }
      }
      if (run && run.dateKey !== day.dateKey) {
        windows.push(run);
        run = null;
      }
    }
    if (run) windows.push(run);
  }

  return {
    utcOffsetSec,
    now,
    days,
    windows,
    current: (data && data.current) ? {
      time: data.current.time,
      tempC: num(data.current.temperature_2m),
      apparentC: num(data.current.apparent_temperature),
      precipMm: num(data.current.precipitation),
      code: data.current.weather_code ?? null,
      kind: kindOfCode(data.current.weather_code ?? null),
      windKmh: num(data.current.wind_speed_10m),
      gustKmh: num(data.current.wind_gusts_10m),
      isDay: data.current.is_day === 1 || data.current.is_day === true,
    } : null,
    nowAbs,
  };
}

// Чи «опади» в конкретну годину (для картки прогнозу).
export function hourHasPrecip(hourData) {
  return Boolean(hourData && hourData.isPrecip);
}

export default analyzeForecast;
