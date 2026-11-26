// Теми (topics) у приватному чаті — новий Bot API 10.5.
// Бот створює для кожного користувача 5 тем, які показуються у бічній панелі.

import { t } from './i18n/index.js';
import { TOPIC_KEYS } from './config.js';

export const TOPIC_COLORS = {
  forecast: 7322096,   // синій
  alerts: 16711680,    // червоний
  locations: 10920638, // зелений
  settings: 9467194,   // фіолетовий
  about: 9367192,      // сірий
};

export function topicName(key, lang) {
  return t(lang, `topic_${key}`);
}

// Створює відсутні теми та повертає мапу {topicKey: threadId}.
export async function ensureTopics(tg, store, chatId, lang) {
  const existing = await store.getTopics(chatId);
  const result = { ...existing };
  for (const key of TOPIC_KEYS) {
    if (existing[key] && existing[key].thread_id) {
      result[key] = existing[key];
      continue;
    }
    const name = topicName(key, lang);
    try {
      const topic = await tg.createForumTopic(chatId, name, TOPIC_COLORS[key]);
      if (topic && topic.message_thread_id) {
        await store.upsertTopic(chatId, key, topic.message_thread_id, name, TOPIC_COLORS[key]);
        result[key] = { chat_id: chatId, topic_key: key, thread_id: topic.message_thread_id, name };
      }
    } catch (err) {
      // Теми недоступні (напр. чат не ввімкнув режим тем або немає прав) —
      // працюємо далі без них.
      console.warn(`[topics] не вдалося створити тему ${key}: ${err.description || err.message}`);
      break;
    }
  }
  return result;
}

export async function threadIdFor(store, chatId, key) {
  const topics = await store.getTopics(chatId);
  const topic = topics[key];
  return topic ? topic.thread_id : null;
}

export async function deleteTopic(tg, store, chatId, key) {
  const topics = await store.getTopics(chatId);
  const topic = topics[key];
  if (!topic) return false;
  try {
    await tg.deleteForumTopic(chatId, topic.thread_id);
  } catch (err) {
    console.warn(`[topics] не вдалося видалити тему ${key}: ${err.description || err.message}`);
  }
  await store.deleteTopic(chatId, key);
  return true;
}
