// Перевірка локалізацій: усі ключі, які використовує код, мають бути
// в кожній із 22 мов. Запуск: node scripts/check-i18n.mjs

import { readdir, readFile } from 'node:fs/promises';
import { LANGS, LOCALES, t } from '../src/i18n/index.js';

const SRC = new URL('../src/', import.meta.url);
const files = [];
async function walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const url = new URL(`${e.name}${e.isDirectory() ? '/' : ''}`, dir);
    if (e.isDirectory()) await walk(url);
    else if (e.name.endsWith('.js')) files.push(url);
  }
}
await walk(SRC);

const used = new Set();
for (const file of files) {
  const code = await readFile(file, 'utf8');
  const re = /\bt\(\s*(?:lang|['"][a-z]{2}['"])\s*,\s*'([a-z0-9_]+)'/gi;
  let m = re.exec(code);
  while (m) { used.add(m[1]); m = re.exec(code); }
}

// Ключі з t(lang, '...') у шаблонах i18n/ не враховуємо — вони динамічні.

let problems = 0;
for (const lang of LANGS) {
  const loc = LOCALES[lang];
  const missing = [...used].filter((k) => !Object.prototype.hasOwnProperty.call(loc, k));
  if (missing.length) {
    problems += 1;
    console.log(`✖ ${lang}: немає ключів → ${missing.join(', ')}`);
  }
}

const ukKeys = Object.keys(LOCALES.uk).sort();
for (const lang of LANGS) {
  const loc = LOCALES[lang];
  const extra = Object.keys(loc).filter((k) => !ukKeys.includes(k));
  const diff = ukKeys.filter((k) => !Object.prototype.hasOwnProperty.call(loc, k));
  if (extra.length || diff.length) {
    problems += 1;
    console.log(`✖ ${lang}: ключі не збігаються з uk (зайві: ${extra.join(', ') || '—'}; відсутні: ${diff.join(', ') || '—'})`);
  }
}

console.log(`\nПеревірено ключів у коді: ${used.size}; мов: ${LANGS.length}`);
console.log(`Приклад ключів із коду: ${[...used].slice(0, 8).join(', ')}`);
if (problems) {
  console.log(`✖ проблем: ${problems}`);
  process.exitCode = 1;
} else {
  console.log('✔ усі ключі є в усіх мовах, набори однакові');
}

// Швидка перевірка, що t() не повертає «ключ-ключ».
const sample = t('uk', 'alerts_title');
console.log(`Приклад t('uk','alerts_title') = ${sample}`);
