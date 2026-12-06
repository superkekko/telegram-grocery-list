// Traduce gli errori HTTP di Gemini in: dettaglio tecnico per il log (inglese), decisione (riprovare / passare al ripiego)
// e messaggio leggibile, nella lingua configurata, per chi usa il bot.
import { t } from './i18n.js';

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
      const seconds = Math.max(1, Math.ceil(retryAfter));
      return {
        log, transient: true, fallback: true, retryAfter,
        user: t('gemini.rateLimited', { wait: t('units.seconds', { count: seconds }) }),
      };
    }
    // Quota esaurita: riprovare sullo stesso modello e' inutile, ma un altro modello ha una quota sua
    return {
      log, transient: false, fallback: true,
      user: perDay
        ? t('gemini.dailyQuota', { model, note: t('gemini.pacificNote') })
        : t('gemini.quotaExhausted', { model }),
    };
  }
  if (status >= 500) {
    return { log, transient: true, fallback: true, user: t('gemini.overloaded') };
  }
  if (status === 401 || status === 403 || /api key/i.test(message)) {
    return { log, transient: false, fallback: false, user: t('gemini.badKey') };
  }
  if (status === 404) {
    return { log, transient: false, fallback: true, user: t('gemini.modelNotFound', { model }) };
  }
  return { log, transient: false, fallback: false, user: t('gemini.rejected', { status }) };
}

// Funzioni (e non costanti) perche' la lingua si legge al momento dell'uso
export const networkUserMessage = () => t('gemini.network');
export const badReplyUserMessage = () => t('gemini.badReply');
