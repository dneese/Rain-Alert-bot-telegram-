// Тести: сніг vs дощ, вітер без «фальшивих» поривів, стиль кнопок.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNowcast } from '../src/forecast/nowcast.js';
import { buildNowcastScreen, precipWord } from '../src/ui/screens.js';
import { mainMenu, overviewMenu, settingsMenu, notifMenu, owmMenu } from '../src/menu.js';

const HOUR = 3600000;

// Погодинний payload у стилі OWM (крок 60 хв, без minutely_15).
function hourlyPayload(now, opts = {}) {
  const pad = (n) => String(n).padStart(2, '0');
  const base = new Date(now);
  const day = `${base.getUTCFullYear()}-${pad(base.getUTCMonth() + 1)}-${pad(base.getUTCDate())}`;
  const time = [];
  const temp = [];
  const precip = [];
  const codes = [];
  for (let i = -2; i < 6; i += 1) {
    const t = new Date(now + i * HOUR);
    time.push(`${day}T${pad(t.getUTCHours())}:00`);
    temp.push(opts.tempC === undefined ? 5 : opts.tempC);
    const mm = opts.rainAtHour !== undefined && i >= opts.rainAtHour ? (opts.rainMm || 0.4) : 0;
    precip.push(mm);
    codes.push(mm > 0 ? (opts.code || 61) : (opts.clearCode === undefined ? 3 : opts.clearCode));
  }
  return {
    source: 'owm',
    utc_offset_seconds: 0,
    hourly: {
      time,
      temperature_2m: temp,
      apparent_temperature: temp.map((v) => v - 3),
      precipitation: precip,
      precipitation_probability: precip.map(() => 60),
      weather_code: codes,
      wind_speed_10m: time.map(() => (opts.windKmh === undefined ? 8 : opts.windKmh)),
      wind_gusts_10m: time.map(() => (opts.gustKmh === undefined ? 12 : opts.gustKmh)),
      visibility: time.map(() => 8000),
    },
    minutely_15: { time: [], precipitation: [], weather_code: [] },
    current: {
      time: `${day}T${pad(base.getUTCHours())}:${pad(base.getUTCMinutes())}`,
      temperature_2m: opts.tempC === undefined ? 5 : opts.tempC,
      apparent_temperature: (opts.tempC === undefined ? 5 : opts.tempC) - 3,
      precipitation: opts.nowRaining ? 0.4 : 0,
      weather_code: opts.nowRaining ? (opts.code || 61) : (opts.clearCode === undefined ? 3 : opts.clearCode),
      wind_speed_10m: opts.windKmh === undefined ? 8 : opts.windKmh,
      wind_gusts_10m: opts.gustKmh === undefined ? 12 : opts.gustKmh,
      is_day: 1,
    },
  };
}

test('код погоди «сніг» → це сніг, а не дощ', () => {
  const now = Date.UTC(2026, 10, 27, 10, 0, 0);
  const nc = buildNowcast(hourlyPayload(now, { tempC: -2, rainAtHour: 0, code: 71 }), { nowMs: now });
  assert.equal(nc.precipKind, 'snow');
  assert.equal(precipWord(nc, 'uk'), 'сніг');
});

test('дощ у прогнозі при −2 °C → це сніг', () => {
  const now = Date.UTC(2026, 10, 27, 10, 0, 0);
  const nc = buildNowcast(hourlyPayload(now, { tempC: -2, rainAtHour: 0, code: 61 }), { nowMs: now });
  assert.equal(nc.precipKind, 'snow', 'при мінусовій температурі «дощ» — це сніг');
  assert.equal(precipWord(nc, 'uk'), 'сніг');
});

test('при +5 °C код дощу лишається дощем', () => {
  const now = Date.UTC(2026, 10, 27, 10, 0, 0);
  const nc = buildNowcast(hourlyPayload(now, { tempC: 5, rainAtHour: 0, code: 61 }), { nowMs: now });
  assert.equal(nc.precipKind, 'rain');
  assert.equal(precipWord(nc, 'uk'), 'дощ');
});

test('пориви 34 км/год не показуються як «пориви»', () => {
  const now = Date.UTC(2026, 10, 27, 10, 0, 0);
  const nc = buildNowcast(hourlyPayload(now, { windKmh: 17, gustKmh: 34 }), { nowMs: now });
  const blocks = buildNowcastScreen({
    lang: 'uk',
    place: 'Львів',
    nowcast: nc,
    current: { tempC: -2, apparentC: -7, windKmh: 17, gustKmh: 34 },
    currentSource: 'OpenWeatherMap',
    source: 'owm',
    updatedAt: now,
    tzOffsetSec: 0,
  });
  const html = blocks.map((b) => b.html || b.text || '').join(' | ');
  assert.ok(html.includes('вітер 17'), 'показуємо швидкість вітру');
  assert.ok(!html.includes('пориви'), 'пориви нижче 50 км/год не показуємо');
});

test('сильні пориви (60 км/год) показуємо', () => {
  const now = Date.UTC(2026, 10, 27, 10, 0, 0);
  const nc = buildNowcast(hourlyPayload(now, { windKmh: 35, gustKmh: 60 }), { nowMs: now });
  const blocks = buildNowcastScreen({
    lang: 'uk',
    place: 'Львів',
    nowcast: nc,
    current: { tempC: -2, apparentC: -7, windKmh: 35, gustKmh: 60 },
    currentSource: 'OpenWeatherMap',
    source: 'owm',
    updatedAt: now,
    tzOffsetSec: 0,
  });
  const html = blocks.map((b) => b.html || b.text || '').join(' | ');
  assert.ok(html.includes('пориви 60'), 'небезпечні пориви показуємо');
});

test('час оновлення — локальний час локації, а не UTC', () => {
  const now = Date.UTC(2026, 10, 27, 8, 0, 0);
  const blocks = buildNowcastScreen({
    lang: 'uk',
    place: 'Львів',
    nowcast: buildNowcast(hourlyPayload(now, { tempC: -2 }), { nowMs: now }),
    current: null,
    updatedAt: now,
    tzOffsetSec: 7200,
  });
  const html = blocks.map((b) => b.html || b.text || '').join(' | ');
  assert.ok(html.includes('10:00'), 'показуємо 10:00 (UTC+2), а не 08:00');
  assert.ok(!html.includes('08:00'), 'UTC-час не показуємо');
});

test('усі кнопки мають валідний style (primary/success/danger)', () => {
  const valid = new Set(['primary', 'success', 'danger']);
  const menus = [
    mainMenu('uk'), overviewMenu('uk'),
    settingsMenu('uk', { paused: false, owm_key: '' }),
    notifMenu('uk', { notify_rain: 1, notify_snow: 1, notify_storm: 1, notify_wind: 1, notify_heat: 1, notify_cold: 1 }),
    owmMenu('uk', true),
  ];
  for (const menu of menus) {
    for (const row of menu.inline_keyboard) {
      for (const b of row) {
        if (b.style === undefined) continue;
        assert.ok(valid.has(b.style), `некоректний style: ${b.style}`);
      }
    }
  }
});
