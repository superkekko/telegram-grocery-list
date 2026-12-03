import { DatabaseSync } from 'node:sqlite'; // integrato in Node 22: niente moduli nativi da compilare
import fs from 'node:fs';
import path from 'node:path';

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL DEFAULT 'altro',
      qty REAL NOT NULL DEFAULT 0,        -- livello di riempimento 0..1 alla data qty_ts (0 esaurito ... 1 alto)
      qty_ts INTEGER,                      -- ms
      rate REAL,                           -- livello perso al giorno (1 / cycle)
      cycle REAL,                          -- durata tipica in giorni, appresa dagli acquisti e dai livelli indicati
      cycle_n INTEGER NOT NULL DEFAULT 0,  -- quante osservazioni hanno contribuito alla durata
      basis TEXT,                          -- ultimo dato: purchase | level | seen
      last_purchase_ts INTEGER,
      doubt INTEGER NOT NULL DEFAULT 0     -- 1 = da ricontrollare (segnato a mano), si azzera quando l'articolo viene visto/comprato/impostato
    );
    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      ts INTEGER NOT NULL,
      user_name TEXT,
      source TEXT NOT NULL,                -- receipt | pantry | text
      summary TEXT,
      reverted INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      ts INTEGER NOT NULL,
      user_id TEXT,
      user_name TEXT,
      item_id INTEGER REFERENCES items(id),
      type TEXT NOT NULL,                  -- purchase | level | finished | seen | doubt | meal  (set, consume: vecchio modello a quantita')
      qty REAL,
      source TEXT,
      batch_id TEXT REFERENCES batches(id),
      note TEXT,
      reverted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_events_item ON events(item_id, ts);
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);
  // database creati con versioni precedenti: aggiunge la colonna mancante
  const cols = db.prepare('PRAGMA table_info(items)').all().map((c) => c.name);
  if (!cols.includes('doubt')) db.exec('ALTER TABLE items ADD COLUMN doubt INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('cycle')) db.exec('ALTER TABLE items ADD COLUMN cycle REAL');
  if (!cols.includes('cycle_n')) db.exec('ALTER TABLE items ADD COLUMN cycle_n INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('basis')) db.exec('ALTER TABLE items ADD COLUMN basis TEXT');
  if (!cols.includes('cycle_manual')) db.exec('ALTER TABLE items ADD COLUMN cycle_manual REAL'); // durata impostata a mano (giorni), NULL = appresa
  return db;
}

export function getMeta(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}

export function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    String(value),
  );
}

// Esegue fn dentro una transazione (BEGIN/COMMIT, ROLLBACK in caso di errore)
export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
