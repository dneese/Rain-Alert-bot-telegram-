// OpenWeatherMap — ПЕРСОНАЛЬНЕ джерело користувача.
//
// Якщо користувач ввів свій ключ OpenWeatherMap, ми працюємо ЛИШЕ з ним:
// Open-Meteo для нього взагалі не запитується.
//   - /data/2.5/weather  — фактичний поточний стан (спостереження);
//   - /data/2.5/forecast — прогноз на 5 днів із кроком 3 години.
//
// ВАЖЛИВО: ключ належить КОРИСТУВАЧЕВІ. Ключ власника бота не використовується
// для чужих локацій — кожен користувач додає свій (або не додає зовсім,
// тоді працюємо лише на Open-Meteo).
//
// Free-тариф OWM не має One Call 3.0 (minutely), тому прогноз розгортаємо
// з 3-годинного кроку в погодинний — достатньо для порогів небезпеки.

const API = 'https://api.openweathermap.org/data/2.5/weather';
const FORECAST_API = 'https://api.openweathermap.org/data/2.5/forecast';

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

// ---------- Прогноз OWM → формат Open-Meteo ----------

// Локальний час OWM: "2026-11-27 06:00:00" → "2026-11-27T06:00"
function owmLocalIso(dtTxt) {
  const s = String(dtTxt || '');
  if (s.length < 16) return null;
  return `${s.slice(0, 10)}T${s.slice(11, 16)}`;
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Перетворює 3-годинний прогноз OWM у погодинний payload у форматі
 * Open-Meteo, щоб analyzeForecast/buildNowcast працювали без змін.
 */
export function owmForecastToPayload(list, current, tzOffsetSec = 0, tzName = 'UTC') {
  const hourly = {
    time: [],
    temperature_2m: [],
    apparent_temperature: [],
    precipitation: [],
    precipitation_probability: [],
    weather_code: [],
    wind_speed_10m: [],
    wind_gusts_10m: [],
    visibility: [],
  };

  for (const item of list || []) {
    const start = owmLocalIso(item.dt_txt);
    if (!start) continue;
    const id = item.weather && item.weather[0] ? item.weather[0].id : null;
    const code = owmToWmo(id);
    const rain3h = num(item.rain && item.rain['3h']) || 0;
    const snow3h = num(item.snow && item.snow['3h']) || 0;
    const precip3h = rain3h + snow3h;
    const perHour = Math.round((precip3h / 3) * 1000) / 1000;
    const pop = num(item.pop) !== null ? Math.round(item.pop * 100) : null;
    const wind = num(item.wind && item.wind.speed);
    const gust = num(item.wind && item.wind.gust);
    const vis = num(item.visibility);
    const temp = num(item.main && item.main.temp);
    const feels = num(item.main && item.main.feels_like);

    // Кожна точка OWM описує 3 години, починаючи з її початку.
    const base = new Date(`${start}Z`);
    for (let h = 0; h < 3; h += 1) {
      const d = new Date(base.getTime() + h * 3600000);
      const iso = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
        + `-${String(d.getUTCDate()).padStart(2, '0')}T${String(d.getUTCHours()).padStart(2, '0')}:00`;
      hourly.time.push(iso);
      hourly.temperature_2m.push(temp);
      hourly.apparent_temperature.push(feels);
      hourly.precipitation.push(perHour);
      hourly.precipitation_probability.push(pop);
      hourly.weather_code.push(code);
      hourly.wind_speed_10m.push(wind === null ? null : Math.round(wind * 3.6 * 10) / 10);
      hourly.wind_gusts_10m.push(gust === null ? null : Math.round(gust * 3.6 * 10) / 10);
      hourly.visibility.push(vis);
    }
  }

  const payload = {
    source: 'owm',
    utc_offset_seconds: tzOffsetSec,
    timezone: tzName,
    hourly,
    daily: { time: [] },
    // minutely_15 у free-тарифі OWM немає — nowcast працює по погодинних даних.
    minutely_15: { time: [], precipitation: [], weather_code: [] },
  };

  if (current) {
    const cur = owmLocalIso(current.localTime) || null;
    payload.current = {
      time: cur,
      temperature_2m: current.tempC,
      apparent_temperature: current.feelsLikeC,
      precipitation: current.precipMm,
      weather_code: current.code,
      wind_speed_10m: current.windKmh,
      wind_gusts_10m: current.gustKmh,
      is_day: current.isDay ? 1 : 0,
    };
  }
  return payload;
}

// Завантаження повного прогнозу OWM (поточний стан + прогноз) у форматі
// Open-Meteo. Повертає null, якщо ключ недійсний або API недоступний.
export async function loadOwmPayload(cfg, coord, key) {
  if (!key) return null;
  const timeoutMs = cfg.owm.timeoutMs;
  let forecast = null;
  let current = null;
  try {
    const res = await fetch(`${FORECAST_API}?lat=${coord.lat}&lon=${coord.lon}&units=metric&appid=${key}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) forecast = await res.json();
  } catch (err) {
    console.warn(`[owm] прогноз не вдалося: ${err.message}`);
  }
  try {
    const res = await fetch(`${API}?lat=${coord.lat}&lon=${coord.lon}&units=metric&appid=${key}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const d = await res.json();
      const id = d.weather && d.weather[0] ? d.weather[0].id : null;
      const rain1h = num(d.rain && d.rain['1h']) || 0;
      const snow1h = num(d.snow && d.snow['1h']) || 0;
      const icon = d.weather && d.weather[0] ? d.weather[0].icon : '';
      const tz = d.timezone || 0;
      const localTime = new Date((d.dt || Math.floor(Date.now() / 1000)) * 1000 + tz * 1000)
        .toISOString().slice(0, 16);
      current = {
        provider: 'owm',
        observedAt: d.dt ? d.dt * 1000 : Date.now(),
        localTime,
        tempC: num(d.main && d.main.temp),
        feelsLikeC: num(d.main && d.main.feels_like),
        humidity: num(d.main && d.main.humidity),
        precipMm: rain1h + snow1h,
        rainMm: rain1h,
        snowMm: snow1h,
        code: owmToWmo(id),
        description: d.weather && d.weather[0] ? d.weather[0].description : '',
        windKmh: num(d.wind && d.wind.speed) === null ? null : Math.round(d.wind.speed * 3.6 * 10) / 10,
        gustKmh: num(d.wind && d.wind.gust) === null ? null : Math.round(d.wind.gust * 3.6 * 10) / 10,
        isDay: !icon || icon.endsWith('d'),
      };
    }
  } catch (err) {
    console.warn(`[owm] поточний стан не вдалося: ${err.message}`);
  }

  if (!forecast || !forecast.list || !forecast.list.length) {
    return current ? owmForecastToPayload([], current, 0, 'UTC') : null;
  }
  const tz = num(forecast.city && forecast.city.timezone) || 0;
  // OWM 2.5 не віддає IANA-назву поясу — лише зсув у секундах.
  const tzName = 'local';
  return owmForecastToPayload(forecast.list, current, tz, tzName);
}

// Перевірка ключа користувача: запитуємо OWM і дивимосься, чи він прийнятий.
export async function verifyOwmKey(key, lat, lon, timeoutMs = 12000) {
  if (!key) return { ok: false, reason: 'empty' };
  try {
    const res = await fetch(`${API}?lat=${lat}&lon=${lon}&units=metric&appid=${key}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { ok: false, reason: 'rejected' };
    const d = await res.json();
    return {
      ok: true,
      data: {
        tempC: num(d.main && d.main.temp),
        description: d.weather && d.weather[0] ? d.weather[0].description : '',
        code: owmToWmo(d.weather && d.weather[0] ? d.weather[0].id : null),
      },
    };
  } catch (err) {
    console.warn(`[owm] перевірка ключа не вдалася: ${err.message}`);
    return { ok: false, reason: 'error' };
  }
}

export default loadOwmPayload;
