# 14 — Phase 9: Trust layer

Goal: make the ledger two-sided (customer-verified) and close the noisy-speech risk.

## What this phase adds

### Receipts (consent + opt-out)
After a credit is committed, if the owner has enabled receipts in Settings (and the
customer has not opted out), the app records a `message` event with the receipt body
(`Rs <amount> udhaar added by <shop>`).

- **Consent**: receipts are OFF by default; the owner opts in per-shop. A consent entry is logged to `settings.consentLog` (shown in Settings).
- **Opt-out**: per-customer — the customer detail page offers "Stop receipts" / "Allow receipts".
- **No backend in this build**: the receipt is a ledger event with status `queued`. A live WhatsApp/SMS send needs a backend relay (same pattern as the Gnani voice relay). The message log in Settings shows every receipt attempt.

### Disputes — the 'galat' reply
A customer replies "galat" (wrong). The entry is marked disputed, the owner is alerted within seconds, and the balance shows "under dispute".

- New ledger event type `dispute`: `{ targetId, reason?, source?, channel? }`. The target must be a live money event (credit / payment / writeoff).
- New event type `resolve`: `{ targetId (dispute event), action: 'confirm' | 'dismiss' }`.
- Voice: `dispute <name>` / `<name> ne galat kaha` / `<name> said galat` → disputes that customer's latest live entry (or the last live entry if unnamed). The owner gets an immediate toast + alert.
- UI: the customer detail page has a "Disputes" button (mirrors the customer reply arriving); the dashboard shows a disputes banner linking to the inbox.
- Derived state: an unresolved dispute stays open until (a) a resolve event confirms it, (b) the entry is corrected — a correction is what the dispute asked for, or (c) the entry is voided. `getOpenDisputes()` / `isDisputed(id)` expose the live set.
- **Alert**: immediate in-app toast (red, reserved for overdue/disputed) + the dispute badge on Home and on the balance.

### Dispute inbox
`/disputes` — every open dispute, with resolve actions:
- **Confirm** — the entry stands (appends a `resolve` event).
- **Correct** — corrects the entry via a `correction` event (amount + optional note).
- **Void** — undoes the entry (appends an `undo` event).

### Customer-side balance line
The Ask screen has a "Customer-side balance" section: enter a registered phone number; if it matches a registered customer, show their balance and ageing (that line). An unregistered number is rejected. The balance is only shown for the verified customer.

### Staff mode
- Settings → Staff mode: name + owner-approval threshold.
- When on, every entry the staff adds is tagged with the staff name (`actor` in the ledger event, shown in Home/audit).
- Entries above the threshold require the owner to approve in the PIN gate (same spoken-PIN flow as risky write-offs).

### Speaker enrollment (best effort)
Settings → Speaker enrollment: name + optional reference phrase. Pure provenance —
the Web Speech API provides no voiceprints, so the enrollment is recorded for the
audit trail and shown in the voice flow ("Speaking as <name>"), but it is **not** a
security boundary. The confidence gate remains the main defense against noisy speech.

### Message log & consent log
- Message log: the ledger's `message` events — every receipt attempt (channel, body, status), shown in Settings.
- Consent log: `settings.consentLog` — owner opt-in, receipt queued, explicit consent — shown in Settings.

## Data flow

```
voice / touch commit → append(credit) → [consent check] → append(message, status: 'queued')
customer "galat"     → dispute → append(dispute, { targetId }) → owner toast + badge
inbox/voice "resolve" → append(resolve | correction | undo) → disputed set shrinks
```

## Limits (honest)
- Receipts queue locally by default. Real delivery runs through the relay's `POST /receipt/send`
  (WhatsApp Cloud API or a generic SMS provider; keys server-side via `WHATSAPP_TOKEN`/`WHATSAPP_PHONE_ID`
  or `SMS_API_KEY`/`SMS_BASE_URL`). The app attempts delivery only when Settings has a relay endpoint;
  the outcome is appended as a `sent`/`failed` message event with the provider id in `externalRef`.
- The dispute is derived from events (append-only); it never rewrites history.
- Speaker enrollment is best-effort provenance, not a voice-clone gate.
- Phone-number verification is exact digit-match against the registered phone; it does not prove the person on the line.
