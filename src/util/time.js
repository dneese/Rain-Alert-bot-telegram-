// Робота з часом і локальним часом локації.

export function pad2(n) {
  return String(n).padStart(2, '0');
}

// Локальні частини часу для конкретної локації (Open-Meteo віддає
// utc_offset_seconds для timezone=auto).
export function localParts(tsMs, utcOffsetSec) {
  const shifted = new Date(tsMs + (utcOffsetSec || 0) * 1000);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  return {
    year,
    month,
    day,
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    dateKey: `${year}-${pad2(month)}-${pad2(day)}`,
    hhmm: `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`,
  };
}

export function dateKeyFromIso(isoLocal) {
  return String(isoLocal).slice(0, 10);
}

export function hourFromIso(isoLocal) {
  return parseInt(String(isoLocal).slice(11, 13), 10) || 0;
}

// «Сьогодні» для локації.
export function todayKey(tsMs, utcOffsetSec) {
  return localParts(tsMs || Date.now(), utcOffsetSec).dateKey;
}

export function ageHours(ts, now = Date.now()) {
  if (!ts) return null;
  return (now - ts) / 3600000;
}

export function hoursLabel(hour) {
  return `${pad2(hour)}:00`;
}

export function rangeLabel(startHour, endHour) {
  return `${hoursLabel(startHour)} — ${hoursLabel(endHour)}`;
}

// Локалізована дата (напр. «26.11.2026» або «26 ноя 2026 р.»).
export function formatDate(dateKey, lang = 'uk') {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  if (!y || !m || !d) return String(dateKey);
  const dt = new Date(Date.UTC(y, m - 1, d));
  try {
    return new Intl.DateTimeFormat(lang, {
      day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
    }).format(dt);
  } catch {
    return `${pad2(d)}.${pad2(m)}.${y}`;
  }
}

// Локалізований «stamp» часу оновлення.
// tzOffsetSec — зсув часового поясу локації (напр. 7200 для Europe/Kyiv).
// Без нього показуємо UTC — але користувач порівнює з своїм годинником,
// тому для локації завжди передаємо зсув.
export function formatStamp(ts, lang = 'uk', tzOffsetSec = 0) {
  if (!ts) return '';
  const p = localParts(ts, tzOffsetSec);
  const day = formatDate(p.dateKey, lang);
  return `${day}, ${pad2(p.hour)}:${pad2(p.minute)}`;
}

export function hoursSince(ts, now = Date.now()) {
  if (!ts) return Infinity;
  return (now - ts) / 3600000;
}
