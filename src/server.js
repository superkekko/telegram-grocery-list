import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { verifyInitData } from './auth.js';
import { parseManualList } from './manual.js';
import { LEVEL_NAMES } from './inventory.js';
import { t, clientMessages, levelLabel } from './i18n.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function createServer(inv) {
  const app = express();
  app.use(express.json());

  // La pagina HTML e' statica e non contiene dati: i dati stanno dietro /api, che richiede
  // l'initData firmato da Telegram di un utente nella whitelist (login automatico dalla Mini App).
  // Facoltativo: se DASHBOARD_PASSWORD e' impostata, vale anche il Basic auth (utile per debug da browser).
  // Testi della dashboard nella lingua configurata (BOT_LANGUAGE). Non sono dati: restano fuori da /api.
  app.get('/locale.json', (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json(clientMessages());
  });

  app.use('/api', (req, res, next) => {
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme === 'tma') {
      const user = verifyInitData(token, config.telegramToken);
      if (user && config.allowedUserIds.includes(String(user.id))) {
        req.user = { id: String(user.id), name: user.first_name || user.username || String(user.id) };
        return next();
      }
      return res.status(403).json({ error: t('errors.unauthorized') });
    }
    if (scheme === 'Basic' && token && config.dashboardPassword) {
      const [u, ...rest] = Buffer.from(token, 'base64').toString().split(':');
      if (safeEqual(u, config.dashboardUser) && safeEqual(rest.join(':'), config.dashboardPassword)) {
        req.user = { id: 'basic', name: 'dashboard' };
        return next();
      }
    }
    res.status(401).json({ error: t('errors.openFromBot') });
  });

  app.get('/api/summary', (_req, res) => {
    const s = inv.shopping();
    res.json({
      now: Date.now(),
      counts: { need: s.need.length, low: s.low.length, uncertain: s.uncertain.length, ok: s.ok.length },
      ...s,
      meals: inv.meals(10),
    });
  });

  // Cosa significa "aggiungere" in ciascuna scheda della dashboard
  const ADD_TARGETS = {
    ok: (i) => [{ type: 'level', name: i.name, level: i.level ?? 'high' }], // e' in casa (alto, o il livello scritto)
    need: (i) => [{ type: 'finished', name: i.name }], // esaurito: da comprare
    low: (i) => [{ type: 'level', name: i.name, level: 'low' }], // basso: sta per finire
    unc: (i) => [{ type: 'doubt', name: i.name }], // da ricontrollare
  };

  app.post('/api/items', (req, res) => {
    const target = req.body?.target ?? 'ok';
    if (!ADD_TARGETS[target]) return res.status(400).json({ error: t('errors.invalidTab') });
    const list = parseManualList(String(req.body?.text || '').slice(0, 800));
    if (!list.length) return res.status(400).json({ error: t('errors.noProducts') });
    inv.apply(list.flatMap(ADD_TARGETS[target]), {
      userId: req.user.id,
      userName: req.user.name,
      source: 'manual',
      summary: t('history.manualAdd', { target, names: list.map((i) => i.name).join(', ') }),
    });
    res.json({ ok: true, added: list });
  });

  // Modifica livello e/o nome di un prodotto
  app.patch('/api/items/:id', (req, res) => {
    const id = Number(req.params.id);
    const item = inv.getItem(id);
    if (!item) return res.status(404).json({ error: t('errors.itemNotFound') });
    const { name, level, merge, cycle_days: cycleDays } = req.body || {};
    if (name === undefined && level === undefined && cycleDays === undefined) {
      return res.status(400).json({ error: t('errors.nothingToChange') });
    }
    if (level !== undefined && !LEVEL_NAMES.includes(level)) return res.status(400).json({ error: t('errors.invalidLevel') });
    // cycle_days: numero di giorni, oppure null per tornare alla durata appresa
    if (cycleDays !== undefined) inv.setCycle(id, cycleDays);
    if (name !== undefined) inv.renameItem(id, name, { merge: merge === true }); // 400/409, oppure unisce i due prodotti
    if (level !== undefined) {
      const target = inv.getItem(id) ?? inv.findByName(name); // dopo un'unione l'id originale non esiste piu'
      const type = level === 'esaurito' ? 'finished' : 'level';
      inv.apply([{ type, name: target.name, level }], {
        userId: req.user.id,
        userName: req.user.name,
        source: 'dashboard',
        summary: t('history.levelSet', { name: target.name, level: levelLabel(level) }),
      });
    }
    res.json({ ok: true });
  });

  app.delete('/api/items/:id', (req, res) => {
    inv.deleteItem(Number(req.params.id));
    res.json({ ok: true });
  });

  app.post('/api/undo', (_req, res) => {
    const b = inv.undoLast();
    res.json({ ok: !!b, summary: b?.summary || null });
  });

  // errori "attesi" (nome duplicato, prodotto inesistente...) con il loro codice HTTP
  app.use('/api', (err, _req, res, _next) => {
    if (err.status) return res.status(err.status).json({ error: err.message, code: err.code });
    console.error(err);
    res.status(500).json({ error: t('errors.internal') });
  });

  app.use(express.static(path.join(here, '..', 'public')));
  return app;
}
