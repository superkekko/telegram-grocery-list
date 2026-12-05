import crypto from 'node:crypto';
import { transaction, getMeta, setMeta } from './db.js';
import { t, collate } from './i18n.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;

// Chiavi interne stabili (salvate nel database); le etichette visibili stanno nei file di lingua (categories.*)
export const CATEGORIES = ['fridge', 'pantry', 'freezer', 'produce', 'bread', 'household', 'other'];

// Nomi italiani usati dalle versioni precedenti -> chiavi attuali (migrazione del database)
export const LEGACY_CATEGORIES = {
  frigo: 'fridge', dispensa: 'pantry', freezer: 'freezer', 'frutta e verdura': 'produce',
  pane: 'bread', 'casa e igiene': 'household', altro: 'other',
};

export function normName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Modello a livelli
//
// Niente quantita': ogni prodotto ha un "livello di riempimento" da 0 a 1 che i
// quattro livelli visibili (out = esaurito, low = basso, medium = medio, high = alto) riassumono.
//
//  - un acquisto riporta il livello a 1 (alto), qualunque sia la quantita' comprata;
//  - da li' il livello scende linearmente fino a 0 in `cycle` giorni (la durata tipica);
//  - la durata si impara da:
//      * i giorni tra due acquisti consecutivi;
//      * i giorni tra l'acquisto e un "finito" (durata vera, peso doppio);
//      * ogni livello indicato a mano (es. "medio" dopo 5 giorni => durata ~10 giorni);
//      * un prodotto stimato finito che invece e' ancora li' (la durata era troppo corta);
//  - finche' non c'e' nessuna osservazione si usa una durata standard per categoria, e le stime
//    "basso/esaurito" fatte solo su quella finiscono in "da ricontrollare" invece che in lista spesa.
// ---------------------------------------------------------------------------

export const LEVELS = { out: 0, low: 0.2, medium: 0.5, high: 1 };
export const LEVEL_NAMES = Object.keys(LEVELS);

const PRIOR_DAYS = { fridge: 7, pantry: 21, freezer: 30, produce: 5, bread: 3, household: 30, other: 14 };
export const priorDays = (category) => PRIOR_DAYS[category] ?? 14;

export function levelOf(fill) {
  if (fill <= 0.05) return 'out';
  if (fill <= 0.3) return 'low';
  if (fill <= 0.65) return 'medium';
  return 'high';
}

// Vecchi eventi "set" con quantita' in confezioni -> livello
export function legacyQtyToFill(q) {
  if (q <= 0.25) return 0;
  if (q <= 0.5) return 0.2;
  if (q <= 1.5) return 0.5;
  return 1;
}

// Media pesata delle ultime osservazioni; con poche osservazioni pesa anche la durata standard.
export function cycleFrom(obs, prior) {
  const recent = obs.slice(-6);
  let num = 0;
  let den = 0;
  for (const o of recent) {
    num += o.w * o.days;
    den += o.w;
  }
  if (recent.length < 3) {
    num += 0.5 * prior;
    den += 0.5;
  }
  return Math.min(365, Math.max(1, num / den));
}

export function decay(state, ts) {
  if (state.qty_ts == null) return 0;
  const days = Math.max(0, (ts - state.qty_ts) / DAY);
  return Math.max(0, state.qty - days / (state.cycle || 14));
}

const clamp01 = (n) => Math.min(1, Math.max(0, Number(n) || 0));

// Rigioca gli eventi non annullati di un articolo e restituisce lo stato.
// `manual`: durata in giorni impostata a mano dall'utente; se presente vince sulla durata appresa
// (le osservazioni vengono comunque raccolte, cosi' ripristinando l'automatico si ritrova il valore appreso).
export function replay(events, category = 'other', manual = null) {
  const prior = priorDays(category);
  const fixed = manual != null && manual > 0 ? manual : null;
  const st = { qty: 0, qty_ts: null, cycle: fixed ?? prior, cycle_n: 0, last_purchase_ts: null, doubt: 0, basis: null };
  const obs = [];
  let cur = null; // acquisto in corso: { ts, direct } (direct = gia' c'e' una misura diretta della sua durata)

  const addObs = (days, w) => {
    if (!(days >= 0.5)) return false;
    obs.push({ days: Math.min(days, 365), w });
    st.cycle = fixed ?? cycleFrom(obs, prior);
    st.cycle_n = obs.length;
    return true;
  };

  for (const e of events) {
    const eff = decay(st, e.ts);
    switch (e.type) {
      case 'purchase': {
        const duplicate = cur && e.ts - cur.ts < 12 * HOUR; // stessa spesa registrata due volte
        if (!duplicate) {
          if (cur && !cur.direct) addObs((e.ts - cur.ts) / DAY, 1);
          cur = { ts: e.ts, direct: false };
        }
        st.qty = 1;
        st.doubt = 0;
        st.last_purchase_ts = e.ts;
        st.basis = 'purchase';
        break;
      }
      case 'finished':
      case 'level':
      case 'set': {
        const L = e.type === 'finished' ? 0 : e.type === 'set' ? legacyQtyToFill(e.qty ?? 0) : clamp01(e.qty);
        if (cur && L < 1 && addObs(((e.ts - cur.ts) / DAY) / (1 - L), L === 0 ? 2 : 1)) cur.direct = true;
        st.qty = L;
        st.doubt = 0;
        st.basis = 'level';
        break;
      }
      case 'seen': {
        // visto in una foto: c'e' almeno un po'. Se lo credevo finito, la durata stimata era troppo corta.
        if (cur && eff <= 0.05 && addObs(((e.ts - cur.ts) / DAY) / 0.8, 1)) cur.direct = true;
        st.qty = Math.max(eff, 0.2);
        st.doubt = 0;
        st.basis = 'seen';
        break;
      }
      case 'doubt':
        // segnato a mano "da ricontrollare": il livello stimato resta, cambia solo lo stato
        st.qty = eff;
        st.doubt = 1;
        break;
      default:
        continue; // consume, meal...: nessun effetto sul livello
    }
    st.qty_ts = e.ts;
  }
  st.rate = 1 / st.cycle;
  return st;
}

export function estimate(item, now = Date.now()) {
  const eff = decay(item, now);
  const level = levelOf(eff);
  // una stima "basso/esaurito" e' affidabile se c'e' almeno una durata osservata o se l'ultimo dato e' un livello detto a mano
  const manual = item.cycle_manual != null;
  const trusted = item.cycle_n > 0 || item.basis === 'level' || manual;

  let status = 'ok';
  if (item.doubt) status = 'uncertain';
  else if (level === 'out' || level === 'low') status = trusted ? level : 'uncertain';

  const cycle = item.cycle || 14;
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    fill: Math.round(eff * 100) / 100,
    level,
    status, // ok | low | out | uncertain
    estimated: item.qty - eff > 0.02, // il livello attuale e' dedotto dal tempo, non detto da qualcuno
    days_left: Math.round(eff * cycle * 10) / 10, // giorni stimati alla fine
    cycle_days: Math.round(cycle * 10) / 10,
    cycle_n: item.cycle_n || 0,
    cycle_manual: manual, // true = durata impostata a mano
    last_purchase_ts: item.last_purchase_ts,
    updated_ts: item.qty_ts,
  };
}

export function httpError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

// ---------------------------------------------------------------------------
// Operazioni sul database
// ---------------------------------------------------------------------------

export class Inventory {
  constructor(db) {
    this.db = db;
    // categorie salvate con il nome italiano (versioni precedenti): si passa alle chiavi stabili
    if (getMeta(db, 'categories') !== 'keys-v1') {
      transaction(db, () => {
        const update = db.prepare('UPDATE items SET category = ? WHERE id = ?');
        for (const { id, category } of db.prepare('SELECT id, category FROM items').all()) {
          if (CATEGORIES.includes(category)) continue;
          update.run(LEGACY_CATEGORIES[category] ?? 'other', id);
        }
        setMeta(db, 'categories', 'keys-v1');
      });
    }
    // database creati con il vecchio modello a quantita': si ricalcola tutto dagli eventi (restano tutti)
    if (getMeta(db, 'model') !== 'levels-v1') {
      for (const { id } of db.prepare('SELECT id FROM items').all()) this.recompute(id);
      setMeta(db, 'model', 'levels-v1');
    }
  }

  knownNames() {
    return this.db.prepare('SELECT name FROM items ORDER BY name').all().map((r) => r.name);
  }

  getOrCreateItem(name, category) {
    const n = normName(name);
    if (!n) return null;
    let item = this.db.prepare('SELECT * FROM items WHERE name = ?').get(n);
    if (!item) {
      const cat = CATEGORIES.includes(category) ? category : 'other';
      const info = this.db.prepare('INSERT INTO items(name, category) VALUES(?, ?)').run(n, cat);
      item = this.db.prepare('SELECT * FROM items WHERE id = ?').get(info.lastInsertRowid);
    }
    return item;
  }

  recompute(itemId) {
    const item = this.db.prepare('SELECT category, cycle_manual FROM items WHERE id = ?').get(itemId);
    if (!item) return;
    const events = this.db
      .prepare('SELECT * FROM events WHERE item_id = ? AND reverted = 0 ORDER BY ts, id')
      .all(itemId);
    const s = replay(events, item.category, item.cycle_manual);
    this.db
      .prepare(
        'UPDATE items SET qty = ?, qty_ts = ?, rate = ?, cycle = ?, cycle_n = ?, basis = ?, last_purchase_ts = ?, doubt = ? WHERE id = ?',
      )
      .run(s.qty, s.qty_ts, s.rate, s.cycle, s.cycle_n, s.basis, s.last_purchase_ts, s.doubt, itemId);
  }

  // actions: [{type, name, category?, level?|qty?}]  /  {type:'meal', note}
  //  type: purchase | level (con level:'basso'... oppure qty = livello 0..1) | finished | seen | doubt
  apply(actions, { userId = null, userName = null, source = 'text', summary = '', ts = Date.now() } = {}) {
    const batchId = crypto.randomUUID();
    const lines = [];
    transaction(this.db, () => {
      this.db
        .prepare('INSERT INTO batches(id, ts, user_name, source, summary) VALUES(?, ?, ?, ?, ?)')
        .run(batchId, ts, userName, source, summary);
      const insert = this.db.prepare(
        'INSERT INTO events(ts, user_id, user_name, item_id, type, qty, source, batch_id, note) VALUES(?,?,?,?,?,?,?,?,?)',
      );
      const touched = new Set();
      let offset = 0;
      for (const a of actions) {
        if (a.type === 'meal') {
          insert.run(ts + offset++, userId, userName, null, 'meal', null, source, batchId, a.note || '');
          lines.push({ type: 'meal', note: a.note });
          continue;
        }
        const item = this.getOrCreateItem(a.name, a.category);
        if (!item) continue;
        const qty = a.level != null ? LEVELS[a.level] : a.qty == null ? defaultQty(a.type) : Number(a.qty);
        insert.run(ts + offset++, userId, userName, item.id, a.type, qty, source, batchId, null);
        touched.add(item.id);
        lines.push({ type: a.type, name: item.name, qty });
      }
      for (const id of touched) this.recompute(id);
    });
    return { batchId, lines };
  }

  undoLast() {
    const batch = this.db.prepare('SELECT * FROM batches WHERE reverted = 0 ORDER BY ts DESC, rowid DESC LIMIT 1').get();
    if (!batch) return null;
    const ids = this.db
      .prepare('SELECT DISTINCT item_id FROM events WHERE batch_id = ? AND item_id IS NOT NULL')
      .all(batch.id)
      .map((r) => r.item_id);
    transaction(this.db, () => {
      this.db.prepare('UPDATE batches SET reverted = 1 WHERE id = ?').run(batch.id);
      this.db.prepare('UPDATE events SET reverted = 1 WHERE batch_id = ?').run(batch.id);
      for (const id of ids) this.recompute(id);
    });
    return batch;
  }

  all(now = Date.now()) {
    return this.db
      .prepare('SELECT * FROM items WHERE qty_ts IS NOT NULL')
      .all()
      .map((i) => estimate(i, now));
  }

  // need = esauriti, low = bassi (separati), uncertain = da ricontrollare, ok = alto/medio
  shopping(now = Date.now()) {
    const items = this.all(now);
    const byName = (a, b) => collate(a.name, b.name);
    return {
      need: items.filter((i) => i.status === 'out').sort(byName),
      low: items.filter((i) => i.status === 'low').sort((a, b) => a.days_left - b.days_left || byName(a, b)),
      uncertain: items.filter((i) => i.status === 'uncertain').sort(byName),
      ok: items.filter((i) => i.status === 'ok').sort(byName),
    };
  }

  // articoli stimati presenti di una certa categoria ma non visti in una foto
  presentInCategories(categories, exceptNames, now = Date.now()) {
    const seen = new Set(exceptNames.map(normName));
    return this.all(now)
      .filter((i) => categories.includes(i.category) && i.fill > 0.3 && !seen.has(i.name))
      .map((i) => i.name);
  }

  // Rinomina un articolo. 400 se il nome e' vuoto, 404 se non esiste.
  // Se ne esiste gia' uno con quel nome: 409 (codice "exists"), oppure con merge:true i due vengono uniti.
  renameItem(id, newName, { merge = false } = {}) {
    const name = normName(newName);
    if (!name) throw httpError(400, t('errors.nameEmpty'));
    if (!this.db.prepare('SELECT id FROM items WHERE id = ?').get(id)) throw httpError(404, t('errors.itemNotFound'));
    const clash = this.db.prepare('SELECT id FROM items WHERE name = ? AND id != ?').get(name, id);
    if (clash) {
      if (!merge) throw httpError(409, t('errors.nameExists'), 'exists');
      this.mergeItems(id, clash.id);
      return name;
    }
    this.db.prepare('UPDATE items SET name = ? WHERE id = ?').run(name, id);
    return name;
  }

  // Imposta a mano la durata (in giorni) di un prodotto; days = null ripristina la durata appresa.
  setCycle(id, days) {
    if (!this.db.prepare('SELECT id FROM items WHERE id = ?').get(id)) throw httpError(404, t('errors.itemNotFound'));
    let value = null;
    if (days !== null) {
      value = Number(days);
      if (!Number.isFinite(value) || value < 0.5 || value > 365) {
        throw httpError(400, t('errors.cycleRange'));
      }
      value = Math.round(value * 10) / 10;
    }
    transaction(this.db, () => {
      this.db.prepare('UPDATE items SET cycle_manual = ? WHERE id = ?').run(value, id);
      this.recompute(id);
    });
    return value;
  }

  // Unisce due prodotti: lo storico di `fromId` passa a `intoId` (la durata si riapprende sui dati uniti).
  mergeItems(fromId, intoId) {
    transaction(this.db, () => {
      this.db.prepare('UPDATE events SET item_id = ? WHERE item_id = ?').run(intoId, fromId);
      this.db.prepare('DELETE FROM items WHERE id = ?').run(fromId);
      this.recompute(intoId);
    });
  }

  // Cancella l'articolo e il suo storico (non annullabile con /annulla).
  deleteItem(id) {
    if (!this.db.prepare('SELECT id FROM items WHERE id = ?').get(id)) throw httpError(404, t('errors.itemNotFound'));
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM events WHERE item_id = ?').run(id);
      this.db.prepare('DELETE FROM items WHERE id = ?').run(id);
    });
  }

  findByName(name) {
    return this.db.prepare('SELECT * FROM items WHERE name = ?').get(normName(name)) || null;
  }

  getItem(id) {
    return this.db.prepare('SELECT * FROM items WHERE id = ?').get(id) || null;
  }

  history(limit = 100) {
    return this.db
      .prepare(
        `SELECT e.id, e.ts, e.user_name, e.type, e.qty, e.source, e.note, e.reverted, i.name AS item
         FROM events e LEFT JOIN items i ON i.id = e.item_id
         ORDER BY e.ts DESC, e.id DESC LIMIT ?`,
      )
      .all(limit);
  }

  meals(limit = 20) {
    return this.db
      .prepare(
        `SELECT ts, user_name, note FROM events WHERE type = 'meal' AND reverted = 0 ORDER BY ts DESC LIMIT ?`,
      )
      .all(limit);
  }
}

function defaultQty(type) {
  return type === 'purchase' ? 1 : 0;
}
