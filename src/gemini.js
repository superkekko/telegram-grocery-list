// Modulo AI isolato: per cambiare provider (es. Claude) basta riscrivere questo file
// mantenendo le stesse tre funzioni esportate.
import { config } from './config.js';
import { CATEGORIES } from './inventory.js';
import { withRetry } from './retry.js';
import { describeGeminiError, NETWORK_USER_MESSAGE, BAD_REPLY_USER_MESSAGE } from './gemini-errors.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

const ACTION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    azioni: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          tipo: { type: 'STRING', enum: ['acquisto', 'finito', 'basso', 'medio', 'alto', 'presente', 'pasto'] },
          nome: { type: 'STRING' },
          categoria: { type: 'STRING', enum: CATEGORIES },
          nota: { type: 'STRING' },
        },
        required: ['tipo'],
      },
    },
    risposta: { type: 'STRING' },
  },
  required: ['azioni'],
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
        const why = e.name === 'TimeoutError' ? `nessuna risposta in ${config.geminiTimeoutSec}s` : e.cause?.code || e.cause?.message || e.message;
        throw Object.assign(new Error(`Gemini ${model}: ${why}`), { transient: true, userMessage: NETWORK_USER_MESSAGE });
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
        throw Object.assign(new Error(`Gemini ${model}: risposta non valida`), { transient: true, userMessage: BAD_REPLY_USER_MESSAGE });
      }
    },
    { tries: 3, delayMs: config.retryDelayMs },
  );
}

async function callGemini(req) {
  if (!config.geminiKey) throw Object.assign(new Error('GEMINI_API_KEY mancante'), { userMessage: 'Manca la chiave di Gemini: imposta GEMINI_API_KEY nel file .env.' });
  const models = [config.geminiModel, ...config.geminiFallbackModels.filter((m) => m !== config.geminiModel)];
  const failures = [];
  for (const model of models) {
    try {
      const out = await callModel(model, req);
      if (failures.length) console.warn(`Gemini: ho usato ${model} perche' ${failures[0].message}`);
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

// finito/basso/medio/alto sono livelli indicati dall'utente
const TYPE_MAP = { acquisto: 'purchase', finito: 'finished', basso: 'level:basso', medio: 'level:medio', alto: 'level:alto', presente: 'seen', pasto: 'meal' };

function toActions(json) {
  const out = [];
  for (const a of json.azioni || []) {
    const type = TYPE_MAP[a.tipo];
    if (!type) continue;
    if (type === 'meal') {
      if (a.nota || a.nome) out.push({ type, note: a.nota || a.nome });
      continue;
    }
    if (!a.nome) continue;
    if (type.startsWith('level:')) out.push({ type: 'level', level: type.slice(6), name: a.nome, category: a.categoria });
    else out.push({ type, name: a.nome, category: a.categoria });
  }
  return out;
}

const BASE_RULES = `Sei l'assistente di inventario domestico di una famiglia (${config.household}) in Italia.
Rispondi SOLO con JSON nello schema richiesto.
Usa SEMPRE il nome GENERICO della famiglia di prodotto, minuscolo, senza marche, formati, varieta' o quantita':
"pasta" (mai penne, spaghetti, fusilli), "riso", "latte", "biscotti", "mele" (mai golden o gala), "yogurt",
"passata di pomodoro", "formaggio" (per i formaggi comuni), "affettato", "carta igienica", "detersivo piatti".
Le quantita' e i pesi non servono: non indicarli.
Se esiste gia' un nome simile nell'elenco degli articoli noti, riusa ESATTAMENTE quel nome.`;

function knownBlock(known) {
  return known.length ? `\nArticoli gia' noti: ${known.join(', ')}.` : '';
}

// Scontrino: restituisce gli acquisti
export async function parseReceipt({ imageBase64, mimeType, known }) {
  const json = await callGemini({
    system: `${BASE_RULES}${knownBlock(known)}
Ti viene data la foto o il PDF di uno scontrino oppure di una conferma d'ordine di spesa online. Estrai SOLO prodotti alimentari e per la casa/igiene che finiscono in dispensa, frigo o
bagno. Ignora sacchetti, sconti, totali, resti, punti. Per ogni riga usa tipo "acquisto" (senza quantita'). Righe diverse dello stesso prodotto generico (es. due tipi di pasta) vanno riunite in un solo "acquisto".
Ignora righe non consegnate o non disponibili (es. "prodotto non disponibile", "rimosso") e i resi; per i prodotti sostituiti conta quello consegnato.
Imposta la categoria. In "risposta" scrivi una riga di riepilogo.`,
    parts: [{ inlineData: { mimeType, data: imageBase64 } }, { text: 'Estrai gli acquisti da questo scontrino.' }],
    schema: ACTION_SCHEMA,
  });
  return { actions: toActions(json).filter((a) => a.type === 'purchase'), reply: json.risposta || '' };
}

// Foto di frigo/dispensa: restituisce cio' che si vede (tipo "presente")
export async function parsePantryPhoto({ imageBase64, mimeType, known, caption }) {
  const json = await callGemini({
    system: `${BASE_RULES}${knownBlock(known)}
Ti viene data la foto del contenuto di un frigo, freezer o dispensa. Elenca i prodotti che riconosci con tipo "presente"
(senza quantita'). Non inventare prodotti che non vedi chiaramente. In "risposta" indica in una riga
quale zona sembra (frigo, dispensa, freezer).`,
    parts: [{ inlineData: { mimeType, data: imageBase64 } }, { text: caption || 'Cosa vedi in questa foto?' }],
    schema: ACTION_SCHEMA,
  });
  return { actions: toActions(json).filter((a) => a.type === 'seen'), reply: json.risposta || '' };
}

// Messaggio libero della sera: cosa si e' cucinato/consumato/finito
export async function parseMessage({ text, known }) {
  const json = await callGemini({
    system: `${BASE_RULES}${knownBlock(known)}
Ti viene dato un messaggio libero in italiano scritto a fine giornata. Estrai:
- "pasto": cio' che e' stato cucinato (nota = descrizione breve, es. "risotto alle zucchine"). Non aggiungere altro per gli ingredienti.
- "finito": prodotti che l'utente dice esplicitamente essere finiti o esauriti.
- "basso": prodotti quasi finiti, "ne resta poco".
- "medio": prodotti a meta' ("ne abbiamo ancora un po'").
- "alto": prodotti dei quali dice di avere ancora tanto o la scorta piena.
- "presente": prodotti che l'utente dice di avere in casa senza indicare quanto (es. "in dispensa c'e' la farina").
- "acquisto": SOLO se dice di aver comprato o preso qualcosa adesso.
Se il messaggio e' una domanda o non contiene informazioni utili, restituisci azioni vuote e rispondi brevemente in "risposta".`,
    parts: [{ text }],
    schema: ACTION_SCHEMA,
  });
  return { actions: toActions(json), reply: json.risposta || '' };
}
