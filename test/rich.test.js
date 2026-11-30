// Тести моделі контенту: rich-рендеринг, fallback, відсутність подвійного
// екранування, чернетки.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  h, p, ul, table, details, aside, footer, buttons, hr, quote, pre, mapBlock,
  renderRich, renderSimple,
} from '../src/rich.js';
import { buildAlertModel } from '../src/alerts/soon.js';
import { buildOverviewModel } from '../src/alerts/overview.js';
import {
  buildDashboard, buildNowcastScreen, nowcastVerdict, precipLine,
} from '../src/ui/screens.js';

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

test('огляд небезпечних явищ: компактний список, назва екранується один раз', () => {
  const model = buildOverviewModel({
    lang: 'uk',
    places: [{
      name: 'Київ & Ко',
      events: [{
        dateKey: '2026-11-26',
        startHour: 14,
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
  const html = renderRich(model);
  assert.ok(model.length > 3, 'огляд має кілька блоків');
  assert.ok(html.includes(`Київ ${AMP}amp; Ко`), 'назва локації екранується один раз');
  assert.ok(!html.includes(DOUBLE_ESCAPED), 'немає подвійного екранування');
  assert.ok(!html.includes('<br'), 'немає <br> — Telegram не підтримує');
  assert.ok(!html.includes('<table'), 'в огляді немає широкої таблиці — лише список рядків');
  assert.ok(html.includes('дощ'), 'у огляді є тип явища');
  assert.match(html, /<footer/);
  assert.ok(!renderSimple(model).includes('<footer'), 'у fallback-режимі footer — курсив');
});

test('попередження: модель містить рівень небезпеки, місце та пораду', () => {
  const model = buildAlertModel({
    kind: 'storm',
    win: { dateKey: '2026-11-26', startHour: 14, endHour: 17, severity: 3 },
    place: 'Львів',
    lang: 'uk',
    severity: 3,
    todayKey: '2026-11-26',
    metric: { maxPrecip: 12.4, maxProb: 90, maxGust: 60, maxTemp: 25, minTemp: 15 },
  });
  const html = renderRich(model);
  assert.match(html, /🔴/);
  assert.match(html, /Львів/);
  assert.match(html, /12\.4 мм/);
  assert.ok(!html.includes('<br'));
  // Рівень небезпеки не дублюється (emoji один раз).
  const redCount = (html.match(/🔴/g) || []).length;
  assert.equal(redCount, 1, 'емодзі рівня небезпеки — один раз');
});

test('дашборд і nowcast будуються без винятків', () => {
  const dash = buildDashboard({
    lang: 'uk',
    locations: [{ id: 1, name: 'Львів', lat: 49.84, lon: 24.01, is_default: 1 }],
    rows: [{ name: 'Львів', temp: '🌧 7°', risk: '🟠 дощ 14:00–18:00', default: true }],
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
      available: true, advice: 'leave_now', startsInMin: 20, startsAtLabel: '12:20',
      endsInMin: null, rainingNow: false, totalMm: 1.2,
      timeline: [{ startInMin: 20, endInMin: 35, mm: 0.8, from: '12:20', to: '12:35' }],
      bars: [
        { inMin: 0, mm: 0 }, { inMin: 15, mm: 0 }, { inMin: 30, mm: 0.4 },
        { inMin: 45, mm: 0.8 }, { inMin: 60, mm: 0 }, { inMin: 75, mm: 0 },
        { inMin: 90, mm: 0 }, { inMin: 105, mm: 0 },
      ],
    },
    current: { tempC: 7, apparentC: 4, gustKmh: 30 },
    currentSource: 'Open-Meteo',
    updatedAt: Date.now(),
  });
  const ncHtml = renderRich(screen);
  assert.match(ncHtml, /Виходьте зараз/);
  assert.match(ncHtml, /12:20/);
  // Жодних ASCII-графіків.
  assert.ok(!ncHtml.includes('<pre>'), 'у nowcast немає ASCII-графіка');
  assert.ok(!/▁|▂|▃|▄|█/.test(ncHtml), 'у nowcast немає символів графіка');
});

test('вердикт nowcast: одна відповідь, без дублювання', () => {
  const verdict = nowcastVerdict({
    available: true, advice: 'leave_now', startsInMin: 30, startsAtLabel: '14:00',
  }, 'uk');
  assert.match(verdict.text, /Виходьте зараз/);
  assert.match(verdict.text, /30 хв/);
  assert.match(verdict.text, /14:00/);

  const dry = nowcastVerdict({ available: true, advice: 'dry' }, 'uk');
  assert.match(dry.text, /сухо/);
});

test('рядок про опади: людською мовою, без графіка', () => {
  const line = precipLine({
    timeline: [{ from: '14:00', to: '16:00', mm: 0.8 }],
    totalMm: 0.8,
  }, 'uk');
  assert.match(line, /14:00–16:00/);
  assert.match(line, /0\.8 мм/);
});
