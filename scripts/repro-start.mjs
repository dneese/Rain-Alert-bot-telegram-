// Репродукція /start з кешованим прогнозом (як у проді).
import { handleUpdate } from '../src/app.js';
import { FakeStore, FakeTelegram, makeConfig } from '../test/helpers.js';
import { cacheKeyFor, clusterCenter } from '../src/forecast/openmeteo.js';

const cfg = makeConfig();
const loc = { id: 1, chat_id: 100, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 };
const store = new FakeStore({
  users: [{ chat_id: 100, lang: 'uk', enabled: 1 }],
  locations: [loc],
  settings: [[100, {
    chat_id: 100, interval_min: 15, lead_hours: 3, quiet_start: null, quiet_end: null,
    notify_rain: 1, notify_snow: 1, notify_storm: 1, notify_wind: 1,
    notify_heat: 1, notify_cold: 1,
  }]],
});

const center = clusterCenter(loc.lat, loc.lon, cfg.forecast.clusterGrid);
const hours = [];
for (let d = 0; d < 3; d += 1) {
  for (let h = 0; h < 24; h += 1) {
    hours.push({
      time: `2026-11-${String(27 + d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00`,
      temperature_2m: 2, apparent_temperature: -3, precipitation: h === 14 ? 3 : 0,
      precipitation_probability: h === 14 ? 90 : 0, weather_code: h === 14 ? 63 : 0,
      wind_speed_10m: 20, wind_gusts_10m: 45, visibility: 10000,
    });
  }
}
store.cache.set(cacheKeyFor(center.lat, center.lon), {
  payload: {
    utc_offset_seconds: 7200,
    timezone: 'Europe/Kyiv',
    hourly: {
      time: hours.map((h) => h.time),
      temperature_2m: hours.map((h) => h.temperature_2m),
      apparent_temperature: hours.map((h) => h.apparent_temperature),
      precipitation: hours.map((h) => h.precipitation),
      precipitation_probability: hours.map((h) => h.precipitation_probability),
      weather_code: hours.map((h) => h.weather_code),
      wind_speed_10m: hours.map((h) => h.wind_speed_10m),
      wind_gusts_10m: hours.map((h) => h.wind_gusts_10m),
      visibility: hours.map((h) => h.visibility),
    },
    minutely_15: { time: [], precipitation: [], weather_code: [] },
    daily: { time: ['2026-11-27', '2026-11-28', '2026-11-29'] },
    current: {
      time: '2026-11-27T07:00', temperature_2m: 1, apparent_temperature: -4,
      precipitation: 0, weather_code: 0, wind_speed_10m: 18, wind_gusts_10m: 40, is_day: 1,
    },
  },
  fetchedAt: Date.now(),
});

const tg = new FakeTelegram();
const env = { cfg, store, tg };

try {
  const res = await handleUpdate(env, {
    message: {
      message_id: 1, chat: { id: 100 }, from: { id: 100, language_code: 'uk' }, text: '/start',
    },
  });
  console.log('OK:', JSON.stringify(res));
  console.log('sent:', tg.sent.length);
  console.log(tg.sent[0] && tg.sent[0].text);
} catch (err) {
  console.error('ПОМИЛКА:', err && err.stack ? err.stack : err);
}
