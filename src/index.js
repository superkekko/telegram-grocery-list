import { config } from './config.js';
import { openDb } from './db.js';
import { Inventory } from './inventory.js';
import { createServer } from './server.js';
import { createBot } from './bot.js';
import { poll, setMenuWebApp } from './telegram.js';

const db = openDb(config.dbPath);
const inv = new Inventory(db);

createServer(inv).listen(config.port, () => console.log(`Dashboard su http://localhost:${config.port}`));

if (config.telegramToken) {
  const bot = createBot(inv);
  bot.startReminders();
  if (config.webappUrl) {
    if (!config.webappUrl.startsWith('https://')) console.warn('WEBAPP_URL deve essere HTTPS, altrimenti Telegram la rifiuta.');
    else setMenuWebApp(config.webappUrl).catch((e) => console.error('Menu dashboard non impostato:', e.message));
  } else console.warn('WEBAPP_URL vuoto: la dashboard non e\' apribile da Telegram.');
  if (!config.allowedUserIds.length) console.warn('ALLOWED_USER_IDS vuoto: scrivi /id al bot per scoprire il tuo ID.');
  console.log('Bot Telegram avviato');
  poll(bot.onUpdate);
} else {
  console.warn('TELEGRAM_BOT_TOKEN mancante: parte solo la dashboard.');
}
