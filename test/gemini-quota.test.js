import test from 'node:test';
import assert from 'node:assert/strict';

process.env.TELEGRAM_BOT_TOKEN = '1:T';
process.env.ALLOWED_USER_IDS = '42';
process.env.GEMINI_API_KEY = 'k';
process.env.GEMINI_MODEL = 'gemini-3.8-flash';
process.env.GEMINI_FALLBACK_MODELS = 'gemini-3.6-flash';
process.env.RETRY_DELAY_MS = '1';
const { parseMessage } = await import('../src/gemini.js');
const { openDb } = await import('../src/db.js');
const { Inventory } = await import('../src/inventory.js');
const { createBot } = await import('../src/bot.js');

const quota = () => new Response(JSON.stringify({ error: { code: 429, message: 'You exceeded your current quota, please check your plan and billing details.' } }), { status: 429 });
const ok = () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ actions: [{ type: 'finished', name: 'pane' }] }) }] } }] }), { status: 200 });

const sent = [];
const gemini = [];
function stub(perModel) {
  gemini.length = 0;
  globalThis.fetch = async (url, opts) => {
    url = String(url);
    const m = /models\/([^:]+):/.exec(url);
    if (m) { gemini.push(m[1]); return perModel[m[1]](); }
    if (url.endsWith('/sendMessage')) sent.push(JSON.parse(opts.body).text);
    return Response.json({ ok: true, result: { message_id: 1 } });
  };
}

test('quota esaurita sul principale: nessun retry sullo stesso modello, risponde il ripiego', async () => {
  stub({ 'gemini-3.8-flash': quota, 'gemini-3.6-flash': ok });
  const r = await parseMessage({ text: 'finito il pane', known: [] });
  assert.equal(r.actions[0].name, 'pane');
  assert.deepEqual(gemini, ['gemini-3.8-flash', 'gemini-3.6-flash']); // 1 sola prova sul 3.8, non 3
});

test('quota esaurita su tutti i modelli: in chat arriva un messaggio chiaro, non il JSON di Google', async () => {
  stub({ 'gemini-3.8-flash': quota, 'gemini-3.6-flash': quota });
  sent.length = 0;
  const bot = createBot(new Inventory(openDb(':memory:')));
  await bot.onUpdate({ update_id: 1, message: { message_id: 1, chat: { id: 42 }, from: { id: 42, first_name: 'F' }, text: 'finito il pane' } });
  const msg = sent.at(-1);
  assert.match(msg, /quota di Gemini per il modello gemini-3\.8-flash/);
  assert.match(msg, /Non ho registrato nulla/);
  assert.doesNotMatch(msg, /Qualcosa e' andato storto|"error"|aistudio/);
});
