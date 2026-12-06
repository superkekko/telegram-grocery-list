import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = '1:T';
process.env.ALLOWED_USER_IDS = '42';
process.env.GEMINI_API_KEY = 'k';
process.env.GEMINI_FALLBACK_MODELS = '';
process.env.RETRY_DELAY_MS = '1';
const { openDb } = await import('../src/db.js');
const { Inventory } = await import('../src/inventory.js');
const { createBot, parseCommand } = await import('../src/bot.js');
const { parseManualList } = await import('../src/manual.js');
const { parseMessage } = await import('../src/gemini.js');
const { describeGeminiError } = await import('../src/gemini-errors.js');
const { config } = await import('../src/config.js');

const sent = [];
let geminiBody = null;
globalThis.fetch = async (url, opts) => {
  url = String(url);
  if (url.includes('generativelanguage')) {
    geminiBody = JSON.parse(opts.body);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ actions: [{ type: 'purchase', name: 'milk', category: 'fridge' }] }) }] } }] }), { status: 200 });
  }
  const method = url.split('/').pop();
  const payload = opts?.body ? JSON.parse(opts.body) : {};
  if (method === 'sendMessage') sent.push(payload);
  return Response.json({ ok: true, result: { message_id: 1 } });
};

const setup = () => {
  sent.length = 0;
  const inv = new Inventory(openDb(':memory:'));
  return { inv, bot: createBot(inv) };
};
const msg = (extra, id = 42) => ({ update_id: 1, message: { message_id: 5, chat: { id: id }, from: { id, first_name: 'Anna' }, ...extra } });
const last = () => sent.at(-1).text;
const english = async (fn) => {
  config.language = 'en';
  try { return await fn(); } finally { config.language = 'it'; }
};

test('parseCommand: alias nelle due lingue, @bot e argomenti', () => {
  assert.deepEqual(parseCommand('/add milk, pasta low'), { name: 'add', args: 'milk, pasta low' });
  assert.deepEqual(parseCommand('/aggiungi@MioBot latte'), { name: 'add', args: 'latte' });
  assert.equal(parseCommand('/manca').name, 'missing');
  assert.equal(parseCommand('/MISSING').name, 'missing');
  assert.equal(parseCommand('/undo').name, 'undo');
  assert.equal(parseCommand('/start').name, 'help');
  assert.equal(parseCommand('/boh'), null);
  assert.equal(parseCommand('latte'), null);
});

test('bot in inglese: /add, /missing, /inventory, /undo e aiuto', () => english(async () => {
  const { inv, bot } = setup();
  await bot.onUpdate(msg({ text: '/add milk, 2 yogurt, pasta low, bread out' }));
  assert.match(last(), /Updated: milk \(high\), yogurt \(high\), pasta \(low\), bread \(out\)/);
  assert.match(last(), /\/undo to correct/);
  assert.deepEqual(inv.all().map((i) => `${i.name}:${i.level}`).sort(), ['bread:out', 'milk:high', 'pasta:low', 'yogurt:high']);

  await bot.onUpdate(msg({ text: '/missing' }));
  assert.match(last(), /Out of stock<\/b>\n• bread/);
  assert.match(last(), /Running low<\/b>\n• pasta/);

  await bot.onUpdate(msg({ text: '/inventory' }));
  assert.match(last(), /pasta \(low\)/);
  assert.match(last(), /<b>other<\/b>/); // categoria tradotta

  await bot.onUpdate(msg({ text: '/manca' })); // l'alias italiano funziona anche in inglese
  assert.match(last(), /Out of stock/);

  await bot.onUpdate(msg({ text: '/undo' }));
  assert.match(last(), /^Undone: updated by hand/);
  await bot.onUpdate(msg({ text: '/help' }));
  assert.match(last(), /\/add milk, pasta low/);
}));

test('bot in inglese: file, didascalie e utenti sconosciuti', () => english(async () => {
  const { inv, bot } = setup();
  await bot.onUpdate(msg({ document: { file_id: 'F', mime_type: 'application/zip', file_size: 10 } }));
  assert.equal(last(), 'I can only read photos, images and PDFs.');
  await bot.onUpdate(msg({ photo: [{ file_id: 'P' }], caption: 'fridge' }).message ? msg({ photo: [{ file_id: 'P' }] }) : msg({}));
  assert.match(last(), /What is this photo\?/);
  assert.equal(sent.at(-1).reply_markup.inline_keyboard[0][0].text, '🧾 Receipt');
  await bot.onUpdate(msg({ text: '/id' }, 7));
  assert.match(last(), /Your Telegram ID is <code>7<\/code>/);
  assert.equal(inv.all().length, 0);
}));

test('parseManualList: parole dei livelli della lingua e nomi inglesi sempre validi', () => {
  const list = (text, lang) => parseManualList(text, { lang }).map((i) => `${i.name}:${i.level ?? '-'}`);
  assert.deepEqual(list('milk low, eggs: out, rice half, bread full, oil gone', 'en'), ['milk:low', 'eggs:out', 'rice:medium', 'bread:high', 'oil:out']);
  assert.deepEqual(list('latte poco, uova finite, pane high', 'it'), ['latte:low', 'uova:out', 'pane:high']);
  assert.deepEqual(list('cioccolato fondente', 'it'), ['cioccolato fondente:-']);
  assert.deepEqual(list('Pasta e fagioli, olio .*', 'en'), ['Pasta e fagioli:-', 'olio .*:-']);
});

test('i prompt di Gemini seguono la lingua e la descrizione della casa', async () => {
  await parseMessage({ text: 'x', known: ['latte'] });
  let system = geminiBody.systemInstruction.parts[0].text;
  assert.match(system, /assistente di inventario domestico di una famiglia \(2 adulti e 3 bambini piccoli\)/);
  assert.match(system, /Articoli gia' noti: latte\./);
  assert.match(system, /"finished"/);

  await english(async () => {
    await parseMessage({ text: 'x', known: ['milk', 'rice'] });
    system = geminiBody.systemInstruction.parts[0].text;
    assert.match(system, /home inventory assistant of a household \(2 adults and 3 young children\)/);
    assert.match(system, /Known items: milk, rice\./);
    assert.match(system, /- "purchase": ONLY if they say they bought/);
    assert.doesNotMatch(system, /famiglia|Articoli/);
    config.household = 'a couple and a dog';
    try {
      await parseMessage({ text: 'x', known: [] });
      assert.match(geminiBody.systemInstruction.parts[0].text, /\(a couple and a dog\)/);
    } finally { config.household = ''; }
  });
  // lo schema usa sempre le chiavi inglesi, qualunque sia la lingua
  assert.deepEqual(Object.keys(geminiBody.generationConfig.responseSchema.properties), ['actions', 'reply']);
});

test('errori di Gemini nella lingua scelta', () => english(async () => {
  const body = JSON.stringify({ error: { message: 'quota' } });
  assert.match(describeGeminiError(429, body, 'm').user, /quota for the model m is exhausted/);
  assert.match(describeGeminiError(503, body, 'm').user, /overloaded/);
  assert.match(describeGeminiError(401, body, 'm').user, /GEMINI_API_KEY/);
  const retry = JSON.stringify({ error: { details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '1s' }] } });
  assert.match(describeGeminiError(429, retry, 'm').user, /try again in 1 second\./);
}));
