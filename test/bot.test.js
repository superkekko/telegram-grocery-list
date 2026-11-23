import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = '1:T';
process.env.ALLOWED_USER_IDS = '42';
process.env.GEMINI_API_KEY = 'k';
process.env.GEMINI_FALLBACK_MODELS = '';
process.env.RETRY_DELAY_MS = '1';
const { openDb } = await import('../src/db.js');
const { Inventory } = await import('../src/inventory.js');
const { createBot } = await import('../src/bot.js');

// Telegram e Gemini simulati
const sent = [];
let geminiBody = null;
globalThis.fetch = async (url, opts) => {
  url = String(url);
  if (url.includes('generativelanguage')) {
    geminiBody = JSON.parse(opts.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ azioni: [{ tipo: 'acquisto', nome: 'latte', categoria: 'frigo' }] }) }] } }] }), { status: 200 });
  }
  if (url.includes('/file/bot')) return new Response(Buffer.from('%PDF-1.4 finto'), { status: 200 });
  const method = url.split('/').pop();
  const payload = opts?.body ? JSON.parse(opts.body) : {};
  if (method === 'getFile') return Response.json({ ok: true, result: { file_path: 'documents/file_9.pdf' } });
  if (method === 'sendMessage') sent.push(payload.text);
  return Response.json({ ok: true, result: { message_id: 1 } });
};

const setup = () => {
  sent.length = 0;
  const inv = new Inventory(openDb(':memory:'));
  return { inv, bot: createBot(inv) };
};
const msg = (extra, id = 42) => ({ update_id: 1, message: { message_id: 5, chat: { id: id }, from: { id, first_name: 'Francesco' }, ...extra } });
const names = (inv) => inv.all().map((i) => `${i.name}:${i.level}`);

test('/aggiungi segna i prodotti come presenti (alto) o con il livello scritto', async () => {
  const { inv, bot } = setup();
  await bot.onUpdate(msg({ text: '/aggiungi latte, 2 yogurt, pasta basso' }));
  assert.deepEqual(names(inv).sort(), ['latte:alto', 'pasta:basso', 'yogurt:alto']);
  assert.ok(inv.history().every((e) => e.source === 'manual'));
  assert.match(sent.at(-1), /Aggiornati: latte \(alto\), yogurt \(alto\), pasta \(basso\)/);
});

test('/aggiungi senza argomenti spiega come si usa', async () => {
  const { inv, bot } = setup();
  await bot.onUpdate(msg({ text: '/aggiungi' }));
  assert.match(sent.at(-1), /Scrivimi cosa aggiungere/);
  assert.equal(inv.all().length, 0);
});

test('un PDF viene letto come scontrino e gli acquisti finiscono in inventario', async () => {
  const { inv, bot } = setup();
  await bot.onUpdate(msg({ document: { file_id: 'F', mime_type: 'application/pdf', file_size: 50_000 } }));
  assert.equal(geminiBody.contents[0].parts[0].inlineData.mimeType, 'application/pdf');
  assert.deepEqual(names(inv), ['latte:alto']);
  assert.match(sent.at(-1), /Comprati: latte/);
});

test('file di tipo non supportato o troppo grande sono rifiutati con un messaggio', async () => {
  const { inv, bot } = setup();
  await bot.onUpdate(msg({ document: { file_id: 'F', mime_type: 'application/zip', file_size: 10 } }));
  assert.match(sent.at(-1), /solo foto, immagini e PDF/);
  await bot.onUpdate(msg({ document: { file_id: 'F', mime_type: 'application/pdf', file_size: 50_000_000 } }));
  assert.match(sent.at(-1), /troppo grande/);
  assert.equal(inv.all().length, 0);
});

test('un utente non in whitelist viene ignorato', async () => {
  const { inv, bot } = setup();
  await bot.onUpdate(msg({ text: '/aggiungi latte' }, 7));
  assert.equal(sent.length, 0);
  assert.equal(inv.all().length, 0);
});

test('/manca separa esauriti e bassi', async () => {
  const { inv, bot } = setup();
  inv.apply([{ type: 'finished', name: 'pane', category: 'pane' }, { type: 'level', name: 'latte', level: 'basso', category: 'frigo' }], {});
  await bot.onUpdate(msg({ text: '/manca' }));
  const t = sent.at(-1);
  assert.match(t, /Esauriti<\/b>\n• pane/);
  assert.match(t, /Bassi<\/b>\n• latte/);
});
