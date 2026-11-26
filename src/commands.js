// Налаштування бота в Telegram: команди, меню, опис, режим тем (Bot API 10.5).

import { t, LANGS } from './i18n/index.js';

export function commandList(lang) {
  return [
    { command: 'start', description: t(lang, 'cmd_start') },
    { command: 'forecast', description: t(lang, 'cmd_forecast') },
    { command: 'now', description: t(lang, 'cmd_now') },
    { command: 'alerts', description: t(lang, 'cmd_alerts') },
    { command: 'key', description: t(lang, 'cmd_key') },
    { command: 'locations', description: t(lang, 'cmd_locations') },
    { command: 'settings', description: t(lang, 'cmd_settings') },
    { command: 'pause', description: t(lang, 'cmd_pause') },
    { command: 'help', description: t(lang, 'cmd_help') },
  ];
}

// Увімкнення тем у приватному чаті + бічна панель + «auto» для callback'ів.
export const BOT_SETTINGS = {
  has_topics_enabled: true,
  allows_users_to_create_topics: false,
  has_topic_sidebar: true,
  callback_query_mode: 'auto',
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  supports_guest_queries: false,
  can_connect_to_business: false,
};

export async function configureBot(tg, cfg) {
  const summary = { settings: false, commands: 0, descriptions: false };

  try {
    await tg.setMySettings(BOT_SETTINGS);
    summary.settings = true;
  } catch (err) {
    console.warn(`[commands] setMySettings failed: ${err.description || err.message}`);
  }

  // Команди для кожної мови + окремо для мови за замовчуванням.
  for (const lang of LANGS) {
    try {
      await tg.setMyCommands(commandList(lang), lang);
      summary.commands += 1;
    } catch (err) {
      console.warn(`[commands] setMyCommands(${lang}) failed: ${err.description || err.message}`);
    }
  }
  try {
    await tg.setMyCommands(commandList('en'));
  } catch (err) {
    console.warn(`[commands] setMyCommands(default) failed: ${err.description || err.message}`);
  }

  try {
    await tg.setMyName('🌦 Дощовик ⛈');
    await tg.setMyDescription(
      'Попередження про погоду заздалегідь: дощ, сніг, грози, вітер, жара, холод.\n'
      + 'Пишіть лише тоді, коли є небезпечне явище. /now — чи можна виходити зараз?',
    );
    await tg.setMyShortDescription('Попередження про небезпечну погоду');
    summary.descriptions = true;
  } catch (err) {
    console.warn(`[commands] descriptions failed: ${err.description || err.message}`);
  }

  return summary;
}

export default configureBot;
