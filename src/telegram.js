// Client Telegram minimale (long polling) senza dipendenze esterne.
import { config } from './config.js';
import { withRetry } from './retry.js';
import { t } from './i18n.js';

const API = () => `https://api.telegram.org/bot${config.telegramToken}`;

// "fetch failed" nasconde la causa vera (DNS, IPv6, timeout...): la riportiamo nel messaggio
function netError(what, e) {
  const c = e.cause;
  const detail = c ? [c.code, c.message].filter(Boolean).join(' ') : '';
  return new Error(`${what}: ${e.message}${detail ? ` (${detail})` : ''}`);
}

// tries=1 per il long polling: ci pensa il ciclo di poll() a riprovare
async function call(method, payload, { tries = 3 } = {}) {
  return withRetry(
    async () => {
      let res;
      try {
        res = await fetch(`${API()}/${method}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(70_000),
        });
      } catch (e) {
        throw Object.assign(netError(method, e), { transient: true });
      }
      const data = await res.json();
      if (!data.ok) throw Object.assign(new Error(`Telegram ${method}: ${data.description}`), { transient: res.status >= 500 });
      return data.result;
    },
    { tries, delayMs: config.retryDelayMs },
  );
}

export const send = (chatId, text, extra = {}) =>
  call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });

export const sendTyping = (chatId) => call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

export function mimeFromPath(p) {
  const ext = String(p).split('.').pop().toLowerCase();
  return { pdf: 'application/pdf', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' }[ext] || 'image/jpeg';
}

export async function downloadFile(fileId) {
  const file = await call('getFile', { file_id: fileId });
  const buf = await withRetry(
    async () => {
      let res;
      try {
        res = await fetch(`https://api.telegram.org/file/bot${config.telegramToken}/${file.file_path}`, {
          signal: AbortSignal.timeout(60_000),
        });
        if (!res.ok) throw Object.assign(new Error(`Photo download failed (${res.status})`), { transient: res.status >= 500 });
        return Buffer.from(await res.arrayBuffer());
      } catch (e) {
        throw e.transient !== undefined ? e : Object.assign(netError('photo download', e), { transient: true });
      }
    },
    { tries: 3, delayMs: config.retryDelayMs },
  );
  return { base64: buf.toString('base64'), mimeType: mimeFromPath(file.file_path) };
}

export const setMenuWebApp = (url) =>
  call('setChatMenuButton', { menu_button: { type: 'web_app', text: t('bot.menuButton'), web_app: { url } } });

export const answerCallback = (id) => call('answerCallbackQuery', { callback_query_id: id });
export const editText = (chatId, messageId, text) =>
  call('editMessageText', { chat_id: chatId, message_id: messageId, text });

export const esc =(s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function poll(onUpdate) {
  let offset = 0;
  for (;;) {
    try {
      const updates = await call('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query'] }, { tries: 1 });
      for (const u of updates) {
        offset = u.update_id + 1;
        onUpdate(u).catch((e) => console.error('Update error:', e.message));
      }
    } catch (e) {
      console.error('Polling error:', e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}
