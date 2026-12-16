# Phase 0 — Security and foundation contract

This is the contract every later frontend slice builds on. It is deliberately small:
secrets stay server-side, services sit behind narrow interfaces, and the v1 data
model is frozen so UI work cannot silently change money semantics.

## 1. Secret handling (human action required)

Any key that has been pasted into chat, email, screenshots, or issues must be treated
as compromised:

1. Revoke/rotate it at the vendor.
2. Create a replacement and store it only in a local ignored `.env.local` or the
   deploy platform's secret store.
3. Never commit it, paste it into chat, or name a browser variable after it
   (no `VITE_*_API_KEY` — Vite ships those values into the public bundle).

Gate: `npm run secrets:check` scans tracked files and `dist/` when present. It reports
only file/line/pattern labels, never matched values.

## 2. Environment matrix

| Variable | Side | Purpose |
|---|---|---|
| `GROQ_API_KEY` | Server only | Structured assistant understanding via the relay/companion service |
| `GROQ_MODEL` | Server only | Default: `openai/gpt-oss-20b` |
| `GNANI_API_KEY` | Server only | Gnani STT/TTS authentication in the relay |
| `GNANI_STT_MODEL` | Server only | Default: `prisma-v3.0`; server value wins over client requests |
| `GNANI_TTS_MODEL` | Server only | Default: `timbre-v3.0`; server value wins over client requests |
| `GNANI_TTS_VOICE` | Server only | Default voice; server value wins over client requests |
| `VOICE_RELAY_PORT` | Server only | Local relay port (default `8787`) |
| `VITE_GNANI_RELAY_URL` | Browser public | Relay base URL only; contains no secret |
| `VITE_GNANI_MODEL` / `VITE_GNANI_VOICE` / `VITE_GNANI_TTS_MODEL` | Browser public | Non-secret client preferences; the relay may override them |

Copy `.env.example` to an ignored local `.env.local` for development. The app must
still run with browser speech and fake adapters when no relay is configured.

## 3. Service contracts (`src/app/lib/serviceContracts.js`)

The frontend depends on narrow interfaces, not vendor SDKs:

- **Voice:** `transcribe(audio, language) -> { text, language, confidence, provider }`;
  `speak(text, language) -> { ok, provider }`.
- **Assistant:** `chat({ message, language, snapshot }) -> { intent, reply, entries,
  pendingEntries, requiresConfirmation, provider }`. Intents are frozen in
  `ASSISTANT_INTENTS`. The assistant never calculates balances; deterministic ledger
  and analytics code does.
- **Messaging:** `queueMessage({ customerId, channel, body, purpose })` validates the
  frozen v1 message shape and returns `status: 'queued'`. Production adapters add
  provider delivery later; the fake adapter never sends.
- **Analytics:** `query(...)` is reserved for the deterministic analytics engine
  (balance/history/shop-health/trends). It must not be implemented by asking an LLM
  to do arithmetic.

Fake adapters (`createFakeVoiceService`, `createFakeAssistantService`,
`createFakeMessagingService`) are deterministic, offline, and write-free so UI slices
can be built and tested before any vendor account is ready.

## 4. Frozen data model v1 (`DATA_MODEL_VERSION = 1`)

Breaking changes require a version bump and a migration note. Additive optional
fields are allowed; renaming/removing fields or changing meaning is not.

### Snapshot (`exportJSON()`)

```text
{ version: 1, shop, customers[], suppliers[], events[], supplierEvents[] }
```

### Shop

`{ id, name, language, currency, createdAt }`

### Customer profile (not a chain event)

`{ id, name, aliases[], phone, createdAt, mergedInto?, mergedAt? }`

Profiles are shopkeeper data, not money facts. Merging marks the source
`mergedInto` and appends correction events; it never rewrites history.

### Ledger event (hash-chained, append-only)

`{ id, seq, prev, hash, type, at, actor, data }`

Types: `credit`, `payment`, `writeoff`, `correction`, `undo`, `promise`,
`message`, `dispute`, `resolve`.

Per-type `data` (validated in `src/ledger/events.js`):

- Money (`credit`/`payment`/`writeoff`):
  `{ customerId, amount, note?, transcript?, source?, method?, externalRef?, items?, reason? }`
  (`reason` required for write-off; `items` is free-form text, max 20 × 40 chars.)
- `correction`: `{ targetId, patch: { amount? | customerId? | type? }, reason }`
- `undo`: `{ targetId, reason? }`
- `promise`: `{ customerId, amount, dueAt }`
- `dispute`: `{ targetId, reason?, source?, channel? }`
- `resolve`: `{ targetId, action: 'confirm' | 'dismiss' }`
- `message`: `{ customerId, channel, body, status, source?, purpose?, tone?, promiseId?, externalRef? }`
  with `channel ∈ whatsapp|sms|print|call` and
  `status ∈ queued|sent|failed|blocked` in v1.

Balances, ageing, totals, disputes-open state, and analytics are always **derived**
by replaying events — never stored as authoritative values.

### Supplier events (separate hash chain)

`{ id, seq, prev, hash, type: purchase|payment|writeoff, at, actor,
   data: { supplierId, amount, note?, reason? } }`

Supplier payable is derived from this log and never affects customer balances.

### Settings / consent (device-local, not chain events)

`{ language, shopName, pinHash, onboarded, tutorialDone, micGranted, largeText,
   hotWords[], consentLog[], receiptsEnabled, receiptChannel, receiptOptOut[],
   staffMode, staffName, approvalThreshold, speakers[],
   lastBackupAt, backupReminderDismissedAt }`

Consent and opt-out state live here in v1. If messages later leave the device,
`docs/04-privacy-consent.md` must be rewritten before that slice ships.

## 5. Phase 0 gate

- [ ] Exposed keys rotated by the account owner (cannot be done from this repo).
- [ ] `npm run secrets:check` passes.
- [ ] `npm test` passes, including `tests/contracts.test.js`.
- [ ] `npm run build` passes and the built bundle contains no `VITE_*_API_KEY`.
- [ ] Frontend runs with fake adapters and no relay configured.
