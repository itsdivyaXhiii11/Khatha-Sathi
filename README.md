# Khatha-Sathi — Voice-first khata for kirana stores

Khatha-Sathi turns a shopkeeper's paper khata into a voice-first ledger. Speak or type in
Kannada, Hindi or English — *"Ramesh ko teen sau chalis udhaar"* — and Chotu records udhaar,
payments, corrections and undo, reads it back for confirmation, and keeps a tamper-evident audit
trail. The app works offline first and syncs when the network returns.

## What is in the app

- **Voice-first entry + "Hey Chotu"**: wake the assistant from any screen, see the full-screen
  flash, and keep asking follow-ups in place. Uses the Gnani relay when configured, otherwise
  browser speech recognition with typed fallback.
- **Deterministic khata engine**: number/name parsing, disambiguation, read-back and confirmation.
  Amounts are always computed by the parser, never guessed by an LLM.
- **Offline-first data**: IndexedDB storage, encrypted local snapshot with PIN, offline banner,
  automatic sync on reconnect/focus/interval, and a hash-chained ledger with an anchored head.
- **Customers and collections**: running balances, ageing buckets, history, reliability score,
  safe credit check, settlement offers, collection forecast, statements, one-tap WhatsApp
  reminders (with a prefilled `wa.me` fallback when direct sending is not configured).
- **Reports and answers**: "aaj ka total hisaab" and "complete hisaab till date" with
  customer-wise rows, CSV/XLSX exports, PIN-gated JSON backup, bahi import, supplier khata and a
  disputes inbox.
- **Paytm MCP demo (mock)**: an explicitly labelled demo mode exposes 8 Paytm tools with fake
  data. No merchant account, PAN, KYC or real money is involved. See below.
- **Tax and Warehouse previews**: clearly badged sample-data screens for planned features.

## Run the app

```bash
npm install
npm start          # http://localhost:3000
```

No API key is required for the core app. Without a relay it uses browser Web Speech STT/TTS and
the typed fallback. Try seeded demo data at `http://localhost:3000/?demo=1` — shop **Momo Corner**,
PIN **1234** (demo mode does not persist entries; the normal URL saves locally).

Public front page: `landing.html` (`/landing.html` in dev) — feature cards deep-link into the
implemented app screens. The developer-only ledger inspector is at `/ledger.html`.

## Optional: local Chotu companion

Chotu can run as a local-only Python service on `127.0.0.1:8790` for Groq-based command
understanding, Gnani speech and optional owner-voice verification. It never writes to the ledger;
the browser saves only after explicit confirmation.

```bash
./scripts/setup-chotu.sh          # creates .local/chotu/.venv and .env
# add your keys to .local/chotu/.env (never commit this file)
./scripts/start-chotu.sh
curl http://127.0.0.1:8790/health
```

Then open **Settings → Chotu assistant** in the app. See
[`docs/17-chotu-local.md`](docs/17-chotu-local.md) for wake-word, voice-lock and setup details.

### Paytm MCP demo mode

The mock is opt-in and never touches real Paytm tokens or network endpoints. Add this line to
your git-ignored `.local/chotu/.env` and restart the service:

```bash
PAYTM_MCP_MOCK=1
```

The UI then shows **Demo mode (mock)**, **Demo Shop (mock)** and "no real money", with 8 fake
tools: payment link, order status, all orders, payment links, refunds, settlements by date,
settlement orders and VPA validation.

Real Paytm MCP mode requires a valid merchant account with MCP access (there is no Paytm MCP
sandbox) and is configured in **Settings → Chotu assistant → Paytm MCP**. The mock is the
default for demos and local development.

## Optional: relay for Gnani / WhatsApp / SMS

```bash
npm run voice:relay    # keeps GNANI_API_KEY server-side for STT/TTS
```

Set `GNANI_API_KEY` and the other server-side keys in `.env.local` (see `.env.example`). Direct
WhatsApp/SMS receipt and reminder sending needs `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_ID` or
`SMS_API_KEY` + `SMS_BASE_URL` on the relay; without them the app falls back to prefilled
WhatsApp messages.

## Checks

```bash
npm test                 # unit + voice/NLU/ledger/app tests
npm run build            # production build
npm run secrets:check    # verifies no secrets are tracked
npm run noise:baseline   # parser-only noise baseline (no mic required)

cd backend && pip install -r requirements-dev.txt && python -m pytest
```

## Project layout

| Path | What it is |
|---|---|
| `src/app/` | React PWA shell: screens, components, styles, voice/wake/sync/storage helpers |
| `src/ledger/` | Append-only hash-chained ledger, derived balances/ageing, audit inspector |
| `src/nlu/` | Deterministic number/name parsing and intent parsing |
| `src/landing/` | Public Chotu.ai landing page |
| `services/chotu/` | Local FastAPI companion: chat, Gnani speech, voice auth, Paytm MCP (real + mock) |
| `backend/` | Optional Python mirror for sync and credit-intelligence parity |
| `scripts/` | Dev/voice relay, noise benchmark, Chotu setup/start, secret checks |
| `tests/` | Node test suite |
| `testset/` | 60-utterance benchmark manifest, consent sheet and parser-only baseline |
| `docs/` | Spec, design system, phase notes, field-validation kit and pilot kit |
| `design/` | Reference wireframes, tokens and clickable prototype |

Start with [`docs/README.md`](docs/README.md) for the full paper trail, and
[`docs/06-keys-and-access.md`](docs/06-keys-and-access.md) for keys and access.

## Honest limits

- **Paytm**: real MCP needs a merchant account with MCP access; demo mode is explicitly mock and
  moves no money.
- **WhatsApp/SMS**: direct delivery needs provider credentials on the relay; otherwise the app
  opens a prefilled message.
- **Wake word**: browser speech recognition works while the app is open; fully offline wake needs
  a trained local openWakeWord model (`hey_chotu.onnx`). Without it, browser/relay speech is used.
- **Voice keys**: real Gnani STT/TTS needs `GNANI_API_KEY` on the relay and
  `VITE_GNANI_RELAY_URL` for the app. Keys are never committed.
- **Previews**: Tax summaries and Warehouse stock use sample data and are clearly badged; they do
  not touch the real ledger.
- **Data**: the browser is the source of truth. The Python backend is an optional fast-forward-only
  mirror; diverged copies are refused rather than overwritten. Supplier khata is not synced yet.
- **Noise benchmark**: round-1 audio evidence is pending; the committed baseline is parser-only
  (see [`docs/13-voice-loop.md`](docs/13-voice-loop.md)).

## Attribution

The visual layout and sample data started from a recreation of the public Khata Saathi prototype
UI (the original prototype files were removed in a repo cleanup; see git history). The shipped app
lives in `src/app/`, the public landing page in `src/landing/`, and the ledger/NLU engines in
`src/ledger/` + `src/nlu/`.
