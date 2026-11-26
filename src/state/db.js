// Робота з D1: репозиторії для користувачів, локацій, налаштувань,
// тем, повідомлень, дедуплікації, кешу прогнозу та м'ютексів.

const now = () => Date.now();

export class Store {
  constructor(db) {
    this.db = db;
  }

  // ---------- users ----------

  async getUser(chatId) {
    const row = await this.db.prepare('SELECT * FROM users WHERE chat_id = ?').bind(chatId).first();
    return row || null;
  }

  async ensureUser(chatId, lang = 'uk') {
    const ts = now();
    await this.db.prepare(
      `INSERT INTO users (chat_id, lang, enabled, last_check_at, created_at, updated_at)
       VALUES (?, ?, 1, 0, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET lang = excluded.lang, updated_at = excluded.updated_at`,
    ).bind(chatId, lang, ts, ts).run();
    return this.getUser(chatId);
  }

  async updateUser(chatId, patch) {
    const fields = [];
    const values = [];
    for (const [key, value] of Object.entries(patch || {})) {
      if (!['lang', 'enabled', 'last_check_at'].includes(key)) continue;
      fields.push(`${key} = ?`);
      values.push(value);
    }
    if (!fields.length) return;
    fields.push('updated_at = ?');
    values.push(now(), chatId);
    await this.db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE chat_id = ?`).bind(...values).run();
  }

  async listEnabledUsers() {
    const res = await this.db.prepare('SELECT * FROM users WHERE enabled = 1').all();
    return res.results || [];
  }

  async listAllUsers() {
    const res = await this.db.prepare('SELECT * FROM users').all();
    return res.results || [];
  }

  async markChecked(chatId, ts = now()) {
    await this.db.prepare('UPDATE users SET last_check_at = ? WHERE chat_id = ?').bind(ts, chatId).run();
  }

  // ---------- settings ----------

  async getSettings(chatId) {
    const row = await this.db.prepare('SELECT * FROM settings WHERE chat_id = ?').bind(chatId).first();
    if (row) return row;
    const ts = now();
    await this.db.prepare(
      `INSERT INTO settings (chat_id, interval_min, lead_hours, notify_rain, notify_snow,
        notify_storm, notify_wind, notify_heat, notify_cold, updated_at)
       VALUES (?, 15, 3, 1, 1, 1, 1, 1, 1, ?)
       ON CONFLICT(chat_id) DO NOTHING`,
    ).bind(chatId, ts).run();
    return this.db.prepare('SELECT * FROM settings WHERE chat_id = ?').bind(chatId).first();
  }

  async saveSettings(chatId, patch) {
    const allowed = [
      'interval_min', 'lead_hours', 'quiet_start', 'quiet_end',
      'notify_rain', 'notify_snow', 'notify_storm', 'notify_wind', 'notify_heat', 'notify_cold',
      'min_precip_mm', 'owm_key',
    ];
    const fields = [];
    const values = [];
    for (const key of allowed) {
      if (!(key in (patch || {}))) continue;
      fields.push(`${key} = ?`);
      values.push(patch[key]);
    }
    if (!fields.length) return this.getSettings(chatId);
    fields.push('updated_at = ?');
    values.push(now(), chatId);
    await this.db.prepare(`UPDATE settings SET ${fields.join(', ')} WHERE chat_id = ?`).bind(...values).run();
    return this.getSettings(chatId);
  }

  // ---------- locations ----------

  async listLocations(chatId) {
    const res = await this.db.prepare(
      'SELECT * FROM locations WHERE chat_id = ? ORDER BY is_default DESC, id ASC',
    ).bind(chatId).all();
    return res.results || [];
  }

  async listAllLocations() {
    const res = await this.db.prepare('SELECT * FROM locations ORDER BY id ASC').all();
    return res.results || [];
  }

  async getLocation(chatId, id) {
    const row = await this.db.prepare('SELECT * FROM locations WHERE chat_id = ? AND id = ?')
      .bind(chatId, id).first();
    return row || null;
  }

  async addLocation(chatId, name, lat, lon, makeDefault = false) {
    const ts = now();
    const existing = await this.listLocations(chatId);
    if (makeDefault || existing.length === 0) {
      await this.db.prepare('UPDATE locations SET is_default = 0 WHERE chat_id = ?').bind(chatId).run();
    }
    const res = await this.db.prepare(
      'INSERT INTO locations (chat_id, name, lat, lon, is_default, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(chatId, name || null, lat, lon, makeDefault || existing.length === 0 ? 1 : 0, ts).run();
    return res.meta ? res.meta.last_row_id : null;
  }

  async deleteLocation(chatId, id) {
    await this.db.prepare('DELETE FROM locations WHERE chat_id = ? AND id = ?').bind(chatId, id).run();
    await this.db.prepare('DELETE FROM messages WHERE chat_id = ? AND location_id = ?').bind(chatId, id).run();
    await this.db.prepare('DELETE FROM reorder_marks WHERE chat_id = ? AND location_id = ?').bind(chatId, id).run();
  }

  async setDefaultLocation(chatId, id) {
    await this.db.prepare('UPDATE locations SET is_default = 0 WHERE chat_id = ?').bind(chatId).run();
    await this.db.prepare('UPDATE locations SET is_default = 1 WHERE chat_id = ? AND id = ?').bind(chatId, id).run();
  }

  // ---------- topics ----------

  async getTopics(chatId) {
    const res = await this.db.prepare('SELECT * FROM topics WHERE chat_id = ?').bind(chatId).all();
    const map = {};
    for (const row of res.results || []) map[row.topic_key] = row;
    return map;
  }

  async upsertTopic(chatId, topicKey, threadId, name, iconColor) {
    await this.db.prepare(
      `INSERT INTO topics (chat_id, topic_key, thread_id, name, icon_color, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(chat_id, topic_key) DO UPDATE SET
         thread_id = excluded.thread_id,
         name = excluded.name,
         icon_color = excluded.icon_color,
         updated_at = excluded.updated_at`,
    ).bind(chatId, topicKey, threadId, name || null, iconColor || null, now()).run();
  }

  async deleteTopic(chatId, topicKey) {
    await this.db.prepare('DELETE FROM topics WHERE chat_id = ? AND topic_key = ?').bind(chatId, topicKey).run();
  }

  // ---------- messages (картки й попередження) ----------

  async listCards(chatId, locationId) {
    const res = await this.db.prepare(
      `SELECT * FROM messages WHERE chat_id = ? AND location_id = ? AND kind = 'forecast' AND marker = ''
       ORDER BY date_key ASC`,
    ).bind(chatId, locationId).all();
    return res.results || [];
  }

  async listMessages(chatId, locationId) {
    const res = await this.db.prepare(
      'SELECT * FROM messages WHERE chat_id = ? AND location_id = ? ORDER BY id ASC',
    ).bind(chatId, locationId).all();
    return res.results || [];
  }

  async getMessageByMarker(chatId, locationId, kind, marker) {
    const row = await this.db.prepare(
      'SELECT * FROM messages WHERE chat_id = ? AND location_id = ? AND kind = ? AND marker = ?',
    ).bind(chatId, locationId, kind, marker).first();
    return row || null;
  }

  // SQLite не дозволяє вказувати partial-індекси (WHERE marker='') як ціль
  // ON CONFLICT, тому картки й попередження пишемо через явний
  // SELECT → UPDATE/INSERT. Унікальність гарантують idx_messages_card/alert.
  async upsertMessage(row) {
    const ts = now();
    const isCard = !row.marker;
    const kind = row.kind || (isCard ? 'forecast' : 'alert');
    const marker = row.marker || '';
    const dateKey = row.date_key || '';

    const existing = isCard
      ? await this.db.prepare(
        `SELECT id FROM messages
         WHERE chat_id = ? AND location_id = ? AND date_key = ? AND kind = ? AND marker = ''`,
      ).bind(row.chat_id, row.location_id, dateKey, kind).first()
      : await this.db.prepare(
        `SELECT id FROM messages
         WHERE chat_id = ? AND location_id = ? AND kind = ? AND marker = ?`,
      ).bind(row.chat_id, row.location_id, kind, marker).first();

    if (existing) {
      await this.db.prepare(
        `UPDATE messages SET
           message_id = ?, thread_id = ?, state = ?, content_hash = ?, sent_at = ?, updated_at = ?
         WHERE id = ?`,
      ).bind(
        row.message_id || null, row.thread_id || null, row.state || 'live',
        row.content_hash || null, row.sent_at || ts, ts, existing.id,
      ).run();
      return existing.id;
    }

    const res = await this.db.prepare(
      `INSERT INTO messages (chat_id, location_id, date_key, kind, marker, message_id, thread_id,
        state, content_hash, sent_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      row.chat_id, row.location_id, dateKey, kind, marker,
      row.message_id || null, row.thread_id || null, row.state || 'live',
      row.content_hash || null, row.sent_at || ts, ts,
    ).run();
    return res && res.meta ? res.meta.last_row_id : null;
  }

  async deleteMessageRow(id) {
    await this.db.prepare('DELETE FROM messages WHERE id = ?').bind(id).run();
  }

  async markMessageDead(id) {
    await this.db.prepare("UPDATE messages SET state = 'dead', updated_at = ? WHERE id = ?")
      .bind(now(), id).run();
  }

  async pruneMessages(olderThanMs) {
    const cutoff = now() - olderThanMs;
    await this.db.prepare(
      `DELETE FROM messages
       WHERE (state = 'dead' AND updated_at < ?)
          OR (sent_at < ? AND kind = 'alert')`,
    ).bind(cutoff, cutoff).run();
  }

  // ---------- дедуплікація ----------

  async getSentKey(key) {
    const row = await this.db.prepare('SELECT * FROM sent_keys WHERE key = ?').bind(key).first();
    return row || null;
  }

  async putSentKey(key, meta = {}, ts = now()) {
    const ttl = meta.ttlMs || 48 * 60 * 60 * 1000;
    await this.db.prepare(
      `INSERT INTO sent_keys (key, chat_id, location_id, kind, window_start, sent_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         sent_at = excluded.sent_at,
         expires_at = excluded.expires_at,
         window_start = excluded.window_start`,
    ).bind(
      key,
      meta.chat_id || 0,
      meta.location_id || 0,
      meta.kind || '',
      meta.window_start || '',
      ts,
      ts + ttl,
    ).run();
  }

  async pruneSentKeys() {
    await this.db.prepare('DELETE FROM sent_keys WHERE expires_at < ?').bind(now()).run();
    await this.db.prepare('DELETE FROM candidates WHERE expires_at < ?').bind(now()).run();
  }

  // ---------- кандидати попереджень ----------

  async getCandidate(key) {
    const row = await this.db.prepare('SELECT * FROM candidates WHERE key = ?').bind(key).first();
    return row || null;
  }

  async putCandidate(key, ttlMs, ts = now()) {
    await this.db.prepare(
      `INSERT INTO candidates (key, created_at, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET created_at = excluded.created_at, expires_at = excluded.expires_at`,
    ).bind(key, ts, ts + ttlMs).run();
  }

  async deleteCandidate(key) {
    await this.db.prepare('DELETE FROM candidates WHERE key = ?').bind(key).run();
  }

  // ---------- прапор перестановки ----------

  async getReorderMark(chatId, locationId) {
    const row = await this.db.prepare(
      'SELECT * FROM reorder_marks WHERE chat_id = ? AND location_id = ?',
    ).bind(chatId, locationId).first();
    return row || null;
  }

  async setReorderMark(chatId, locationId) {
    await this.db.prepare(
      `INSERT INTO reorder_marks (chat_id, location_id, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(chat_id, location_id) DO UPDATE SET updated_at = excluded.updated_at`,
    ).bind(chatId, locationId, now()).run();
  }

  async clearReorderMark(chatId, locationId) {
    await this.db.prepare('DELETE FROM reorder_marks WHERE chat_id = ? AND location_id = ?')
      .bind(chatId, locationId).run();
  }

  // ---------- кеш прогнозу ----------

  async getCachedForecast(cacheKey) {
    const row = await this.db.prepare('SELECT * FROM forecast_cache WHERE cache_key = ?')
      .bind(cacheKey).first();
    if (!row) return null;
    try {
      return { payload: JSON.parse(row.payload), fetchedAt: row.fetched_at };
    } catch {
      return null;
    }
  }

  async setCachedForecast(cacheKey, payload, fetchedAt = now()) {
    await this.db.prepare(
      `INSERT INTO forecast_cache (cache_key, payload, fetched_at) VALUES (?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at`,
    ).bind(cacheKey, JSON.stringify(payload), fetchedAt).run();
  }

  async pruneCache(keepMs) {
    const cutoff = now() - keepMs;
    await this.db.prepare('DELETE FROM forecast_cache WHERE fetched_at < ?').bind(cutoff).run();
  }

  // ---------- pending ----------

  async getPending(chatId) {
    const row = await this.db.prepare('SELECT * FROM pending WHERE chat_id = ?').bind(chatId).first();
    return row || null;
  }

  async setPending(chatId, action, payload = null, ttlMs = 30 * 60 * 1000) {
    // D1 не вміє біндити об'єкти — зберігаємо payload як JSON-рядок.
    const value = payload === null || payload === undefined
      ? null
      : (typeof payload === 'string' ? payload : JSON.stringify(payload));
    await this.db.prepare(
      `INSERT INTO pending (chat_id, action, payload, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET
         action = excluded.action, payload = excluded.payload, created_at = excluded.created_at`,
    ).bind(chatId, action, value, now()).run();
  }

  async clearPending(chatId) {
    await this.db.prepare('DELETE FROM pending WHERE chat_id = ?').bind(chatId).run();
  }

  // ---------- особистий ключ OpenWeatherMap ----------

  async getOwmKey(chatId) {
    const row = await this.db.prepare('SELECT owm_key FROM settings WHERE chat_id = ?').bind(chatId).first();
    return (row && row.owm_key) || '';
  }

  async setOwmKey(chatId, key) {
    await this.getSettings(chatId);
    await this.db.prepare('UPDATE settings SET owm_key = ?, updated_at = ? WHERE chat_id = ?')
      .bind(key || null, now(), chatId).run();
    return key || '';
  }

  // ---------- м'ютекс ----------

  async acquireLock(name, ttlMs) {
    const ts = now();
    const res = await this.db.prepare(
      `INSERT INTO locks (name, acquired_at) VALUES (?, ?)
       ON CONFLICT(name) DO UPDATE SET acquired_at = excluded.acquired_at
       WHERE locks.acquired_at < ?`,
    ).bind(name, ts, ts - ttlMs).run();
    return Boolean(res && res.meta && res.meta.changes);
  }

  async releaseLock(name) {
    await this.db.prepare('DELETE FROM locks WHERE name = ?').bind(name).run();
  }
}

export default Store;
