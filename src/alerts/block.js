// Огляд небезпечних явищ: ОДНЕ повідомлення на чат.
//
// Правило: бот не засмічує чат. Натиснули «⚠️ Небезпечні явища» (або
// «🔄 Оновити») — бот редагує одне й те саме повідомлення, а не створює
// нові. Старі картки прогнозу (kind='forecast') видаляються при першому
// оновленні, щоб у чаті не залишилося сміття.

async function sendOverview(tg, chatId, model, keyboard) {
  const msg = await tg.sendModel(chatId, model, { reply_markup: keyboard });
  return msg && msg.message_id;
}

async function editOverview(tg, chatId, messageId, model, keyboard) {
  try {
    await tg.editModel(chatId, messageId, model, { reply_markup: keyboard });
    return 'edited';
  } catch (err) {
    const desc = String(err.description || err.message || '').toLowerCase();
    if (desc.includes('not found')) return 'gone';
    if (desc.includes('not modified')) return 'same';
    return 'error';
  }
}

// Прибираємо старі картки прогнозу (по одному повідомленню на день).
// locationIds — лише для сумісності: прибираємо ВСІ старі картки чату,
// навіть якщо локацію вже видалили.
async function cleanupLegacyCards(tg, store, chatId, locationIds = []) {
  let removed = 0;
  const legacy = typeof store.listLegacyCards === 'function'
    ? await store.listLegacyCards(chatId)
    : [];
  const cards = legacy.length
    ? legacy
    : (await Promise.all(locationIds.map((id) => store.listCards(chatId, id)))).flat();
  for (const card of cards) {
    if (card.message_id) {
      const del = await tg.deleteMessage(chatId, card.message_id);
      if (del.status === 'dead') {
        // Telegram не дає видалити повідомлення старші за 48 год — забуваємо рядок.
        await store.deleteMessageRow(card.id);
        continue;
      }
    }
    await store.deleteMessageRow(card.id);
    removed += 1;
  }
  return removed;
}

export async function syncOverviewMessage(opts) {
  const {
    tg, store, chatId, model, keyboard, now = Date.now(),
    locationIds = [], editMessageId = null,
  } = opts;

  const result = { sent: 0, edited: 0, removed: 0 };

  // 1) Чистимо старі картки прогнозу.
  result.removed = await cleanupLegacyCards(tg, store, chatId, locationIds);

  // 2) Знаходимо наше повідомлення-огляд (location_id = 0 — на весь чат).
  let existing = await store.getMessageByMarker(chatId, 0, 'overview', '');

  // Якщо користувач натиснув кнопку на ІНШОМУ повідомленні (наприклад,
  // на щойно надісланому дашборді) — переносимо огляд туди, а старе
  // повідомлення видаляємо, щоб у чаті не було двох оглядів.
  let targetId = null;
  if (existing && existing.message_id && existing.state !== 'dead') {
    if (editMessageId && Number(editMessageId) !== Number(existing.message_id)) {
      await tg.deleteMessage(chatId, existing.message_id);
      await store.deleteMessageRow(existing.id);
      existing = null;
    } else {
      targetId = existing.message_id;
    }
  }
  if (!targetId && editMessageId) targetId = editMessageId;

  // 3) Редагуємо на місці.
  if (targetId) {
    const status = await editOverview(tg, chatId, targetId, model, keyboard);
    if (status === 'edited' || status === 'same') {
      await store.upsertMessage({
        chat_id: chatId,
        location_id: 0,
        date_key: '',
        kind: 'overview',
        marker: '',
        message_id: targetId,
        state: 'live',
        sent_at: now,
      });
      result.edited = 1;
      return result;
    }
    if (status === 'gone') {
      const row = await store.getMessageByMarker(chatId, 0, 'overview', '');
      if (row) await store.deleteMessageRow(row.id);
      targetId = null;
    }
  }

  // 4) Повідомлення немає (або користувач його видалив) — створюємо нове.
  const messageId = await sendOverview(tg, chatId, model, keyboard);
  if (messageId) {
    await store.upsertMessage({
      chat_id: chatId,
      location_id: 0,
      date_key: '',
      kind: 'overview',
      marker: '',
      message_id: messageId,
      state: 'live',
      sent_at: now,
    });
    result.sent = 1;
  }
  return result;
}

export { cleanupLegacyCards };
export default syncOverviewMessage;
