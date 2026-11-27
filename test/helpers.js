// Тестові заглушки: сховище D1 у пам'яті та Telegram-клієнт.

import { DatabaseSync } from 'node:sqlite';
import { renderSimple } from '../src/rich.js';

export class FakeStore {
  constructor(opts = {}) {
    this.messages = [];
    this.sentKeys = new Map();
    this.candidates = new Map();
    this.reorder = new Set();
    this.nextId = 1;
    this.users = opts.users || [];
    this.locations = opts.locations || [];
    this.settings = new Map(opts.settings || []);
    this.cache = new Map(opts.cache || []);
    this.pending = new Map();
    this.nextLocationId = 100;
  }

  // ---------- users / locations / settings ----------

  async getUser(chatId) {
    return this.users.find((u) => u.chat_id === chatId) || null;
  }

  async ensureUser(chatId, lang = 'uk') {
    let user = this.users.find((u) => u.chat_id === chatId);
    if (!user) {
      user = { chat_id: chatId, lang, enabled: 1 };
      this.users.push(user);
    }
    return user;
  }

  async updateUser(chatId, patch) {
    const user = this.users.find((u) => u.chat_id === chatId);
    if (user) Object.assign(user, patch);
  }

  async listEnabledUsers() {
    return this.users.filter((u) => u.enabled === 1 || u.enabled === true);
  }

  async listAllUsers() {
    return this.users;
  }

  async listLocations(chatId) {
    return this.locations.filter((l) => l.chat_id === chatId);
  }

  async listAllLocations() {
    return this.locations;
  }

  async addLocation(chatId, name, lat, lon, makeDefault = false) {
    const existing = this.locations.filter((l) => l.chat_id === chatId);
    if (makeDefault || existing.length === 0) {
      for (const l of existing) l.is_default = 0;
    }
    const loc = {
      id: this.nextLocationId++,
      chat_id: chatId,
      name: name || null,
      lat,
      lon,
      is_default: makeDefault || existing.length === 0 ? 1 : 0,
    };
    this.locations.push(loc);
    return loc.id;
  }

  async deleteLocation(chatId, id) {
    this.locations = this.locations.filter((l) => !(l.chat_id === chatId && l.id === id));
    this.messages = this.messages.filter((m) => !(m.chat_id === chatId && m.location_id === id));
  }

  async setDefaultLocation(chatId, id) {
    for (const l of this.locations.filter((x) => x.chat_id === chatId)) {
      l.is_default = l.id === id ? 1 : 0;
    }
  }

  async markChecked() {}

  async getSettings(chatId) {
    if (!this.settings.has(chatId)) {
      this.settings.set(chatId, {
        chat_id: chatId,
        interval_min: 15,
        lead_hours: 3,
        quiet_start: null,
        quiet_end: null,
        notify_rain: 1,
        notify_snow: 1,
        notify_storm: 1,
        notify_wind: 1,
        notify_heat: 1,
        notify_cold: 1,
      });
    }
    return this.settings.get(chatId);
  }

  async saveSettings(chatId, patch) {
    const current = await this.getSettings(chatId);
    Object.assign(current, patch);
    this.settings.set(chatId, current);
    return current;
  }

  // ---------- pending ----------

  async getPending(chatId) {
    return this.pending.get(chatId) || null;
  }

  async setPending(chatId, action, payload = null) {
    const value = payload === null || payload === undefined
      ? null
      : (typeof payload === 'string' ? payload : JSON.stringify(payload));
    this.pending.set(chatId, { chat_id: chatId, action, payload: value, created_at: Date.now() });
  }

  async clearPending(chatId) {
    this.pending.delete(chatId);
  }

  // ---------- особистий ключ OWM ----------

  async getOwmKey(chatId) {
    const s = await this.getSettings(chatId);
    return s.owm_key || '';
  }

  async setOwmKey(chatId, key) {
    const s = await this.getSettings(chatId);
    s.owm_key = key || null;
    this.settings.set(chatId, s);
    return key || '';
  }

  // ---------- кеш прогнозу ----------

  async getCachedForecast(cacheKey) {
    return this.cache.get(cacheKey) || null;
  }

  async setCachedForecast(cacheKey, payload, fetchedAt = Date.now()) {
    this.cache.set(cacheKey, { payload, fetchedAt });
  }

  async listCards(chatId, locationId) {
    return this.messages
      .filter((m) => m.chat_id === chatId && m.location_id === locationId
        && m.kind === 'forecast' && m.marker === '')
      .sort((a, b) => (a.date_key < b.date_key ? -1 : 1));
  }

  async listLegacyCards(chatId) {
    return this.messages
      .filter((m) => m.chat_id === chatId && m.kind === 'forecast' && m.marker === '')
      .sort((a, b) => a.id - b.id);
  }

  async listMessages(chatId, locationId) {
    return this.messages
      .filter((m) => m.chat_id === chatId && m.location_id === locationId)
      .sort((a, b) => a.id - b.id);
  }

  async getMessageByMarker(chatId, locationId, kind, marker) {
    return this.messages.find((m) => (
      m.chat_id === chatId && m.location_id === locationId
      && m.kind === kind && (m.marker || '') === (marker || '')
    )) || null;
  }

  async upsertMessage(row) {
    // Унікальний ключ картки — (chat, location, date_key, kind), як у D1.
    const existing = this.messages.find((m) => (
      m.chat_id === row.chat_id
      && m.location_id === row.location_id
      && m.kind === (row.kind || 'forecast')
      && m.marker === (row.marker || '')
      && ((row.marker || '') !== '' || m.date_key === row.date_key)
    ));
    const merged = {
      ...(existing || {}),
      ...row,
      id: existing ? existing.id : this.nextId++,
      sent_at: row.sent_at || Date.now(),
    };
    if (existing) {
      this.messages[this.messages.indexOf(existing)] = merged;
    } else {
      this.messages.push(merged);
    }
    return merged;
  }

  async deleteMessageRow(id) {
    this.messages = this.messages.filter((m) => m.id !== id);
  }

  async markMessageDead(id) {
    const m = this.messages.find((x) => x.id === id);
    if (m) m.state = 'dead';
  }

  async getSentKey(key) {
    return this.sentKeys.get(key) || null;
  }

  async putSentKey(key, meta = {}, ts = Date.now()) {
    this.sentKeys.set(key, {
      key,
      chat_id: meta.chat_id || 0,
      location_id: meta.location_id || 0,
      kind: meta.kind || '',
      window_start: meta.window_start || '',
      sent_at: ts,
      expires_at: ts + (meta.ttlMs || 0),
    });
  }

  async getCandidate(key) {
    return this.candidates.get(key) || null;
  }

  async putCandidate(key, ttlMs, ts = Date.now()) {
    this.candidates.set(key, { key, created_at: ts, expires_at: ts + ttlMs });
  }

  async deleteCandidate(key) {
    this.candidates.delete(key);
  }

  async getReorderMark(chatId, locationId) {
    return this.reorder.has(`${chatId}:${locationId}`) ? { chat_id: chatId, location_id: locationId } : null;
  }

  async setReorderMark(chatId, locationId) {
    this.reorder.add(`${chatId}:${locationId}`);
  }

  async clearReorderMark(chatId, locationId) {
    this.reorder.delete(`${chatId}:${locationId}`);
  }
}

// Адаптер D1-інтерфейсу поверх node:sqlite — щоб тести перевіряли
// справжні SQL-запити Store (зокрема ON CONFLICT).
export function makeSqliteDb() {
  const raw = new DatabaseSync(':memory:');
  const wrap = (stmt, args) => ({
    first: async () => stmt.get(...args) ?? null,
    all: async () => ({ results: stmt.all(...args) }),
    run: async () => {
      const r = stmt.run(...args);
      return {
        success: true,
        meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) },
      };
    },
  });
  return {
    raw,
    exec: (sql) => raw.exec(sql),
    prepare(sql) {
      const stmt = raw.prepare(sql);
      return {
        bind: (...args) => wrap(stmt, args),
        ...wrap(stmt, []),
      };
    },
  };
}

export class FakeTelegram {
  constructor(opts = {}) {
    this.sent = [];
    this.edited = [];
    this.deleted = [];
    this.undeletable = new Set(opts.undeletable || []);
    this.missingMessages = new Set(opts.missingMessages || []);
    this.nextMessageId = 1000;
  }

  async sendMessage(chatId, text, opts = {}) {
    const message_id = this.nextMessageId++;
    this.sent.push({ chatId, text, message_id, ...opts });
    return { message_id, chat: { id: chatId }, text };
  }

  // Rich-повідомлення: у тестах рендеримо модель у простий HTML.
  async sendModel(chatId, model, opts = {}) {
    return this.sendMessage(chatId, renderSimple(model), opts);
  }

  async editModel(chatId, messageId, model, opts = {}) {
    return this.editMessageText(chatId, messageId, renderSimple(model), opts);
  }

  async editMessageText(chatId, messageId, text, opts = {}) {
    if (this.missingMessages.has(messageId)) {
      const err = new Error('Bad Request: message to edit not found');
      err.description = 'Bad Request: message to edit not found';
      throw err;
    }
    this.edited.push({ chatId, messageId, text, ...opts });
    return { message_id: messageId };
  }

  async deleteMessage(chatId, messageId) {
    if (this.undeletable.has(messageId)) return { status: 'dead', description: "message can't be deleted" };
    this.deleted.push({ chatId, messageId });
    return { status: 'deleted' };
  }

  async answerCallbackQuery() {
    return true;
  }

  // Чернетка (streaming preview)
  async sendThinkingDraft(chatId, opts = {}) {
    this.drafts = this.drafts || [];
    this.drafts.push({ chatId, ...opts });
    return 1;
  }
}

export function makeConfig(overrides = {}) {
  return {
    version: '2.0.0-test',
    telegram: { token: 'test', apiBase: 'https://api.telegram.org', timeoutMs: 1000, maxRetries: 0, messagesPerSecond: 1000 },
    forecast: {
      days: 3, cacheTtlMs: 7200000, cacheKeepMs: 21600000, clusterGrid: 0.1,
      maxCoordsPerRequest: 50, timeoutMs: 1000, retries: 0, fallbackTz: 'Europe/Kyiv',
      manualRefreshMs: 900000,
    },
    owm: {
      timeoutMs: 1000,
      cacheTtlMs: 3600000, cacheKeepMs: 10800000, manualRefreshMs: 900000,
    },
    alerts: {
      soonWindowHours: 3, candidateDelayMs: 600000, cardTtlHours: 36, cardDeadHours: 47,
      staleStampMs: 21600000, futureStaleMs: 43200000, sendConcurrency: 10,
      cronLockMs: 600000, defaultIntervalMin: 15, maxIntervalMin: 120,
      defaultLeadHours: 3, maxLeadHours: 12,
    },
    thresholds: {
      rainMm: 0.15, rainOrangeMm: 3, rainRedMm: 8,
      snowCm: 0.2, snowOrangeCm: 2, snowRedCm: 5,
      windYellowKmh: 50, windOrangeKmh: 70, windRedKmh: 90,
      heatYellowC: 30, heatOrangeC: 35, heatRedC: 39,
      coldYellowC: -12, coldOrangeC: -20, coldRedC: -26,
      fogM: 500,
    },
    ...overrides,
  };
}
