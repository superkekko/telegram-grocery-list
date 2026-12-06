import { config } from './config.js';
import * as tg from './telegram.js';
import { esc } from './telegram.js';
import * as ai from './gemini.js';
import { parseManualList } from './manual.js';
import { levelOf } from './inventory.js';
import { t, formatDate, categoryLabel, levelLabel } from './i18n.js';

const MAX_FILE = 10 * 1024 * 1024; // PDF/immagini: margine rispetto ai 20 MB di Telegram e al limite di Gemini

const pending = new Map(); // chatId:messageId -> {fileId, user}

// Comandi accettati in tutte le lingue: nome scritto dall'utente -> comando interno.
// Per aggiungere una lingua basta aggiungere i suoi nomi qui e nel testo di aiuto (bot.help).
const COMMANDS = {
  start: 'help', help: 'help',
  id: 'id',
  dashboard: 'dashboard',
  manca: 'missing', missing: 'missing',
  inventario: 'inventory', inventory: 'inventory',
  pasti: 'meals', meals: 'meals',
  annulla: 'undo', undo: 'undo',
  aggiungi: 'add', add: 'add',
};

// "/aggiungi@MioBot latte, pane" -> { name: 'add', args: 'latte, pane' }
export function parseCommand(text) {
  const m = String(text).match(/^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const name = COMMANDS[m[1].toLowerCase()];
  return name ? { name, args: (m[2] || '').trim() } : null;
}

export function formatShopping(s) {
  const out = [];
  const mark = (i) => (i.estimated ? ` <i>(${t('bot.shopping.estimated')})</i>` : '');
  if (s.need.length) out.push(`<b>${t('bot.shopping.out')}</b>\n` + s.need.map((i) => `• ${esc(i.name)}${mark(i)}`).join('\n'));
  if (s.low.length) out.push(`<b>${t('bot.shopping.low')}</b>\n` + s.low.map((i) => `• ${esc(i.name)}${mark(i)}`).join('\n'));
  if (s.uncertain.length)
    out.push(`<b>${t('bot.shopping.uncertain')}</b>\n` + s.uncertain.map((i) => `• ${esc(i.name)}`).join('\n'));
  return out.length ? out.join('\n\n') : t('bot.shopping.empty');
}

function formatApplied(lines) {
  const names = (list) => list.map((l) => esc(l.name)).join(', ');
  const lv = (l) => (l.type === 'finished' ? 'out' : l.type === 'level' ? levelOf(l.qty) : null);
  const byLevel = (name) => lines.filter((l) => lv(l) === name);
  const out = [];
  const meals = lines.filter((l) => l.type === 'meal');
  if (meals.length) out.push('🍽 ' + meals.map((m) => esc(m.note)).join(', '));
  const buy = lines.filter((l) => l.type === 'purchase');
  if (buy.length) out.push(t('bot.applied.bought', { names: names(buy) }));
  for (const level of ['high', 'medium', 'low', 'out']) {
    const list = byLevel(level);
    if (list.length) out.push(t(`bot.applied.${level}`, { names: names(list) }));
  }
  const seen = lines.filter((l) => l.type === 'seen');
  if (seen.length) out.push(t('bot.applied.seen', { names: names(seen) }));
  return out.join('\n');
}

export function createBot(inv) {
  const allowed = (id) => config.allowedUserIds.includes(String(id));
  const who = (m) => m.from?.first_name || m.from?.username || String(m.from?.id);

  async function handleReceipt(chatId, fileId, user) {
    tg.sendTyping(chatId);
    const img = await tg.downloadFile(fileId);
    const { actions, reply } = await ai.parseReceipt({
      imageBase64: img.base64,
      mimeType: img.mimeType,
      known: inv.knownNames(),
    });
    if (!actions.length) return tg.send(chatId, t('bot.receiptEmpty'));
    const { lines } = inv.apply(actions, { userId: user.id, userName: user.name, source: 'receipt', summary: reply });
    await tg.send(chatId, t('bot.receiptDone', { applied: formatApplied(lines) }));
  }

  async function handlePantry(chatId, fileId, user, caption) {
    tg.sendTyping(chatId);
    const img = await tg.downloadFile(fileId);
    const { actions, reply } = await ai.parsePantryPhoto({
      imageBase64: img.base64,
      mimeType: img.mimeType,
      known: inv.knownNames(),
      caption,
    });
    if (!actions.length) return tg.send(chatId, t('bot.pantryEmpty'));
    const { lines } = inv.apply(actions, { userId: user.id, userName: user.name, source: 'pantry', summary: reply });
    const cats = [...new Set(actions.map((a) => a.category).filter(Boolean))];
    const missing = inv.presentInCategories(cats, actions.map((a) => a.name)).slice(0, 12);
    let msg = formatApplied(lines);
    if (missing.length) msg += `\n\n${t('bot.pantryMissing', { names: missing.map(esc).join(', ') })}`;
    await tg.send(chatId, `${msg}\n\n${t('bot.correctFooter')}`);
  }

  async function handleText(chatId, text, user) {
    tg.sendTyping(chatId);
    const { actions, reply } = await ai.parseMessage({ text, known: inv.knownNames() });
    if (!actions.length) return tg.send(chatId, esc(reply || t('bot.textUnknown')));
    const { lines } = inv.apply(actions, { userId: user.id, userName: user.name, source: 'text', summary: text });
    await tg.send(chatId, `${formatApplied(lines)}\n\n${t('bot.correctFooter')}`);
  }

  async function onCommand(cmd, chatId, m, user) {
    switch (cmd.name) {
      case 'help':
        return tg.send(chatId, t('bot.help'));
      case 'dashboard':
        if (!config.webappUrl) return tg.send(chatId, t('bot.dashboardMissing'));
        return tg.send(chatId, t('bot.dashboardOpen'), {
          reply_markup: { inline_keyboard: [[{ text: t('bot.dashboardButton'), web_app: { url: config.webappUrl } }]] },
        });
      case 'missing':
        return tg.send(chatId, formatShopping(inv.shopping()));
      case 'inventory': {
        const items = inv.all().filter((i) => i.level !== 'out');
        if (!items.length) return tg.send(chatId, t('bot.inventoryEmpty'));
        const groups = {};
        for (const i of items) (groups[i.category] ||= []).push(i.level === 'high' ? i.name : `${i.name} (${levelLabel(i.level)})`);
        return tg.send(
          chatId,
          Object.entries(groups)
            .map(([c, n]) => `<b>${esc(categoryLabel(c))}</b>\n${n.map(esc).join(', ')}`)
            .join('\n\n'),
        );
      }
      case 'meals': {
        const meals = inv.meals(10);
        if (!meals.length) return tg.send(chatId, t('bot.mealsEmpty'));
        return tg.send(chatId, meals.map((x) => `${formatDate(x.ts)} · ${esc(x.note)}`).join('\n'));
      }
      case 'undo': {
        const b = inv.undoLast();
        return tg.send(chatId, b ? t('bot.undone', { what: esc(b.summary || b.source) }) : t('bot.nothingToUndo'));
      }
      case 'add': {
        const list = parseManualList(cmd.args);
        if (!list.length) return tg.send(chatId, t('bot.addUsage'));
        const lvl = (i) => i.level ?? 'high';
        inv.apply(list.map((i) => ({ type: lvl(i) === 'out' ? 'finished' : 'level', name: i.name, level: lvl(i) })), {
          userId: user.id,
          userName: user.name,
          source: 'manual',
          summary: t('bot.addSummary', { list: list.map((i) => `${i.name} (${levelLabel(lvl(i))})`).join(', ') }),
        });
        return tg.send(chatId, t('bot.addDone', { list: list.map((i) => `${esc(i.name)} (${levelLabel(lvl(i))})`).join(', ') }));
      }
      default:
        return undefined;
    }
  }

  async function onMessage(m) {
    const chatId = m.chat.id;
    const text = (m.text || '').trim();
    const user = { id: String(m.from.id), name: who(m) };
    const cmd = parseCommand(text);

    if (cmd?.name === 'id') return tg.send(chatId, t('bot.yourId', { id: m.from.id }));
    if (!allowed(m.from.id)) return; // silenzio per gli estranei

    if (cmd) return onCommand(cmd, chatId, m, user);

    // PDF (scontrino o conferma d'ordine online) e immagini inviate come "file"
    let fileId = null;
    if (m.photo?.length) fileId = m.photo[m.photo.length - 1].file_id;
    else if (m.document) {
      const mime = m.document.mime_type || '';
      if (mime !== 'application/pdf' && !mime.startsWith('image/')) return tg.send(chatId, t('bot.fileType'));
      if ((m.document.file_size || 0) > MAX_FILE) return tg.send(chatId, t('bot.fileTooBig'));
      if (mime === 'application/pdf') return handleReceipt(chatId, m.document.file_id, user);
      fileId = m.document.file_id;
    }
    if (fileId) {
      const caption = (m.caption || '').toLowerCase();
      if (new RegExp(t('bot.captionReceipt'), 'i').test(caption)) return handleReceipt(chatId, fileId, user);
      if (new RegExp(t('bot.captionPantry'), 'i').test(caption)) return handlePantry(chatId, fileId, user, m.caption);
      const sent = await tg.send(chatId, t('bot.whatPhoto'), {
        reply_to_message_id: m.message_id,
        reply_markup: {
          inline_keyboard: [[
            { text: t('bot.buttonReceipt'), callback_data: 'r' },
            { text: t('bot.buttonPantry'), callback_data: 'p' },
          ]],
        },
      });
      pending.set(`${chatId}:${sent.message_id}`, { fileId, user });
      return;
    }

    if (text && !text.startsWith('/')) return handleText(chatId, text, user);
  }

  async function onCallback(q) {
    if (!allowed(q.from.id)) return;
    const chatId = q.message.chat.id;
    const key = `${chatId}:${q.message.message_id}`;
    const p = pending.get(key);
    await tg.answerCallback(q.id).catch(() => {});
    if (!p) return tg.send(chatId, t('bot.photoExpired'));
    pending.delete(key);
    await tg.editText(chatId, q.message.message_id, q.data === 'r' ? t('bot.readingReceipt') : t('bot.readingPantry')).catch(() => {});
    if (q.data === 'r') return handleReceipt(chatId, p.fileId, p.user);
    return handlePantry(chatId, p.fileId, p.user, '');
  }

  async function onUpdate(u) {
    try {
      if (u.callback_query) return await onCallback(u.callback_query);
      if (u.message) return await onMessage(u.message);
    } catch (e) {
      console.error(e);
      const chatId = u.message?.chat.id ?? u.callback_query?.message.chat.id;
      if (chatId) {
        const text = e.userMessage
          ? t('bot.errorAi', { message: esc(e.userMessage) })
          : t('bot.errorGeneric', { message: esc(e.message) });
        await tg.send(chatId, text).catch(() => {});
      }
    }
  }

  // Promemoria lista spesa nei giorni/ora configurati
  function startReminders() {
    if (!config.reminderDays.length) return;
    let lastSent = '';
    setInterval(() => {
      const now = new Date();
      const key = now.toISOString().slice(0, 10);
      if (key === lastSent || !config.reminderDays.includes(now.getDay()) || now.getHours() !== config.reminderHour) return;
      lastSent = key;
      const s = inv.shopping();
      if (!s.need.length && !s.low.length) return;
      for (const id of config.allowedUserIds) tg.send(id, t('bot.reminder', { list: formatShopping(s) })).catch(() => {});
    }, 60_000);
  }

  return { onUpdate, startReminders };
}
