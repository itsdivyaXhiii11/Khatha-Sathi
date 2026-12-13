# 10 · Ledger engine

> Phase 3 deliverable. The ledger is the part of Khatha-Sathi that must never be wrong:
> it is append-only, every balance is derived, and every edit is detectable.

## Why this shape

A kirana khata is a sequence of promises and payments. The shopkeeper thinks in events
("Ramesh took 340 today"), not in rows that get overwritten. So the source of truth is an
**append-only event log**, and the balance is a *view* computed from it.

Consequences that the rest of the app can rely on:

| Guarantee | How |
|---|---|
| Balance is always correct | `replay()` derives it from events on every read; nothing is stored |
| An old entry can never silently change | events are deep-frozen and hash-chained |
| "I said 340, not 430" keeps both facts | correction is a new event pointing at the original |
| "That was a duplicate" keeps both facts | undo is a new event pointing at the original |
| Tampering is visible | `verify()` recomputes the chain and names the first bad sequence |
| An offline phone can prove its history | the chain is verifiable with no server |

## Files

```
src/ledger/sha256.js    sync SHA-256, verified against node:crypto (no async, no deps)
src/ledger/chain.js     canonical JSON, sealing (seq/prev/hash/id), verifyChain, chainDigest
src/ledger/events.js    event types, validation, signedEffect, LedgerError
src/ledger/derive.js    replay → balances, FIFO ageing, totals, audit indexes
src/ledger/api.js       createLedger(...) + createLocalLedger() persistence
src/ledger/seed.js      deterministic demo: 30 customers, exactly 300 shop events, 8 suppliers
src/ledger/inspector.js developer-only inspector logic
ledger.html             developer-only inspector page (noindex)
db/schema.sql           Postgres schema for the pilot backend
tests/ledger.engine.test.js    unit + tamper cases
tests/ledger.property.test.js  randomized invariants
```

## Event model

Every event: `{ seq, id, type, at, actor, data, prev, hash }`.

`id = "evt_" + hash[0..16]`. The hash covers `{v, seq, type, at, actor, data, prev}` in
canonical (key-sorted) JSON, so it commits to the content *and* to everything before it.

| Type | Money? | Data | Effect on balance |
|---|---|---|---|
| `credit` | yes | `customerId, amount, note?, items?, source?, transcript?` | `+amount` |
| `payment` | yes | `customerId, amount, note?, source?` | `−amount` |
| `writeoff` | yes | `customerId, amount, reason` (required) | `−amount` |
| `correction` | no (overrides) | `targetId, patch {amount? customerId? type?}, reason` | replaces the target's effect |
| `undo` | no (voids) | `targetId, reason?` | target contributes `0` |
| `promise` | no | `customerId, amount, dueAt` | none (chained metadata) |
| `message` | no | `customerId, channel, body, status` | none (chained metadata) |

Money is whole rupees (`amount` is an integer ≥ 1, ≤ 1 crore). Paise are a server-side
detail in `db/schema.sql`.

### Corrections

A correction never rewrites the original. `replay` keeps a per-event *override*:

```
base[evt]      = { customerId, signed, kind, ts }   // from credit/payment/writeoff
correction     → override[target] = { ...patch applied to the current value }
balance        = Σ signed of (override[target] ?? base[target]) for non-voided events
```

Changing `amount` keeps the sign of the current kind; changing `type` flips the sign and
keeps the magnitude; changing `customerId` moves the effect to another customer. Multiple
corrections to one event apply in order. Corrections are themselves chained events, and
`getAuditTrail(id)` returns the original plus every correction and undo.

Corrections cannot target corrections, undos, promises or messages (`IMMUTABLE_TARGET`),
which keeps the audit trail a flat list instead of a tree.

### Undo

`undo` marks a money event void; it contributes nothing to balances or ageing. It reverses
**exactly one** event — its own signed effect is zero. A second undo of the same event is
rejected (`ALREADY_UNDONE`), as is undoing something with no effect. Undoing a corrected
event reverses the *corrected* value, because that is what the balance contained.

## Derivation

`replay(events, { asOf })` returns:

- `customers[]` — `balance, given, paid, writtenOff, open, advance, ageDays, buckets, entries, lastAt`
- `totals` — `outstanding, advances, net, debtors, customers`
- `ageing` — bucket sums `{ d0_7, d8_30, d31_60, d60p, total }`
- `promises`, `messages`
- `byId`, `correctionsOf`, `undosOf` (for the audit drawer)

Ageing is FIFO: a payment settles the oldest open credit lot; an excess payment becomes an
advance that offsets the next credit immediately. Age is measured against `asOf` (default
now, fixed clock in the demo/tests).

Invariants (tested, including randomized sequences):

1. `sum(balances) == totals.net`
2. `balance == given − paid − writtenOff` for every customer
3. `sum(ageing buckets) == totals.outstanding`
4. `prev` always equals the previous event's hash; `seq` is contiguous from 1
5. an undo of a new event restores the exact previous balances, lots and totals

## Hash chain and verification

`verifyChain(events)` walks the log and returns the first failure:

```
seq gap · previous hash mismatch · event hash mismatch (tampered) · id mismatch
```

Detected: edited amount/customer/timestamp/actor/type/note, deleted middle event,
duplicated event, reordered events, forged `prev`, forged `hash`, forged `id`, changed `seq`,
and an event appended with a stale head. Loading a broken log throws `BAD_CHAIN` rather than
"repairing" it.

**Limitation, stated honestly:** truncating the *tail* of a log cannot be detected by the
chain alone (mitigated in the app by the separate anchored head in `src/app/lib/anchor.js`,
checked on load; the ledger-level limitation itself remains) — the remaining events are all valid. It is caught by comparing the head hash or
`chainDigest(log)` with an independently kept copy (a WhatsApp receipt, a backup, or the
server in Phase 8). The tests cover both the detectable cases and this limitation.

`verify()` checks both streams (shop and supplier) and returns each stream's digest and head.

## Internal API

```js
const ledger = createLedger({ shop, customers, suppliers, events, supplierEvents, actor });

ledger.append('credit', { customerId: 'c_ramesh', amount: 340, transcript: 'Ramesh ka 340 udhaar' });
ledger.append('payment', { customerId: 'c_ramesh', amount: 200 });
ledger.append('correction', { targetId: 'evt_…', patch: { amount: 300 }, reason: 'Customer said 300' });
ledger.append('undo', { targetId: 'evt_…', reason: 'duplicate' });
ledger.append('writeoff', { customerId: 'c_ramesh', amount: 50, reason: 'pilot: old balance' });

ledger.verify();                    // { ok, shop:{checked,digest,head}, suppliers:{…} }
ledger.getBalances({ asOf });       // derived rows, sorted by balance
ledger.getTotals({ asOf });
ledger.getAgeing({ asOf });
ledger.getCustomer('c_ramesh', { asOf });
ledger.getEvents({ customerId, type, fromSeq, limit });
ledger.getAuditTrail(eventId);      // { event, corrections, undos, current, chainOk }
ledger.appendSupplier('purchase', { supplierId: 's_nandini', amount: 5000 });
ledger.getSuppliers();              // payable = purchases − payments − writeoffs
ledger.exportJSON();                // backup: only source data, no derived values
ledger.toCSV();                     // receipts / accountant export
```

`createLocalLedger({ storage, key, seed })` wraps the API with localStorage and persists on
every successful append. The seed is used only when nothing is stored.

Validation errors are `LedgerError` with a stable `code`: `BAD_TYPE`, `BAD_AMOUNT`,
`NO_CUSTOMER`, `NO_REASON`, `NO_TARGET`, `TARGET_NOT_FOUND`, `ALREADY_UNDONE`,
`IMMUTABLE_TARGET`, `BAD_CHAIN`.

## Demo seed

`buildSeed()` is deterministic (fixed PRNG seed and a fixed clock, `DEMO_NOW` = 12 Dec 2026,
10:00 IST): 30 named customers with aliases in Latin/Devanagari/Kannada, 8 suppliers,
exactly **300** shop events — 190 credits, 80 payments, 6 corrections, 4 undos, 3 write-offs,
9 promises, 8 messages — plus 22 supplier events. Balances are non-negative and some debt is
over 30 days old, so the UI has something real to show.

## Developer inspector

```
npm run dev      →  http://localhost:3000/ledger.html
npm run build    →  dist/ledger.html (also built; noindex, not linked from the app)
```

The inspector shows: verify badge and chain head, live totals, an event table with
voided/corrected states, balances, FIFO ageing bar, the supplier stream, and an audit drawer
per event. The **tamper lab** edits an in-memory copy (amount, customer, delete, reorder) and
immediately re-verifies — the badge turns red and names the first bad sequence. Reset
restores the deterministic seed. Nothing tampered is persisted.

## Schema mapping

`db/schema.sql` is the Postgres target for the pilot backend: `shops`, `users`, `customers`,
`customer_aliases`, `events`, `promises`, `messages`, `suppliers`, `supplier_events`,
`hot_words`, `pilot_metrics`. It mirrors the JSON store 1:1 (`amount_paise` on the server),
enforces the same checks (`writeoff` needs a reason, `seq ≥ 1`, positive amounts), and has
`BEFORE UPDATE OR DELETE` triggers so append-only is a schema property, not a convention.
Derived values are not columns.

## Migration note

`src/lib/ledger.js` is the Phase 1 localStorage model used by the current screens. It stays
until the screens are migrated; the new engine is authoritative for every new feature
(Phase 4 parsing will append through `createLedger`). Migration is a one-way import: read the
old entries, append them through `api.append` in order, and keep the old blob read-only for
one release.

## Acceptance check (Phase 3)

- [x] Schema covers shop, users, customers + aliases, events, promises, messages, suppliers,
      supplier events, hot words, pilot metrics (`db/schema.sql`).
- [x] Append-only events: credit, payment, correction, undo, write-off.
- [x] Balances, ageing buckets and totals derived in code, never stored.
- [x] Corrections link to the original; the original is byte-identical after correction (tested).
- [x] Hash chain with `prev` + `verify()`; tampering detected for every case above.
- [x] Unit + property tests: balance = sum, undo reverses exactly one, any edit breaks the chain.
- [x] Internal API for events, balances, audit trail.
- [x] Seed: 30 customers, exactly 300 events.
- [x] Developer-only inspector page (`/ledger.html`).

`npm test` runs 62 engine/legacy tests; CI also runs `testset:validate` and `npm run build`.
