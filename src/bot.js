import { config } from './config.js';
import * as tg from './telegram.js';
import { esc } from './telegram.js';
import * as ai from './gemini.js';
import { parseManualList } from './manual.js';
import { levelOf, LEVEL_NAMES } from './inventory.js';

const MAX_FILE = 10 * 1024 * 1024; // PDF/immagini: margine rispetto ai 20 MB di Telegram e al limite di Gemini

const DAY = 86_400_000;
const pending = new Map(); // chatId:messageId -> {fileId, user}


export function formatShopping(s) {
  const out = [];
  const mark = (i) => (i.estimated ? ' <i>(stimato)</i>' : '');
  if (s.need.length) out.push('<b>Esauriti</b>\n' + s.need.map((i) => `• ${esc(i.name)}${mark(i)}`).join('\n'));
  if (s.low.length) out.push('<b>Bassi</b>\n' + s.low.map((i) => `• ${esc(i.name)}${mark(i)}`).join('\n'));
  if (s.uncertain.length)
    out.push('<b>Non sono sicuro (da ricontrollare)</b>\n' + s.uncertain.map((i) => `• ${esc(i.name)}`).join('\n'));
  return out.length ? out.join('\n\n') : 'Per ora non manca nulla secondo le mie stime.';
}

function formatApplied(lines) {
  const names = (list) => list.map((l) => esc(l.name)).join(', ');
  const lv = (l) => (l.type === 'finished' ? 'esaurito' : l.type === 'level' ? levelOf(l.qty) : null);
  const byLevel = (name) => lines.filter((l) => lv(l) === name);
  const out = [];
  const meals = lines.filter((l) => l.type === 'meal');
  if (meals.length) out.push('🍽 ' + meals.map((m) => esc(m.note)).join(', '));
  const buy = lines.filter((l) => l.type === 'purchase');
  if (buy.length) out.push('🛒 Comprati: ' + names(buy));
  if (byLevel('alto').length) out.push('🟢 Alto: ' + names(byLevel('alto')));
  if (byLevel('medio').length) out.push('🟡 Medio: ' + names(byLevel('medio')));
  if (byLevel('basso').length) out.push('🟠 Basso: ' + names(byLevel('basso')));
  if (byLevel('esaurito').length) out.push('⛔ Esauriti: ' + names(byLevel('esaurito')));
  const seen = lines.filter((l) => l.type === 'seen');
  if (seen.length) out.push('👁 Visti: ' + names(seen));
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
    if (!actions.length) return tg.send(chatId, 'Non sono riuscito a leggere prodotti da questo scontrino. Riprova con una foto piu\' nitida e dritta, oppure con il PDF.');
    const { lines } = inv.apply(actions, { userId: user.id, userName: user.name, source: 'receipt', summary: reply });
    await tg.send(chatId, `${formatApplied(lines)}\n\n<i>Qualcosa non torna? /annulla</i>`);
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
    if (!actions.length) return tg.send(chatId, 'Non riconosco prodotti in questa foto.');
    const { lines } = inv.apply(actions, { userId: user.id, userName: user.name, source: 'pantry', summary: reply });
    const cats = [...new Set(actions.map((a) => a.category).filter(Boolean))];
    const missing = inv.presentInCategories(cats, actions.map((a) => a.name)).slice(0, 12);
    let msg = formatApplied(lines);
    if (missing.length) msg += `\n\n❓ Pensavo ci fossero ma non li vedo: ${missing.map(esc).join(', ')}.\nSe sono finiti scrivimelo.`;
    await tg.send(chatId, msg + '\n\n<i>/annulla per correggere</i>');
  }

  async function handleText(chatId, text, user) {
    tg.sendTyping(chatId);
    const { actions, reply } = await ai.parseMessage({ text, known: inv.knownNames() });
    if (!actions.length) return tg.send(chatId, esc(reply || 'Non ho capito cosa e\' cambiato. Puoi scrivermi cosa avete mangiato, cosa e\' finito o cosa avete comprato.'));
    const { lines } = inv.apply(actions, { userId: user.id, userName: user.name, source: 'text', summary: text });
    await tg.send(chatId, `${formatApplied(lines)}\n\n<i>/annulla per correggere</i>`);
  }

  async function onMessage(m) {
    const chatId = m.chat.id;
    const text = (m.text || '').trim();
    const user = { id: String(m.from.id), name: who(m) };

    if (text === '/id') return tg.send(chatId, `Il tuo ID Telegram e' <code>${m.from.id}</code>`);
    if (!allowed(m.from.id)) return; // silenzio per gli estranei

    if (text === '/start' || text === '/help') {
      return tg.send(
        chatId,
        [
          '<b>Inventario di casa</b>',
          '📸 Foto dello <b>scontrino</b>: aggiungo gli acquisti',
          '📸 Foto di <b>frigo/dispensa</b>: aggiorno cio\' che vedo',
          '✍️ Scrivimi la sera: "cena risotto zucchine, finiti i biscotti, la pasta e\' quasi finita"',
          '',
          '/aggiungi latte, pasta basso - segna prodotti in casa (livello: alto, medio, basso, finito)',
          '/dashboard - apri la dashboard',
          '/manca - cosa comprare',
          '/inventario - tutto cio\' che penso ci sia',
          '/pasti - ultimi pasti registrati',
          '/annulla - annulla l\'ultima registrazione',
        ].join('\n'),
      );
    }
    if (text === '/dashboard') {
      if (!config.webappUrl) return tg.send(chatId, 'Dashboard non configurata: manca WEBAPP_URL nel file .env.');
      return tg.send(chatId, 'Apri la dashboard:', {
        reply_markup: { inline_keyboard: [[{ text: '📊 Dashboard', web_app: { url: config.webappUrl } }]] },
      });
    }
    if (text === '/manca') return tg.send(chatId, formatShopping(inv.shopping()));
    if (text === '/inventario') {
      const items = inv.all().filter((i) => i.level !== 'esaurito');
      if (!items.length) return tg.send(chatId, 'Inventario ancora vuoto: mandami uno scontrino.');
      const groups = {};
      for (const i of items) (groups[i.category] ||= []).push(i.level === 'alto' ? i.name : `${i.name} (${i.level})`);
      return tg.send(
        chatId,
        Object.entries(groups)
          .map(([c, n]) => `<b>${esc(c)}</b>\n${n.map(esc).join(', ')}`)
          .join('\n\n'),
      );
    }
    if (text === '/pasti') {
      const meals = inv.meals(10);
      if (!meals.length) return tg.send(chatId, 'Nessun pasto registrato.');
      return tg.send(
        chatId,
        meals.map((x) => `${new Date(x.ts).toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' })} · ${esc(x.note)}`).join('\n'),
      );
    }
    if (text === '/annulla') {
      const b = inv.undoLast();
      return tg.send(chatId, b ? `Annullato: ${esc(b.summary || b.source)}` : 'Non c\'e\' nulla da annullare.');
    }

    if (/^\/aggiungi(@\w+)?(\s|$)/.test(text)) {
      const list = parseManualList(text.replace(/^\/aggiungi(@\w+)?/, ''));
      if (!list.length) {
        return tg.send(
          chatId,
          'Scrivimi cosa aggiungere, ad esempio:\n<code>/aggiungi latte, pane, pasta basso</code>\n' +
            'Senza livello li segno come <b>alto</b>. Livelli: alto, medio, basso, finito.',
        );
      }
      const lvl = (i) => i.level ?? 'alto';
      inv.apply(list.map((i) => ({ type: lvl(i) === 'esaurito' ? 'finished' : 'level', name: i.name, level: lvl(i) })), {
        userId: user.id,
        userName: user.name,
        source: 'manual',
        summary: `aggiornati a mano: ${list.map((i) => `${i.name} (${lvl(i)})`).join(', ')}`,
      });
      return tg.send(chatId, `➕ Aggiornati: ${list.map((i) => `${esc(i.name)} (${lvl(i)})`).join(', ')}\n\n<i>/annulla per correggere</i>`);
    }

    // PDF (scontrino o conferma d'ordine online) e immagini inviate come "file"
    let fileId = null;
    if (m.photo?.length) fileId = m.photo[m.photo.length - 1].file_id;
    else if (m.document) {
      const mime = m.document.mime_type || '';
      if (mime !== 'application/pdf' && !mime.startsWith('image/')) return tg.send(chatId, 'Posso leggere solo foto, immagini e PDF.');
      if ((m.document.file_size || 0) > MAX_FILE) return tg.send(chatId, 'File troppo grande (massimo 10 MB).');
      if (mime === 'application/pdf') return handleReceipt(chatId, m.document.file_id, user);
      fileId = m.document.file_id;
    }
    if (fileId) {
      const caption = (m.caption || '').toLowerCase();
      if (/scontrin|spesa/.test(caption)) return handleReceipt(chatId, fileId, user);
      if (/frigo|dispensa|freezer|congelator|credenza/.test(caption)) return handlePantry(chatId, fileId, user, m.caption);
      const sent = await tg.send(chatId, 'Cos\'e\' questa foto?', {
        reply_to_message_id: m.message_id,
        reply_markup: {
          inline_keyboard: [[
            { text: '🧾 Scontrino', callback_data: 'r' },
            { text: '🧊 Frigo/dispensa', callback_data: 'p' },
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
    if (!p) return tg.send(chatId, 'Foto scaduta, rimandamela.');
    pending.delete(key);
    await tg.editText(chatId, q.message.message_id, q.data === 'r' ? '🧾 Leggo lo scontrino...' : '🧊 Guardo la foto...').catch(() => {});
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
          ? `⚠️ ${esc(e.userMessage)}\n\n<i>Non ho registrato nulla: riprova o rimanda la foto piu' tardi.</i>`
          : `Qualcosa e' andato storto: ${esc(e.message)}`;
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
      for (const id of config.allowedUserIds) tg.send(id, `🛒 <b>Lista spesa di oggi</b>\n\n${formatShopping(s)}`).catch(() => {});
    }, 60_000);
  }

  return { onUpdate, startReminders };
}
