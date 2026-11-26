// Синхронізація блоку карток прогнозу в чаті.
// Логіка 1:1 з Apps Script (версії 17–21):
//  - картки йдуть у хронологічному порядку: сьогодні → завтра → далі;
//  - Telegram не дозволяє видаляти повідомлення старші за 48 год, тому блок
//    пересилається заново задовго до цієї межі (36 год);
//  - якщо якусь картку вже не можна видалити — не пересилаємо блок (інакше
//    з'явиться дубль), а редагуємо на місці;
//  - дата, яка зникла з прогнозу, видаляється окремо.

import { buildForecastCard, textHash } from './card.js';
import { hoursSince } from '../util/time.js';

async function sendCard(tg, chatId, threadId, card, keyboard) {
  const opts = {
    reply_markup: keyboard,
    message_thread_id: threadId || undefined,
  };
  try {
    const msg = card && card.model
      ? await tg.sendModel(chatId, card.model, opts)
      : await tg.sendMessage(chatId, card.text, opts);
    return msg && msg.message_id;
  } catch (err) {
    const desc = String(err.description || '').toLowerCase();
    if (threadId && (desc.includes('topic') || desc.includes('thread') || desc.includes('message thread'))) {
      // Тему видалили або вона недоступна — надсилаємо в основний чат.
      const msg = card && card.model
        ? await tg.sendModel(chatId, card.model, { reply_markup: keyboard })
        : await tg.sendMessage(chatId, card.text, { reply_markup: keyboard });
      return msg && msg.message_id;
    }
    throw err;
  }
}

async function editCard(tg, chatId, messageId, card, keyboard) {
  try {
    if (card && card.model) {
      await tg.editModel(chatId, messageId, card.model, { reply_markup: keyboard });
    } else {
      await tg.editMessageText(chatId, messageId, card.text, { reply_markup: keyboard });
    }
    return 'edited';
  } catch (err) {
    const desc = String(err.description || '').toLowerCase();
    if (desc.includes('not found')) return 'gone';
    if (desc.includes('message is not modified')) return 'same';
    return 'error';
  }
}

// dayTexts: { [dateKey]: { text, hash } }
// dayInfo:  { [dateKey]: day } (потрібен для maxSeverity)
export async function syncForecastBlock(opts) {
  const {
    tg, store, cfg, chatId, location, lang, dayTexts, todayKey, threadId, keyboard,
    now = Date.now(),
  } = opts;

  const locationId = location.id;
  const result = { sent: [], edited: [], deleted: [], skipped: null };

  const cards = await store.listCards(chatId, locationId);
  const usableDates = Object.keys(dayTexts).sort();

  const cardByDate = new Map();
  for (const card of cards) cardByDate.set(card.date_key, card);

  // 1) Дати, яких більше немає в прогнозі — видаляємо.
  for (const card of cards) {
    if (usableDates.includes(card.date_key)) continue;
    if (card.state === 'dead' || !card.message_id) {
      await store.deleteMessageRow(card.id);
      continue;
    }
    const age = hoursSince(card.sent_at, now);
    if (age >= cfg.alerts.cardDeadHours) {
      await store.markMessageDead(card.id);
      continue;
    }
    const del = await tg.deleteMessage(chatId, card.message_id);
    if (del.status === 'deleted' || del.status === 'gone') {
      await store.deleteMessageRow(card.id);
      result.deleted.push(card.date_key);
    } else if (del.status === 'dead') {
      await store.markMessageDead(card.id);
    }
  }

  const alive = [];
  for (const card of cards) {
    if (!usableDates.includes(card.date_key)) continue;
    if (card.state === 'dead') continue;
    alive.push(card);
  }
  alive.sort((a, b) => (a.date_key < b.date_key ? -1 : 1));

  const missing = usableDates.filter((d) => !alive.some((c) => c.date_key === d));
  const forced = Boolean(await store.getReorderMark(chatId, locationId));

  const firstAlive = alive.length ? alive[0].date_key : null;
  const needReorder = Boolean(firstAlive) && usableDates.some((d) => d < firstAlive);
  let oldestAge = 0;
  for (const card of alive) {
    const age = hoursSince(card.sent_at, now);
    if (age !== null && age !== undefined && age > oldestAge) oldestAge = age;
  }
  const needRefresh = alive.length > 0 && oldestAge >= cfg.alerts.cardTtlHours;

  const undeletable = alive.some((card) => (
    card.state === 'dead' || hoursSince(card.sent_at, now) >= cfg.alerts.cardDeadHours
  ));

  const sendDates = async (dates) => {
    for (const dateKey of dates) {
      const info = dayTexts[dateKey];
      if (!info) continue;
      const messageId = await sendCard(tg, chatId, threadId, info, keyboard);
      if (!messageId) continue;
      await store.upsertMessage({
        chat_id: chatId,
        location_id: locationId,
        date_key: dateKey,
        kind: 'forecast',
        marker: '',
        message_id: messageId,
        thread_id: threadId || null,
        state: 'live',
        content_hash: info.hash,
        sent_at: now,
      });
      result.sent.push(dateKey);
    }
  };

  // Блок немає взагалі або всі картки зникли — відновлюємо його.
  if (!alive.length) {
    if (!missing.length && !forced) return result;
    await sendDates(missing.length ? missing : usableDates);
    if (!missing.length) await store.clearReorderMark(chatId, locationId);
    return result;
  }

  if (needReorder || needRefresh || forced) {
    if (!undeletable) {
      // 2) Переставляємо блок: видаляємо всі картки й надсилаємо заново
      //    у хронологічному порядку.
      let failed = false;
      for (const card of alive) {
        const del = await tg.deleteMessage(chatId, card.message_id);
        if (del.status === 'deleted' || del.status === 'gone') {
          await store.deleteMessageRow(card.id);
        } else {
          failed = true;
          if (del.status === 'dead') await store.markMessageDead(card.id);
        }
      }
      if (!failed) {
        await sendDates(usableDates);
        await store.clearReorderMark(chatId, locationId);
        return result;
      }
      // Частину видалити не вдалося — редагуємо на місці, щоб не було дублів.
      await store.setReorderMark(chatId, locationId);
    } else {
      // Є картка, яку Telegram не дає видалити — перестановка створила б дубль.
      await store.setReorderMark(chatId, locationId);
    }
  }

  // 3) Звичайне оновлення карток на місці + відновлення зниклих.
  for (const dateKey of usableDates) {
    const info = dayTexts[dateKey];
    if (!info) continue;
    const card = cardByDate.get(dateKey);
    if (!card || !card.message_id) {
      if (!card) {
        await sendDates([dateKey]);
      }
      continue;
    }
    if (card.state === 'dead') continue;

    const age = hoursSince(card.sent_at, now);
    const isToday = dateKey === todayKey;
    // Пороги задано у мілісекундах, age — у годинах.
    const staleHours = (cfg.alerts.staleStampMs || 6 * 3600000) / 3600000;
    const futureHours = (cfg.alerts.futureStaleMs || 12 * 3600000) / 3600000;
    const throttle = isToday ? staleHours : futureHours;

    // Змінився вміст — оновлюємо не частіше ніж раз на throttle.
    // Вміст той самий — лише оновлюємо «позначку часу» з тією ж частотою.
    const shouldPush = !Number.isFinite(age) || age >= throttle;

    if (!shouldPush) continue;

    const status = await editCard(tg, chatId, card.message_id, info, keyboard);
    if (status === 'edited' || status === 'same') {
      await store.upsertMessage({
        chat_id: chatId,
        location_id: locationId,
        date_key: dateKey,
        kind: 'forecast',
        marker: '',
        message_id: card.message_id,
        thread_id: threadId || null,
        state: 'live',
        content_hash: info.hash,
        sent_at: now,
      });
      result.edited.push(dateKey);
    } else if (status === 'gone') {
      // Користувач видалив картку — повернемо її разом із блоком (порядок дат).
      await store.deleteMessageRow(card.id);
      await store.setReorderMark(chatId, locationId);
    }
  }

  return result;
}

export { buildForecastCard, textHash };
