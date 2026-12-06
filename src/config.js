const env = process.env;

const list = (v) =>
  (v || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const config = {
  telegramToken: env.TELEGRAM_BOT_TOKEN || '',
  allowedUserIds: list(env.ALLOWED_USER_IDS),
  geminiKey: env.GEMINI_API_KEY || '',
  geminiModel: env.GEMINI_MODEL || 'gemini-3.6-flash',
  // Modelli di ripiego, separati da virgola, usati se quello principale e' sovraccarico (503/429) o non esiste.
  // Vuoto = nessun ripiego.
  geminiFallbackModels: (env.GEMINI_FALLBACK_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean),
  // Livello di ragionamento dei modelli Gemini 3 (low = piu' veloce). Ignorato dagli altri modelli.
  geminiThinking: env.GEMINI_THINKING_LEVEL || 'low',
  // Secondi massimi di attesa per ogni tentativo verso Gemini
  geminiTimeoutSec: Number(env.GEMINI_TIMEOUT_SEC || 60),
  // URL pubblico HTTPS della dashboard (obbligatorio per la Mini App di Telegram)
  webappUrl: (env.WEBAPP_URL || '').replace(/\/+$/, ''),
  dashboardUser: env.DASHBOARD_USER || 'casa',
  dashboardPassword: env.DASHBOARD_PASSWORD || '',
  // Lingua del bot, della dashboard e dei prompt AI: it | en (default it, per non cambiare le installazioni esistenti)
  language: (env.BOT_LANGUAGE || 'it').trim().toLowerCase(),
  // Vuoto = descrizione di default della lingua scelta (vedi prompts.householdDefault nei file di lingua)
  household: (env.HOUSEHOLD_DESC || '').trim(),
  port: Number(env.PORT || 3010),
  retryDelayMs: Number(env.RETRY_DELAY_MS || 800),
  dbPath: env.DB_PATH || './data/inventario.db',
  reminderDays: list(env.REMINDER_DAYS).map(Number).filter((n) => n >= 0 && n <= 6),
  reminderHour: Number(env.REMINDER_HOUR || 8),
};
