// OpenWeatherMap — резервне/звіряльне джерело.
// Основне джерело — Open-Meteo; OWM допомагає з «поточним станом»
// (дощ уже йде, але Open-Meteo ще не оновився).
//
// ВАЖЛИВО: ключ належить КОРИСТУВАЧЕВІ. Ключ власника бота не використовується
// для чужих локацій — кожен користувач додає свій (або не додає зовсім,
// тоді працюємо лише на Open-Meteo).

const API = 'https://api.openweathermap.org/data/2.5/weather';

export function owmToWmo(id) {
  if (id === undefined || id === null) return null;
  if (id >= 200 && id < 300) return 95;              // гроза
  if (id >= 300 && id < 400) return 53;              // моросить
  if (id >= 500 && id < 600) {
    if (id === 500) return 61;
    if (id === 501) return 63;
    if (id === 511) return 67;
    return 65;
  }
  if (id >= 600 && id < 700) {
    if (id === 600) return 71;
    if (id === 601) return 73;
    return 75;
  }
  if (id >= 700 && id < 800) return 45;              // туман
  if (id === 800) return 0;
  if (id === 801) return 1;
  if (id === 802) return 2;
  if (id === 803) return 3;
  return 3;
}

export async function fetchOwmCurrent(lat, lon, key, timeoutMs = 12000) {
  if (!key) return null;
  const url = `${API}?lat=${lat}&lon=${lon}&units=metric&appid=${key}`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const d = await res.json();
    const rain1h = d.rain && typeof d.rain['1h'] === 'number' ? d.rain['1h'] : 0;
    const snow1h = d.snow && typeof d.snow['1h'] === 'number' ? d.snow['1h'] : 0;
    const id = d.weather && d.weather[0] ? d.weather[0].id : null;
    return {
      provider: 'owm',
      observedAt: d.dt ? d.dt * 1000 : Date.now(),
      tempC: d.main ? d.main.temp : null,
      feelsLikeC: d.main ? d.main.feels_like : null,
      humidity: d.main ? d.main.humidity : null,
      precipMm: rain1h + snow1h,
      rainMm: rain1h,
      snowMm: snow1h,
      code: owmToWmo(id),
      description: d.weather && d.weather[0] ? d.weather[0].description : '',
      windKmh: d.wind && d.wind.speed ? d.wind.speed * 3.6 : null,
      gustKmh: d.wind && d.wind.gust ? d.wind.gust * 3.6 : null,
    };
  } catch (err) {
    console.warn(`[owm] запит не вдався: ${err.message}`);
    return null;
  }
}

// Одночасна перевірка для кількох локацій (обмежена кількість запитів).
// key — особистий ключ користувача; без нього OWM не використовується.
export async function loadOwmCurrent(cfg, coords, key) {
  if (!key || !coords.length) return new Map();
  const out = new Map();
  const limit = Math.min(coords.length, 20);
  for (let i = 0; i < limit; i += 1) {
    const coord = coords[i];
    const data = await fetchOwmCurrent(coord.lat, coord.lon, key, cfg.owm.timeoutMs);
    if (data) out.set(coord.key, data);
  }
  return out;
}

// Перевірка ключа користувача: запитуємо OWM і дивимосься, чи він прийнятий.
export async function verifyOwmKey(key, lat, lon, timeoutMs = 12000) {
  if (!key) return { ok: false, reason: 'empty' };
  const data = await fetchOwmCurrent(lat, lon, key, timeoutMs);
  if (!data) return { ok: false, reason: 'rejected' };
  return { ok: true, data };
}

export default loadOwmCurrent;
