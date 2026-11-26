-- Схема D1 для нового воркера @PogodaAlert_bot.
-- Застосовується один раз (CREATE TABLE IF NOT EXISTS — ідемпотентно).

CREATE TABLE IF NOT EXISTS users (
  chat_id       INTEGER PRIMARY KEY,
  lang          TEXT    NOT NULL DEFAULT 'uk',
  enabled       INTEGER NOT NULL DEFAULT 1,
  last_check_at INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    INTEGER NOT NULL,
  name       TEXT,
  lat        REAL    NOT NULL,
  lon        REAL    NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_locations_chat ON locations(chat_id);

CREATE TABLE IF NOT EXISTS settings (
  chat_id      INTEGER PRIMARY KEY,
  interval_min INTEGER NOT NULL DEFAULT 15,
  lead_hours   INTEGER NOT NULL DEFAULT 3,
  quiet_start  INTEGER,
  quiet_end    INTEGER,
  notify_rain  INTEGER NOT NULL DEFAULT 1,
  notify_snow  INTEGER NOT NULL DEFAULT 1,
  notify_storm INTEGER NOT NULL DEFAULT 1,
  notify_wind  INTEGER NOT NULL DEFAULT 1,
  notify_heat  INTEGER NOT NULL DEFAULT 1,
  notify_cold  INTEGER NOT NULL DEFAULT 1,
  min_precip_mm REAL,
  -- Особистий ключ OpenWeatherMap користувача (необов'язковий).
  -- Без нього працюємо лише на Open-Meteo.
  owm_key      TEXT,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
  chat_id    INTEGER NOT NULL,
  topic_key  TEXT    NOT NULL,
  thread_id  INTEGER NOT NULL,
  name       TEXT,
  icon_color INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, topic_key)
);

-- Єдине джерело стану повідомлень: картки прогнозу (kind='forecast', marker='')
-- та попередження (kind='alert', marker='soon:<...>').
CREATE TABLE IF NOT EXISTS messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id      INTEGER NOT NULL,
  location_id  INTEGER NOT NULL,
  date_key     TEXT    NOT NULL,
  kind         TEXT    NOT NULL,
  marker       TEXT    NOT NULL DEFAULT '',
  message_id   INTEGER,
  thread_id    INTEGER,
  state        TEXT    NOT NULL DEFAULT 'live',
  content_hash TEXT,
  sent_at      INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_card
  ON messages(chat_id, location_id, date_key, kind) WHERE marker = '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_alert
  ON messages(chat_id, location_id, kind, marker) WHERE marker <> '';
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(chat_id, location_id);

-- Дедуплікація попереджень (ключі вікон) + lastwin.
CREATE TABLE IF NOT EXISTS sent_keys (
  key          TEXT    PRIMARY KEY,
  chat_id      INTEGER NOT NULL DEFAULT 0,
  location_id  INTEGER NOT NULL DEFAULT 0,
  kind         TEXT    NOT NULL DEFAULT '',
  window_start TEXT    NOT NULL DEFAULT '',
  sent_at      INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sentkeys_exp ON sent_keys(expires_at);

-- Кандидати попереджень (антимиготіння: спершу бачимо, потім підтверджуємо).
CREATE TABLE IF NOT EXISTS candidates (
  key        TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Прапор «треба переставити блок карток» (напр. користувач видалив картку).
CREATE TABLE IF NOT EXISTS reorder_marks (
  chat_id     INTEGER NOT NULL,
  location_id INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (chat_id, location_id)
);

-- Кеш прогнозу Open-Meteo (єдине джерело для stale-логіки).
CREATE TABLE IF NOT EXISTS forecast_cache (
  cache_key  TEXT PRIMARY KEY,
  payload    TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);

-- Тимчасовий стан діалогу (очікуємо геолокацію тощо).
CREATE TABLE IF NOT EXISTS pending (
  chat_id    INTEGER PRIMARY KEY,
  action     TEXT NOT NULL,
  payload    TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS locks (
  name        TEXT PRIMARY KEY,
  acquired_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v TEXT
);
