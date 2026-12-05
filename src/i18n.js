// Traduzioni senza dipendenze: i testi stanno in src/locales/<lingua>.json.
//
//   t('chiave.annidata', { parametro })   ->  stringa nella lingua corrente (config.language)
//
// - i segnaposto sono {nome};
// - un array di stringhe viene unito con "\n" (comodo per i prompt e per i messaggi su piu' righe);
// - un oggetto con la chiave "other" e' un plurale: { "one": "{count} giorno", "other": "{count} giorni" };
// - se manca una chiave nella lingua scelta si usa l'inglese, poi la chiave stessa.
//
// Aggiungere una lingua: copiare en.json in <codice>.json, tradurlo e aggiungere il codice a LANGS.
import fs from 'node:fs';
import { config } from './config.js';

export const LANGS = ['it', 'en'];
export const DEFAULT_LANG = 'it';
const dir = new URL('./locales/', import.meta.url);
const cache = new Map();

export function resolveLang(value) {
  const code = String(value || '').trim().toLowerCase().slice(0, 2);
  return LANGS.includes(code) ? code : DEFAULT_LANG;
}

export function messages(lang = config.language) {
  const code = resolveLang(lang);
  if (!cache.has(code)) cache.set(code, JSON.parse(fs.readFileSync(new URL(`${code}.json`, dir), 'utf8')));
  return cache.get(code);
}

const lookup = (obj, key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

export function t(key, params = {}, lang = config.language) {
  let value = lookup(messages(lang), key);
  if (value == null && resolveLang(lang) !== 'en') value = lookup(messages('en'), key);
  if (value == null) return key;
  if (Array.isArray(value)) value = value.join('\n');
  else if (typeof value === 'object' && 'other' in value) {
    value = value[new Intl.PluralRules(messages(lang).meta.dateLocale).select(params.count)] ?? value.other;
  }
  return String(value).replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m));
}

const locale = (lang) => messages(lang).meta.dateLocale;

// Etichetta visibile di una categoria (se la chiave e' sconosciuta si mostra com'e')
export const categoryLabel = (key, lang = config.language) => lookup(messages(lang), `categories.${key}`) ?? key;

// Etichetta minuscola di un livello, per le frasi ("latte (basso)")
export const levelLabel = (level, lang = config.language) => t(`levels.${level}`, {}, lang).toLowerCase();

export const formatDate = (ts, lang = config.language, opts = { day: '2-digit', month: '2-digit' }) =>
  new Date(ts).toLocaleDateString(locale(lang), opts);

// Confronto per l'ordinamento alfabetico secondo le regole della lingua
export const collate = (a, b, lang = config.language) => String(a).localeCompare(String(b), locale(lang));

// Cio' che serve alla dashboard (senza prompt e messaggi del bot, che restano sul server)
export function clientMessages(lang = config.language) {
  const { prompts, bot, gemini, ...rest } = messages(lang);
  return { lang: resolveLang(lang), ...rest };
}
