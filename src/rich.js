// Модель контенту повідомлення + рендерери.
//
// Telegram Bot API 10.1+ вміє «Rich Messages»: структуровані блоки —
// заголовки, таблиці, розкривані блоки <details>, витяги <aside>,
// карти <tg-map>, вбудовані кнопки <tg-button-row>.
//
// Ми будуємо ОДНУ модель блоків і рендеримо її двома способами:
//   renderRich()   — повний Rich HTML (sendRichMessage)
//   renderSimple() — сумісний звичайний HTML (sendMessage), якщо клієнт
//                    або сервер не підтримує rich-повідомлення.

import { esc } from './util/html.js';

// ---------- конструктори блоків ----------

export const h = (level, text) => ({
  type: 'heading',
  level: Math.min(6, Math.max(1, Number(level) || 2)),
  text: String(text === null || text === undefined ? '' : text),
});

export const p = (html) => ({ type: 'para', html: String(html === null || html === undefined ? '' : html) });

export const hr = () => ({ type: 'divider' });

// headers: string[]; rows: string[][]; opts: { caption, align: [], striped, compact, bordered }
export const table = (headers, rows, opts = {}) => ({
  type: 'table',
  headers: headers || [],
  rows: rows || [],
  caption: opts.caption || '',
  align: opts.align || [],
  striped: opts.striped !== false,
  compact: opts.compact !== false,
  bordered: opts.bordered !== false,
});

export const ul = (items) => ({ type: 'list', items: items || [], ordered: false });
export const ol = (items, start) => ({ type: 'list', items: items || [], ordered: true, start });

// Розкриваний блок (details). Вміст — масив блоків.
export const details = (summary, blocks, open = false) => ({
  type: 'details',
  summary: String(summary === null || summary === undefined ? '' : summary),
  blocks: blocks || [],
  open: Boolean(open),
});

export const aside = (html, cite) => ({ type: 'aside', html: String(html || ''), cite: cite || '' });

export const footer = (html) => ({ type: 'footer', html: String(html || '') });

export const quote = (html, expandable = false) => ({
  type: 'quote', html: String(html || ''), expandable: Boolean(expandable),
});

// Кнопки всередині повідомлення.
// items: [{ text, data, url, style }] — style: primary | success | danger | link
export const buttons = (items, align = 'center') => ({
  type: 'buttons', items: items || [], align,
});

export const mapBlock = (lat, lon, zoom = 12) => ({
  type: 'map', lat: Number(lat), lon: Number(lon), zoom: Number(zoom) || 12,
});

// Моноширинний блок (міні-графіки, час).
export const pre = (text) => ({ type: 'pre', text: String(text === null || text === undefined ? '' : text) });

// ---------- рендери ----------

const BUTTON_STYLES = new Set(['primary', 'success', 'danger', 'link']);

function renderButton(btn) {
  const text = esc(btn.text);
  const style = BUTTON_STYLES.has(btn.style) ? ` style="${btn.style}"` : '';
  if (btn.url) return `<tg-button type="url"${style} url="${esc(btn.url)}">${text}</tg-button>`;
  if (btn.web_app) return `<tg-button type="web_app"${style} url="${esc(btn.web_app)}">${text}</tg-button>`;
  return `<tg-button type="callback_data"${style} data="${esc(btn.data || '')}">${text}</tg-button>`;
}

function renderRichBlock(block) {
  if (!block) return '';
  switch (block.type) {
    case 'heading':
      return `<h${block.level}>${esc(block.text)}</h${block.level}>`;
    case 'para':
      return `<p>${block.html}</p>`;
    case 'divider':
      return '<hr/>';
    case 'quote':
      return `<blockquote${block.expandable ? ' expandable' : ''}>${block.html}</blockquote>`;
    case 'table': {
      const attrs = [];
      if (block.bordered) attrs.push('bordered');
      if (block.striped) attrs.push('striped');
      if (block.compact) attrs.push('compact');
      const caption = block.caption ? `<caption>${esc(block.caption)}</caption>` : '';
      const head = block.headers.length
        ? `<tr>${block.headers.map((cell, i) => {
          const align = block.align[i] ? ` align="${block.align[i]}"` : '';
          return `<th${align}>${esc(cell)}</th>`;
        }).join('')}</tr>`
        : '';
      const body = block.rows.map((row) => `<tr>${row.map((cell, i) => {
        const align = block.align[i] ? ` align="${block.align[i]}"` : '';
        return `<td${align}>${cell === null || cell === undefined ? '' : String(cell)}</td>`;
      }).join('')}</tr>`).join('');
      return `<table ${attrs.join(' ')}>${caption}${head}${body}</table>`;
    }
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul';
      const start = block.ordered && block.start ? ` start="${Number(block.start)}"` : '';
      const items = block.items.map((item) => `<li>${item === null || item === undefined ? '' : String(item)}</li>`).join('');
      return `<${tag}${start}>${items}</${tag}>`;
    }
    case 'details': {
      const open = block.open ? ' open' : '';
      return `<details${open}><summary>${esc(block.summary)}</summary>\n${renderRich(block.blocks)}\n</details>`;
    }
    case 'aside':
      return `<aside>${block.html}${block.cite ? `<cite>${esc(block.cite)}</cite>` : ''}</aside>`;
    case 'footer':
      return `<footer>${block.html}</footer>`;
    case 'pre':
      return `<pre>${esc(block.text)}</pre>`;
    case 'buttons': {
      if (!block.items.length) return '';
      const align = block.align ? ` align="${block.align}"` : '';
      return `<tg-button-row${align}>\n${block.items.map(renderButton).join('\n')}\n</tg-button-row>`;
    }
    case 'map':
      return `<tg-map lat="${block.lat}" long="${block.lon}" zoom="${block.zoom}"/>`;
    default:
      return '';
  }
}

export function renderRich(blocks) {
  if (!blocks || !blocks.length) return '';
  return blocks.map(renderRichBlock).filter(Boolean).join('\n');
}

// Простий рендеринг для звичайних повідомлень (parse_mode: HTML).
// Telegram звичайного HTML не підтримує таблиці/details/aside/map —
// перетворюємо їх на читабельний текст.
function renderSimpleBlock(block) {
  if (!block) return '';
  switch (block.type) {
    case 'heading':
      return `<b>${esc(block.text)}</b>`;
    case 'para':
      return block.html;
    case 'divider':
      return '<i>──────────</i>';
    case 'quote':
      return `<blockquote>${block.html}</blockquote>`;
    case 'table': {
      const lines = [];
      if (block.caption) lines.push(`<b>${esc(block.caption)}</b>`);
      if (block.headers.length) lines.push(block.headers.map(esc).join(' · '));
      for (const row of block.rows) {
        lines.push(row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))).join(' · '));
      }
      return lines.join('\n');
    }
    case 'list':
      return block.items
        .map((item, i) => `${block.ordered ? `${i + 1}.` : '•'} ${item === null || item === undefined ? '' : String(item)}`)
        .join('\n');
    case 'details': {
      const inner = renderSimple(block.blocks);
      return `<blockquote><b>${esc(block.summary)}</b>\n${inner}</blockquote>`;
    }
    case 'aside':
      return `<blockquote>${block.html}${block.cite ? `\n<i>${esc(block.cite)}</i>` : ''}</blockquote>`;
    case 'footer':
      return `<i>${block.html}</i>`;
    case 'pre':
      return `<pre>${esc(block.text)}</pre>`;
    case 'buttons':
      return ''; // кнопки — в inline-клавіатурі
    case 'map':
      return '';
    default:
      return '';
  }
}

export function renderSimple(blocks) {
  if (!blocks || !blocks.length) return '';
  return blocks.map(renderSimpleBlock).filter(Boolean).join('\n\n');
}

export default { renderRich, renderSimple };
