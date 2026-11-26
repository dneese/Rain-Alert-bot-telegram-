# PogodaAlert — Telegram-бот попереджень про небезпечну погоду

**[@PogodaAlert_bot](https://t.me/PogodaAlert_bot)** — сучасний бот попереджень
про погоду на Cloudflare Workers + D1 + Telegram Bot API 10.5.

Головна ідея: бот **не спамить картками прогнозу**. Він пише тільки тоді,
коли є небезпечне явище (дощ, сніг, гроза, сильний вітер, жара, мороз) —
і заздалегідь. Картки прогнозу створюються лише за запитом користувача.

---

## Можливості

| Фіча | Деталі |
|---|---|
| Попередження | Тільки про небезпечні явища, з дедуплікацією (без повторів) |
| Nowcast «Виходити зараз?» | `/now` — дощ почнеться за N хв / припиниться о HH:MM, міні-графік 8×15 хв, вердикт `go_now / wait / take_umbrella / stay_home / go` |
| Персональний OWM-ключ | Кожен користувач вводить **свій** ключ OpenWeatherMap; поки не ввів — працює Open-Meteo. Чужі квоти не використовуються |
| Rich Messages | Telegram Bot API 10.5: заголовки, таблиці, `details`, `aside`, `footer`, `tg-button-row`, `tg-map`, `tg-time` |
| Кольорові кнопки | `InlineKeyboardButton.style` (`primary`, `success`, `danger`) + sidebar/topics через `setMySettings` |
| Чернетки | `sendRichMessageDraft` / `sendMessageDraft` (передбачення 30 с) + фінальне надсилання |
| 22 мови | uk, en, ru, pl, de, fr, es, it, pt, nl, cs, sk, ro, hu, bg, hr, tr, ar, he, zh, ja, ko |
| Без voice | Голосових повідомлень немає (TTS вимкнено) |

## Джерела даних

- **Open-Meteo** — без ключа (`forecast_days=3`, `minutely_15`, `past_hours=1`).
- **OpenWeatherMap** — тільки з персональним ключем користувача (`settings.owm_key`).
- MET.no — не використовується.

## Структура

```
src/
├── index.js              # Точка входу Worker: fetch (webhook) + scheduled (cron)
├── app.js                # Обробка апдейтів Telegram (/start, /now, /key, fallback, callback)
├── config.js             # Конфіг воркера (без глобального OWM_KEY)
├── commands.js           # setMyCommands для 22 мов, setMySettings, описи бота
├── telegram.js           # Telegram-клієнт: rich, чернетки, edit, fallback
├── rich.js               # Єдина модель контенту + renderRich / renderSimple
├── menu.js               # Інлайн-клавіатури з кольоровими кнопками (style)
├── topics.js             # Розділення по темах (forum topics)
├── alerts/
│   ├── runner.js         # Цикл попереджень (cron: cards=false — тільки alerts!)
│   ├── soon.js           # Побудова попереджень + дедуплікація + «тиша»
│   ├── block.js          # Аналіз погодних блоків
│   └── card.js           # Картка прогнозу (лише за запитом: /forecast, «Оновити»)
├── forecast/
│   ├── openmeteo.js      # Open-Meteo (current + hourly + minutely_15)
│   ├── owm.js            # OpenWeatherMap з персональним ключем
│   └── nowcast.js        # Nowcast і вердикт «виходити зараз?»
├── state/
│   ├── db.js             # D1-репозиторії (користувачі, локації, налаштування, кеш)
│   └── schema.sql        # Схема D1
├── ui/screens.js         # Дашборд, налаштування, локації, OWM, nowcast, about, help
├── i18n/                 # 22 локалі (index.js + locales/*.js)
└── util/                 # Дрібні утиліти (час, екранування, нормалізація)
test/                     # 62 тести: логіка, nowcast, rich, інтеграція, реальний SQL
```

## База даних (D1)

`pogoda-alert-db` (`55c77f38-7636-452c-8698-ac32a9dfaabb`, location EEUR).

Таблиці: `users`, `locations`, `settings` (зокрема `owm_key`), `topics`,
`messages` (дедуплікація), `sent_keys`, `forecast_cache`.

## Деплой

### Локально (wrangler)

```bash
npm install
npx wrangler login
npx wrangler deploy --config wrangler.rain.toml
```

`wrangler.rain.toml`: `main = src/index.js`, D1-біндинг `DB`, cron `*/15`,
змінна `WEBHOOK_BASE`.

### CI (GitHub Actions)

`.github/workflows/deploy-rain-worker.yml` на push у `master`:

1. `npm ci` → `npm test` → `npx wrangler deploy --config wrangler.rain.toml`
2. health-check `GET /health`.

Потрібні GitHub Secrets репозиторію:

| Secret | Призначення |
|---|---|
| `CF_API_TOKEN` | Cloudflare API-токен (Workers Scripts: Edit, D1: Edit) |
| `CF_ACCOUNT_ID` | `866eb95aecedf9ff733dd3fa074abe16` |
| `TELEGRAM_BOT_TOKEN` | Токен бота (тільки для ручної синхронізації секретів) |
| `WEBHOOK_SECRET` | `secret_token` для webhook |
| `ADMIN_SECRET` | Захист `/admin/*` |

Синхронізація секретів воркера — **ручна** (Run workflow → `sync_secrets=true`),
щоб випадковий деплой не перезаписував ротований токен бота.

### Секрети воркера

Тільки `secret_text` (у Cloudflare, не в git):

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN --config wrangler.rain.toml
npx wrangler secret put WEBHOOK_SECRET   --config wrangler.rain.toml
npx wrangler secret put ADMIN_SECRET     --config wrangler.rain.toml
```

Глобального `OWM_KEY` **немає**: ключ OpenWeatherMap — персональний, зберігається
у `settings.owm_key` для кожного користувача.

## Налаштування Telegram

```bash
node scripts/setup-telegram.mjs
```

Скрипт: `setMyCommands` для 22 мов, `setMySettings` (topics + sidebar +
`callback_query_mode:auto`), описи бота, `setWebhook` з `secret_token`.

Команди: `/start`, `/forecast`, `/now`, `/alerts`, `/key`, `/locations`,
`/settings`, `/pause`, `/help`.

## Тести

```bash
npm test        # node --test "test/*.test.js" — 62 тести
```

Покриття: логіка попереджень, nowcast, рендеринг Rich/HTML, відповідність
HTML дозволеним тегам Telegram, інтеграція обробки апдейтів, реальний SQL
через `node:sqlite`.

## Обмеження безкоштовного тарифу

- 100 000 запитів/день, 10 ms CPU на виклик, 5 cron-триггерів (використовується 1).

> Не комітити токени ботів, Cloudflare API-токени та ключі OpenWeatherMap.
