import { config } from './config.js';
import { openDb } from './db.js';
import { Inventory } from './inventory.js';
import { createServer } from './server.js';
import { createBot } from './bot.js';
import { poll, setMenuWebApp } from './telegram.js';

const db = openDb(config.dbPath);
const inv = new Inventory(db);

createServer(inv).listen(config.port, () => console.log(`Dashboard on http://localhost:${config.port}`));

if (config.telegramToken) {
  const bot = createBot(inv);
  bot.startReminders();
  if (config.webappUrl) {
    if (!config.webappUrl.startsWith('https://')) console.warn('WEBAPP_URL must be HTTPS, otherwise Telegram rejects it.');
    else setMenuWebApp(config.webappUrl).catch((e) => console.error('Dashboard menu button not set:', e.message));
  } else console.warn('WEBAPP_URL is empty: the dashboard cannot be opened from Telegram.');
  if (!config.allowedUserIds.length) console.warn('ALLOWED_USER_IDS is empty: send /id to the bot to find out your ID.');
  console.log('Telegram bot started');
  poll(bot.onUpdate);
} else {
  console.warn('TELEGRAM_BOT_TOKEN is missing: only the dashboard starts.');
}
