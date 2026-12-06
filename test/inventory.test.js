import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { Inventory, levelOf } from '../src/inventory.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 1, 18, 0, 0);

const fresh = () => new Inventory(openDb(':memory:'));
const find = (inv, name, now) => inv.all(now).find((i) => i.name === name);
const buy = (inv, name, ts, category = 'fridge') => inv.apply([{ type: 'purchase', name, category }], { source: 'receipt', ts });

test('soglie dei livelli', () => {
  assert.equal(levelOf(1), 'high');
  assert.equal(levelOf(0.5), 'medium');
  assert.equal(levelOf(0.2), 'low');
  assert.equal(levelOf(0), 'out');
});

test('un acquisto: alto subito; senza ritmo appreso un basso/esaurito stimato e\' solo "incerto"', () => {
  const inv = fresh();
  buy(inv, 'pasta', T0, 'pantry');
  assert.equal(find(inv, 'pasta', T0).level, 'high');
  assert.equal(find(inv, 'pasta', T0).status, 'ok');
  const later = find(inv, 'pasta', T0 + 60 * DAY);
  assert.equal(later.status, 'uncertain'); // il ritmo non e' mai stato osservato: non lo do per finito
  assert.equal(later.cycle_n, 0);
});

test('due acquisti insegnano il ritmo: il livello scende col tempo fino a esaurito', () => {
  const inv = fresh();
  buy(inv, 'latte', T0);
  buy(inv, 'latte', T0 + 6 * DAY);
  const at = (d) => find(inv, 'latte', T0 + 6 * DAY + d * DAY);
  assert.ok(Math.abs(at(0).cycle_days - 6) < 0.5);
  assert.equal(at(0).level, 'high');
  assert.equal(at(3).level, 'medium');
  assert.equal(at(5).status, 'low');
  assert.equal(at(5).estimated, true);
  assert.equal(at(8).status, 'out');
});

test('acquisti a meno di 12 ore sono un doppione (stesso scontrino)', () => {
  const inv = fresh();
  buy(inv, 'latte', T0);
  buy(inv, 'latte', T0 + 3_600_000);
  assert.equal(find(inv, 'latte', T0 + DAY).cycle_n, 0);
});

test('"finito" azzera subito e insegna la durata', () => {
  const inv = fresh();
  buy(inv, 'uova', T0);
  inv.apply([{ type: 'finished', name: 'uova' }], { ts: T0 + 8 * DAY });
  const u = find(inv, 'uova', T0 + 8 * DAY);
  assert.equal(u.status, 'out');
  assert.equal(u.estimated, false);
  assert.ok(Math.abs(u.cycle_days - 8) < 1);
  assert.equal(inv.shopping(T0 + 8 * DAY).need[0].name, 'uova');
});

test('un livello segnalato vale come osservazione e rimette il prodotto a quel livello', () => {
  const inv = fresh();
  buy(inv, 'riso', T0, 'pantry');
  inv.apply([{ type: 'level', name: 'riso', level: 'low' }], { ts: T0 + 16 * DAY });
  const r = find(inv, 'riso', T0 + 16 * DAY);
  assert.equal(r.level, 'low');
  assert.equal(r.estimated, false);
  assert.ok(r.cycle_days > 16 && r.cycle_days < 25); // 16 giorni per scendere all'80% -> ~20
  assert.equal(r.status, 'low'); // ora il ritmo e' noto: e' affidabile
});

test('"visto" non abbassa il livello', () => {
  const inv = fresh();
  buy(inv, 'pane', T0);
  inv.apply([{ type: 'seen', name: 'pane' }], { ts: T0 + DAY });
  assert.equal(find(inv, 'pane', T0 + DAY).level, 'high');
});

test('consumo e pasti non cambiano i livelli', () => {
  const inv = fresh();
  buy(inv, 'mele', T0);
  inv.apply([{ type: 'consume', name: 'mele', qty: 4 }, { type: 'meal', note: 'risotto' }], { ts: T0 + DAY });
  assert.equal(find(inv, 'mele', T0 + DAY).level, 'high');
  assert.equal(inv.meals()[0].note, 'risotto');
});

test('annulla riporta lo stato precedente', () => {
  const inv = fresh();
  buy(inv, 'riso', T0);
  inv.apply([{ type: 'finished', name: 'riso' }], { ts: T0 + DAY });
  assert.equal(find(inv, 'riso', T0 + DAY).status, 'out');
  assert.ok(inv.undoLast());
  assert.equal(find(inv, 'riso', T0 + DAY).status, 'ok');
  inv.undoLast();
  assert.equal(find(inv, 'riso', T0 + DAY), undefined);
  assert.equal(inv.undoLast(), null);
});

test('lista spesa: esauriti e bassi separati, dubbi a parte', () => {
  const inv = fresh();
  buy(inv, 'latte', T0 - 6 * DAY);
  buy(inv, 'latte', T0); // ritmo 6 giorni
  buy(inv, 'olio', T0, 'pantry'); // ritmo ignoto
  inv.apply([{ type: 'finished', name: 'pane', category: 'bread' }], { ts: T0 });
  const s = inv.shopping(T0 + 5 * DAY);
  assert.deepEqual(s.low.map((i) => i.name), ['latte']);
  assert.deepEqual(s.need.map((i) => i.name), ['pane']);
  assert.deepEqual(s.ok.map((i) => i.name), ['olio']);
  const s2 = inv.shopping(T0 + 60 * DAY);
  assert.deepEqual(s2.uncertain.map((i) => i.name).sort(), ['olio']);
  assert.ok(s2.need.some((i) => i.name === 'latte'));
});

test('"da ricontrollare": resta tra i dubbi finche non lo confermi', () => {
  const inv = fresh();
  buy(inv, 'riso', T0);
  inv.apply([{ type: 'doubt', name: 'riso' }], { ts: T0 + DAY });
  assert.equal(find(inv, 'riso', T0 + DAY).status, 'uncertain');
  inv.apply([{ type: 'seen', name: 'riso' }], { ts: T0 + 2 * DAY });
  assert.equal(find(inv, 'riso', T0 + 2 * DAY).status, 'ok');
  inv.apply([{ type: 'doubt', name: 'riso' }], { ts: T0 + 3 * DAY });
  inv.apply([{ type: 'level', name: 'riso', level: 'medium' }], { ts: T0 + 4 * DAY });
  assert.equal(find(inv, 'riso', T0 + 4 * DAY).status, 'ok');
});

test('annullare un dubbio lo toglie', () => {
  const inv = fresh();
  buy(inv, 'olio', T0);
  inv.apply([{ type: 'doubt', name: 'olio' }], { ts: T0 + DAY });
  inv.undoLast();
  assert.equal(find(inv, 'olio', T0 + DAY).status, 'ok');
});

test('i vecchi eventi "set" con quantita sono convertiti in livelli', () => {
  const inv = fresh();
  inv.apply([{ type: 'set', name: 'tonno', qty: 0 }], { ts: T0 });
  assert.equal(find(inv, 'tonno', T0).status, 'out');
  inv.apply([{ type: 'set', name: 'tonno', qty: 3 }], { ts: T0 + DAY });
  assert.equal(find(inv, 'tonno', T0 + DAY).level, 'high');
});

test('rinomina: normalizza, rifiuta vuoti, duplicato 409 con codice, mantiene lo storico', () => {
  const inv = fresh();
  buy(inv, 'latte', T0);
  buy(inv, 'pane', T0, 'bread');
  const id = find(inv, 'latte', T0).id;
  assert.equal(inv.renameItem(id, '  Latte   Intero '), 'latte intero');
  assert.throws(() => inv.renameItem(id, '   '), { status: 400 });
  assert.throws(() => inv.renameItem(id, 'PANE'), { status: 409, code: 'exists' });
  assert.throws(() => inv.renameItem(9999, 'x'), { status: 404 });
  assert.ok(inv.history().some((e) => e.item === 'latte intero'));
});

test('rinomina con unione: riunisce storico e ritmo dei due prodotti', () => {
  const inv = fresh();
  buy(inv, 'pasta penne', T0 - 10 * DAY, 'pantry');
  buy(inv, 'pasta fusilli', T0, 'pantry');
  const from = find(inv, 'pasta penne', T0).id;
  inv.renameItem(from, 'pasta');
  const into = find(inv, 'pasta fusilli', T0).id;
  inv.renameItem(into, 'pasta', { merge: true });
  const all = inv.all(T0);
  assert.deepEqual(all.map((i) => i.name), ['pasta']);
  assert.equal(all[0].cycle_n, 1); // un intervallo osservato tra i due acquisti (10 giorni, mediato col valore tipico)
  assert.ok(all[0].cycle_days > 10 && all[0].cycle_days < 14);
});

test('cancellazione: elimina prodotto e storico, annulla poi non si rompe', () => {
  const inv = fresh();
  buy(inv, 'tonno', T0);
  const id = inv.all(T0)[0].id;
  inv.deleteItem(id);
  assert.equal(inv.all(T0).length, 0);
  assert.equal(inv.history().filter((e) => e.item === 'tonno').length, 0);
  assert.throws(() => inv.deleteItem(id), { status: 404 });
  assert.doesNotThrow(() => inv.undoLast());
});

test('un database con il vecchio modello viene ricalcolato all\'avvio senza perdere eventi', () => {
  const db = openDb(':memory:');
  const a = new Inventory(db);
  buy(a, 'latte', T0);
  db.prepare("DELETE FROM meta WHERE key='model'").run();
  db.prepare('UPDATE items SET qty = 7, cycle = NULL').run(); // simula valori del vecchio modello
  const b = new Inventory(db);
  assert.equal(find(b, 'latte', T0).level, 'high');
  assert.ok(find(b, 'latte', T0).fill <= 1);
});

test('durata impostata a mano: vince su quella appresa, "auto" la ripristina', () => {
  const inv = fresh();
  buy(inv, 'latte', T0);
  buy(inv, 'latte', T0 + 6 * DAY);
  const id = inv.findByName('latte').id;
  const at = (d) => find(inv, 'latte', T0 + 6 * DAY + d * DAY);
  assert.equal(at(0).cycle_manual, false);

  assert.equal(inv.setCycle(id, 20), 20);
  assert.equal(at(0).cycle_days, 20);
  assert.equal(at(0).cycle_manual, true);
  assert.equal(at(10).level, 'medium'); // con 20 giorni, dopo 10 siamo a meta'

  // un nuovo acquisto non sovrascrive il valore manuale
  buy(inv, 'latte', T0 + 12 * DAY);
  assert.equal(find(inv, 'latte', T0 + 12 * DAY).cycle_days, 20);

  // ripristino: torna la durata appresa dagli acquisti (~6 giorni)
  assert.equal(inv.setCycle(id, null), null);
  const back = find(inv, 'latte', T0 + 12 * DAY);
  assert.equal(back.cycle_manual, false);
  assert.ok(Math.abs(back.cycle_days - 6) < 0.5);
});

test('durata a mano: un prodotto mai osservato diventa affidabile, valori non validi rifiutati', () => {
  const inv = fresh();
  buy(inv, 'pasta', T0, 'pantry');
  const id = inv.findByName('pasta').id;
  inv.setCycle(id, 10);
  assert.equal(find(inv, 'pasta', T0 + 40 * DAY).status, 'out'); // non piu' "incerto"
  for (const bad of [0, 0.1, 400, -3, 'abc', NaN]) assert.throws(() => inv.setCycle(id, bad), { status: 400 }, String(bad));
  assert.throws(() => inv.setCycle(99999, 5), { status: 404 });
});

test('le categorie salvate con il nome italiano passano alle chiavi attuali', () => {
  const db = openDb(':memory:');
  const a = new Inventory(db);
  buy(a, 'latte', T0, 'fridge');
  buy(a, 'mele', T0, 'produce');
  buy(a, 'boh', T0, 'other');
  db.prepare("UPDATE items SET category = 'frigo' WHERE name = 'latte'").run();
  db.prepare("UPDATE items SET category = 'frutta e verdura' WHERE name = 'mele'").run();
  db.prepare("UPDATE items SET category = 'sconosciuta' WHERE name = 'boh'").run();
  db.prepare("DELETE FROM meta WHERE key = 'categories'").run();
  const b = new Inventory(db);
  assert.equal(find(b, 'latte', T0).category, 'fridge');
  assert.equal(find(b, 'mele', T0).category, 'produce');
  assert.equal(find(b, 'boh', T0).category, 'other');
  // gia' migrato: una seconda apertura non tocca nulla
  db.prepare("UPDATE items SET category = 'frigo' WHERE name = 'latte'").run();
  new Inventory(db);
  assert.equal(db.prepare("SELECT category FROM items WHERE name = 'latte'").get().category, 'frigo');
});
