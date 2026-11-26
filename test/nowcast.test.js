// Тести nowcast («чи можна виходити зараз?») — ядро цінності бота.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNowcast, leaveVerdict } from '../src/forecast/nowcast.js';

const HOUR = 3600000;

function payloadAt(now, opts = {}) {
  // now — локальний час (ISO-подібний рядок без таймзони)
  const base = new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  const day = `${base.getUTCFullYear()}-${pad(base.getUTCMonth() + 1)}-${pad(base.getUTCDate())}`;
  const hour = base.getUTCHours();
  const minute = base.getUTCMinutes();

  const time = [];
  const precip = [];
  const codes = [];
  for (let i = -4; i < 12; i += 1) {
    const t = new Date(now + i * 15 * 60000);
    time.push(`${day}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`);
    const mm = opts.rainAtMin !== undefined && i * 15 >= opts.rainAtMin
      ? (opts.rainMm === undefined ? 0.4 : opts.rainMm)
      : 0;
    precip.push(mm);
    codes.push(mm > 0 ? 61 : 0);
  }
  return {
    utc_offset_seconds: 0,
    minutely_15: { time, precipitation: precip, weather_code: codes },
    current: {
      time: `${day}T${pad(hour)}:${pad(minute)}`,
      temperature_2m: 10,
      apparent_temperature: 8,
      precipitation: opts.nowRaining ? 0.5 : 0,
      weather_code: opts.nowRaining ? 61 : 0,
      wind_speed_10m: 8,
      wind_gusts_10m: 12,
      is_day: 1,
    },
  };
}

test('сухо зараз, дощ через 30 хв — можна виходити зараз', () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const nc = buildNowcast(payloadAt(now, { rainAtMin: 20 }), { nowMs: now });
  assert.equal(nc.available, true);
  assert.equal(nc.rainingNow, false);
  assert.equal(nc.startsInMin, 30, 'перший мокрий бакет — через 30 хв');
  assert.equal(nc.advice, 'leave_now');
  assert.equal(leaveVerdict(nc), 'go_now');
});

test('дощ через 90 хв — краще зачекати', () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const nc = buildNowcast(payloadAt(now, { rainAtMin: 90 }), { nowMs: now });
  assert.equal(nc.startsInMin, 90);
  assert.equal(nc.advice, 'soon');
  assert.equal(leaveVerdict(nc), 'wait');
});

test('дощ уже йде — потрібна парасолька', () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const nc = buildNowcast(payloadAt(now, { nowRaining: true, rainAtMin: 0 }), { nowMs: now });
  assert.equal(nc.rainingNow, true);
  assert.equal(nc.advice, 'raining');
  assert.equal(leaveVerdict(nc), 'take_umbrella');
});

test('опаду не очікується — можна йти', () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const nc = buildNowcast(payloadAt(now), { nowMs: now });
  assert.equal(nc.advice, 'dry');
  assert.equal(nc.totalMm, 0);
  assert.equal(leaveVerdict(nc), 'go');
});

test('без minutely_15 — graceful degradation', () => {
  const nc = buildNowcast({ utc_offset_seconds: 0 }, { nowMs: Date.now() });
  assert.equal(nc.available, false);
  assert.equal(nc.advice, 'unknown');
});

test('міні-графік має 8 стовпчиків по 15 хв', () => {
  const now = Date.UTC(2026, 10, 26, 10, 0, 0);
  const nc = buildNowcast(payloadAt(now, { rainAtMin: 45, rainMm: 0.8 }), { nowMs: now });
  assert.equal(nc.bars.length, 8);
  assert.ok(nc.bars.some((b) => b.mm > 0), 'є стовпчик з опадами');
  assert.ok(nc.totalMm > 0);
});
