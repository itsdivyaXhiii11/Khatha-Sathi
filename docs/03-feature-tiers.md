# Feature tiers and the cut order

Four tiers. Every feature belongs to exactly one. When time is short we cut from the bottom of the
cut order, never by "we'll do a bit of everything".

## Core — without this there is no product

| # | Feature | Where it is today |
|---|---|---|
| C1 | Voice *or* typed add of udhaar | `main.jsx`, `nluParser.js` |
| C2 | Repay (payment) entry | `nluParser.js` (`payment`) |
| C3 | Derived balance per customer + shop total | `ledger.js` |
| C4 | Review-before-save screen (edit name/amount/type/note) | `main.jsx` review stage |
| C5 | Ledger list, per-customer history, delete/undo | `main.jsx`, `ledger.js` |
| C6 | Persistence across reloads | `localStorage` |
| C7 | Honest degradation: no mic / no key → typed still works | `speech.js` `voiceStatus()` |
| C8 | Kannada, Hindi, English input | `kn` digits + number words (script/roman, compounds, fractions) |
| C9 | CSV export | `toCSV` |

Core's C8 Kannada words now exist; the §8 targets still need the recorded test set (Phase 1 exit criteria, `npm run phase1:status`).

## Trust — without this they stop using it after the first mistake

| # | Feature | Why it matters |
|---|---|---|
| T1 | Disambiguation question when two customers match (D2) | one wrong write costs a customer |
| T2 | Read-back confirmation before save (G1) | shopkeeper must hear what was recorded |
| T3 | Edit-after-save with audit trail (C-gap, §6) | typo at the counter is normal |
| T4 | Backup / restore JSON file | phone loss = business loss |
| T5 | "Who changed what, when" visible on an entry | settles disputes with the customer |
| T6 | Per-customer statement to share (image/PDF) | proof for the customer, not just the shop |
| T7 | Data stays on device (no server in v1) | stated promise in consent |
| T8 | Blocking of duplicate entries within 60 s | double-tap / repeated voice |

## Smart — the reason they'd tell another shopkeeper

| # | Feature | Notes |
|---|---|---|
| S1 | Reminders to yourself for overdue balances | already prototyped in `Reminders.jsx` |
| S2 | Insights: best/worst debtors, weekly trend | `analytics.js`, `Charts.jsx` |
| S3 | Item memory ("atta aur tel" suggests last price) | needs entry-item model |
| S4 | Credit-readiness score from payment history | no lender integration in pilot |
| S5 | Spoken answers in the customer's language (TTS) | browser TTS today |
| S6 | Collections walk-list ordered by balance × age | |

## Proof — evidence the thing works, for judges/investors

| # | Feature | Notes |
|---|---|---|
| P1 | 60-utterance benchmark with per-noise scores | Phase 10, scaffold in `testset/` |
| P2 | Shareable tracking link / statement | `shareTrack` exists |
| P3 | Pilot with 10 shops, 2 weeks, measured | Phase 15 |
| P4 | Tamper-evident entry log (hash chain) | overkill for pilot, cheap to add |
| P5 | UPI reconciliation (payment actually landed) | needs UPI sandbox |

## Cut order (cut from the top)

1. P5, P4, P3, P2, P1 — Proof beyond the benchmark
2. S6, S4, S3, S2, S1 — Smart, keeping only S1 if reminders are the demo moment
3. T8, T7, T6 — Trust nice-to-haves
4. **Hard floor — never cut:** C1–C7, T1, T2, T3, T4, plus the consent/opt-out in
   [04-privacy-consent.md](04-privacy-consent.md)

Rule of thumb: if a cut makes a *wrong balance possible*, it is not a cut, it's a bug.

## What ships at each tier (used to write the demo script)

- **Core only:** speak → review → save → see balance → export CSV. Typed fallback demoed on purpose.
- **+Trust:** say "Shanti ka do sau udhaar" twice, get asked *Shanti or Shanta*, confirm, then edit
  the amount after saving and show the audit line. Restore from backup.
- **+Smart:** one screen of insights and one reminder fired.
- **+Proof:** the noise matrix from the test set on one slide, and one pilot shop's real numbers.
