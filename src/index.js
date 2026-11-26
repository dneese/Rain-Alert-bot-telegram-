// Entry point нового воркера @PogodaAlert_bot.
// export default { fetch, scheduled } — саме такий формат потрібен
// Cloudflare Workers (іменовані експорти дають «There is nothing here yet»).

import { buildConfig } from './config.js';
import { Telegram } from './telegram.js';
import { Store } from './state/db.js';
import { handleUpdate } from './app.js';
import { runForecasts } from './alerts/runner.js';
import { configureBot } from './commands.js';

function makeEnv(env) {
  const cfg = buildConfig(env);
  const store = new Store(env.DB);
  const tg = new Telegram(cfg);
  return { cfg, store, tg, raw: env };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (path === '/health') {
        const { store } = makeEnv(env);
        let users = null;
        try {
          const all = await store.listAllUsers();
          users = all.length;
        } catch (err) {
          users = `error: ${err.message}`;
        }
        return json({ status: 'ok', version: buildConfig(env).version, users, time: Date.now() });
      }

      if (path === '/webhook' && request.method === 'POST') {
        const secret = env.WEBHOOK_SECRET || '';
        if (secret) {
          const provided = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
          if (provided !== secret) return json({ ok: false, error: 'forbidden' }, 403);
        }
        const update = await request.json();
        const context = makeEnv(env);
        const result = await handleUpdate(context, update);
        return json({ ok: true, ...result });
      }

      if (path === '/admin/setup' && request.method === 'POST') {
        if (!isAdmin(request, env)) return json({ ok: false, error: 'forbidden' }, 403);
        const { tg } = makeEnv(env);
        const result = await configureBot(tg, buildConfig(env));
        return json({ ok: true, ...result });
      }

      if (path === '/admin/run' && request.method === 'POST') {
        if (!isAdmin(request, env)) return json({ ok: false, error: 'forbidden' }, 403);
        const context = makeEnv(env);
        // admin/run повторює cron-режим: лише попередження, без карток прогнозу.
        const stats = await runForecasts({ ...context, cards: false });
        return json({ ok: true, stats });
      }

      if (path === '/admin/webhook' && request.method === 'POST') {
        if (!isAdmin(request, env)) return json({ ok: false, error: 'forbidden' }, 403);
        const { tg, cfg } = makeEnv(env);
        const base = (env.WEBHOOK_BASE || `https://${url.host}`).replace(/\/+$/, '');
        await tg.setWebhook(`${base}/webhook`, {
          secretToken: env.WEBHOOK_SECRET || undefined,
          allowedUpdates: ['message', 'callback_query'],
          dropPendingUpdates: false,
        });
        const info = await tg.getWebhookInfo();
        return json({ ok: true, webhook: info });
      }

      return json({ ok: false, error: 'not found' }, 404);
    } catch (err) {
      console.error('[worker] помилка:', err && err.stack ? err.stack : err);
      return json({ ok: false, error: String(err && err.message ? err.message : err) }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const context = makeEnv(env);
    const { cfg, store, tg } = context;
    const lockName = 'cron';
    const locked = await store.acquireLock(lockName, cfg.alerts.cronLockMs);
    if (!locked) {
      console.log('[cron] попередній запуск ще працює — пропускаємо');
      return;
    }
    try {
      await store.pruneSentKeys();
      await store.pruneCache(cfg.forecast.cacheKeepMs);
      await store.pruneMessages(14 * 24 * 60 * 60 * 1000);
      // Cron НЕ надсилає картки прогнозу — тільки попередження про
      // небезпечні явища (дощ, сніг, гроза, вітер, жара, холод).
      const stats = await runForecasts({ cfg, store, tg, cards: false });
      console.log('[cron] завершено:', JSON.stringify(stats));
    } catch (err) {
      console.error('[cron] помилка:', err && err.stack ? err.stack : err);
    } finally {
      await store.releaseLock(lockName);
    }
  },
};

function isAdmin(request, env) {
  const secret = env.ADMIN_SECRET || '';
  if (!secret) return false;
  const header = request.headers.get('X-Admin-Secret') || '';
  const query = new URL(request.url).searchParams.get('secret') || '';
  return header === secret || query === secret;
}
