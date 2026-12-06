import test from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'k';
process.env.GEMINI_MODEL = 'gemini-3.8-flash';
process.env.GEMINI_FALLBACK_MODELS = 'gemini-3.6-flash,gemini-2.5-flash';
process.env.RETRY_DELAY_MS = '1';
const { parseMessage } = await import('../src/gemini.js');

const ok = () =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ actions: [{ type: 'finished', name: 'uova' }] }) }] } }] }), { status: 200 });
const overloaded = () => new Response(JSON.stringify({ error: { message: 'The model is overloaded. Please try again later.' } }), { status: 503 });

function stub(byModel) {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    const model = /models\/([^:]+):/.exec(url)[1];
    calls.push({ model, body: JSON.parse(opts.body) });
    return byModel[model]();
  };
  return calls;
}

test('modello principale sovraccarico (503): passa al ripiego e risponde', async () => {
  const calls = stub({ 'gemini-3.8-flash': overloaded, 'gemini-3.6-flash': ok });
  const r = await parseMessage({ text: 'finite le uova', known: [] });
  assert.equal(r.actions[0].name, 'uova');
  assert.deepEqual([...new Set(calls.map((c) => c.model))], ['gemini-3.8-flash', 'gemini-3.6-flash']);
  assert.equal(calls.filter((c) => c.model === 'gemini-3.8-flash').length, 3);
});

test('modello inesistente (404): passa al ripiego', async () => {
  stub({ 'gemini-3.8-flash': () => new Response('not found', { status: 404 }), 'gemini-3.6-flash': ok });
  assert.equal((await parseMessage({ text: 'x', known: [] })).actions.length, 1);
});

test('errore della richiesta (400) non fa partire il ripiego', async () => {
  const calls = stub({ 'gemini-3.8-flash': () => new Response('bad', { status: 400 }), 'gemini-3.6-flash': ok });
  await assert.rejects(parseMessage({ text: 'x', known: [] }), /400/);
  assert.equal(calls.length, 1);
});

test('tutti sovraccarichi: errore con il motivo scritto da Google', async () => {
  stub({ 'gemini-3.8-flash': overloaded, 'gemini-3.6-flash': overloaded, 'gemini-2.5-flash': overloaded });
  await assert.rejects(parseMessage({ text: 'x', known: [] }), /overloaded/);
});

test('ogni modello riceve la propria impostazione di ragionamento', async () => {
  const calls = stub({ 'gemini-3.8-flash': overloaded, 'gemini-3.6-flash': overloaded, 'gemini-2.5-flash': ok });
  await parseMessage({ text: 'x', known: [] });
  const cfg = (m) => calls.find((c) => c.model === m).body.generationConfig.thinkingConfig;
  assert.equal(cfg('gemini-3.6-flash').thinkingLevel, 'low');
  assert.equal(cfg('gemini-2.5-flash').thinkingBudget, 0);
});
