// Попередження «заздалегідь»: дощ/сніг/гроза та інші небезпечні явища.
// Дедуплікація (як в Apps Script):
//   - ключ вікна: soon|<chat>|<loc>|<date>|<startHour>|<kind>
//   - кандидат: спершу бачимо явище, наступного запуску (через ~10 хв)
//     підтверджуємо — так ми не реагуємо на короткочасний шум прогнозу;
//   - lastwin: якщо нове вікно — це зсув попереднього, не нагадуємо двічі.

import { t } from '../i18n/index.js';
import { esc } from '../util/html.js';
import { h, p, ul, renderRich } from '../rich.js';
import { rangeLabel, localParts } from '../util/time.js';
import { dayLabel, kindTitle } from './overview.js';

const KIND_PRIORITY = { storm: 3, snow: 2, rain: 1 };

function inQuietHours(settings, hour) {
  const start = settings.quiet_start;
  const end = settings.quiet_end;
  if (start === null || start === undefined || end === null || end === undefined) return false;
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

// Значення показника для вікна (максимум опадів / поривів / температури).
export function windowMetric(analysis, win) {
  const day = analysis.days.find((d) => d.dateKey === win.dateKey);
  if (!day) return null;
  let maxPrecip = 0;
  let maxProb = null;
  let maxGust = null;
  let maxTemp = null;
  let minTemp = null;
  let minVisibility = null;
  for (let h = win.startHour; h <= win.endHour && h < 24; h += 1) {
    const d = day.hours[h];
    if (!d) continue;
    if (d.precipMm > maxPrecip) maxPrecip = d.precipMm;
    if (d.precipProb !== null && (maxProb === null || d.precipProb > maxProb)) maxProb = d.precipProb;
    if (d.gustKmh !== null && (maxGust === null || d.gustKmh > maxGust)) maxGust = d.gustKmh;
    if (d.apparentC !== null) {
      if (maxTemp === null || d.apparentC > maxTemp) maxTemp = d.apparentC;
      if (minTemp === null || d.apparentC < minTemp) minTemp = d.apparentC;
    }
    if (d.visibility !== null && (minVisibility === null || d.visibility < minVisibility)) minVisibility = d.visibility;
  }
  return { maxPrecip, maxProb, maxGust, maxTemp, minTemp, minVisibility };
}

// Ближнє вікно з опадами/грозою/вітром/жарою/холодом (в межах leadHours).
//
// ВАЖЛИВО: враховуємо і вікна, які вже ТРИВАЮТЬ зараз. Інакше
// користувач не отримує попередження, коли ніч у тиші — а погода вже змінилася.
// Ключ дедуплікації не дає надіслати таке попередження двічі.
//
// Повертає масив всіх кандидатів (відсортованих), а не лише першого,
// щоб користувач дізнався про всі небезпеки в одному запуску.
export function findSoonWindows(analysis, leadHours) {
  const candidates = [];
  for (const win of analysis.windows) {
    if (!['rain', 'snow', 'storm', 'wind', 'heat', 'cold'].includes(win.type)) continue;
    const hoursUntil = win.absStart - analysis.nowAbs;
    const ongoing = hoursUntil <= 0 && win.absEnd >= analysis.nowAbs;
    if (hoursUntil > leadHours) continue;
    if (hoursUntil < 1 && !ongoing) continue;
    candidates.push({ ...win, kind: win.type, hoursUntil, ongoing });
  }
  if (!candidates.length) return [];
  candidates.sort((a, b) => (
    a.absStart - b.absStart
    || (KIND_PRIORITY[b.kind] || 0) - (KIND_PRIORITY[a.kind] || 0)
    || b.severity - a.severity
  ));
  return candidates;
}

// Backward-compatible alias:returns first soon window (for tests and old callers).
export function findSoonWindow(analysis, leadHours) {
  const wins = findSoonWindows(analysis, leadHours);
  return wins.length ? wins[0] : null;
}

// Небезпечні явища (вітер/жара/холод/гроза) на найближчі 24 год.
export function findDangerWindows(analysis, horizonHours = 24) {
  const out = [];
  for (const win of analysis.windows) {
    if (!['wind', 'heat', 'cold', 'storm'].includes(win.type)) continue;
    if (win.severity < 2) continue;
    const hoursUntil = win.absStart - analysis.nowAbs;
    if (hoursUntil > horizonHours) continue;
    // Вікно, яке вже закінчилося, не цікавить.
    if (hoursUntil < 0 && win.absEnd < analysis.nowAbs) continue;
    out.push({ ...win, kind: win.type, hoursUntil, ongoing: hoursUntil <= 0 });
  }
  out.sort((a, b) => (a.absStart - b.absStart) || (b.severity - a.severity));
  return out;
}

function alertTitle(kind, lang, state = 'future') {
  if (state === 'now') {
    const key = `soon_${kind}_now`;
    const fallback = kind === 'storm' ? 'soon_storm_title'
      : (kind === 'snow' ? 'soon_snow_title'
        : (kind === 'wind' ? 'soon_wind_title'
          : (kind === 'heat' ? 'soon_heat_title'
            : (kind === 'cold' ? 'soon_cold_title' : 'soon_rain_title'))));
    return t(lang, key, {}, fallback);
  }
  if (state === 'expected') {
    // Вікно вже почалося, але спостереження опадів не показує:
    // чесніше сказати «очікується», ніж «уже йде».
    return t(lang, 'soon_expected_title', { what: kindTitle(kind, lang) });
  }
  if (kind === 'storm') return t(lang, 'soon_storm_title');
  if (kind === 'snow') return t(lang, 'soon_snow_title');
  if (kind === 'wind') return t(lang, 'soon_wind_title');
  if (kind === 'heat') return t(lang, 'soon_heat_title');
  if (kind === 'cold') return t(lang, 'soon_cold_title');
  return t(lang, 'soon_rain_title');
}

function adviceFor(kind, lang) {
  if (kind === 'storm') return t(lang, 'advice_storm');
  if (kind === 'snow') return t(lang, 'advice_snow');
  if (kind === 'wind') return t(lang, 'advice_wind');
  if (kind === 'heat') return t(lang, 'advice_heat');
  if (kind === 'cold') return t(lang, 'advice_cold');
  return t(lang, 'advice_rain');
}

function severityText(severity, lang) {
  if (severity >= 3) return t(lang, 'severity_3');
  if (severity === 2) return t(lang, 'severity_2');
  return t(lang, 'severity_1');
}

export function buildAlertModel(opts) {
  const {
    kind, win, place, lang, severity, metric, todayKey, ongoing = false, state = 'future',
  } = opts;
  const when = `${dayLabel(win.dateKey, todayKey || win.dateKey, lang)}, ${rangeLabel(win.startHour, Math.min(win.endHour + 1, 24))}`;

  const details = [];
  if (metric) {
    const to = t(lang, 'up_to');
    const isWet = kind === 'rain' || kind === 'snow' || kind === 'storm';
    if (isWet && metric.maxPrecip > 0) {
      const icon = kind === 'snow' ? '❄️' : '☔';
      // Сніг у сліди (0.04 мм) не виглядає як «0.0 мм» — пишемо верхню межу 0.1 мм.
      const amount = metric.maxPrecip >= 0.1
        ? metric.maxPrecip.toFixed(1)
        : (0.1).toFixed(1);
      details.push(`${icon} ${to} ${amount} ${t(lang, 'unit_mm')}`);
    }
    if (kind === 'wind' && metric.maxGust !== null) {
      details.push(`💨 ${to} ${Math.round(metric.maxGust)} ${t(lang, 'unit_kmh')}`);
    }
    if (kind === 'heat' && metric.maxTemp !== null) {
      details.push(`🥵 ${to} +${Math.round(metric.maxTemp)}${t(lang, 'unit_c')}`);
    }
    if (kind === 'cold' && metric.minTemp !== null) {
      details.push(`🥶 ${to} ${Math.round(metric.minTemp)}${t(lang, 'unit_c')}`);
    }
    if (metric.maxProb !== null && metric.maxProb > 0) {
      details.push(`${t(lang, 'prob')} ${Math.round(metric.maxProb)}%`);
    }
  }

  const advice = adviceFor(kind, lang)
    .split(/,\s*/)
    .map((s) => s.trim().replace(/[.。]\s*$/, ''))
    .filter(Boolean)
    // Для слабкого рівня (1) лишаємо перші дві поради: «краще відкласти
    // поїздку» надто категорично для снігу в сліди.
    .slice(0, severity >= 2 ? undefined : 2);

  // Одне повідомлення — одна думка: ЩО → КОЛИ → НАСКІЛЬКИ → ЩО РОБИТИ.
  const blocks = [];
  blocks.push(h(2, alertTitle(kind, lang, state)));
  blocks.push(p(`📍 <b>${esc(place)}</b>`));
  blocks.push(p(`📅 <b>${esc(when)}</b>`));
  // «Триває зараз» — лише коли опади реально видно в спостереженні.
  if (state === 'now') blocks.push(p(`<i>${esc(t(lang, 'soon_now_note'))}</i>`));
  if (details.length) blocks.push(p(details.join(' · ')));
  blocks.push(p(esc(severityText(severity, lang))));
  if (advice.length) blocks.push(ul(advice.map((a) => esc(a))));
  return blocks;
}

// Текстова версія (legacy/fallback і тести).
export function buildAlertText(opts) {
  const model = buildAlertModel(opts);
  const text = renderRich(model);
  return text;
}

// Надсилає попередження з антимиготінням і дедуплікацією.
export async function maybeSendAlert(opts) {
  const {
    tg, store, cfg, chatId, lang, locationId, kind, win, severity,
    metric, place, todayKey, now = Date.now(), ongoing = false, state = 'future',
  } = opts;

  const key = `soon|${chatId}|${locationId}|${win.dateKey}|${win.startHour}|${kind}`;
  const candidateKey = `cand|${locationId}|${win.dateKey}|${win.startHour}|${kind}`;
  const lastWinKey = `lastwin|${chatId}|${locationId}|${win.dateKey}|${kind}`;

  const already = await store.getSentKey(key);
  if (already) {
    await store.deleteCandidate(candidateKey);
    return { sent: false, reason: 'duplicate' };
  }

  // Кандидат: перший раз лише запам'ятовуємо, другий — надсилаємо.
  const candidate = await store.getCandidate(candidateKey);
  if (!candidate) {
    await store.putCandidate(candidateKey, 3 * 60 * 60 * 1000, now);
    return { sent: false, reason: 'candidate' };
  }
  if (now - candidate.created_at < cfg.alerts.candidateDelayMs) {
    return { sent: false, reason: 'candidate_wait' };
  }

  // Не нагадуємо двічі про те саме вікно, якщо прогноз merely зрушив час.
  const lastWin = await store.getSentKey(lastWinKey);
  if (lastWin && lastWin.window_start) {
    const [ls, le] = String(lastWin.window_start).split('-').map(Number);
    if (!Number.isNaN(ls) && !Number.isNaN(le) && win.startHour >= ls && win.startHour <= le) {
      await store.deleteCandidate(candidateKey);
      return { sent: false, reason: 'same_window' };
    }
  }

  const model = buildAlertModel({ kind, win, place, lang, severity, metric, todayKey, ongoing, state });
  try {
    await tg.sendModel(chatId, model, {
      disable_notification: severity < 3,
    });
  } catch (err) {
    console.warn(`[alerts] не вдалося надіслати попередження chat=${chatId}: ${err.description || err.message}`);
    return { sent: false, reason: 'send_failed' };
  }

  await store.putSentKey(key, {
    chat_id: chatId,
    location_id: locationId,
    kind,
    window_start: `${win.startHour}-${win.endHour}`,
    ttlMs: 48 * 60 * 60 * 1000,
  }, now);
  await store.putSentKey(lastWinKey, {
    chat_id: chatId,
    location_id: locationId,
    kind,
    window_start: `${win.startHour}-${win.endHour}`,
    ttlMs: 36 * 60 * 60 * 1000,
  }, now);
  await store.deleteCandidate(candidateKey);

  return { sent: true, key };
}

// Основний прохід по локації: «наближається» + небезпечні явища.
export async function processLocationAlerts(opts) {
  const {
    tg, store, cfg, location, subscribers, analysis, now = Date.now(),
  } = opts;

  const results = [];
  const localHour = localParts(now, analysis.utcOffsetSec).hour;
  const todayKey = analysis.now.dateKey;

  // Чи опади йдуть ПРЯМО зараз (за спостереженням, а не за прогнозом).
  const cur = analysis.current || null;
  const precipNow = Boolean(cur && (
    (cur.precipMm !== null && cur.precipMm !== undefined && cur.precipMm > 0)
    || ['drizzle', 'rain', 'heavy_rain', 'snow', 'heavy_snow', 'sleet', 'thunder', 'hail']
      .includes(cur.kind)
  ));

  for (const sub of subscribers) {
    const settings = sub.settings;
    const lead = settings.lead_hours || cfg.alerts.defaultLeadHours;
    if (inQuietHours(settings, localHour)) {
      results.push({ chatId: sub.chatId, sent: false, reason: 'quiet' });
      continue;
    }

    const soonWindows = findSoonWindows(analysis, lead);
    const soonKinds = new Set(soonWindows.map((w) => w.kind));
    for (const soon of soonWindows) {
      const metric = windowMetric(analysis, soon);
      // Стан вікна: «наближається» / «уже йде» / «очікується».
      const state = !soon.ongoing ? 'future' : (precipNow ? 'now' : 'expected');
      const res = await maybeSendAlert({
        tg, store, cfg,
        chatId: sub.chatId,
        lang: sub.lang,
        locationId: location.id,
        kind: soon.kind,
        win: soon,
        severity: soon.severity,
        metric,
        place: location.name || `${location.lat.toFixed(2)}, ${location.lon.toFixed(2)}`,
        todayKey,
        now,
        ongoing: Boolean(soon.ongoing),
        state,
      });
      results.push({ chatId: sub.chatId, kind: soon.kind, ...res });
    }

    for (const danger of findDangerWindows(analysis, 24)) {
      // Гроза/вітер/жара/холод вже покривається «наближається»-вікном — не дублюємо.
      if (soonKinds.has(danger.kind)) continue;
      const metric = windowMetric(analysis, danger);
      const res = await maybeSendAlert({
        tg, store, cfg,
        chatId: sub.chatId,
        lang: sub.lang,
        locationId: location.id,
        kind: danger.kind,
        win: danger,
        severity: danger.severity,
        metric,
        place: location.name || `${location.lat.toFixed(2)}, ${location.lon.toFixed(2)}`,
        todayKey,
        now,
        ongoing: Boolean(danger.ongoing),
        state: danger.ongoing ? (precipNow ? 'now' : 'expected') : 'future',
      });
      results.push({ chatId: sub.chatId, kind: danger.kind, ...res });
    }
  }

  return results;
}

export { inQuietHours, esc };
