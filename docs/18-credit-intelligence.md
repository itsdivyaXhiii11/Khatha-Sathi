# Phase 13 — Credit intelligence

Goal: help the shopkeeper decide, with rules they can see. Every number is
computed by deterministic code from recorded ledger events — in the browser
(`src/app/lib/credit.js`) and on the server (`backend/app/credit/`) with
**identical rules and thresholds**. A cross-language parity check (same
events → same score 41/poor/red, same forecast 58–409) was run during
integration; `tests/credit.test.js` and `backend/tests/` pin both sides.
No model ever produces or alters a number (a test scans `credit.js` for
network/model calls).

## What shipped

| Piece | Where | Behaviour |
|---|---|---|
| Reliability score | `ReliabilityCard` on customer detail | On-time rate (50%), average delay (25%), promises kept (25%). Factors + one-sentence why shown. <3 evaluated credits ⇒ `insufficient_data`, never “unreliable”. |
| Safe credit check | `CreditCheckSheet` + voice (“Ramesh ko 500 aur de sakta hoon?”) | Green/amber/red/grey from visible rules: limit, days overdue, score band, broken promises. Grey (“not enough history”) is never red. Shopkeeper decides. |
| Settlement offers | `SettlementSheet` | Shopkeeper sets the amount; app computes discount and drafts en/hi/kn message. Flow draft→sent (wa.me)→accepted/declined→settled. Settling writes a normal `payment` + `writeoff` event pair, only if the balance is unchanged and the offer is unexpired. |
| Collections forecast | `ForecastCard` on Reports | Range (low/expected/high) from recorded promises due in the horizon, odds from promise/repayment history, labelled “estimate”. No promise ⇒ no invented income. |
| Learn Your Shop | Settings → Learn your shop; corrections applied in the voice loop | Confirmed aliases via name resolution (a fuzzy match is only a *suggestion* until confirmed); heard→meant corrections applied to transcripts before parsing. |
| Tunable rules | Settings → Credit rules; customer edit sheet | Terms, grace, default + per-customer limits, forecast horizon. Stored in ledger `extras` (inside the encrypted snapshot), never in the hash chain. |

## Data model notes

- FIFO lots now track `closedTs`/`writtenOff` (JS `buildLedgers`, Python
  `derive.py`) so “how long did repayment take” is measurable per credit.
- Settlement offers/config/limits live in snapshot `extras`
  (`src/ledger/api.js` → `getExtras`/`setExtras`, included in backups).
  Money itself only ever moves via ledger events.
- Backend (`backend/`, FastAPI + SQLite, hash-chain byte-compatible with
  `src/ledger/chain.js`) exposes the same computations over HTTP for the
  future multi-device sync; the PWA needs no server.

## Done when

Each score and forecast can be explained in one sentence on screen — the
reliability card, credit-check reasons and forecast lines all render the
computation’s own `explanation` strings.

## Honest limits

- Hindi/Kannada settlement wording should be checked by a native speaker
  (also noted in `backend/README.md`).
- JS forecast uses local dates; Python uses IST. Ranges can differ by a
  rupee at day boundaries near midnight IST — scores/indicators match.
- Vendor keys (Gnani/WhatsApp) are still `needs-human`; sending is via the
  shopkeeper’s own WhatsApp (wa.me link), as in Phase 9 receipts.
