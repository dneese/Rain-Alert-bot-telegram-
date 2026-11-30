# AGENTS.md — Rain-Alert-bot-telegram- (Worker @PogodaAlert_bot)

## Загальна інформація
- Репозиторій: `https://github.com/dneese/Rain-Alert-bot-telegram-`
- Бот: `@PogodaAlert_bot` (токен у CF secrets `TELEGRAM_BOT_TOKEN`, не публікувати)
- Worker: `rain-alert-bot` на `https://rain-alert-bot.kikikiska.workers.dev`
- D1 база: `pogoda-alert-db` (`55c77f38-7636-452c-8698-ac32a9dfaabb`)
- Cron: `*/15 * * * *` (кожні 15 хвилин)
- Вебхук: `https://rain-alert-bot.kikikiska.workers.dev/webhook` (secret `WEBHOOK_SECRET`)
- `BOT_VERSION = "3.1.0"` (wrangler.rain.toml)

## Структура проєкту (після наведення порядку)
Залишено лише `src/` (ESM Cloudflare Worker). Видалені дублікати:
- `pogoda/` — старий CommonJS-бот
- `rain/` — інша версія бота
- `wn3/` — третя версія бота
- `worker-src.js` — пошкоджений файл (у `scheduled` посилався на невизначені змінні)

Едине джерело правди: `src/index.js` (точка входу Worker).

## Ключові файли
- `src/index.js` — точка входу: `fetch` (health, webhook, admin endpoints), `scheduled` (cron)
- `src/app.js` — обробка апдейтів Telegram (команди, кнопки, геолокація)
- `src/config.js` — конфігурація (пороги, TTL, квоти)
- `src/forecast/analyze.js` — аналіз прогнозу Open-Meteo (класифікація годин, вікна небезпеки)
- `src/forecast/openmeteo.js` — завантаження прогнозу з Open-Meteo (кластеризація, кеш)
- `src/forecast/owm.js` — OpenWeatherMap (персональний ключ користувача)
- `src/alerts/runner.js` — головний цикл перевірки прогнозу (cron + ручне оновлення)
- `src/alerts/soon.js` — попередження «заздалегідь» (soon windows)
- `src/alerts/overview.js` — огляд небезпечних явищ (одне повідомлення на чат, таблиця)
- `src/alerts/block.js` — синхронізація повідомлення-огляду (edit in place)
- `src/state/db.js` — Store для D1 (користувачі, локації, повідомлення, кеш, дедуплікація)
- `src/ui/screens.js` — екрани бота (дашборд, налаштування, nowcast, огляд)
- `src/rich.js` — модель Rich Messages + рендерери (rich і simple fallback)
- `src/i18n/locales/uk.js` — українська локалізація
- `src/state/schema.sql` — схема D1 (users, locations, settings, messages, sent_keys, candidates, forecast_cache, locks, pending, meta)

## Пороги небезпеки (узгоджені з Apps Script-ботом)
Дивитись `src/config.js`, секція `thresholds`:
- Дощ: ≥0.5 мм/год (жовтий), ≥2.5 мм/год (помаранчевий), ≥8 мм/год (червоний)
- Сніг: ≥0.5 см/год (жовтий), ≥2 см/год (помаранчевий), ≥5 см/год (червоний)
- Вітер: ≥50 км/год (жовтий, 14 м/с), ≥72 км/год (помаранчевий, 20 м/с), ≥90 км/год (червоний, 25 м/с)
- Спека: ≥33 °C (жовтий), ≥35 °C (помаранчевий), ≥39 °C (червоний)
- Мороз: ≤−15 °C (жовтий), ≤−20 °C (помаранчевий), ≤−26 °C (червоний)
- Туман: ≤500 м видимість

## Логіка сповіщень
- `findSoonWindows()` — всі небезпеки (дощ, сніг, гроза, вітер, спека, холод) у вікні `lead_hours`
- `findDangerWindows()` — вітер/жара/холод/гроза на найближчі 24 години
- Дедуплікація через `sent_keys` + `candidates` (кандидат → підтвердження через `candidateDelayMs` 10 хв)
- `lastwin` — не нагадувати двічі про те саме вікно
- Тиші години (`quiet_start`/`quiet_end`) — пропуск сповіщень
- Картка огляду — одне на чат, редагується в place (`syncOverviewMessage`)
- Старі картки прогнозу прибираються cron'ем (`cleanupLegacyCards`)

## Дизайн повідомлень (Rich Messages)
- Огляд небезпеки — таблиця Rich Messages `table` з заголовками: Дата | Час | Явище | Рівень | Деталі
- Рівні небезпеки: 🟡 жовтий, 🟠 помаранчевий, 🔴 червоний
- Дати з форматом ДД.ММ (Сьогодні (27.11), Завтра (28.11))
- Простий fallback (`renderSimple`) — таблиця перетворюється на текстовий список
- Кнопки: `tg-button-row` з `callback_data` для inline-кнопок

## Як тестувати
- `npm test` — всі 79 тестів повинні пройти
- `npx wrangler deploy -c wrangler.rain.toml` — деплой на Worker
- `npx wrangler secret put <NAME> -c wrangler.rain.toml` — додати секрет

## Важливе
- НЕ змішувати з Apps Script-ботом (Код.js в ClaspProjects)
- НЕ додавати дублікати коду (pogoda/, rain/, wn3/) — лише src/
- Пороги мають бути узгоджені з Apps Script-ботом
- Вебхук-URL не змінювати без оновлення Telegram setWebhook
