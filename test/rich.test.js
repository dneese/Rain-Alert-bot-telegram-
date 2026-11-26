// Тести моделі контенту: rich-рендеринг, fallback, відсутність подвійного
// екранування, чернетки.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  h, p, ul, table, details, aside, footer, buttons, hr, quote, pre, mapBlock,
  renderRich, renderSimple,
} from '../src/rich.js';
import { buildForecastCard, textHash } from '../src/alerts/card.js';
import { buildAlertModel } from '../src/alerts/soon.js';
import { buildDashboard, buildNowcastScreen } from '../src/ui/screens.js';

const AMP = String.fromCharCode(38);
const DOUBLE_ESCAPED = `${AMP}amp;amp;`;

test('rich: усі базові блоки рендеряться у підтримувані теги', () => {
  const html = renderRich([
    h(2, 'Заголовок'),
    p('Текст <b>жирний</b>'),
    ul(['один', 'два']),
    table(['A', 'B'], [['1', '2']], { align: ['left', 'right'] }),
    details('Деталі', [p('всередині')]),
    aside('Витяг'),
    footer('підвал'),
    buttons([{ text: 'Так', data: 'yes', style: 'primary' }]),
    hr(),
    quote('цитата', true),
    pre('▁▂▃'),
    mapBlock(49.84, 24.01),
  ]);
  assert.match(html, /<h2>Заголовок<\/h2>/);
  assert.match(html, /<ul><li>один<\/li><li>два<\/li><\/ul>/);
  assert.match(html, /<table bordered striped compact>/);
  assert.match(html, /<th align="left">A<\/th>/);
  assert.match(html, /<details><summary>Деталі<\/summary>/);
  assert.match(html, /<aside>Витяг<\/aside>/);
  assert.match(html, /<footer>підвал<\/footer>/);
  assert.match(html, /<tg-button-row align="center">/);
  assert.match(html, /<tg-button type="callback_data" style="primary" data="yes">Так<\/tg-button>/);
  assert.match(html, /<blockquote expandable>цитата<\/blockquote>/);
  assert.match(html, /<pre>▁▂▃<\/pre>/);
  assert.match(html, /<tg-map lat="49.84" long="24.01" zoom="12"\/>/);
});

test('rich: спецсимволи екрануються рівно один раз', () => {
  const html = renderRich([h(2, 'Київ & friends <tag>')]);
  assert.ok(
    html.includes(`Київ ${AMP}amp; friends ${AMP}lt;tag${AMP}gt;`),
    `очікуємо екранування один раз, отримали: ${html}`,
  );
  assert.ok(!html.includes(DOUBLE_ESCAPED), 'немає подвійного екранування');
});

test('simple fallback: таблиця стає текстом, details — цитатою', () => {
  const text = renderSimple([
    h(2, 'Заголовок'),
    table(['A', 'B'], [['1', '2']]),
    details('Деталі', [p('всередині')]),
    aside('Витяг'),
    footer('підвал'),
  ]);
  assert.match(text, /<b>Заголовок<\/b>/);
  assert.match(text, /A · B/);
  assert.match(text, /1 · 2/);
  assert.match(text, /<blockquote><b>Деталі<\/b>/);
  assert.match(text, /<i>підвал<\/i>/);
  assert.ok(!text.includes('<table'), 'у звичайному повідомленні немає таблиць');
  assert.ok(!text.includes('<details'), 'у звичайному повідомленні немає details');
});

test('картка прогнозу: rich-вивід без небезпечних тегів і без подвійного екранування', () => {
  const hours = new Array(24).fill(null);
  hours[9] = {
    hour: 9, code: 61, kind: 'rain', icon: '🌧', descKey: 'desc_rain',
    precipMm: 3.2, precipProb: 80, tempC: 7, apparentC: 4,
    windKmh: 15, gustKmh: 30, visibility: 10000,
    isPrecip: true, isSnow: false, isThunder: false,
    severity: 1, severityType: 'rain', severityParts: [],
  };
  const day = { dateKey: '2026-11-26', hours, maxSeverity: 1, precipSum: 3.2, maxTemp: 9, minTemp: 2 };
  const card = buildForecastCard({
    dateKey: '2026-11-26',
    day,
    locationName: 'Київ & Ко',
    lang: 'uk',
    isToday: true,
    nowHour: 9,
  });
  assert.ok(card.model.length > 5, 'картка має кілька блоків');
  assert.ok(card.text.includes(`Київ ${AMP}amp; Ко`), 'назва локації екранується один раз');
  assert.ok(!card.text.includes(DOUBLE_ESCAPED), 'немає подвійного екранування');
  assert.ok(!card.text.includes('<br'), 'немає <br> — Telegram не підтримує');
  assert.ok(card.text.includes('<footer'), 'у rich-режимі є footer');
  assert.ok(
    !renderSimple(card.model).includes('<footer'),
    'у fallback-режимі footer перетворюється на курсив',
  );
  assert.equal(card.hash, textHash(card.text));
});

test('попередження: модель містить рівень небезпеки, місце та пораду', () => {
  const model = buildAlertModel({
    kind: 'storm',
    win: { dateKey: '2026-11-26', startHour: 14, endHour: 17, severity: 3 },
    place: 'Львів',
    lang: 'uk',
    severity: 3,
    metric: { maxPrecip: 12.4, maxProb: 90, maxGust: 60, maxTemp: 25, minTemp: 15 },
  });
  const html = renderRich(model);
  assert.match(html, /🔴/);
  assert.match(html, /Львів/);
  assert.match(html, /12\.4 мм/);
  assert.ok(!html.includes('<br'));
});

test('дашборд і nowcast будуються без винятків', () => {
  const dash = buildDashboard({
    lang: 'uk',
    locations: [{ id: 1, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 }],
    rows: [['⭐ Львів', '🌧 7°', '🟠 14:00 — 18:00']],
    settings: {
      interval_min: 15, lead_hours: 3, quiet_start: null, quiet_end: null,
      notify_rain: 1, notify_snow: 1, notify_storm: 1, notify_wind: 0,
      notify_heat: 1, notify_cold: 1,
    },
    paused: false,
    version: '2.0.0',
    updatedAt: Date.now(),
    hasKey: true,
  });
  const html = renderRich(dash);
  assert.match(html, /<h2>🌦 PogodaAlert<\/h2>/);
  assert.match(html, /<details><summary>⚙️ Мої налаштування<\/summary>/);
  assert.match(html, /OpenWeatherMap/);

  const screen = buildNowcastScreen({
    lang: 'uk',
    place: 'Львів',
    nowcast: {
      available: true, advice: 'leave_now', startsInMin: 20, endsInMin: null,
      rainingNow: false, totalMm: 1.2, bars: [
        { inMin: 0, mm: 0 }, { inMin: 15, mm: 0 }, { inMin: 30, mm: 0.4 },
        { inMin: 45, mm: 0.8 }, { inMin: 60, mm: 0 }, { inMin: 75, mm: 0 },
        { inMin: 90, mm: 0 }, { inMin: 105, mm: 0 },
      ],
    },
    updatedAt: Date.now(),
  });
  const ncHtml = renderRich(screen);
  assert.match(ncHtml, /Виходьте зараз/);
  assert.match(ncHtml, /<pre>/);
});
