// Картка прогнозу на день — сучасний дизайн (Rich Message).
//
// Структура повідомлення:
//   заголовок із рівнем небезпеки → «зараз» → nowcast → періоди опадів →
//   погодинна таблиця → порада (aside) → деталі (details) → джерело (footer).
//
// Картка повертає { model, text, hash }:
//   model — масив блоків для sendRichMessage;
//   text  — відрендерений HTML (використовується для хешу та як fallback).

import { t } from '../i18n/index.js';
import { esc, bold, italic } from '../util/html.js';
import {
  h, p, ul, table, details, aside, footer, pre, renderRich,
} from '../rich.js';
import { formatDate, formatStamp, rangeLabel, hoursSince, pad2 } from '../util/time.js';
import { iconOfKind } from '../forecast/analyze.js';
import { nowcastHeadline, SEV_ICON } from '../ui/screens.js';

// Стабільний хеш тексту — за ним визначаємо, чи треба редагувати картку.
export function textHash(text) {
  let hsh = 0x811c9dc5;
  const s = String(text);
  for (let i = 0; i < s.length; i += 1) {
    hsh ^= s.charCodeAt(i);
    hsh = Math.imul(hsh, 0x01000193) >>> 0;
  }
  return hsh.toString(16);
}

const DANGER_ICON_PRIORITY = ['hail', 'thunder', 'heavy_snow', 'heavy_rain', 'sleet', 'snow', 'rain', 'drizzle'];

const ADVICE_BY_KIND = {
  rain: 'advice_rain', drizzle: 'advice_rain', heavy_rain: 'advice_rain',
  snow: 'advice_snow', heavy_snow: 'advice_snow', sleet: 'advice_snow',
  thunder: 'advice_storm', hail: 'advice_storm',
  wind: 'advice_wind', heat: 'advice_heat', cold: 'advice_cold', fog: 'advice_rain',
};

function pickIcon(hours) {
  const present = hours.filter(Boolean);
  if (!present.length) return '░';
  for (const kind of DANGER_ICON_PRIORITY) {
    if (present.some((x) => x.kind === kind)) return iconOfKind(kind);
  }
  if (present.some((x) => x.kind === 'fog')) return '🌫';
  if (present.some((x) => x.kind === 'cloudy' || x.kind === 'overcast')) return '⛅';
  return '☀️';
}

// Інтервали з однаковим явищем.
export function buildIntervals(hours) {
  const intervals = [];
  let start = null;
  let current = null;
  for (let h = 0; h <= 24; h += 1) {
    const hourData = h < 24 ? hours[h] : null;
    const active = Boolean(hourData && hourData.isPrecip);
    if (active && start === null) {
      start = h;
      current = hourData;
    } else if (active && start !== null) {
      if (hourData.kind !== current.kind) {
        intervals.push(makeInterval(start, h, hours, current));
        start = h;
        current = hourData;
      }
    } else if (!active && start !== null) {
      intervals.push(makeInterval(start, h, hours, current));
      start = null;
      current = null;
    }
  }
  return intervals;
}

function makeInterval(start, end, hours, sample) {
  let maxPrecip = 0;
  let maxProb = null;
  let severity = 0;
  for (let h = start; h < end; h += 1) {
    const d = hours[h];
    if (!d) continue;
    if (d.precipMm > maxPrecip) maxPrecip = d.precipMm;
    if (d.precipProb !== null && (maxProb === null || d.precipProb > maxProb)) maxProb = d.precipProb;
    if (d.severity > severity) severity = d.severity;
  }
  return {
    startHour: start,
    endHour: end,
    kind: sample.kind,
    icon: sample.icon,
    descKey: sample.descKey,
    maxPrecip,
    maxProb,
    severity,
  };
}

function adviceFor(intervals, lang) {
  if (!intervals.length) return '';
  const worst = intervals.reduce((acc, iv) => (iv.severity > acc.severity ? iv : acc), intervals[0]);
  const key = ADVICE_BY_KIND[worst.kind];
  return key ? t(lang, key) : '';
}

// Погодинна таблиця: час · температура · опади · вітер · рівень ризику.
function hourlyTable(day, lang, nowHour) {
  const hours = day.hours || [];
  const rows = [];
  for (let hour = 0; hour < 24; hour += 3) {
    const d = hours[hour];
    const time = hour === nowHour
      ? `<b>${pad2(hour)}:00</b> ${d ? d.icon : '·'}`
      : `${pad2(hour)}:00 ${d ? d.icon : '·'}`;
    const temp = d && d.tempC !== null && d.tempC !== undefined ? `${Math.round(d.tempC)}°` : '—';
    const precip = d && d.precipMm > 0 ? `${d.precipMm.toFixed(1)}` : '—';
    const wind = d && d.gustKmh !== null && d.gustKmh !== undefined
      ? String(Math.round(d.gustKmh)) : '—';
    const risk = d && d.severity ? SEV_ICON[d.severity] : '·';
    rows.push([time, temp, precip, wind, risk]);
  }
  return table(['🕒', '🌡', '☔', '💨', '⚠️'], rows, {
    align: ['left', 'right', 'right', 'right', 'center'],
  });
}

export function buildForecastCard(opts) {
  const {
    dateKey, day, locationName, lang = 'uk', isToday = false,
    staleTs = 0, updatedAt = 0, current = null, currentSnow = false,
    nowcast = null, nowHour = null,
  } = opts;

  const hours = day.hours || [];
  const intervals = buildIntervals(hours);
  const severity = day.maxSeverity || 0;

  const blocks = [];

  // Заголовок: рівень небезпеки + місце.
  blocks.push(h(2, `${SEV_ICON[severity] || '🟢'} ${locationName}`));
  blocks.push(p(`<i>${esc(formatDate(dateKey, lang))}</i>`));

  // Nowcast — головна відповідь на запитання «виходити зараз?».
  if (isToday && nowcast && nowcast.available) {
    const headline = nowcastHeadline(nowcast, lang);
    if (headline) {
      const tone = nowcast.advice === 'storm' || nowcast.advice === 'raining' ? '🔴' : '🟢';
      blocks.push(aside(`<b>${tone} ⏱ ${esc(headline)}</b>`));
    }
  }

  // Поточний стан.
  if (isToday && current) {
    const parts = [];
    if (current.tempC !== null && current.tempC !== undefined) {
      parts.push(`${current.tempC.toFixed(0)}°C`);
      if (current.apparentC !== null && current.apparentC !== undefined) {
        parts.push(`${t(lang, 'card_now_feels')} ${current.apparentC.toFixed(0)}°C`);
      }
    }
    if (current.gustKmh !== null && current.gustKmh !== undefined) {
      parts.push(`${t(lang, 'card_now_gust')} ${Math.round(current.gustKmh)} ${t(lang, 'unit_kmh')}`);
    }
    if (parts.length) {
      const icon = current.kind ? iconOfKind(current.kind) : '🌡';
      blocks.push(p(`<b>${esc(t(lang, 'card_now'))}</b> ${icon} ${parts.join(' · ')}`));
    }
  }
  if (currentSnow && isToday) {
    blocks.push(p(`❄️ <b>${esc(t(lang, 'card_snow_now'))}</b>`));
  }

  // Періоди з опадами.
  blocks.push(h(3, t(lang, 'card_periods')));
  if (intervals.length) {
    const items = intervals.map((iv) => {
      const sev = iv.severity >= 2 ? `${SEV_ICON[iv.severity]} ` : '';
      const amount = iv.maxPrecip > 0 ? ` · ${iv.maxPrecip.toFixed(1)} ${t(lang, 'unit_mm')}` : '';
      const prob = iv.maxProb !== null && iv.maxProb > 0
        ? ` · ${t(lang, 'prob')} ${Math.round(iv.maxProb)}%` : '';
      return `${sev}${iv.icon} <b>${esc(rangeLabel(iv.startHour, iv.endHour))}</b> — ${esc(t(lang, iv.descKey))}${amount}${prob}`;
    });
    blocks.push(ul(items));
  } else {
    blocks.push(p(`<i>${esc(isToday ? t(lang, 'card_none_today') : t(lang, 'card_none'))}</i>`));
  }

  // Погодинна таблиця.
  blocks.push(hourlyTable(day, lang, isToday ? nowHour : null));

  // Порада.
  const advice = adviceFor(intervals, lang);
  if (advice) {
    blocks.push(aside(`<b>💡 ${esc(t(lang, 'card_advice'))}</b> — ${esc(advice)}`));
  }

  // Деталі доби.
  const maxT = day.maxTemp === null || day.maxTemp === undefined ? null : Math.round(day.maxTemp);
  const minT = day.minTemp === null || day.minTemp === undefined ? null : Math.round(day.minTemp);
  const detailParts = [];
  if (maxT !== null || minT !== null) {
    detailParts.push(`🌡 ${minT === null ? '—' : `${minT}°`} … ${maxT === null ? '—' : `${maxT}°`}`);
  }
  if (day.precipSum > 0) {
    detailParts.push(`☔ ${day.precipSum.toFixed(1)} ${t(lang, 'unit_mm')}`);
  }
  detailParts.push(esc(t(lang, 'card_timeline')));
  if (detailParts.length) {
    blocks.push(details(t(lang, 'card_details'), [p(detailParts.join(' · '))]));
  }

  // Дані не оновлені — чесно позначаємо (але не «🔄 Оновлено» на кожній картці).
  if (staleTs) {
    const age = Math.max(1, Math.floor(hoursSince(staleTs)));
    blocks.push(p(`⚠️ ${esc(t(lang, 'card_stale', { when: formatStamp(staleTs, lang), age }))}`));
  }

  blocks.push(footer(`📡 Open-Meteo · 🕒 ${esc(formatStamp(updatedAt, lang))}`));

  const text = renderRich(blocks);
  return {
    model: blocks,
    text,
    hash: textHash(text),
    intervals,
    maxSeverity: severity,
  };
}

export default buildForecastCard;
