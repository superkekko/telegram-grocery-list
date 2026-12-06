import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DASHBOARD_PASSWORD = 'pw';
const { openDb } = await import('../src/db.js');
const { Inventory } = await import('../src/inventory.js');
const { createServer } = await import('../src/server.js');

const inv = new Inventory(openDb(':memory:'));
const srv = createServer(inv).listen(0);
test.after(() => srv.close());
const base = () => `http://localhost:${srv.address().port}`;
const AUTH = 'Basic ' + Buffer.from('casa:pw').toString('base64');
const call = async (method, path, body, auth = AUTH) => {
  const res = await fetch(base() + path, {
    method,
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const summary = async () => (await call('GET', '/api/summary')).json;
const names = (list) => list.map((i) => i.name).sort();

test('senza credenziali le API sono chiuse', async () => {
  assert.equal((await call('GET', '/api/summary', undefined, null)).status, 401);
  assert.equal((await call('DELETE', '/api/items/1', undefined, null)).status, 401);
});

test('il form aggiunge nella scheda indicata', async () => {
  await call('POST', '/api/items', { text: 'pasta, 2 yogurt', target: 'ok' });
  await call('POST', '/api/items', { text: 'latte', target: 'need' });
  await call('POST', '/api/items', { text: 'olio', target: 'low' });
  await call('POST', '/api/items', { text: 'farina', target: 'unc' });
  await call('POST', '/api/items', { text: 'riso medio', target: 'ok' });
  const s = await summary();
  assert.deepEqual(names(s.ok), ['pasta', 'riso', 'yogurt']);
  assert.equal(s.ok.find((i) => i.name === 'yogurt').level, 'high');
  assert.equal(s.ok.find((i) => i.name === 'riso').level, 'medium');
  assert.deepEqual(names(s.need), ['latte']);
  assert.deepEqual(names(s.low), ['olio']);
  assert.deepEqual(names(s.uncertain), ['farina']);
});

test('scheda non valida o testo vuoto: 400', async () => {
  assert.equal((await call('POST', '/api/items', { text: 'x', target: 'boh' })).status, 400);
  assert.equal((await call('POST', '/api/items', { text: '  ', target: 'ok' })).status, 400);
});

test('aggiungere un prodotto gia presente lo sposta nella scheda scelta', async () => {
  await call('POST', '/api/items', { text: 'pasta', target: 'need' });
  let s = await summary();
  assert.ok(names(s.need).includes('pasta'));
  assert.ok(!names(s.ok).includes('pasta'));
  await call('POST', '/api/items', { text: 'pasta', target: 'ok' });
  s = await summary();
  assert.ok(names(s.ok).includes('pasta'));
});

test('cambiare il livello sposta tra le schede', async () => {
  const id = (await summary()).ok.find((i) => i.name === 'yogurt').id;
  assert.equal((await call('PATCH', `/api/items/${id}`, { level: 'out' })).status, 200);
  assert.ok(names((await summary()).need).includes('yogurt'));
  await call('PATCH', `/api/items/${id}`, { level: 'low' });
  assert.ok(names((await summary()).low).includes('yogurt'));
  await call('PATCH', `/api/items/${id}`, { level: 'medium' });
  assert.equal((await summary()).ok.find((i) => i.name === 'yogurt').level, 'medium');
  // indicare il livello di un prodotto "da ricontrollare" lo toglie dai dubbi
  const fid = (await summary()).uncertain.find((i) => i.name === 'farina').id;
  await call('PATCH', `/api/items/${fid}`, { level: 'high' });
  assert.ok(names((await summary()).ok).includes('farina'));
});

test('livelli non validi o richieste vuote sono rifiutati', async () => {
  const id = (await summary()).ok[0].id;
  for (const level of ['pieno', 3, null, '']) assert.equal((await call('PATCH', `/api/items/${id}`, { level })).status, 400, String(level));
  assert.equal((await call('PATCH', `/api/items/${id}`, {})).status, 400);
});

test('rinomina: ok, duplicato 409, vuoto 400, inesistente 404', async () => {
  const s = await summary();
  const yogurt = s.ok.find((i) => i.name === 'yogurt');
  assert.equal((await call('PATCH', `/api/items/${yogurt.id}`, { name: 'Yogurt Greco' })).status, 200);
  assert.ok(names((await summary()).ok).includes('yogurt greco'));
  const dup = await call('PATCH', `/api/items/${yogurt.id}`, { name: 'pasta' });
  assert.equal(dup.status, 409);
  assert.match(dup.json.error, /Esiste gia/);
  assert.equal(dup.json.code, 'exists');
  assert.equal((await call('PATCH', `/api/items/${yogurt.id}`, { name: '  ' })).status, 400);
  assert.equal((await call('PATCH', '/api/items/99999', { name: 'x' })).status, 404);
});

test('rinomina su un nome esistente con merge:true unisce i due prodotti', async () => {
  await call('POST', '/api/items', { text: 'pasta fusilli', target: 'ok' });
  const s = await summary();
  const a = s.ok.find((i) => i.name === 'pasta fusilli');
  assert.equal((await call('PATCH', `/api/items/${a.id}`, { name: 'pasta' })).status, 409);
  assert.equal((await call('PATCH', `/api/items/${a.id}`, { name: 'pasta', merge: true })).status, 200);
  const after = await summary();
  const all = [...after.ok, ...after.need, ...after.low, ...after.uncertain];
  assert.equal(all.filter((i) => i.name === 'pasta').length, 1);
  assert.ok(!all.some((i) => i.name === 'pasta fusilli'));
});

test('cancellazione', async () => {
  const id = (await summary()).ok.find((i) => i.name === 'pasta').id;
  assert.equal((await call('DELETE', `/api/items/${id}`)).status, 200);
  const s = await summary();
  assert.ok(![...s.ok, ...s.need, ...s.low, ...s.uncertain].some((i) => i.name === 'pasta'));
  assert.equal((await call('DELETE', `/api/items/${id}`)).status, 404);
});

test('il registro movimenti non e piu esposto', async () => {
  assert.notEqual((await call('GET', '/api/history')).status, 200);
});

test('durata a mano via API: imposta, ripristina, valida', async () => {
  await call('POST', '/api/items', { text: 'caffe', target: 'ok' });
  const get = async () => (await summary()).ok.find((i) => i.name === 'caffe');
  const id = (await get()).id;
  assert.equal((await call('PATCH', `/api/items/${id}`, { cycle_days: 9 })).status, 200);
  assert.equal((await get()).cycle_days, 9);
  assert.equal((await get()).cycle_manual, true);
  assert.equal((await call('PATCH', `/api/items/${id}`, { cycle_days: null })).status, 200);
  assert.equal((await get()).cycle_manual, false);
  for (const cycle_days of [0, 1000, 'abc']) {
    assert.equal((await call('PATCH', `/api/items/${id}`, { cycle_days })).status, 400, String(cycle_days));
  }
  assert.equal((await call('PATCH', '/api/items/99999', { cycle_days: 5 })).status, 404);
});

test('/locale.json e\' pubblico, nella lingua configurata e senza prompt', async () => {
  const { config } = await import('../src/config.js');
  const get = async () => (await call('GET', '/locale.json', undefined, null)).json;
  let it = await get();
  assert.equal(it.lang, 'it');
  assert.equal(it.levels.out, 'Esaurito');
  assert.equal(it.prompts, undefined);
  config.language = 'en';
  try {
    const en = await get();
    assert.equal(en.lang, 'en');
    assert.equal(en.levels.out, 'Out');
    assert.equal(en.meta.htmlLang, 'en');
    // anche gli errori dell'API seguono la lingua
    assert.equal((await call('GET', '/api/summary', undefined, null)).json.error, 'Open the dashboard from the Telegram bot');
    const id = (await summary()).ok[0].id;
    assert.equal((await call('PATCH', `/api/items/${id}`, { level: 'pieno' })).json.error, 'Invalid level');
    assert.equal((await call('PATCH', '/api/items/99999', { name: 'x' })).json.error, 'Product not found');
  } finally { config.language = 'it'; }
});
