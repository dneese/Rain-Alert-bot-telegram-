// Локалізація: 22 мови, повне покриття ключів (перевіряється тестом).
import uk from './locales/uk.js';
import en from './locales/en.js';
import ru from './locales/ru.js';
import pl from './locales/pl.js';
import de from './locales/de.js';
import fr from './locales/fr.js';
import es from './locales/es.js';
import it from './locales/it.js';
import pt from './locales/pt.js';
import nl from './locales/nl.js';
import cs from './locales/cs.js';
import sk from './locales/sk.js';
import ro from './locales/ro.js';
import hu from './locales/hu.js';
import bg from './locales/bg.js';
import hr from './locales/hr.js';
import tr from './locales/tr.js';
import ar from './locales/ar.js';
import he from './locales/he.js';
import zh from './locales/zh.js';
import ja from './locales/ja.js';
import ko from './locales/ko.js';

export const LOCALES = {
  uk, en, ru, pl, de, fr, es, it, pt, nl, cs, sk, ro, hu, bg, hr, tr, ar, he, zh, ja, ko,
};

export const LANGS = Object.keys(LOCALES);

export function normalizeLang(lang) {
  if (!lang) return 'uk';
  const base = String(lang).toLowerCase().split(/[-_]/)[0];
  return LOCALES[base] ? base : 'uk';
}

export function t(lang, key, params = {}, fallback = null) {
  const base = normalizeLang(lang);
  const table = LOCALES[base] || LOCALES.en;
  let value = table[key];
  if (value === undefined) value = LOCALES.en[key];
  if (value === undefined && fallback !== null && fallback !== undefined) value = fallback;
  if (value === undefined || value === null) return key;
  if (params && typeof params === 'object') {
    value = value.replace(/\{(\w+)\}/g, (m, name) => (
      Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : m
    ));
  }
  return value;
}

export default t;
