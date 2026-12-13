# The board — 15 phases

Source of truth: [`scripts/issues.json`](../scripts/issues.json). Applied with
`node scripts/create-issues.mjs` (idempotent). Phase titles after 1 are proposals — edit
`issues.json` and re-run; nothing is deleted, so rename on GitHub if you change your mind.

| Phase | Title | Tier | Labels |
|---|---|---|---|
| 1 | Foundation & spec | core | `needs-human` |
| 2 | Ledger core hardening: model, undo, duplicate guard | core | `sev-1` none |
| 3 | Gnani STT/TTS behind a safe proxy | core | `needs-human` |
| 4 | NLU v2: intents, disambiguation, item notes | core | `sev-1` |
| 5 | Corrections with an audit trail | trust | |
| 6 | Balance & statement queries | core | |
| 7 | Reminders & collection flow | trust | |
| 8 | Backend & multi-device sync | trust | `needs-human` |
| 9 | Kannada depth: words, script, voice | core | `needs-human` |
| 10 | Noise benchmark & eval harness | proof | |
| 11 | Offline-first & data safety | trust | |
| 12 | Proof: sharing, receipts, tamper-evident log | proof | |
| 13 | Smart: insights & credit readiness | smart | |
| 14 | WhatsApp/SMS reminders + UPI reconciliation | proof | `needs-human` |
| 15 | Pilot hardening & launch with 10 shops | proof | `needs-human` |

## Labels

`phase:1`…`phase:15` · `tier:core|trust|smart|proof` · `type:spec|feature|infra|voice|nlu|data` ·
`needs-human` (field work, signup, native speaker) · `sev-1` (can write a wrong balance) ·
`p0|p1|p2`.

## How we work the board

- One phase in progress at a time. Phase issues stay open until their exit criteria are met.
- Anything that can write a wrong balance is `sev-1` and jumps the queue.
- `needs-human` items are the ones I (the agent/solo dev) cannot close: interviews, recordings,
  vendor signups, native-speaker review, legal read.
- At each phase gate, revisit [03-feature-tiers.md](03-feature-tiers.md): cut from the top of the
  cut order, never add scope.

## Phase 1 exit checklist

- [x] Spec with testable criteria and 5 flows
- [x] Feature tiers + cut order
- [x] Test-set protocol, 20 prompts, 60-row manifest, validator in CI
- [x] Consent & privacy draft
- [x] Risk register
- [x] Keys checklist
- [x] Branch rules, CI, PR template, this board
- [ ] 3–5 interviews done (`interviews/<slug>.md`; measure with `npm run phase1:status`)
- [ ] 60 recordings annotated
- [ ] Vendor keys/sandboxes requested
- [ ] Native Kannada review
