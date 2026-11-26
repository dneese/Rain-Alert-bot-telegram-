// Екранування HTML для Telegram (parse_mode: HTML).
// HTML-entities будуємо через fromCharCode, щоб уникнути подвійного
// екранування на етапі генерації коду.

const AMP = String.fromCharCode(38);
const LT = String.fromCharCode(60);
const GT = String.fromCharCode(62);

const E_AMP = AMP + 'amp;';
const E_LT = AMP + 'lt;';
const E_GT = AMP + 'gt;';
const E_QUOT = AMP + 'quot;';

export function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .split(AMP).join(E_AMP)
    .split(LT).join(E_LT)
    .split(GT).join(E_GT)
    .split('"').join(E_QUOT);
}

export function bold(value) {
  return '<b>' + esc(value) + '</b>';
}

export function italic(value) {
  return '<i>' + esc(value) + '</i>';
}

export function code(value) {
  return '<code>' + esc(value) + '</code>';
}

// Телеграм не приймає порожній текст — повертаємо невидимий символ.
export function safeText(text) {
  const t = (text === null || text === undefined ? '' : String(text)).trim();
  return t.length ? t : '​';
}
