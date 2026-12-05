# Home inventory

🇬🇧 English · 🇮🇹 [Italiano](README.it.md)

A Telegram bot that keeps an **estimated** inventory of your home without anyone having to tick off lists.
Two people use it, with a dashboard that opens inside Telegram (Mini App) and needs no login.

## How it works

| What you do | What happens |
|---|---|
| Send a **photo or PDF of a receipt** (online grocery order confirmations work too) | The AI reads the lines and adds the purchases |
| Send a **photo of the fridge/pantry** | The AI recognises what is there and updates the stock; it also tells you what it thought was there but can't see |
| Write `/add milk, pasta low, bread` (or use the "Add" field in the dashboard) | Marks those products as in stock (high, or the level you write), without using the AI |
| Write in the evening **"dinner zucchini risotto, we're out of cookies, the milk is low"** | Records the meal, marks the cookies as out and the milk as low |

The bot never asks you to run a check: it estimates on its own.

- **No quantities**: every product has a level, **high / medium / low / out**. Fruit by weight, pasta by the pack,
  milk by the litre: it doesn't matter, and receipts don't need to tell the kilos.
- **Generic names**: the AI always uses the product family ("pasta", "apples", "milk"), never penne, golden or sizes.
- **Consumption rhythm from purchase frequency**: every purchase brings the product back to *high*, then the level
  slowly drops. The duration is learned from the days between two purchases, from when you report "out" or "low",
  and from when a product I thought was finished is still around. Recent observations weigh more.
  Until there is any observation, a typical duration per category is used.
- **States**: `high/medium` (in stock), `low`, `out`, `to check` (the level is only my estimate and the rhythm isn't
  known yet: I don't call it finished without evidence). Estimated levels are marked *(estimated)*.
- **Event history**: every change is an event. `/undo` reverts the last entry without messing up the data.
- You see what is missing with `/missing`, in the dashboard, or it arrives by itself on the configured days.

Estimates are "close enough", not exact: the error accumulates on snacks, fruit and things the kids take.
The evening message is there to correct the drift.

## Language

The bot, the dashboard and the AI prompts speak the language set by `BOT_LANGUAGE` in `.env`: `it` (default) or `en`.
It also decides the language the AI uses for product names and replies. Product names already saved stay as they are
(they are your data): if you switch language on a running installation, rename them from the dashboard.
Bot commands work in both languages (`/add` and `/aggiungi`, `/missing` and `/manca`, and so on).
To add a language see [CONTRIBUTING.md](CONTRIBUTING.md).

## Bot commands

`/add` (`/aggiungi`) · `/dashboard` · `/missing` (`/manca`) · `/inventory` (`/inventario`) · `/meals` (`/pasti`) · `/undo` (`/annulla`) · `/id` · `/help`

**Manual additions**: `/add milk, pasta low, eggs out` marks the products as in stock: without a level it means
*high*, otherwise write `high`, `medium`, `low` (or `little`), `out`/`finished`/`empty`. Any numbers ("2 yogurts")
are ignored. It doesn't count as a purchase, so it doesn't alter the learned consumption rhythm. In the free-form
evening message, phrases like "there's flour in the pantry" are recognised as in stock, "the milk is low" as level low,
while "I bought..." remains a purchase. The level words come from the language file, so they follow `BOT_LANGUAGE`;
the English names (`high`, `medium`, `low`, `out`) always work.

**PDFs and files**: PDFs are read as receipts; images sent as "files" follow the same flow as photos. 10 MB limit.

If you send a photo without a caption, the bot asks whether it is a receipt or the fridge/pantry. With a caption
(`receipt`, `groceries`, `fridge`, `pantry`, `freezer` in English; `scontrino`, `spesa`, `frigo`, `dispensa` in Italian)
it processes it right away.

## Installation

1. Create the bot with [@BotFather](https://t.me/BotFather) and copy the token.
2. Create an API key on [Google AI Studio](https://aistudio.google.com/apikey).
3. Configure:
   ```bash
   cp .env.example .env
   # fill in TELEGRAM_BOT_TOKEN, GEMINI_API_KEY and WEBAPP_URL, and choose BOT_LANGUAGE
   ```
4. Start (leave `ALLOWED_USER_IDS` empty the first time):
   ```bash
   docker compose up -d
   ```
   There is no build: the container uses the `node:22-slim` image with the `host` network (it uses the network and DNS
   of the machine, the dashboard is on port **3010**), mounts this folder and installs the npm packages by itself on
   first start (they stay in `./node_modules`). The first start takes a few more seconds; follow it with
   `docker compose logs -f`. The database is the one built into Node (`node:sqlite`), so no compilers and no `apt-get`.
   Set `TZ` in `.env` if you are not in Europe/Rome: the shopping reminder uses the container's local time.
5. Send `/id` to the bot from the two phones, put the two numbers in `ALLOWED_USER_IDS` (comma separated)
   and restart: `docker compose up -d`.

## Dashboard (Telegram Mini App)

The dashboard has four tabs, with the number of products next to the name:
**To buy** (out), **Running low**, **To check** and **In stock** (high and medium).
Out and low are always kept apart, also in the `/missing` message and in the reminder. In every tab each product has:

- **Level selector** with four choices (Out, Low, Medium, High): one tap and the product moves to the right tab.
  Setting the level of a *To check* product confirms it.
- **Pencil** to rename it (Enter to save, Esc to cancel). If the name already exists it asks whether to merge the two
  products: useful to bring old specific names ("penne pasta", "fusilli pasta") together into a generic one ("pasta").
- **Trash can** to delete it, with confirmation. Its history is lost too and it can't be undone.
- **Duration** (the "⏱ ~6 days" pill under the name): how long the product lasts, estimated from purchases. Tap it to
  type it by hand (0.5 to 365 days): the manual value wins over the calculated one and purchases don't overwrite it.
  The **Auto** button goes back to the calculated duration, which keeps being learned in the meantime.

The field at the top (**+**) adds products to the open tab: in *To buy* it marks them out, in *Running low* low,
in *To check* as to verify, in *In stock* as present (high, or the level you write: `milk low`).
You can write several products separated by commas.
Under the tabs, the closed *Latest meals* block shows what you ate recently. The movement log was removed from the page.

The dashboard opens from the bot: the **Dashboard** button next to the typing bar, or `/dashboard`.
Login is automatic: Telegram signs the user's data and the server verifies it with the bot token,
so only whoever has an ID in `ALLOWED_USER_IDS` gets in. There are no passwords to remember.

**You need an HTTPS address reachable from the phones**, because Telegram refuses HTTP and opens the page
from its own servers/apps. With a Cloudflare Tunnel:

1. In the tunnel add a public hostname (e.g. `inventory.yourdomain.com`) pointing to `http://HOST-IP:3010`
   (`http://localhost:3010` if the tunnel also uses the host network).
2. Put that address in `WEBAPP_URL` in `.env` and restart.

Even if the address is public, the page contains no data and the APIs only answer authorised users
(without a valid signature: error 401/403). The dashboard texts are served at `/locale.json`, which is public by design.

For debugging from a browser you can set `DASHBOARD_PASSWORD`: the APIs also accept Basic auth.
Leave it empty to disable it.

Local development without Docker (Node 22 or later): `npm install && node --env-file=.env --disable-warning=ExperimentalWarning src/index.js`.

## Notes

- **Gemini speed and reliability**: Gemini 3 models reason at "medium" level by default, too slow to read a receipt.
  The bot uses `low` (`GEMINI_THINKING_LEVEL`), every attempt has a 60 second timeout (`GEMINI_TIMEOUT_SEC`) and
  temporary network errors are retried up to 3 times, also towards Telegram. If the main model is overloaded (error 503)
  or doesn't exist, the bot switches by itself to the fallback models in `GEMINI_FALLBACK_MODELS` (empty by default;
  for example `gemini-3.8-flash`) and the log says which one it used and why.
- **Gemini errors**: in the chat you get a message, in the chosen language, explaining what happened (quota exhausted,
  too many requests per minute, overloaded service, invalid key or model) and that nothing was recorded. The technical
  detail stays in the container logs. With "quota exhausted" (error 429) the bot doesn't waste time retrying the same
  model but tries the fallback right away if there is one; with a per-minute limit it waits the time Google indicates
  and retries. Every model has its own quota: free plan limits are shown in AI Studio.
- **Changing model**: set `GEMINI_MODEL` in `.env`. To switch to another provider (e.g. Claude) just rewrite
  `src/gemini.js` keeping the three exported functions: nothing else changes.
- Logic tests: `npm test`.
- **Upgrading from earlier versions**: categories saved with the Italian name (`frigo`, `dispensa`...) are moved to the
  English internal keys by themselves on first start; products and history stay as they were. The APIs now use the levels
  `out/low/medium/high` instead of `esaurito/basso/medio/alto`.
- **Upgrading from the old quantity model**: on first start the bot recalculates all products from the events already
  recorded (nothing is lost). Specific names already present stay: merge them by renaming them from the dashboard.
