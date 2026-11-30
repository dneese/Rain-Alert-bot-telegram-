// Огляд небезпечних явищ — ОДНЕ повідомлення на чат.
//
// Бот — попереджувальний: показуємо лише небезпечне (дощ, сніг, гроза,
// вітер, жара, холод, туман) на найближчі 48 годин. Жодного «прогнозу
// на тиждень», жодних карток на кожен день.

import { t } from '../i18n/index.js';
import { esc } from '../util/html.js';
import { h, p, table, hr, footer } from '../rich.js';
import { formatStamp, rangeLabel } from '../util/time.js';
import { SEV_ICON } from '../ui/screens.js';

export const HORIZON_HOURS = 48;

const KIND_TITLE = {
  rain: 'desc_rain',
  drizzle: 'desc_drizzle',
  heavy_rain: 'desc_heavy_rain',
  snow: 'desc_snow',
  heavy_snow: 'desc_heavy_snow',
  sleet: 'desc_sleet',
  storm: 'desc_thunder',
  hail: 'desc_hail',
  wind: 'danger_wind',
  heat: 'danger_heat',
  cold: 'danger_cold',
  fog: 'danger_fog',
};

// Коротка назва дня: сьогодні / завтра / післязавтра.
export function dayLabel(dateKey, todayKey, lang) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  const dd = String(d).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  const dateStr = `${dd}.${mm}`;
  if (dateKey === todayKey) return `${t(lang, 'day_today')} (${dateStr})`;
  if (dateKey === addDays(todayKey, 1)) return `${t(lang, 'day_tomorrow')} (${dateStr})`;
  if (dateKey === addDays(todayKey, 2)) return `${t(lang, 'day_after')} (${dateStr})`;
  return dateStr;
}

export function addDays(dateKey, n) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

export function kindTitle(kind, lang) {
  const key = KIND_TITLE[kind] || 'desc_rain';
  return t(lang, key);
}

export function severityShort(severity, lang) {
  if (severity >= 3) return t(lang, 'sev_3_short');
  if (severity === 2) return t(lang, 'sev_2_short');
  return t(lang, 'sev_1_short');
}

// Опис показників явища — тільки те, що має значення для рішення.
export function metricLine(metric, kind, lang) {
  if (!metric) return '';
  const bits = [];
  const to = t(lang, 'up_to');
  const isWet = kind === 'rain' || kind === 'snow' || kind === 'storm' || kind === 'hail'
    || kind === 'sleet' || kind === 'drizzle' || kind === 'heavy_rain' || kind === 'heavy_snow';
  if (isWet && metric.maxPrecip > 0) {
    const icon = (kind === 'snow' || kind === 'heavy_snow' || kind === 'sleet') ? '❄️' : '☔';
    bits.push(`${icon} ${to} ${metric.maxPrecip.toFixed(1)} ${t(lang, 'unit_mm')}`);
  }
  if (kind === 'wind' && metric.maxGust !== null && metric.maxGust !== undefined) {
    bits.push(`💨 ${to} ${Math.round(metric.maxGust)} ${t(lang, 'unit_kmh')}`);
  }
  if (kind === 'heat' && metric.maxTemp !== null && metric.maxTemp !== undefined) {
    bits.push(`🥵 ${to} +${Math.round(metric.maxTemp)}${t(lang, 'unit_c')}`);
  }
  if (kind === 'cold' && metric.minTemp !== null && metric.minTemp !== undefined) {
    bits.push(`🥶 ${to} ${Math.round(metric.minTemp)}${t(lang, 'unit_c')}`);
  }
  if (kind === 'fog' && metric.minVisibility !== null && metric.minVisibility !== undefined) {
    bits.push(`🌫 ${to} ${metric.minVisibility} ${t(lang, 'unit_m')}`);
  }
  if (metric.maxProb !== null && metric.maxProb !== undefined && metric.maxProb > 0) {
    bits.push(`${t(lang, 'prob')} ${Math.round(metric.maxProb)}%`);
  }
  return bits.join(' · ');
}

// Побудова одного повідомлення-огляду для чату.
// places: [{ name, events: [...] }] — по одному блоку на локацію.
export function buildOverviewModel(opts) {
  const {
    lang, places = [], todayKey, updatedAt = 0, stale = false, source = 'om',
    tzOffsetSec = 0,
  } = opts;

  const blocks = [];
  blocks.push(h(2, t(lang, 'alerts_title')));

  const withEvents = places.filter((pl) => pl.events && pl.events.length);
  if (!withEvents.length) {
    blocks.push(p(`<b>${esc(t(lang, 'alerts_none'))}</b>`));
    blocks.push(footer(`📡 ${esc(t(lang, 'sources_line', { source: source === 'owm' ? t(lang, 'source_owm') : t(lang, 'source_om') }))} · 🕒 ${esc(formatStamp(updatedAt, lang, tzOffsetSec))}`));
    return blocks;
  }

  for (const place of withEvents) {
    const temp = place.temp ? ` · 🌡 ${esc(place.temp)}` : '';
    blocks.push(p(`📍 <b>${esc(place.name)}</b>${temp}`));

    // Компактна таблиця 4 стовпця (без окремого стовпця Деталі — щоб не скролювалось вбіч на мобільному).
    const rows = place.events.map((ev) => {
      const datePart = dayLabel(ev.dateKey, todayKey, lang);
      const timePart = rangeLabel(ev.startHour, Math.min(ev.endHour + 1, 24));
      const icon = SEV_ICON[ev.severity] || '🟡';
      const level = severityShort(ev.severity, lang);
      const kind = kindTitle(ev.kind || ev.type, lang);
      const mline = metricLine(ev.metric, ev.kind || ev.type, lang);
      return [
        `${icon} ${esc(datePart)}`,
        esc(timePart),
        `${esc(kind)} · ${esc(level)}${mline ? ` · ${mline}` : ''}`,
      ];
    });
    blocks.push(table(
      ['📅 Дата', '⏰ Час', '☁️ Явище · Рівень · Деталі'],
      rows,
      { caption: '', striped: true, compact: true, bordered: true },
    ));
    blocks.push(hr()); // роздільник між місцями
  }

  if (stale) {
    blocks.push(p(`⚠️ ${esc(t(lang, 'card_stale', { when: formatStamp(updatedAt, lang, tzOffsetSec), age: 0 }))}`));
  }

  blocks.push(footer(`📡 ${esc(t(lang, 'sources_line', { source: source === 'owm' ? t(lang, 'source_owm') : t(lang, 'source_om') }))} · 🕒 ${esc(formatStamp(updatedAt, lang, tzOffsetSec))}`));
  return blocks;
}

// Збір небезпечних явищ на найближчі 48 год (без дублювання).
export function collectDangerEvents(analysis, windowMetric, horizonHours = HORIZON_HOURS) {
  const out = [];
  for (const win of analysis.windows) {
    const type = win.type;
    if (!['rain', 'snow', 'storm', 'wind', 'heat', 'cold', 'fog'].includes(type)) continue;
    const minSeverity = ['rain', 'snow', 'sleet', 'drizzle'].includes(type) ? 1 : 2;
    if (win.severity < minSeverity) continue;
    const hoursUntil = win.absStart - analysis.nowAbs;
    if (hoursUntil < -1 || hoursUntil > horizonHours) continue;
    out.push({
      ...win,
      kind: type,
      metric: windowMetric ? windowMetric(analysis, win) : null,
    });
  }
  out.sort((a, b) => (a.absStart - b.absStart) || (b.severity - a.severity));
  // Однаковий тип на сусідні години не дублюємо — беремо найсерйозніше.
  const merged = [];
  for (const ev of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.kind === ev.kind && prev.dateKey === ev.dateKey
      && ev.startHour <= prev.endHour + 1) {
      prev.endHour = Math.max(prev.endHour, ev.endHour);
      if (ev.severity > prev.severity) prev.severity = ev.severity;
      if (ev.metric && prev.metric) {
        if (ev.metric.maxPrecip > prev.metric.maxPrecip) prev.metric.maxPrecip = ev.metric.maxPrecip;
        if (ev.metric.maxProb !== null && (prev.metric.maxProb === null
          || ev.metric.maxProb > prev.metric.maxProb)) prev.metric.maxProb = ev.metric.maxProb;
        if (ev.metric.maxGust !== null && (prev.metric.maxGust === null
          || ev.metric.maxGust > prev.metric.maxGust)) prev.metric.maxGust = ev.metric.maxGust;
        if (ev.metric.maxTemp !== null && (prev.metric.maxTemp === null
          || ev.metric.maxTemp > prev.metric.maxTemp)) prev.metric.maxTemp = ev.metric.maxTemp;
        if (ev.metric.minTemp !== null && (prev.metric.minTemp === null
          || ev.metric.minTemp < prev.metric.minTemp)) prev.metric.minTemp = ev.metric.minTemp;
        if (ev.metric.minVisibility !== null && (prev.metric.minVisibility === null
          || ev.metric.minVisibility < prev.metric.minVisibility)) prev.metric.minVisibility = ev.metric.minVisibility;
      }
      continue;
    }
    merged.push({ ...ev });
  }
  return merged.slice(0, 6);
}

export default buildOverviewModel;
