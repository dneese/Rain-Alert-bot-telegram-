// Одноразова перевірка налаштувань Telegram після setup-telegram.mjs.
import { readFile } from 'node:fs/promises';

const tok = JSON.parse(await readFile('.secrets.local.json', 'utf8')).TELEGRAM_BOT_TOKEN;

async function api(method, body = {}) {
  let lastErr;
  for (let i = 0; i < 4; i += 1) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 20000);
      const r = await fetch(`https://api.telegram.org/bot${tok}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      clearTimeout(timer);
      return await r.json();
    } catch (err) {
      lastErr = err;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
  throw lastErr;
}

const wh = await api('getWebhookInfo');
console.log('WEBHOOK url:', wh.result?.url);
console.log('  pending_update_count:', wh.result?.pending_update_count);
console.log('  last_error_message:', wh.result?.last_error_message || '(немає)');
console.log('  secret ok:', !!(wh.result?.secret_token || wh.result?.has_custom_certificate));

const cmds = await api('getMyCommands', { language_code: 'uk' });
console.log('COMMANDS uk:', (cmds.result || []).map((c) => c.command).join(', '));

const en = await api('getMyCommands', { language_code: 'en' });
console.log('COMMANDS en:', (en.result || []).map((c) => c.command).join(', '));

const st = await api('getMySettings').catch((e) => ({ result: e.description || e.message }));
console.log('SETTINGS:', JSON.stringify(st.result));

const me = await api('getMe');
console.log('BOT:', me.result?.first_name, '| @' + me.result?.username);
