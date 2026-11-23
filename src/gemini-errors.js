// Traduce gli errori HTTP di Gemini in: dettaglio tecnico per il log, decisione (riprovare / passare al ripiego)
// e messaggio leggibile in italiano per chi usa il bot.
const PACIFIC_NOTE = 'La quota giornaliera si azzera a mezzanotte (ora del Pacifico, circa le 9 del mattino in Italia).';

export function describeGeminiError(status, rawBody, model) {
  let err = {};
  try {
    err = JSON.parse(rawBody)?.error || {};
  } catch {
    /* corpo non JSON */
  }
  const message = String(err.message || rawBody || '').replace(/\s+/g, ' ').trim();
  const details = Array.isArray(err.details) ? err.details : [];
  const retryRaw = details.find((d) => /RetryInfo/.test(d['@type'] || ''))?.retryDelay;
  const retryAfter = retryRaw ? parseFloat(retryRaw) : null;
  const quotaIds = details
    .filter((d) => /QuotaFailure/.test(d['@type'] || ''))
    .flatMap((d) => (d.violations || []).map((v) => v.quotaId || ''))
    .join(' ');
  const log = `Gemini ${model} ${status}${message ? `: ${message}` : ''}`.slice(0, 300);

  if (status === 429) {
    const perDay = /PerDay/i.test(quotaIds);
    // Limite al minuto con attesa breve: vale la pena aspettare e riprovare
    if (!perDay && retryAfter != null && retryAfter <= 20) {
      return {
        log, transient: true, fallback: true, retryAfter,
        user: `Troppe richieste a Gemini in poco tempo: riprova tra ${Math.max(1, Math.ceil(retryAfter))} secondi.`,
      };
    }
    // Quota esaurita: riprovare sullo stesso modello e' inutile, ma un altro modello ha una quota sua
    return {
      log, transient: false, fallback: true,
      user: perDay
        ? `Hai finito la quota giornaliera di Gemini per il modello ${model}. ${PACIFIC_NOTE} Intanto puoi usare un altro modello (GEMINI_MODEL) oppure attivare la fatturazione in AI Studio.`
        : `La quota di Gemini per il modello ${model} e' esaurita (limite del piano gratuito). Riprova piu' tardi, oppure cambia modello (GEMINI_MODEL): i limiti di ogni modello sono visibili in AI Studio.`,
    };
  }
  if (status >= 500) {
    return { log, transient: true, fallback: true, user: 'Gemini e\' sovraccarico o non disponibile in questo momento: riprova tra qualche minuto.' };
  }
  if (status === 401 || status === 403 || /api key/i.test(message)) {
    return { log, transient: false, fallback: false, user: 'La chiave di Gemini non e\' valida o non ha i permessi: controlla GEMINI_API_KEY nel file .env.' };
  }
  if (status === 404) {
    return { log, transient: false, fallback: true, user: `Il modello ${model} non risulta disponibile per la tua chiave: controlla GEMINI_MODEL nel file .env.` };
  }
  return { log, transient: false, fallback: false, user: `Gemini ha rifiutato la richiesta (${status}). Riprova; se si ripete, il dettaglio e' nei log.` };
}

export const NETWORK_USER_MESSAGE = 'Non riesco a contattare Gemini (timeout o problema di rete): riprova tra poco.';
export const BAD_REPLY_USER_MESSAGE = 'Gemini ha dato una risposta che non riesco a leggere: riprova.';
