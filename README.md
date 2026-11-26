# PogodaAlert — Telegram-бот попереджень про небезпечну погоду

**[@PogodaAlert_bot](https://t.me/PogodaAlert_bot)** — Cloudflare Workers + D1 +
Telegram Bot API 10.5.

Головна ідея: це **бот попереджень**, а не прогноз. Він не надсилає картки
прогнозу на кожен день і не засмічує чат. У чаті є лише:

- **одне** повідомлення-огляд «Небезпечні явища» (редагується на місці), і
- **попередження** — тільки коли реально щось загрозує (дощ, сніг, гроза,
  вітер, жара, мороз, туман).

---

## Можливості

| Фіча | Деталі |
|---|---|
| Попередження | Тільки про небезпечні явища, з дедуплікацією (без повторів) |
| Один огляд на чат | «Небезпечні явища» — одне повідомлення на 48 год, редагується на місці, а не плодиться |
| Nowcast «Виходити зараз?» | `/now` — одна відповідь: можна виходити / краще зачекати + час дощу. **Без ASCII-графіків** |
| Персональний OWM-ключ | Кожен користувач вводить **свій** ключ OpenWeatherMap; поки не ввів — працює Open-Meteo. Чужі квоти не використовуються |
| Rich Messages | Telegram Bot API 10.5: заголовки, `details`, `footer`, `tg-button-row`, `tg-map` |
| Кольорові кнопки | `InlineKeyboardButton.style` (`primary`, `success`, `danger`) |
| Без гілок | Приватний чат — один звичайний потік, `topics` вимкнені |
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
├── alerts/
│   ├── runner.js         # Цикл попереджень (cron: cards=false — тільки alerts!)
│   ├── soon.js           # Побудова попереджень + дедуплікація + «тиша»
│   ├── overview.js       # Огляд небезпечних явищ (одне повідомлення на чат)
│   └── block.js          # Синхронізація огляду (редагування на місці, прибирання старих карток)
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
test/                     # 67 тестів: логіка, nowcast, rich, інтеграція, реальний SQL
```

## База даних (D1)

`pogoda-alert-db` (`55c77f38-7636-452c-8698-ac32a9dfaabb`, location EEUR).

Таблиці: `users`, `locations`, `settings` (зокрема `owm_key`),
`messages` (дедуплікація: `kind='overview'` — огляд на чат,
`kind='alert'` — попередження), `sent_keys`, `forecast_cache`.

Таблиці `topics` більше немає — гілки прибрано.

## Деплой

### Вручну (wrangler)

```bash
npm install
npx wrangler login
npm run deploy        # = wrangler deploy -c wrangler.rain.toml
```

`wrangler.rain.toml`: `main = src/index.js`, D1-біндинг `DB`, cron `*/15`,
змінна `WEBHOOK_BASE`.

### CI (GitHub Actions)

`.github/workflows/ci.yml` — **тільки тести** на push у `master` і на PR:

```yaml
checkout → setup-node → npm test
```

Автодеплою в CI немає свідомо:

- деплой виконується вручну (`npm run deploy`), тому CI не має доступу до
  Cloudflare-токена й не може «зламати» бот у production;
- секрети воркера живуть тільки в Cloudflare (`secret_text`), у git їх немає.

Колишні workflow-файли `deploy-rain-worker.yml` і `deploy-wn3-mini.yml`
видалені: перший падав через застарілі `actions/*@v4` (Node 20 → 24), другий
потребував 4 секрети, яких у репозиторії немає (`WN3_BOT_TOKEN`,
`GOOGLE_WEATHER_API_KEY`, `WN3_D1_DB_ID`, `MY_CHAT_ID`), тож він не міг
успішно задеплоїтися.

Секрети, які залишилися в GitHub Secrets, більше не використовуються — їх
можна видалити (`Settings → Secrets and variables → Actions`).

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

Скрипт: `setMyCommands` для 22 мов, `setMySettings` (**без topics**,
`callback_query_mode:auto`), описи бота, `setWebhook` з `secret_token`.

Команди: `/start`, `/now`, `/alerts`, `/key`, `/locations`,
`/settings`, `/pause`, `/help`.

## Прев'ю інтерфейсу

```bash
node scripts/preview-ui.mjs      # -> preview/ui.html   (мок-дані, усі екрани)
node scripts/preview-live.mjs    # -> preview/live.html  (РЕАЛЬНІ дані Open-Meteo)
```

Генерує локальний HTML з екранами (дашборд, огляд, nowcast, попередження,
налаштування) у Telegram-подібному вигляді — щоб оглянути дизайн без входу
в Telegram Web. `preview-live.mjs` бере справжній прогноз для локацій
користувачів, тож показує реальний стан погоди.

## Перевірки

```bash
node scripts/check-i18n.mjs      # усі ключі є в усіх 22 мовах, набори однакові
node scripts/verify-telegram.mjs # webhook, команди, назва бота
```

## Тести

```bash
npm test        # node --test "test/*.test.js" — 67 тестів
```

Покриття: логіка попереджень, nowcast, рендеринг Rich/HTML, відповідність
HTML дозволеним тегам Telegram, інтеграція обробки апдейтів, реальний SQL
через `node:sqlite`.

## Обмеження безкоштовного тарифу

- 100 000 запитів/день, 10 ms CPU на виклик, 5 cron-триггерів (використовується 1).

> Не комітити токени ботів, Cloudflare API-токени та ключі OpenWeatherMap.
