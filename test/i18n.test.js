import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { t, messages, LANGS, resolveLang, clientMessages, formatDate, collate, categoryLabel } = await import('../src/i18n.js');
const { config } = await import('../src/config.js');
const { CATEGORIES, LEVEL_NAMES } = await import('../src/inventory.js');

const isPlural = (v) => v && typeof v === 'object' && !Array.isArray(v) && 'other' in v;
const flatten = (o, prefix = '') =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === 'object' && !Array.isArray(v) && !isPlural(v) ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]],
  );
const text = (v) => (isPlural(v) ? Object.values(v).join(' ') : Array.isArray(v) ? v.join('\n') : String(v));
const placeholders = (v) => [...new Set([...text(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
const withLang = async (lang, fn) => {
  const before = config.language;
  config.language = lang;
  try { return await fn(); } finally { config.language = before; }
};

test('tutte le lingue hanno le stesse chiavi', () => {
  const ref = new Map(flatten(messages('en')));
  for (const lang of LANGS) {
    const own = new Map(flatten(messages(lang)));
    assert.deepEqual([...own.keys()].sort(), [...ref.keys()].sort(), `chiavi diverse in ${lang}.json`);
  }
});

test('tutte le lingue usano gli stessi segnaposto {nome}', () => {
  const ref = new Map(flatten(messages('en')));
  for (const lang of LANGS) {
    for (const [key, value] of flatten(messages(lang))) {
      assert.deepEqual(placeholders(value), placeholders(ref.get(key)), `${lang}: segnaposto diversi in "${key}"`);
    }
  }
});

test('ogni lingua copre livelli, parole dei livelli, categorie e metadati', () => {
  for (const lang of LANGS) {
    const m = messages(lang);
    for (const level of LEVEL_NAMES) {
      assert.ok(m.levels[level], `${lang}: manca levels.${level}`);
      assert.ok(m.levelWords[level]?.length, `${lang}: manca levelWords.${level}`);
    }
    for (const c of CATEGORIES) assert.ok(m.categories[c], `${lang}: manca categories.${c}`);
    assert.ok(m.meta.dateLocale && m.meta.htmlLang && m.meta.name);
    assert.doesNotThrow(() => new Intl.PluralRules(m.meta.dateLocale));
  }
});

test('le chiavi usate nel codice e nella dashboard esistono in ogni lingua', () => {
  const sources = [
    ...['bot', 'server', 'telegram', 'gemini', 'gemini-errors', 'inventory'].map((f) => fs.readFileSync(`src/${f}.js`, 'utf8')),
    fs.readFileSync('public/index.html', 'utf8'),
  ].join('\n');
  const keys = new Set([
    ...[...sources.matchAll(/\bT?t\('([\w]+(?:\.[\w]+)+)'/g)].map((m) => m[1]),
    ...[...sources.matchAll(/data-i18n[\w-]*="([\w.]+)"/g)].map((m) => m[1]),
  ]);
  assert.ok(keys.size > 40, 'pochi riferimenti trovati: la ricerca e\' rotta?');
  for (const lang of LANGS) {
    const flat = new Map(flatten(messages(lang)));
    const groups = new Set([...flat.keys()].map((k) => k.split('.').slice(0, -1).join('.')));
    for (const k of keys) assert.ok(flat.has(k) || groups.has(k), `${lang}: chiave usata ma assente: ${k}`);
  }
});

test('t(): segnaposto, array, plurali, ripiego sull\'inglese e sulla chiave', () => {
  assert.equal(t('errors.nameEmpty', {}, 'it'), "Il nome non puo' essere vuoto");
  assert.equal(t('bot.yourId', { id: 7 }, 'en'), 'Your Telegram ID is <code>7</code>');
  assert.equal(t('units.seconds', { count: 1 }, 'it'), '1 secondo');
  assert.equal(t('units.seconds', { count: 13 }, 'it'), '13 secondi');
  assert.equal(t('units.seconds', { count: 1 }, 'en'), '1 second');
  assert.equal(t('units.seconds', { count: 2 }, 'en'), '2 seconds');
  assert.equal(t('bot.help', {}, 'en').split('\n')[0], '<b>Home inventory</b>');
  assert.equal(t('non.esiste', {}, 'it'), 'non.esiste');
  assert.equal(t('bot.yourId', {}, 'it'), 'Il tuo ID Telegram e\' <code>{id}</code>'); // segnaposto senza valore: resta com'e'
  assert.equal(t('bot.shopping.out', {}, 'xx'), t('bot.shopping.out', {}, 'it')); // lingua sconosciuta: default
});

test('resolveLang e lingua corrente', async () => {
  assert.equal(resolveLang('EN'), 'en');
  assert.equal(resolveLang('en_US:en'), 'en');
  assert.equal(resolveLang('fr'), 'it');
  assert.equal(resolveLang(''), 'it');
  await withLang('en', () => assert.equal(t('levels.out'), 'Out'));
  assert.equal(t('levels.out'), 'Esaurito');
});

test('date, ordinamento e categorie seguono la lingua', async () => {
  const ts = Date.UTC(2026, 11, 5, 12);
  assert.equal(formatDate(ts, 'it'), '05/12');
  assert.equal(formatDate(ts, 'en'), '05/12');
  assert.equal(collate('a', 'b', 'en') < 0, true);
  assert.equal(categoryLabel('produce', 'it'), 'frutta e verdura');
  assert.equal(categoryLabel('produce', 'en'), 'fruit and vegetables');
  assert.equal(categoryLabel('sconosciuta', 'en'), 'sconosciuta');
});

test('la dashboard riceve i testi senza prompt e messaggi del bot', () => {
  const c = clientMessages('en');
  assert.equal(c.lang, 'en');
  assert.ok(c.ui && c.levels && c.categories && c.meta);
  assert.equal(c.prompts, undefined);
  assert.equal(c.bot, undefined);
  assert.equal(c.gemini, undefined);
});
