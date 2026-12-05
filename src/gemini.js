// Modulo AI isolato: per cambiare provider (es. Claude) basta riscrivere questo file
// mantenendo le stesse tre funzioni esportate.
import { config } from './config.js';
import { CATEGORIES } from './inventory.js';
import { withRetry } from './retry.js';
import { describeGeminiError, networkUserMessage, badReplyUserMessage } from './gemini-errors.js';
import { t } from './i18n.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

const ACTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    actions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          type: { type: 'STRING', enum: ['purchase', 'finished', 'low', 'medium', 'high', 'present', 'meal'] },
          name: { type: 'STRING' },
          category: { type: 'STRING', enum: CATEGORIES },
          note: { type: 'STRING' },
        },
        required: ['type'],
      },
    },
    reply: { type: 'STRING' },
  },
  required: ['actions'],
};

function buildBody(model, { system, parts, schema }) {
  const generationConfig = { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.1 };
  // Gemini 3 ragiona di default a livello "medium", lento per questo uso: usiamo "low".
  if (/gemini-3/.test(model) && config.geminiThinking) generationConfig.thinkingConfig = { thinkingLevel: config.geminiThinking };
  // Gemini 2.5 Flash: ragionamento spento
  else if (/gemini-2\.5-flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  return JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts }],
    generationConfig,
  });
}

// Una chiamata a un singolo modello. Ogni tentativo ha un timeout proprio (invece dei 5 minuti predefiniti)
// e gli errori temporanei (reset, timeout, 429, 5xx) vengono riprovati.
function callModel(model, req) {
  const url = `${ENDPOINT}/${model}:generateContent`;
  const body = buildBody(model, req);
  return withRetry(
    async () => {
      let res;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': config.geminiKey },
          body,
          signal: AbortSignal.timeout(config.geminiTimeoutSec * 1000),
        });
      } catch (e) {
        const why = e.name === 'TimeoutError' ? `no response in ${config.geminiTimeoutSec}s` : e.cause?.code || e.cause?.message || e.message;
        throw Object.assign(new Error(`Gemini ${model}: ${why}`), { transient: true, userMessage: networkUserMessage() });
      }
      if (!res.ok) {
        const info = describeGeminiError(res.status, await res.text().catch(() => ''), model);
        throw Object.assign(new Error(info.log), {
          transient: info.transient,
          fallback: info.fallback,
          status: res.status,
          retryAfterSec: info.retryAfter,
          userMessage: info.user,
        });
      }
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ?? '';
      try {
        return JSON.parse(text);
      } catch {
        throw Object.assign(new Error(`Gemini ${model}: invalid response`), { transient: true, userMessage: badReplyUserMessage() });
      }
    },
    { tries: 3, delayMs: config.retryDelayMs },
  );
}

async function callGemini(req) {
  if (!config.geminiKey) throw Object.assign(new Error('GEMINI_API_KEY is missing'), { userMessage: t('gemini.noKey') });
  const models = [config.geminiModel, ...config.geminiFallbackModels.filter((m) => m !== config.geminiModel)];
  const failures = [];
  for (const model of models) {
    try {
      const out = await callModel(model, req);
      if (failures.length) console.warn(`Gemini: used ${model} because ${failures[0].message}`);
      return out;
    } catch (e) {
      failures.push(e);
      console.warn(e.message);
      // si passa al modello successivo solo se il problema e' del modello/servizio, non della richiesta
      if (!(e.transient || e.fallback)) throw e;
    }
  }
  // all'utente si mostra il motivo del modello principale
  throw Object.assign(new Error(failures.map((e) => e.message).join(' | ')), { userMessage: failures[0].userMessage });
}

// finished/low/medium/high sono livelli indicati dall'utente
const TYPE_MAP = { purchase: 'purchase', finished: 'finished', low: 'level:low', medium: 'level:medium', high: 'level:high', present: 'seen', meal: 'meal' };

function toActions(json) {
  const out = [];
  for (const a of json.actions || []) {
    const type = TYPE_MAP[a.type];
    if (!type) continue;
    if (type === 'meal') {
      if (a.note || a.name) out.push({ type, note: a.note || a.name });
      continue;
    }
    if (!a.name) continue;
    if (type.startsWith('level:')) out.push({ type: 'level', level: type.slice(6), name: a.name, category: a.category });
    else out.push({ type, name: a.name, category: a.category });
  }
  return out;
}

// I prompt stanno nei file di lingua (prompts.*): cambiano con BOT_LANGUAGE, cosi' anche i nomi dei prodotti
// e le risposte dell'AI escono nella lingua scelta.
const baseRules = () => t('prompts.base', { household: config.household || t('prompts.householdDefault') });

function knownBlock(known) {
  return known.length ? `\n${t('prompts.known', { names: known.join(', ') })}` : '';
}

// Scontrino: restituisce gli acquisti
export async function parseReceipt({ imageBase64, mimeType, known }) {
  const json = await callGemini({
    system: `${baseRules()}${knownBlock(known)}\n${t('prompts.receipt')}`,
    parts: [{ inlineData: { mimeType, data: imageBase64 } }, { text: t('prompts.receiptUser') }],
    schema: ACTION_SCHEMA,
  });
  return { actions: toActions(json).filter((a) => a.type === 'purchase'), reply: json.reply || '' };
}

// Foto di frigo/dispensa: restituisce cio' che si vede (tipo "presente")
export async function parsePantryPhoto({ imageBase64, mimeType, known, caption }) {
  const json = await callGemini({
    system: `${baseRules()}${knownBlock(known)}\n${t('prompts.pantry')}`,
    parts: [{ inlineData: { mimeType, data: imageBase64 } }, { text: caption || t('prompts.pantryUser') }],
    schema: ACTION_SCHEMA,
  });
  return { actions: toActions(json).filter((a) => a.type === 'seen'), reply: json.reply || '' };
}

// Messaggio libero della sera: cosa si e' cucinato/consumato/finito
export async function parseMessage({ text, known }) {
  const json = await callGemini({
    system: `${baseRules()}${knownBlock(known)}\n${t('prompts.message')}`,
    parts: [{ text }],
    schema: ACTION_SCHEMA,
  });
  return { actions: toActions(json), reply: json.reply || '' };
}
