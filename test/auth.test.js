import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyInitData } from '../src/auth.js';

const TOKEN = '123456:TEST-TOKEN';

// Costruisce un initData firmato come fa Telegram
function sign(fields, token = TOKEN) {
  const params = new URLSearchParams(fields);
  const check = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}
const now = Date.now();
const fields = (over = {}) => ({
  auth_date: String(Math.floor(now / 1000)),
  query_id: 'AAH',
  user: JSON.stringify({ id: 42, first_name: 'Francesco' }),
  ...over,
});

test('initData valido restituisce l\'utente', () => {
  assert.equal(verifyInitData(sign(fields()), TOKEN, { now }).id, 42);
});
test('firma con un altro token e\' rifiutata', () => {
  assert.equal(verifyInitData(sign(fields(), 'altro:token'), TOKEN, { now }), null);
});
test('dati manomessi (id utente cambiato) sono rifiutati', () => {
  const signed = new URLSearchParams(sign(fields()));
  signed.set('user', JSON.stringify({ id: 99, first_name: 'Intruso' }));
  assert.equal(verifyInitData(signed.toString(), TOKEN, { now }), null);
});
test('initData scaduto e\' rifiutato', () => {
  const old = sign(fields({ auth_date: String(Math.floor(now / 1000) - 3 * 86400) }));
  assert.equal(verifyInitData(old, TOKEN, { now }), null);
});
test('input vuoto o senza hash e\' rifiutato', () => {
  assert.equal(verifyInitData('', TOKEN, { now }), null);
  assert.equal(verifyInitData('user=%7B%22id%22%3A1%7D', TOKEN, { now }), null);
});
