// Тести відповідності rich-HTML дозволеним тегам Telegram Bot API
// (Rich messages: https://core.telegram.org/bots/api/rich-messages).
//
// Якщо з'явиться невідомий тег — Telegram відхилить повідомлення з 400,
// і бот відкотиться на звичайний HTML. Тест захищає від цього.

import test from 'node:test';
import assert from 'node:assert/strict';
import { renderRich } from '../src/rich.js';
import { buildAlertModel } from '../src/alerts/soon.js';
import { buildOverviewModel } from '../src/alerts/overview.js';
import {
  buildDashboard, buildSettingsScreen, buildLocationsScreen, buildOwmScreen,
  buildNowcastScreen, buildAboutScreen, buildHelpScreen,
} from '../src/ui/screens.js';

// Дозволені rich HTML-теги (див. Rich HTML style у документації Telegram).
const ALLOWED_TAGS = new Set([
  'a', 'b', 'strong', 'i', 'em', 'u', 'ins', 's', 'strike', 'del', 'code', 'mark',
  'sub', 'sup', 'tg-spoiler', 'tg-reference', 'tg-emoji', 'tg-time', 'tg-math',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'pre', 'footer', 'hr', 'ul', 'ol', 'li',
  'blockquote', 'aside', 'img', 'video', 'audio', 'figure', 'figcaption', 'cite',
  'table', 'caption', 'tr', 'th', 'td', 'details', 'summary',
  'tg-document', 'tg-map', 'tg-collage', 'tg-slideshow', 'tg-button-row',
  'tg-button', 'tg-math-block', 'tg-thinking',
]);

// Теги, які Telegram НЕ підтримує (навіть у звичайному HTML).
const FORBIDDEN = new Set(['br', 'script', 'style', 'iframe', 'video', 'marquee']);

function tagsOf(html) {
  const out = new Set();
  const re = /<\/?\s*([a-zA-Z][a-zA-Z0-9-]*)/g;
  let m = re.exec(html);
  while (m) {
    out.add(m[1].toLowerCase());
    m = re.exec(html);
  }
  return out;
}

function assertAllowed(html, label) {
  const tags = tagsOf(html);
  for (const tag of tags) {
    assert.ok(
      ALLOWED_TAGS.has(tag),
      `${label}: тег <${tag}> не дозволений Telegram (дозволені: ${[...ALLOWED_TAGS].join(', ')})`,
    );
    if (FORBIDDEN.has(tag)) {
      assert.fail(`${label}: тег <${tag}> точно не підтримується Telegram`);
    }
  }
  // Баланс тегів: кожен блок має бути закритий.
  const opens = (html.match(/<([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^>]*)?>/g) || [])
    .filter((t) => !/^<\//.test(t) && !/\/>$/.test(t)).length;
  const closes = (html.match(/<\/[a-zA-Z][a-zA-Z0-9-]*>/g) || []).length;
  assert.equal(opens, closes, `${label}: незбалансовані теги (відкрито ${opens}, закрито ${closes})`);
}

function overviewModel() {
  return buildOverviewModel({
    lang: 'uk',
    places: [{
      name: 'Львів',
      events: [{
        dateKey: '2026-11-26',
        startHour: 9,
        endHour: 17,
        severity: 2,
        kind: 'rain',
        type: 'rain',
        metric: {
          maxPrecip: 3.2, maxProb: 80, maxGust: null,
          maxTemp: null, minTemp: null, minVisibility: null,
        },
      }],
    }],
    todayKey: '2026-11-26',
    updatedAt: Date.now(),
  });
}

test('огляд небезпечних явищ: усі теги дозволені Telegram', () => {
  assertAllowed(renderRich(overviewModel()), 'огляд');
});

test('попередження: усі теги дозволені Telegram', () => {
  const model = buildAlertModel({
    kind: 'storm',
    win: { dateKey: '2026-11-26', startHour: 14, endHour: 17, severity: 3 },
    place: 'Львів',
    lang: 'uk',
    severity: 3,
    todayKey: '2026-11-26',
    metric: { maxPrecip: 12.4, maxProb: 90, maxGust: 60, maxTemp: 25, minTemp: 15 },
  });
  assertAllowed(renderRich(model), 'попередження');
});

test('усі екрани інтерфейсу: лише дозволені теги', () => {
  const settings = {
    interval_min: 15, lead_hours: 3, quiet_start: null, quiet_end: null,
    notify_rain: 1, notify_snow: 1, notify_storm: 1, notify_wind: 0,
    notify_heat: 1, notify_cold: 1,
  };
  const screens = {
    dashboard: buildDashboard({
      lang: 'uk',
      locations: [{ id: 1, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 }],
      rows: [{ name: 'Львів', temp: '🌧 7°', risk: '🟠 дощ 14:00–18:00', default: true }],
      settings, paused: false, version: '2.0.0', updatedAt: Date.now(), hasKey: true,
    }),
    settings: buildSettingsScreen({ lang: 'uk', settings, paused: false, hasKey: true }),
    locations: buildLocationsScreen({
      lang: 'uk', locations: [{ id: 1, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 }],
    }),
    owm: buildOwmScreen({ lang: 'uk', hasKey: true, keyMasked: 'abcd...wxyz' }),
    nowcast: buildNowcastScreen({
      lang: 'uk', place: 'Львів',
      nowcast: {
        available: true, advice: 'leave_now', startsInMin: 20, startsAtLabel: '12:20',
        endsInMin: null, rainingNow: false, totalMm: 1.2,
        timeline: [{ startInMin: 20, endInMin: 35, mm: 0.8, from: '12:20', to: '12:35' }],
        bars: Array.from({ length: 8 }, (_, i) => ({ inMin: i * 15, mm: i === 3 ? 0.8 : 0 })),
      },
      current: { tempC: 7, apparentC: 4, gustKmh: 30 },
      updatedAt: Date.now(),
    }),
    about: buildAboutScreen({ lang: 'uk', version: '2.0.0', settings, hasKey: true }),
    help: buildHelpScreen({ lang: 'uk', version: '2.0.0' }),
  };
  for (const [name, model] of Object.entries(screens)) {
    assertAllowed(renderRich(model), name);
  }
});

test('жоден екран не перевищує ліміт 32768 символів rich-повідомлення', () => {
  const settings = {
    interval_min: 15, lead_hours: 3, quiet_start: 23, quiet_end: 7,
    notify_rain: 1, notify_snow: 1, notify_storm: 1, notify_wind: 1,
    notify_heat: 1, notify_cold: 1,
  };
  const html = renderRich([
    buildOverviewModel({
      lang: 'uk',
      places: [{
        name: 'Дуже довга назва локації '.repeat(5),
        events: [{
          dateKey: '2026-11-26', startHour: 9, endHour: 17, severity: 2,
          kind: 'rain', type: 'rain',
          metric: {
            maxPrecip: 3.2, maxProb: 80, maxGust: null,
            maxTemp: null, minTemp: null, minVisibility: null,
          },
        }],
      }],
      todayKey: '2026-11-26',
      updatedAt: Date.now(),
    }),
    buildDashboard({
      lang: 'uk',
      locations: Array.from({ length: 30 }, (_, i) => ({
        id: i, name: `Локація ${i}`, lat: 49.84, lon: 24.01, is_default: i === 0 ? 1 : 0,
      })),
      rows: Array.from({ length: 30 }, (_, i) => ({
        name: `Локація ${i}`, temp: '🌧 7°', risk: '🟠 дощ 14:00–18:00', default: i === 0,
      })),
      settings, paused: false, version: '2.0.0', updatedAt: Date.now(), hasKey: true,
    }),
  ].flat());
  assert.ok(html.length <= 32768, `rich-повідомлення задовге: ${html.length}`);
});
