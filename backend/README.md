# Chotu.ai backend — Phase 13 (Credit Intelligence)

Python (FastAPI + SQLite) backend for the Khatha-Sathi / Chotu.ai app. Every score,
recommendation and total is computed by deterministic code from recorded ledger events.
No language model produces or alters a number (a test enforces this).

## Status of Phase 13: complete

| Piece | State |
|---|---|
| Foundation: event ledger, hash chain (byte-compatible with `src/ledger/chain.js`), FIFO replay, SQLite store, API | done |
| 1. Reliability score with full breakdown | done |
| 2. Safe credit check (green / amber / red / grey) | done |
| 3. Settlement offers (shopkeeper sets amount, Python does the maths, drafted message in en/hi/kn) | done |
| 4. Collections forecast (range from promises and history) | done |
| 5. Learn Your Shop (confirmed aliases, suggestions, corrected words, STT vocabulary) | done |
| 6. Every number computed by code; a test blocks AI-library imports in the logic | done |

## Run

```bash
pip install -r requirements-dev.txt
python -m pytest                       # 55 tests
python -m app.seed                     # demo shop "demo-shop": Ramesh, Suresh, Mahesh
uvicorn app.main:app --reload          # http://localhost:8000/docs
```

Environment: `CHOTU_DB` (default `chotu.db`), `CHOTU_CORS_ORIGINS` (default the Vite and nginx dev origins).

## API (all money is whole rupees, times are epoch ms)

| Method | Path |
|---|---|
| POST/GET | `/api/shops`, `/api/shops/{shop}/customers` |
| POST/GET | `/api/shops/{shop}/events` (credit, payment, writeoff, promise, correction, undo, message, ...) |
| GET | `/api/shops/{shop}/ledger/verify` |
| GET | `/api/shops/{shop}/customers/{id}/balance` |
| GET | `/api/shops/{shop}/customers/{id}/reliability` |
| GET | `/api/shops/{shop}/customers/{id}/credit-check?amount=500` |
| GET/PUT | `/api/shops/{shop}/settings/credit` (terms, thresholds, default limit) |
| PUT | `/api/shops/{shop}/customers/{id}/credit-limit` |

| POST | `/api/shops/{shop}/customers/{id}/settlements` `{settlement_amount, valid_days?, language?}` creates a draft offer + message |
| GET | `/api/shops/{shop}/settlements[?customer_id=]`, `/settlements/{offer}` |
| POST | `/settlements/{offer}/sent` (optional edited `body`), `/outcome` (`accepted`/`declined`), `/paid` |
| GET | `/api/shops/{shop}/forecast/collections?days=7` |
| GET | `/api/shops/{shop}/learn/resolve?text=Ramu` (matched / ambiguous / suggest / unknown) |
| POST/GET/DELETE | `/customers/{id}/aliases`, `/learn/aliases`, `/learn/corrections` |
| POST | `/learn/apply` `{transcript}` fixes known mis-hearings |
| GET | `/learn/vocabulary` names and phrases to bias speech recognition |

`reliability`, `credit-check` and the forecast accept `as_of_ms` to evaluate at a chosen time.

## How the numbers are produced

Definitions live in the docstrings of `app/credit/reliability.py` and
`app/credit/credit_check.py`; thresholds live in `app/credit/config.py` and are editable per shop.

* A credit is on time if fully repaid within `terms_days` (+ `grace_days`). Repayments settle the oldest credit first.
* A promise is kept if payments between making it and its due date cover the amount; one payment counts toward one promise.
* Score = 100 x (0.50 x on-time rate + 0.25 x delay score + 0.25 x promises kept). Delay score falls to 0 at an average delay of 30 days.
* Fewer than 3 evaluated credits returns `insufficient_data` with no score. A new customer is never labelled unreliable, and the credit check shows grey, not red.
* **Settlement:** the shopkeeper enters the amount; discount = balance - amount. Flow: draft -> sent -> accepted/declined -> settled. Settling writes a normal payment event plus a write-off for the discount, only if the balance is unchanged since the offer and the offer has not expired. Hindi and Kannada message wording should be checked by a native speaker.
* **Forecast:** counts only recorded promises due within the horizon (default 7 days), capped at what the customer owes. Odds come from the share of past promises kept, else on-time repayment rate, else a default of 50% with the widest range. The range narrows as history grows. It is labelled an estimate.
* **Learn Your Shop:** a fuzzy match like Ramu for Ramesh is only a suggestion; it becomes an alias after the shopkeeper confirms it. Corrections (heard -> meant) are applied to transcripts before parsing. Name normalisation mirrors `src/nlu/customers.js`.
* The response always includes the inputs, per-component points and plain-language explanation shown in the UI.

## Layout

```
app/ledger/   events.py chain.py derive.py   port of src/ledger/*.js
app/credit/   config.py reliability.py credit_check.py settlement.py forecast.py   Phase 13 logic (pure functions)
app/learning.py   name matching and transcript corrections (pure)
app/store.py  db.py  main.py  seed.py
tests/        chain compatibility vectors generated from the JS code, ledger, scoring, API
```
