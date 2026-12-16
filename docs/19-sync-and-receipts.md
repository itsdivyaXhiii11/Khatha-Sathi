# Backend sync + receipt delivery

Fixes the three Phase-13-review deductions: backend not wired into the PWA,
device-local-only data, receipts queueing forever.

## Mirror sync (Settings → Backend sync)

- Optional and off by default: set the backend address (`backend/` service,
  `http://localhost:8000` locally, or compose `backend` on :8000) and optionally
  a server shop ID. The phone stays the source of truth; the server is a mirror.
- Hash chains are byte-compatible between `src/ledger/chain.js` and
  `backend/app/ledger/chain.py`, so logs compare by (seq, id, hash) sequence
  (`src/app/lib/sync.js`):
  - equal → nothing; server is a prefix → **push** (`POST /api/shops/{id}/import`,
    chain-verified, fast-forward only); local is a prefix → **pull** (rebuild
    the local ledger from the server chain, keep supplier khata + local extras,
    reload); diverged → **refused** with a plain-language message. Nothing is
    ever silently overwritten on either side.
- Server-side writes (e.g. settlement events created via the API) make the
  server longer; the next sync pulls them. Two writers sealing *different*
  next events diverge and stop sync until a human reconciles via export —
  deliberate: a wrong silent merge is worse than a visible conflict.
- Auto-sync (opt-in) runs on launch and on reconnect, throttled to once a
  minute; failures are silent and the app keeps working fully offline.
- Customers sync with phone, aliases and removed/anonymized state
  (`?include_removed=true` on pull). Supplier khata is not synced yet.

## Receipts that actually send

Delivery was already implemented in the relay (`scripts/voice-relay.mjs`
`POST /receipt/send` → Meta WhatsApp Cloud API / SMS provider, keys server-side
only); the gaps were (a) no endpoint configured by default and (b) the queued
backlog was never retried. Now:

- Settings → Receipts shows the relay endpoint field and a **"Send queued
  receipts now"** button that drains the backlog through the relay, appending
  `sent`/`failed` follow-up events (with provider id) — repeated drains never
  re-send a settled receipt.
- Without `WHATSAPP_TOKEN`/`WHATSAPP_PHONE_ID` (or SMS env) on the relay, or
  without a customer phone number, receipts stay `queued` and the button
  reports sent/failed/skipped honestly. Provider keys remain a `needs-human`
  signup; nothing is faked.
- **Check relay** in Settings → Receipts asks the relay `/health` whether
  WhatsApp/SMS keys are configured, so "nothing sends" has a visible reason.
- Business-initiated WhatsApp messages (outside Meta's 24-hour reply window)
  need an approved template. Set `WHATSAPP_TEMPLATE_NAME` and
  `WHATSAPP_TEMPLATE_LANG` on the relay; the receipt text is sent as the single
  body parameter (`{{1}}`). Without a template the relay sends plain text,
  which works while the customer has an open conversation.
- Every receipt row in Settings has a **Send via WhatsApp** link (`wa.me` with
  the receipt text) as a manual fallback; receipts now include the customer
  name, amount, total balance and date. Phone numbers with a leading `0` or
  `+91` are normalised before sending.
