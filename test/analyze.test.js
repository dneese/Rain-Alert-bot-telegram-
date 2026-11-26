// Тести аналізу прогнозу: класифікація WMO, рівні небезпеки, 15-хвилинні опади.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeForecast, kindOfCode, sumMinutely15, iconOfKind,
} from '../src/forecast/analyze.js';
import { makeConfig } from './helpers.js';

const cfg = makeConfig();

function payloadWithHourly(date, hours) {
  return {
    utc_offset_seconds: 7200,
    timezone: 'Europe/Kyiv',
    hourly: {
      time: hours.map((h) => `${date}T${String(h.hour).padStart(2, '0')}:00`),
      temperature_2m: hours.map((h) => (h.temp === undefined ? 5 : h.temp)),
      apparent_temperature: hours.map((h) => (h.apparent === undefined ? 3 : h.apparent)),
      precipitation: hours.map((h) => (h.precip === undefined ? 0 : h.precip)),
      precipitation_probability: hours.map((h) => (h.prob === undefined ? null : h.prob)),
      weather_code: hours.map((h) => (h.code === undefined ? 0 : h.code)),
      wind_speed_10m: hours.map((h) => (h.wind === undefined ? 8 : h.wind)),
      wind_gusts_10m: hours.map((h) => (h.gust === undefined ? 12 : h.gust)),
      visibility: hours.map((h) => (h.visibility === undefined ? 10000 : h.visibility)),
    },
    minutely_15: { time: [], precipitation: [], weather_code: [] },
    daily: { time: [date] },
    current: null,
  };
}

test('класифікація кодів WMO', () => {
  assert.equal(kindOfCode(0), 'clear');
  assert.equal(kindOfCode(3), 'overcast');
  assert.equal(kindOfCode(45), 'fog');
  assert.equal(kindOfCode(61), 'rain');
  assert.equal(kindOfCode(65), 'heavy_rain');
  assert.equal(kindOfCode(71), 'snow');
  assert.equal(kindOfCode(75), 'heavy_snow');
  assert.equal(kindOfCode(95), 'thunder');
  assert.equal(kindOfCode(99), 'hail');
  assert.equal(iconOfKind('snow'), '❄️');
});

test('опади 15 хв підсумовуються лише для своєї дати й години', () => {
  const minutely = {
    time: [
      '2026-11-26T13:00', '2026-11-26T13:15', '2026-11-26T13:30', '2026-11-26T13:45',
      '2026-11-25T13:00', '2026-11-25T13:15',
    ],
    precipitation: [0.1, 0.2, 0.3, 0.4, 9.9, 9.9],
    weather_code: [61, 61, 61, 61, 65, 65],
  };
  const res = sumMinutely15(minutely, '2026-11-26', 13);
  assert.equal(res.precipMm, 1);
  // Попередня доба не потрапляє в поточну годину (виправлений баг).
  const other = sumMinutely15(minutely, '2026-11-25', 13);
  assert.equal(other.precipMm, 19.8);
  const none = sumMinutely15(minutely, '2026-11-26', 14);
  assert.equal(none.precipMm, 0);
});

test('рівні небезпеки для опадів, вітру, спеки та холоду', () => {
  const payload = payloadWithHourly('2026-11-26', [
    { hour: 10, code: 61, precip: 1 },
    { hour: 11, code: 65, precip: 8 },
    { hour: 12, code: 65, precip: 16 },
    { hour: 13, code: 0, gust: 80 },
    { hour: 14, code: 0, gust: 95 },
    { hour: 15, code: 0, apparent: 36 },
    { hour: 16, code: 0, apparent: 40 },
    { hour: 17, code: 0, apparent: -21 },
    { hour: 18, code: 0, apparent: -27 },
  ]);
  const analysis = analyzeForecast(payload, { cfg, nowMs: Date.parse('2026-11-26T09:00:00Z') });
  const day = analysis.days[0];
  assert.equal(day.hours[10].severity, 1);
  assert.equal(day.hours[11].severity, 2);
  assert.equal(day.hours[12].severity, 3);
  assert.equal(day.hours[13].severityType, 'wind');
  assert.equal(day.hours[13].severity, 2);
  assert.equal(day.hours[14].severity, 3);
  assert.equal(day.hours[15].severityType, 'heat');
  assert.equal(day.hours[16].severity, 3);
  assert.equal(day.hours[17].severityType, 'cold');
  assert.equal(day.hours[18].severity, 3);
});

test('сніг і гроза мають власні типи небезпеки', () => {
  const payload = payloadWithHourly('2026-11-26', [
    { hour: 10, code: 71, precip: 1 },
    { hour: 11, code: 95, precip: 5 },
  ]);
  const analysis = analyzeForecast(payload, { cfg, nowMs: Date.parse('2026-11-26T09:00:00Z') });
  const day = analysis.days[0];
  assert.equal(day.hours[10].isSnow, true);
  assert.equal(day.hours[10].severityType, 'snow');
  assert.equal(day.hours[11].isThunder, true);
  assert.equal(day.hours[11].severityType, 'storm');
});

test('вікна небезпеки не розриваються сусідніми годинами', () => {
  const payload = payloadWithHourly('2026-11-26', [
    { hour: 10, code: 0, gust: 80 },
    { hour: 11, code: 0, gust: 82 },
    { hour: 12, code: 0, gust: 20 },
  ]);
  const analysis = analyzeForecast(payload, { cfg, nowMs: Date.parse('2026-11-26T09:00:00Z') });
  const windWindows = analysis.windows.filter((w) => w.type === 'wind');
  assert.equal(windWindows.length, 1);
  assert.equal(windWindows[0].startHour, 10);
  assert.equal(windWindows[0].endHour, 11);
});
