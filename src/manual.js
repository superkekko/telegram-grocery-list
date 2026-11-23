// Elenco scritto a mano -> [{name, level}]
//   "latte, pasta basso, pane finito"  ->  latte (livello non indicato), pasta basso, pane esaurito
// Separatori: virgola (non tra due cifre: "1,5" e' un decimale), punto e virgola, a capo. Non si divide su "e" (es. "pasta e fagioli").
// Le quantita' non esistono piu': un numero iniziale ("2 yogurt", "yogurt x2") viene ignorato.
const LEVEL_WORDS = {
  alto: 'alto', alta: 'alto', pieno: 'alto', piena: 'alto',
  medio: 'medio', media: 'medio',
  basso: 'basso', bassa: 'basso', bassi: 'basso', basse: 'basso', poco: 'basso', poca: 'basso',
  esaurito: 'esaurito', esaurita: 'esaurito', esauriti: 'esaurito', esaurite: 'esaurito', finito: 'esaurito', finita: 'esaurito', finiti: 'esaurito', finite: 'esaurito',
};
const LEVEL_RE = new RegExp(`^(.+?)[\\s:]+(${Object.keys(LEVEL_WORDS).join('|')})$`, 'i');

export function parseManualList(text, { max = 30 } = {}) {
  const out = [];
  for (const raw of String(text || '').split(/,(?!\d)|(?<!\d),|[;\n]+/)) {
    let t = raw.trim().replace(/^[-*•]\s*/, '');
    if (!t) continue;
    let level = null;
    const lv = t.match(LEVEL_RE);
    if (lv) {
      t = lv[1];
      level = LEVEL_WORDS[lv[2].toLowerCase()];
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
