// Riprova le operazioni di rete che falliscono per cause temporanee (reset, timeout, DNS).
const TRANSIENT = new Set([
  'ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH', 'EPIPE', 'ENOTFOUND',
  'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT',
]);

export function isTransient(e) {
  const code = e?.cause?.code || e?.code;
  return TRANSIENT.has(code) || e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.message === 'fetch failed';
}

export async function withRetry(fn, { tries = 3, delayMs = 800 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      lastErr = e;
      if (attempt === tries || !(e.transient ?? isTransient(e))) break;
      // se l'errore indica quanto aspettare (es. limite al minuto di Gemini) si usa quel valore, al massimo 20s
      const wait = e.retryAfterSec ? Math.min(e.retryAfterSec * 1000, 20_000) : delayMs * attempt;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}
