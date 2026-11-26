// Налаштування бота в Telegram: команди для 22 мов, опис, режим тем, webhook.
// Запуск:  node scripts/setup-telegram.mjs
// Токен береться з TELEGRAM_BOT_TOKEN або з файлу .secrets.local.json (не в git).

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { LANGS } from '../src/i18n/index.js';
import { commandList } from '../src/commands.js';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const SECRETS_FILE = `${ROOT}.secrets.local.json`;
const API = 'https://api.telegram.org';

async function loadSecrets() {
  let file = {};
  if (existsSync(SECRETS_FILE)) {
    file = JSON.parse(await readFile(SECRETS_FILE, 'utf8'));
  }
  const token = process.env.TELEGRAM_BOT_TOKEN || file.TELEGRAM_BOT_TOKEN;
  const webhookSecret = process.env.WEBHOOK_SECRET || file.WEBHOOK_SECRET
    || randomBytes(24).toString('hex');
  const webhookBase = process.env.WEBHOOK_BASE || file.WEBHOOK_BASE
    || 'https://rain-alert-bot.kikikiska.workers.dev';
  return { file, token, webhookSecret, webhookBase };
}

async function api(token, method, body = {}) {
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, description: 'invalid json' }));
  if (!data.ok) {
    throw new Error(`${method}: ${data.description || res.status}`);
  }
  return data.result;
}

async function main() {
  const { file, token, webhookSecret, webhookBase } = await loadSecrets();
  if (!token) {
    console.error('Немає TELEGRAM_BOT_TOKEN (env або .secrets.local.json)');
    process.exit(1);
  }

  const me = await api(token, 'getMe');
  console.log(`Бот: @${me.username} (${me.id})`);

  // 1) Команди для кожної мови + мова за замовчуванням.
  let done = 0;
  for (const lang of LANGS) {
    await api(token, 'setMyCommands', { commands: commandList(lang), language_code: lang });
    done += 1;
    process.stdout.write(`commands:${lang} `);
  }
  await api(token, 'setMyCommands', { commands: commandList('uk') });
  await api(token, 'setMyCommands', { commands: commandList('en') });
  console.log(`\nКоманди встановлено для ${done} мов (+ default)`);

  // 2) Опис бота (українська + англійська версії).
  await api(token, 'setMyName', { name: '🌦 PogodaAlert' });
  await api(token, 'setMyDescription', {
    description: 'Попередження про небезпечну погоду: дощ, сніг, грози, вітер, жара, холод.\n'
      + 'Пишу лише тоді, коли є небезпечне явище. /now — чи можна виходити зараз?',
  });
  await api(token, 'setMyDescription', {
    description: 'Hazardous weather warnings: rain, snow, storms, wind, heat, cold.\n'
      + 'I only write when there is a hazardous event. /now — should I go out right now?',
    language_code: 'en',
  });
  await api(token, 'setMyShortDescription', { short_description: 'Попередження про небезпечну погоду' });
  await api(token, 'setMyShortDescription', {
    short_description: 'Hazardous weather warnings',
    language_code: 'en',
  });
  console.log('Опис оновлено');

  // 3) Без гілок: приватний чат — один звичайний потік.
  try {
    await api(token, 'setMySettings', {
      has_topics_enabled: false,
      allows_users_to_create_topics: false,
      has_topic_sidebar: false,
      callback_query_mode: 'auto',
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      supports_guest_queries: false,
      can_connect_to_business: false,
    });
    console.log('setMySettings: OK (topics вимкнено)');
  } catch (err) {
    console.log(`setMySettings: ${err.message}`);
  }

  // 4) Webhook із secret_token.
  const url = `${webhookBase.replace(/\/+$/, '')}/webhook`;
  await api(token, 'setWebhook', {
    url,
    secret_token: webhookSecret,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
  });
  const info = await api(token, 'getWebhookInfo');
  console.log(`Webhook: ${info.url} | pending=${info.pending_update_count} | secret=${info.has_custom_certificate ? 'n/a' : 'ok'}`);

  // 5) Зберегти секрети локально (не в git).
  const next = {
    ...file,
    TELEGRAM_BOT_TOKEN: token,
    WEBHOOK_SECRET: webhookSecret,
    WEBHOOK_BASE: webhookBase,
  };
  await writeFile(SECRETS_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  console.log(`Секрети збережено: ${SECRETS_FILE}`);
}

main().catch((err) => {
  console.error('Помилка:', err.message);
  process.exit(1);
});
