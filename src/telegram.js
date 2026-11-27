// Клієнт Telegram Bot API: виклики, ретраї, лімітер, типові операції.

import { renderRich, renderSimple } from './rich.js';

export class TelegramError extends Error {
  constructor(method, description, errorCode, status) {
    super(`Telegram ${method} failed: ${description} (code ${errorCode})`);
    this.name = 'TelegramError';
    this.method = method;
    this.description = description || '';
    this.errorCode = errorCode || 0;
    this.status = status || 0;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Telegram {
  constructor(config) {
    this.token = config.telegram.token;
    this.apiBase = config.telegram.apiBase;
    this.timeoutMs = config.telegram.timeoutMs;
    this.maxRetries = config.telegram.maxRetries;
    this.ratePerSec = config.telegram.messagesPerSecond;
    this._calls = [];
  }

  get enabled() {
    return Boolean(this.token);
  }

  // М'який лімітер: не більше N запитів на секунду.
  async _throttle() {
    const now = Date.now();
    this._calls = this._calls.filter((t) => now - t < 1000);
    if (this._calls.length >= this.ratePerSec) {
      const wait = 1000 - (now - this._calls[0]);
      if (wait > 0) await sleep(wait);
      this._calls = [];
    }
    this._calls.push(Date.now());
  }

  async call(method, body = {}, opts = {}) {
    if (!this.token) throw new TelegramError(method, 'BOT_TOKEN is not configured', 0, 0);
    const retries = opts.retries === undefined ? this.maxRetries : opts.retries;
    let attempt = 0;
    let lastErr = null;

    while (attempt <= retries) {
      attempt += 1;
      await this._throttle();
      try {
        const res = await fetch(`${this.apiBase}/bot${this.token}/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const data = await res.json().catch(() => ({ ok: false, description: 'invalid json' }));

        if (data.ok) return data.result;

        const code = data.error_code || res.status;
        const desc = data.description || `HTTP ${res.status}`;

        // 429 — зачекати retry_after і повторити
        if (code === 429 && attempt <= retries) {
          const retryAfter = Number(data.parameters && data.parameters.retry_after) || 5;
          lastErr = new TelegramError(method, desc, code, res.status);
          await sleep(Math.min(retryAfter, 60) * 1000);
          continue;
        }
        // 5xx — тимчасова помилка сервера
        if (code >= 500 && attempt <= retries) {
          lastErr = new TelegramError(method, desc, code, res.status);
          await sleep(500 * attempt);
          continue;
        }
        throw new TelegramError(method, desc, code, res.status);
      } catch (err) {
        if (err instanceof TelegramError) {
          if (err.errorCode === 429 && attempt <= retries) continue;
          throw err;
        }
        // Мережева помилка / таймаут
        lastErr = err;
        if (attempt <= retries) {
          await sleep(400 * attempt);
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new TelegramError(method, 'unknown error', 0, 0);
  }

  sendMessage(chatId, text, opts = {}) {
    const body = { chat_id: chatId, text, parse_mode: opts.parse_mode || 'HTML' };
    if (opts.reply_markup) body.reply_markup = opts.reply_markup;
    if (opts.disable_notification) body.disable_notification = true;
    if (opts.disable_web_page_preview) body.disable_web_page_preview = true;
    if (opts.link_preview_options) body.link_preview_options = opts.link_preview_options;
    return this.call('sendMessage', body);
  }

  editMessageText(chatId, messageId, text, opts = {}) {
    const body = {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: opts.parse_mode || 'HTML',
    };
    if (opts.reply_markup) body.reply_markup = opts.reply_markup;
    if (opts.disable_web_page_preview) body.disable_web_page_preview = true;
    if (opts.link_preview_options) body.link_preview_options = opts.link_preview_options;
    return this.call('editMessageText', body);
  }

  // ---------- Rich Messages (Bot API 10.1+) ----------

  // draft_id має бути НЕНУЛЬОВИМ цілим числом. Повторне використання того
  // самого id анімує чернетку (streaming), тому для кожної операції
  // генеруємо новий.
  nextDraftId() {
    this._draftSeq = (this._draftSeq || 0) + 1;
    // 31-бітний ненульовий ідентифікатор (максимум int32 у Telegram).
    const base = Date.now() % 2000000000;
    return (base + this._draftSeq) % 2000000000 || 1;
  }

  sendRichMessage(chatId, richMessage, opts = {}) {
    const body = { chat_id: chatId, rich_message: richMessage };
    if (opts.reply_markup) body.reply_markup = opts.reply_markup;
    if (opts.disable_notification) body.disable_notification = true;
    return this.call('sendRichMessage', body);
  }

  // Чернетка (streaming preview): ephemeral, живе 30 секунд.
  // Фінальний результат все одно треба надіслати через sendMessage/sendRichMessage.
  sendRichMessageDraft(chatId, draftId, richMessage, opts = {}) {
    const body = {
      chat_id: chatId,
      draft_id: draftId || this.nextDraftId(),
      rich_message: richMessage,
    };
    if (opts.can_stop) body.can_stop = true;
    if (opts.keep_on_stop) body.keep_on_stop = true;
    return this.call('sendRichMessageDraft', body);
  }

  sendMessageDraft(chatId, draftId, text, opts = {}) {
    const body = {
      chat_id: chatId,
      draft_id: draftId || this.nextDraftId(),
      text: text === null || text === undefined ? '' : String(text),
      parse_mode: opts.parse_mode || 'HTML',
    };
    if (opts.can_stop) body.can_stop = true;
    if (opts.keep_on_stop) body.keep_on_stop = true;
    return this.call('sendMessageDraft', body);
  }

  // «Думаю…» — чернетка з індикатором. Не кидаємо помилку, якщо API
  // ще не підтримує чернетки: бот має відповісти в любому разі.
  async sendThinkingDraft(chatId, opts = {}) {
    const draftId = opts.draftId || this.nextDraftId();
    try {
      await this.sendRichMessageDraft(chatId, draftId, { html: '<tg-thinking>Thinking...</tg-thinking>' }, opts);
      return draftId;
    } catch (err) {
      console.warn(`[telegram] чернетка недоступна: ${err.description || err.message}`);
      return 0;
    }
  }

  // Надсилає модель контенту: спершу Rich Message, якщо не підтримується —
  // звичайне повідомлення (щоб бот ніколи не «мовчав»).
  async sendModel(chatId, model, opts = {}) {
    const richHtml = renderRich(model);
    if (richHtml) {
      try {
        return await this.sendRichMessage(chatId, { html: richHtml }, opts);
      } catch (err) {
        const code = err && err.errorCode;
        if (code !== 400 && code !== 404 && code !== 405) throw err;
        // 400 — Telegram відхилив клавіатуру або формат. Пробуємо ще раз
        // без клавіатури: краще повідомлення без кнопок, ніж помилка в чаті.
        if (code === 400 && opts.reply_markup) {
          try {
            return await this.sendRichMessage(chatId, { html: richHtml }, { ...opts, reply_markup: undefined });
          } catch {
            // йдемо у звичайне повідомлення
          }
        }
      }
    }
    try {
      return await this.sendMessage(chatId, renderSimple(model) || '…', {
        ...opts,
        parse_mode: 'HTML',
      });
    } catch (err) {
      if (err && err.errorCode === 400 && opts.reply_markup) {
        return this.sendMessage(chatId, renderSimple(model) || '…', {
          ...opts,
          reply_markup: undefined,
          parse_mode: 'HTML',
        });
      }
      throw err;
    }
  }

  // Редагує повідомлення, зберігаючи rich-формат (якщо можливо).
  async editModel(chatId, messageId, model, opts = {}) {
    const richHtml = renderRich(model);
    if (richHtml) {
      try {
        return await this.call('editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          rich_message: { html: richHtml },
          ...(opts.reply_markup ? { reply_markup: opts.reply_markup } : {}),
        });
      } catch (err) {
        const code = err && err.errorCode;
        if (code !== 400 && code !== 404 && code !== 405) throw err;
        if (code === 400 && opts.reply_markup) {
          try {
            return await this.call('editMessageText', {
              chat_id: chatId,
              message_id: messageId,
              rich_message: { html: richHtml },
            });
          } catch {
            // йдемо у звичайне повідомлення
          }
        }
      }
    }
    try {
      return await this.editMessageText(chatId, messageId, renderSimple(model) || '…', {
        ...opts,
        parse_mode: 'HTML',
      });
    } catch (err) {
      if (err && err.errorCode === 400 && opts.reply_markup) {
        return this.editMessageText(chatId, messageId, renderSimple(model) || '…', {
          ...opts,
          reply_markup: undefined,
          parse_mode: 'HTML',
        });
      }
      throw err;
    }
  }

  // Видалення повідомлення з обліком ліміту Telegram (48 годин).
  // status: deleted | gone | dead | error
  async deleteMessage(chatId, messageId) {
    try {
      await this.call('deleteMessage', { chat_id: chatId, message_id: messageId });
      return { status: 'deleted' };
    } catch (err) {
      const desc = String(err.description || '').toLowerCase();
      if (desc.includes('message to delete not found') || desc.includes('message not found')) {
        return { status: 'gone', description: err.description };
      }
      if (desc.includes('message can\'t be deleted') || desc.includes("message can't be deleted") || desc.includes('too old')) {
        return { status: 'dead', description: err.description };
      }
      return { status: 'error', description: err.description || err.message };
    }
  }

  answerCallbackQuery(id, text = '', showAlert = false) {
    return this.call('answerCallbackQuery', {
      callback_query_id: id,
      text: text ? String(text).slice(0, 200) : undefined,
      show_alert: Boolean(showAlert),
    });
  }

  sendChatAction(chatId, action = 'typing') {
    return this.call('sendChatAction', { chat_id: chatId, action });
  }

  setMyCommands(commands, languageCode) {
    const body = { commands };
    if (languageCode) body.language_code = languageCode;
    return this.call('setMyCommands', body);
  }

  setMySettings(settings = {}) {
    const body = {};
    const allowed = [
      'supports_inline_queries', 'inline_query_placeholder', 'needs_inline_query_location',
      'inline_feedback_share_denominator', 'can_join_groups', 'can_read_all_group_messages',
      'can_connect_to_business', 'can_manage_bots', 'supports_guest_queries',
      'supports_join_request_queries', 'has_topics_enabled', 'allows_users_to_create_topics',
      'has_topic_sidebar', 'can_communicate_with_bots', 'callback_query_mode',
    ];
    for (const key of allowed) {
      if (settings[key] !== undefined) body[key] = settings[key];
    }
    return this.call('setMySettings', body);
  }

  setMyName(name, languageCode) {
    const body = { name };
    if (languageCode) body.language_code = languageCode;
    return this.call('setMyName', body);
  }

  setMyDescription(description, languageCode) {
    const body = { description };
    if (languageCode) body.language_code = languageCode;
    return this.call('setMyDescription', body);
  }

  setMyShortDescription(shortDescription, languageCode) {
    const body = { short_description: shortDescription };
    if (languageCode) body.language_code = languageCode;
    return this.call('setMyShortDescription', body);
  }

  setWebhook(url, opts = {}) {
    const body = { url };
    if (opts.secretToken) body.secret_token = opts.secretToken;
    if (opts.allowedUpdates) body.allowed_updates = opts.allowedUpdates;
    if (opts.dropPendingUpdates) body.drop_pending_updates = true;
    return this.call('setWebhook', body);
  }

  getWebhookInfo() {
    return this.call('getWebhookInfo', {});
  }

  getMe() {
    return this.call('getMe', {});
  }
}

export default Telegram;
