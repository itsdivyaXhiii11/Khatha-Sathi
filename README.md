# Khatha-Sathi — Voice khata for kirana stores

Speak or type in Kannada / Hindi / English ("Ramesh ka teen sau chalis udhaar") to record
udhaar, payments, balance checks, corrections and undo — with a tamper-evident ledger and a
spoken read-back.

## Run

```bash
npm install
npm start          # http://localhost:3000
```

No API key is required. Without a Gnani relay the app uses browser Web Speech STT/TTS and typed
fallback. Demo data: `http://localhost:3000/?demo=1`.

Public front page: `landing.html` (built to `dist/landing.html`, served in dev at
`/landing.html`) — the Chotu.ai landing design; every feature card deep-links into the app screen
that implements it.

## Project docs (start here)

Phase 1 is planned on paper before more UI: **[docs/](docs/README.md)**

| Doc | What it settles |
|---|---|
| [`docs/01-spec.md`](docs/01-spec.md) | Acceptance spec: add, repay, correct, disambiguate, balance + accuracy targets |
| [`docs/02-test-set.md`](docs/02-test-set.md) | The 60-utterance Kannada/Hindi/English benchmark (3 speakers × 4 noise beds) |
| [`docs/03-feature-tiers.md`](docs/03-feature-tiers.md) | Core / Trust / Smart / Proof and the cut order |
| [`docs/04-privacy-consent.md`](docs/04-privacy-consent.md) | Data map, consent scripts, opt-out |
| [`docs/05-risks.md`](docs/05-risks.md) | Top risks, one mitigation each |
| [`docs/06-keys-and-access.md`](docs/06-keys-and-access.md) | Gnani / LLM / WhatsApp / UPI access checklist |
| [`docs/12-app-shell.md`](docs/12-app-shell.md) | App shell, onboarding, PWA |
| [`docs/13-voice-loop.md`](docs/13-voice-loop.md) | Voice loop, confidence gate, read-back/cancel, noise baseline |
| [`docs/board.md`](docs/board.md) | The 15-phase board |
| [`design/`](design/prototype.html) | Phase 2: 16 wireframes, component gallery, clickable prototype ([tokens](design/tokens.css) · [wireframes](design/wireframes.html) · [components](design/components.html)) |

Checks:

```bash
npm test                 # unit + voice/NLU/ledger tests
npm run build            # production build
npm run noise:baseline   # parser-only noise baseline (no mic required)
```

For real Gnani voice, run the relay with `GNANI_API_KEY` set and point the app at it with
`VITE_GNANI_RELAY_URL` (see [`docs/06-keys-and-access.md`](docs/06-keys-and-access.md) and
[`docs/13-voice-loop.md`](docs/13-voice-loop.md)). Audio recordings are git-ignored.

## What the app includes

| Area | What it does |
|---|---|
| `src/nlu/` | Deterministic number parsing + intent parsing (credit/payment/balance/undo/correction), ambiguity asks |
| `src/ledger/` | Append-only tamper-evident ledger (hash chain), derived balances/ageing, undo/correction events |
| `src/app/` | React PWA shell: onboarding, home/customers/ask/reports, voice overlay, confirmation/read-back UI |
| `src/app/lib/voice/` | Voice gate, Gnani streaming STT adapter, cached TTS, correction/undo target resolution |
| `scripts/voice-relay.mjs` | Local relay that keeps `GNANI_API_KEY` server-side for Gnani STT/TTS |
| `testset/` + `scripts/noise-test.mjs` | 60-utterance benchmark manifest and noise baseline scorer |
| `src/app/lib/export.js` + `xlsx.js` | Reports downloads: localized CSV and a real `.xlsx` Excel workbook (headers/types in en/hi/kn, signed numeric amounts), plus PIN-gated JSON backup |
| `src/app/lib/credit.js` + `backend/` | Phase 13 credit intelligence — reliability score, safe credit check (also by voice: *"Ramesh ko 500 aur de sakta hoon?"*), settlement offers, collections forecast, Learn Your Shop. Same deterministic rules in JS (offline PWA) and the Python FastAPI backend (`cd backend && pip install -r requirements-dev.txt && python -m pytest`, then `uvicorn app.main:app`). See [`docs/18-credit-intelligence.md`](docs/18-credit-intelligence.md). |

## Attribution

The visual layout and sample data started from a recreation of the public Khata Saathi prototype UI
(the original prototype files were removed in a repo cleanup; see git history). The shipped app lives in
`src/app/`, the public landing page in `src/landing/`, and the ledger/NLU engines in `src/ledger/` + `src/nlu/`.

## Limits (honest)

- Without a Gnani relay/key, speech uses the browser Web Speech API (best in Chrome/Edge); typed commands work everywhere.
- Real Gnani STT/TTS needs `GNANI_API_KEY` in the relay environment and `VITE_GNANI_RELAY_URL` in the app. Keys are never committed.
- Noise round 1 audio evidence is pending; the committed baseline is parser-only (see `docs/13-voice-loop.md`).
- Data lives in the browser (localStorage/IDB) first. The Python backend in `backend/` is an optional mirror: set its address in Settings → Backend sync for fast-forward-only sync (diverged copies are refused, never overwritten — see [`docs/19-sync-and-receipts.md`](docs/19-sync-and-receipts.md)). Supplier khata is not synced yet; WhatsApp/SMS receipt sending needs provider keys on the relay (`WHATSAPP_TOKEN`/`WHATSAPP_PHONE_ID`).
- Number words are covered up to crores in Hindi/Hinglish, English and Kannada (script + roman, including fused 21-99 compounds and ಅರ್ಧ/ಕಾಲು/ಮುಕ್ಕಾಲು fractions).
- An LLM draft cross-check is optional: set `LLM_API_KEY`/`LLM_MODEL` on `npm run llm:relay` and enable it in Settings. The deterministic parser always decides the amount.
- Customer receipts queue locally by default; real WhatsApp/SMS delivery is optional via the same relay (`WHATSAPP_TOKEN`/`WHATSAPP_PHONE_ID` or `SMS_API_KEY`/`SMS_BASE_URL`, endpoint set in Settings). Outside Meta's 24-hour customer-service window, set `WHATSAPP_TEMPLATE_NAME` (+ `WHATSAPP_TEMPLATE_LANG`) on the relay to send an approved template with the receipt text as `{{1}}`.
- Paytm MCP is built into the local Chotu companion: Settings → Chotu assistant → Paytm MCP → Connect Paytm logs in with the merchant account, and a keepalive thread keeps the MCP session active for payment links, order status, refunds and settlements (see [`docs/17-chotu-local.md`](docs/17-chotu-local.md)).
- The hash chain is anchored: the last saved head is kept separately (`ks-anchor-v1`), so deleting the tail of the log is detected on load.
