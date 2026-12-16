# 20 — Offline, sync & pilot hardening

Remaining Phase-7 items, scoped to what is buildable in a local-first PWA.
Items 1–8 of the delivery order (security, shell/design, core khata, unified
voice, notifications/WhatsApp, trust/disputes, statements/bahi/suppliers)
were already delivered in earlier phases; this doc covers the hardening tail.

## Offline queue & pending-write indicators

Every ledger write persists through a serialized queue (`persistSnapshot` in
`store.jsx`). The app shows a live indicator: while writes are in flight the
banner reads “Saving N…” (or, offline, “N write(s) queued on this device”).
Offline writes are never blocked — the khata is on-device first (IndexedDB,
PIN-encrypted when a PIN is set), connectivity only matters for sync files
the shopkeeper moves by hand.

## Manual airplane-mode verification

Settings → **Offline check** runs: service-worker registration present,
storage quota available, storage persisted (protected from browser cleanup),
ledger store writable. The manual companion step stays human: airplane mode
on → reopen app → write an entry → airplane off → entry still there. The
check makes the state visible before that test instead of surprising the
shopkeeper during it.

## Sync between devices (append-only conflict policy)

Settings → **Sync between devices**: export a sync file from device A,
import it on device B. Merging (`lib/sync.js`) is append-only and safe:

- Same event id + hash on both sides → duplicate, skipped.
- One chain is a prefix of the other (normal case) → fast-forward to the
  ahead snapshot. Events are never rewritten or re-sealed.
- Both sides wrote after a common point → merge **refuses**, reports both
  sides, local khata untouched. Reconcile by hand (re-enter the few entries
  on one device) — a hash chain must never be silently rewritten.
- Tampered files fail chain verification and are rejected.

Phone/PIN authentication for a future server transport is the on-device PIN
already gating the encrypted snapshot; sync files deserve backup-level care
(they contain the whole khata). A hosted sync server (accounts, transport,
conflict-safe replication) remains future work — the payload format here is
the contract it would speak.

## Pilot metrics

Reports → **Pilot metrics (30 days)**: entries/day, active customers,
outstanding, fix rate (corrections + undos per money entry — the ledger’s
own wrong-write signal), promise kept/broken/open. Computed on-device from
ledger facts only.

Still human-owned (not code): 3–5 shopkeeper interviews, usability
sessions, native Kannada review, the recorded voice test set
(quiet/fan/street/crowd), real-device passes (Android Chrome, iOS Safari),
and the 10-shop pilot itself.
