// Тести локалізації: усі 22 мови мають однаковий набір ключів.

import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCALES, LANGS, t, normalizeLang } from '../src/i18n/index.js';

test('підтримується 22 мови', () => {
  assert.equal(LANGS.length, 22);
  assert.deepEqual(LANGS.slice().sort(), [
    'uk', 'en', 'ru', 'pl', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'cs', 'sk',
    'ro', 'hu', 'bg', 'hr', 'tr', 'ar', 'he', 'zh', 'ja', 'ko',
  ].sort());
});

test('усі мови мають однакові ключі та не порожні значення', () => {
  const base = Object.keys(LOCALES.uk).sort();
  assert.ok(base.length > 90, `очікуємо понад 90 ключів, маємо ${base.length}`);
  for (const lang of LANGS) {
    const table = LOCALES[lang];
    const keys = Object.keys(table).sort();
    const missing = base.filter((k) => !keys.includes(k));
    const extra = keys.filter((k) => !base.includes(k));
    assert.deepEqual(missing, [], `${lang}: відсутні ключі ${missing.join(', ')}`);
    assert.deepEqual(extra, [], `${lang}: зайві ключі ${extra.join(', ')}`);
    for (const key of base) {
      assert.ok(
        typeof table[key] === 'string' && table[key].trim().length > 0,
        `${lang}: ключ ${key} порожній`,
      );
    }
  }
});

test('підстановка параметрів працює', () => {
  assert.match(t('uk', 'location_saved', { place: 'Львів' }), /Львів/);
  assert.match(t('en', 'card_title', { place: 'Lviv', date: '26.11.2026' }), /Lviv/);
  assert.equal(t('uk', 'unknown_key'), 'unknown_key');
});

test('нормалізація мови', () => {
  assert.equal(normalizeLang('uk-UA'), 'uk');
  assert.equal(normalizeLang('EN'), 'en');
  assert.equal(normalizeLang('xx'), 'uk');
  assert.equal(normalizeLang(undefined), 'uk');
});
