# Inventario casa

🇬🇧 [English](README.md) · 🇮🇹 Italiano

Bot Telegram che tiene un inventario **stimato** di casa senza che nessuno debba smarcare liste.
Lo usate in due, con una dashboard che si apre dentro Telegram (Mini App) senza nessun login da digitare.

## Come funziona

| Cosa fai | Cosa succede |
|---|---|
| Mandi la **foto o il PDF dello scontrino** (anche la conferma d'ordine della spesa online) | L'AI legge le righe e aggiunge gli acquisti |
| Mandi la **foto di frigo/dispensa** | L'AI riconosce cosa c'e' e aggiorna le scorte; ti dice cosa pensava ci fosse e non vede |
| Scrivi `/aggiungi latte, pasta basso, pane` (o usi il campo "Aggiungi" in dashboard) | Segna quei prodotti come presenti (alto, o il livello che scrivi), senza usare l'AI |
| Scrivi la sera **"cena risotto zucchine, finiti i biscotti, il latte e' basso"** | Registra il pasto, segna i biscotti come esauriti e il latte come basso |

Il bot non chiede mai di fare un check: stima da solo.

- **Niente quantita'**: ogni prodotto ha un livello **alto / medio / basso / esaurito**. Frutta a peso, pasta a
  confezioni, latte a litri: non importa, e gli scontrini non devono dire i chili.
- **Nomi generici**: l'AI usa sempre la famiglia di prodotto ("pasta", "mele", "latte"), mai penne, golden o formati.
- **Ritmo di consumo dalla frequenza d'acquisto**: ogni acquisto riporta il prodotto ad *alto*, poi il livello
  scende piano piano. La durata si impara da quanti giorni passano tra due acquisti, da quando segnalate
  "finito" o "basso", e da quando un prodotto che pensavo finito lo vedete ancora. Le osservazioni piu' recenti
  pesano di piu'. Finche' non c'e' nessuna osservazione uso una durata tipica per categoria.
- **Stati**: `alto/medio` (in casa), `basso`, `esaurito`, `da ricontrollare` (il livello e' solo una mia stima
  e il ritmo non e' ancora noto: non lo do per finito senza prove). I livelli stimati sono marcati *(stimato)*.
- **Storico a eventi**: ogni modifica e' un evento. `/annulla` ripristina l'ultima registrazione senza sporcare i dati.
- La lista di cosa manca la vedi con `/manca`, in dashboard, oppure arriva da sola nei giorni configurati.

Le stime sono "abbastanza giuste", non esatte: l'errore si accumula su merende, frutta e cose prese dai bambini.
Il messaggio serale serve a correggere la deriva.

## Lingua

Bot, dashboard e prompt dell'AI parlano la lingua scelta con `BOT_LANGUAGE` nel `.env`: `it` (default) oppure `en`.
Cambia anche la lingua in cui l'AI scrive i nomi dei prodotti e le sue risposte. I nomi dei prodotti già salvati restano
come sono (sono tuoi dati): se cambi lingua a installazione avviata, rinominali dalla dashboard.
I comandi del bot funzionano in entrambe le lingue (`/aggiungi` e `/add`, `/manca` e `/missing`, ecc.).
Per aggiungere una lingua vedi [CONTRIBUTING.md](CONTRIBUTING.md).

## Comandi del bot

`/aggiungi` (`/add`) · `/dashboard` · `/manca` (`/missing`) · `/inventario` (`/inventory`) · `/pasti` (`/meals`) · `/annulla` (`/undo`) · `/id` · `/help`

**Aggiunte a mano**: `/aggiungi latte, pasta basso, uova finite` segna i prodotti come presenti: senza livello
vale *alto*, altrimenti scrivi `alto`, `medio`, `basso` (o `poco`), `finito`/`esaurito`. Eventuali numeri ("2 yogurt")
vengono ignorati. Non conta come acquisto, quindi non altera il ritmo di consumo appreso. Nel messaggio libero della
sera, frasi come "in dispensa c'e' la farina" sono riconosciute come presenti, "il latte e' basso" come livello basso,
mentre "ho comprato..." resta un acquisto.

**PDF e file**: i PDF vengono letti come scontrino; le immagini inviate come "file" seguono lo stesso flusso delle foto.
Limite 10 MB.

Se mandi una foto senza didascalia, il bot chiede se e' uno scontrino o frigo/dispensa. Con la didascalia
(`scontrino`, `spesa`, `frigo`, `dispensa`, `freezer`) la elabora subito.

## Installazione

1. Crea il bot con [@BotFather](https://t.me/BotFather) e copia il token.
2. Crea una chiave API su [Google AI Studio](https://aistudio.google.com/apikey).
3. Configura:
   ```bash
   cp .env.example .env
   # compila TELEGRAM_BOT_TOKEN, GEMINI_API_KEY e WEBAPP_URL, e scegli BOT_LANGUAGE
   ```
4. Avvia (la prima volta lascia `ALLOWED_USER_IDS` vuoto):
   ```bash
   docker compose up -d
   ```
   Non c'e' nessuna build: il container usa l'immagine `node:22-slim` con rete `host` (usa la rete e il DNS del NAS,
   la dashboard e' sulla porta **3010**), monta questa cartella e al primo avvio
   installa da solo i pacchetti npm (restano in `./node_modules`). Il primo avvio richiede qualche secondo in piu';
   segui con `docker compose logs -f`. Il database e' quello integrato in Node (`node:sqlite`), quindi
   niente compilatori ne' `apt-get`.
5. Scrivi `/id` al bot dai due telefoni, metti i due numeri in `ALLOWED_USER_IDS` (separati da virgola)
   e riavvia: `docker compose up -d`.

## Dashboard (Mini App Telegram)

La dashboard ha quattro schede, con il numero di prodotti accanto al nome:
**Da comprare** (esauriti), **In esaurimento** (bassi), **Da ricontrollare** e **In casa** (alto e medio).
Esauriti e bassi sono sempre separati, anche nel messaggio di `/manca` e nel promemoria. In ogni scheda ogni prodotto ha:

- **Selettore del livello** a quattro scelte (Esaurito, Basso, Medio, Alto): un tocco e il prodotto si sposta nella
  scheda giusta. Indicare il livello di un prodotto *Da ricontrollare* lo conferma.
- **Matita** per rinominarlo (Invio per salvare, Esc per annullare). Se il nome esiste gia' chiede se unire i due
  prodotti: utile per riunire vecchi nomi specifici ("pasta penne", "pasta fusilli") in uno generico ("pasta").
- **Cestino** per eliminarlo, con conferma. Si perde anche il suo storico e non si puo' annullare.
- **Durata** (la pillola «⏱ ~6 giorni» sotto il nome): quanto dura il prodotto, stimata dagli acquisti. Toccandola puoi
  scriverla a mano (da 0,5 a 365 giorni): il valore manuale vince su quello calcolato e gli acquisti non lo sovrascrivono.
  Il pulsante **Auto** torna alla durata calcolata, che nel frattempo continua a essere appresa.

Il campo in alto (**+**) aggiunge i prodotti nella scheda aperta: in *Da comprare* li segna esauriti, in *In esaurimento*
bassi, in *Da ricontrollare* come da verificare, in *In casa* come presenti (alto, o il livello scritto: `latte basso`).
Si possono scrivere piu' prodotti separati da virgola.
Sotto le schede, il blocco chiuso *Ultimi pasti* mostra cosa avete mangiato di recente. Il registro dei movimenti
e' stato tolto dalla pagina.

La dashboard si apre dal bot: tasto **Dashboard** accanto alla barra di scrittura, oppure `/dashboard`.
Il login e' automatico: Telegram firma i dati dell'utente e il server li verifica con il token del bot,
quindi entra solo chi ha un ID in `ALLOWED_USER_IDS`. Non ci sono password da ricordare.

**Serve un indirizzo HTTPS raggiungibile dai telefoni**, perche' Telegram rifiuta l'HTTP e lo apre
dai suoi server/app. Con il Cloudflare Tunnel che hai gia':

1. Nel tunnel aggiungi un hostname pubblico (es. `inventario.tuodominio.it`) con servizio `http://IP-DEL-NAS:3010`
   (`http://localhost:3010` se anche il tunnel usa la rete host).
2. Metti quell'indirizzo in `WEBAPP_URL` nel `.env` e riavvia.

Anche se l'indirizzo e' pubblico, la pagina non contiene dati e le API rispondono solo a utenti autorizzati
(senza firma valida: errore 401/403).

Per debug da browser puoi impostare `DASHBOARD_PASSWORD`: le API accettano anche il Basic auth.
Lascia il campo vuoto per disattivarlo.

Sviluppo locale senza Docker (serve Node 22 o superiore): `npm install && node --env-file=.env --disable-warning=ExperimentalWarning src/index.js`.

## Note

- **Velocita' e affidabilita' di Gemini**: i modelli Gemini 3 ragionano di default a livello "medium", troppo lento per
  leggere uno scontrino. Il bot usa `low` (`GEMINI_THINKING_LEVEL`), ogni tentativo ha un timeout di 60 secondi
  (`GEMINI_TIMEOUT_SEC`) e gli errori temporanei di rete vengono riprovati fino a 3 volte, anche verso Telegram.
  Se il modello principale e' sovraccarico (errore 503) o non esiste, il bot passa da solo ai modelli di ripiego in
  `GEMINI_FALLBACK_MODELS` (vuoto di default; ad esempio `gemini-3.8-flash`) e nel log scrive quale ha usato e perche'.
- **Errori di Gemini**: in chat arriva un messaggio, nella lingua scelta, che spiega cosa e' successo (quota esaurita, troppe
  richieste al minuto, servizio sovraccarico, chiave o modello non validi) e che non e' stato registrato nulla. Il dettaglio
  tecnico resta nei log del container. Con "quota esaurita" (errore 429) il bot non perde tempo a riprovare sullo stesso
  modello, ma prova subito il ripiego se c'e'; con un limite al minuto aspetta il tempo indicato da Google e riprova.
  Ogni modello ha la sua quota: i limiti del piano gratuito si vedono in AI Studio.
- **Cambiare modello**: imposta `GEMINI_MODEL` nel `.env`. Per passare a un altro provider (es. Claude) basta
  riscrivere `src/gemini.js` mantenendo le tre funzioni esportate: il resto non cambia.
- Test della logica: `npm test`.
- **Aggiornamento da versioni precedenti**: le categorie salvate con il nome italiano (`frigo`, `dispensa`...) passano
  da sole alle chiavi interne inglesi al primo avvio; i prodotti e lo storico restano com'erano. Anche le API usano ora
  i livelli `out/low/medium/high` al posto di `esaurito/basso/medio/alto`.
- **Aggiornamento dal vecchio modello a quantita'**: al primo avvio il bot ricalcola tutti i prodotti dagli eventi gia'
  registrati (non si perde nulla). I nomi specifici gia' presenti restano: uniscili rinominandoli dalla dashboard.
