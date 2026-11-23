import test from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'k';
process.env.GEMINI_MODEL = 'gemini-3.8-flash';
process.env.GEMINI_FALLBACK_MODELS = '';
process.env.GEMINI_TIMEOUT_SEC = '1';
process.env.RETRY_DELAY_MS = '5';
const { parseMessage } = await import('../src/gemini.js');

// i timer di AbortSignal.timeout non tengono vivo il processo: nel server ci pensa il listener HTTP
const keepAlive = setInterval(() => {}, 1000);
test.after(() => clearInterval(keepAlive));

const ok = () =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ azioni: [{ tipo: 'finito', nome: 'latte' }] }) }] } }] }), { status: 200 });
const reset = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });

function stub(steps) {
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push(JSON.parse(opts.body));
    const step = steps[calls.length - 1] ?? steps.at(-1);
    return step(opts);
  };
  return calls;
}

test('riprova dopo ECONNRESET e poi riesce', async () => {
  const calls = stub([() => { throw reset(); }, () => { throw reset(); }, ok]);
  const r = await parseMessage({ text: 'finito il latte', known: [] });
  assert.equal(calls.length, 3);
  assert.equal(r.actions[0].name, 'latte');
});

test('risposta che non arriva: timeout per tentativo, poi errore chiaro', async () => {
  const calls = stub([(opts) => new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(opts.signal.reason)))]);
  const t0 = Date.now();
  await assert.rejects(parseMessage({ text: 'x', known: [] }), /nessuna risposta in 1s/);
  assert.equal(calls.length, 3);
  assert.ok(Date.now() - t0 < 6000);
});

test('429 al minuto con attesa breve viene riprovato, 400 no', async () => {
  const limited = () => new Response(JSON.stringify({ error: { code: 429, details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '0.01s' }] } }), { status: 429 });
  let calls = stub([limited, ok]);
  await parseMessage({ text: 'x', known: [] });
  assert.equal(calls.length, 2);
  calls = stub([() => new Response('bad request', { status: 400 })]);
  await assert.rejects(parseMessage({ text: 'x', known: [] }), /Gemini gemini-3.8-flash 400/);
  assert.equal(calls.length, 1);
});

test('nei modelli Gemini 3 imposta thinkingLevel low', async () => {
  const calls = stub([ok]);
  await parseMessage({ text: 'x', known: [] });
  assert.equal(calls[0].generationConfig.thinkingConfig.thinkingLevel, 'low');
});

test('i tipi di Gemini diventano azioni a livelli, senza quantita', async () => {
  const tipi = ['acquisto', 'finito', 'basso', 'medio', 'alto', 'presente', 'pasto'].map((tipo) => ({ tipo, nome: 'latte', categoria: 'frigo', nota: 'risotto', quantita: 5 }));
  stub([() => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ azioni: tipi }) }] } }] }), { status: 200 })]);
  const r = await parseMessage({ text: 'x', known: [] });
  assert.deepEqual(r.actions.map((a) => (a.level ? `${a.type}:${a.level}` : a.type)), ['purchase', 'finished', 'level:basso', 'level:medio', 'level:alto', 'seen', 'meal']);
  assert.ok(r.actions.every((a) => a.qty === undefined));
});
