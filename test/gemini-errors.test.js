import test from 'node:test';
import assert from 'node:assert/strict';
import { describeGeminiError } from '../src/gemini-errors.js';

const body = (o) => JSON.stringify({ error: o });
const detail = (retry, quotaId) => [
  ...(quotaId ? [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId }] }] : []),
  ...(retry ? [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: retry }] : []),
];

test('429 "You exceeded your current quota" (senza dettagli): quota esaurita, niente retry, si prova il ripiego', () => {
  const r = describeGeminiError(429, body({ code: 429, message: 'You exceeded your current quota, please check your plan and billing details.' }), 'gemini-3.8-flash');
  assert.equal(r.transient, false);
  assert.equal(r.fallback, true);
  assert.match(r.user, /quota di Gemini per il modello gemini-3\.8-flash e' esaurita/);
});
test('429 con quota giornaliera: spiega quando si azzera', () => {
  const r = describeGeminiError(429, body({ message: 'quota', details: detail('40s', 'GenerateRequestsPerDayPerProjectPerModel-FreeTier') }), 'm');
  assert.equal(r.transient, false);
  assert.match(r.user, /quota giornaliera/);
  assert.match(r.user, /mezzanotte/);
});
test('429 al minuto con attesa breve: si aspetta e si riprova', () => {
  const r = describeGeminiError(429, body({ message: 'rate', details: detail('13s', 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier') }), 'm');
  assert.equal(r.transient, true);
  assert.equal(r.retryAfter, 13);
  assert.match(r.user, /riprova tra 13 secondi/);
});
test('429 al minuto ma con attesa lunga: trattato come quota esaurita', () => {
  assert.equal(describeGeminiError(429, body({ details: detail('120s') }), 'm').transient, false);
});
test('503, chiave errata, modello inesistente, richiesta rifiutata', () => {
  assert.equal(describeGeminiError(503, body({ message: 'The model is overloaded' }), 'm').transient, true);
  const key = describeGeminiError(400, body({ message: 'API key not valid. Please pass a valid API key.' }), 'm');
  assert.match(key.user, /GEMINI_API_KEY/);
  assert.equal(key.fallback, false);
  assert.match(describeGeminiError(404, '', 'x-model').user, /x-model.*GEMINI_MODEL/);
  assert.equal(describeGeminiError(400, body({ message: 'bad schema' }), 'm').fallback, false);
});
test('corpo non JSON non manda in errore il classificatore', () => {
  assert.equal(describeGeminiError(502, '<html>Bad gateway</html>', 'm').transient, true);
});
