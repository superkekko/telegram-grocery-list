# Contributing

## Adding a language

All user-facing text lives in `src/locales/<code>.json`; the code has no hard-coded user text.
The same file feeds the bot, the dashboard (served at `/locale.json`) and the AI prompts.

1. Copy `src/locales/en.json` to `src/locales/<code>.json` (two letters, e.g. `fr`) and translate every value.
   Keep the `{placeholders}` exactly as they are, and keep the HTML tags (`<b>`, `<i>`, `<code>`) in the bot messages.
2. Fill in `meta`: `name`, `dateLocale` (a BCP 47 tag such as `fr-FR`, used for dates, number format, sorting
   and plural rules) and `htmlLang`.
3. `levelWords` are the words people type after a product (`/add milk low`); `bot.captionReceipt` and
   `bot.captionPantry` are regular expressions matched against photo captions.
4. Plurals use `{ "one": "...", "other": "..." }` (add `few`, `many`... if your language needs them).
5. Translate `prompts.*` too: they decide the language the AI uses for product names and replies.
   Do not translate the type names the AI must return (`"purchase"`, `"finished"`, `"low"`, `"medium"`, `"high"`,
   `"present"`, `"meal"`): they are the schema, the same in every language.
6. Add the code to `LANGS` in `src/i18n.js`, and the command names to `COMMANDS` in `src/bot.js` if you want
   localised commands (the English ones always work).
7. Run `npm test`: the tests fail if a key or a `{placeholder}` is missing or different from English, or if the code
   uses a key that doesn't exist.

Product names are user data and are never translated. Internal identifiers (levels `out/low/medium/high`,
categories `fridge/pantry/...`) are stable keys stored in the database and used by the API: only their labels change.

## Tests

`npm test` (Node 22 or later, no dependencies besides `express`).
