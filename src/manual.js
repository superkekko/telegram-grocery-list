// Elenco scritto a mano -> [{name, level}]
//   "latte, pasta basso, pane finito"  ->  latte (livello non indicato), pasta basso, pane esaurito
// Le parole dei livelli ("basso", "low"...) stanno nei file di lingua (levelWords); i nomi
// interni inglesi (high, medium, low, out) sono sempre accettati.
// Separatori: virgola (non tra due cifre: "1,5" e' un decimale), punto e virgola, a capo. Non si divide su "e" (es. "pasta e fagioli").
// Le quantita' non esistono piu': un numero iniziale ("2 yogurt", "yogurt x2") viene ignorato.
import { config } from './config.js';
import { LEVEL_NAMES } from './inventory.js';
import { messages, resolveLang } from './i18n.js';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cache = new Map();

// { parola: livello } e relativa espressione regolare, per lingua
function levelMatcher(lang) {
  const code = resolveLang(lang);
  if (!cache.has(code)) {
    const words = {};
    for (const level of LEVEL_NAMES) {
      words[level] = level;
      for (const w of messages(code).levelWords?.[level] ?? []) words[w.toLowerCase()] = level;
    }
    const alternatives = Object.keys(words).sort((a, b) => b.length - a.length).map(escapeRe).join('|');
    cache.set(code, { words, re: new RegExp(`^(.+?)[\\s:]+(${alternatives})$`, 'i') });
  }
  return cache.get(code);
}

export function parseManualList(text, { max = 30, lang = config.language } = {}) {
  const { words, re } = levelMatcher(lang);
  const out = [];
  for (const raw of String(text || '').split(/,(?!\d)|(?<!\d),|[;\n]+/)) {
    let t = raw.trim().replace(/^[-*•]\s*/, '');
    if (!t) continue;
    let level = null;
    const lv = t.match(re);
    if (lv) {
      t = lv[1];
      level = words[lv[2].toLowerCase()];
    }
    // quantita' iniziali o finali ("2 yogurt", "3x pomodori", "yogurt x2"): ignorate
    t = t.replace(/^\d+(?:[.,]\d+)?\s*(?:x|×)?\s+/i, '').replace(/\s*(?:x|×)\s*\d+(?:[.,]\d+)?$/i, '');
    const name = t.trim().replace(/\s+/g, ' ');
    if (!name) continue;
    out.push({ name, level });
    if (out.length >= max) break;
  }
  return out;
}
