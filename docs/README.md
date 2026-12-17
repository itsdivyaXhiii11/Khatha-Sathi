# Khatha-Sathi — Phase 1: Foundation & Spec

Everything in this folder is the paper trail for Phase 1. Code lives in `src/`; this folder
answers *what we are building, for whom, and how we will judge it*.

| Doc | Answers |
|---|---|
| [01-spec.md](01-spec.md) | Acceptance spec for add, repay, correct, disambiguate, balance. Testable criteria + targets. |
| [02-test-set.md](02-test-set.md) | How the 60-utterance, 3-language, 4-noise, 3-speaker set is recorded, stored and scored. |
| [03-feature-tiers.md](03-feature-tiers.md) | Core / Trust / Smart / Proof, plus the exact cut order when time runs out. |
| [04-privacy-consent.md](04-privacy-consent.md) | What is stored, who is contacted, how opt-out works, consent script. |
| [05-risks.md](05-risks.md) | Top risks, one mitigation each, owner and trigger. |
| [06-keys-and-access.md](06-keys-and-access.md) | Gnani, LLM, WhatsApp/SMS, UPI — what to request, cost, free path, status. |
| [07-branch-rules.md](07-branch-rules.md) | Trunk-based flow, naming, review and CI gates. |
| [08-design-system.md](08-design-system.md) | Tokens, type, components, screen×state matrix, voice persona, large-text mode. |
| [09-usability-test.md](09-usability-test.md) | 3-tester protocol, tasks, screen-naming gate, fix rules. |
| [board.md](board.md) | The 15 phases as issues, with Phase 1's checklist. |
| [15-everyday-power.md](15-everyday-power.md) | Everyday power features. |
| [16-offline-data-safety.md](16-offline-data-safety.md) | PWA, backups, storage failure handling and PIN-on-launch. |
| [17-chotu-local.md](17-chotu-local.md) | Optional local Chotu assistant, Gnani speech, ECAPA voice lock and “Hey Chotu”. |
| [19-analytics-qa.md](19-analytics-qa.md) | Phase 3: unified Ask/Chotu analytics Q&A (deterministic engine, en/hi/kn).
| [18-credit-intelligence.md](18-credit-intelligence.md) | Phase 13: reliability score, safe credit check, settlements, forecast, Learn Your Shop — same rules in JS and the Python backend. |
| [19-sync-and-receipts.md](19-sync-and-receipts.md) | PWA↔backend mirror sync (fast-forward only) and queued-receipt delivery via the relay. |
| [17-phase0-foundation.md](17-phase0-foundation.md) | Phase 0: secret handling, env matrix, service contracts/fakes, frozen data model v1. |
| [22-field-validation-kit.md](22-field-validation-kit.md) | One-visit runbook + evidence templates for interviews, usability test, and native Kannada review (studies not run yet). |

## Phase 1 status

Human-only work is tracked as `needs-human` issues on the board. Code/artifact work is done here.

| Item | Artifact | Status |
|---|---|---|
| Interview 3–5 kirana owners | [02-test-set.md §Field protocol](02-test-set.md#field-protocol) + `interviews/` + [22-field-validation-kit.md](22-field-validation-kit.md) | **todo (human)** — kit ready, studies not run |
| Acceptance spec | [01-spec.md](01-spec.md) | done |
| 60-utterance test set scaffold | [`testset/`](../testset) | scaffold done, **recordings todo (human)** |
| Feature tiers + cut order | [03-feature-tiers.md](03-feature-tiers.md) | done |
| Keys & access | [06-keys-and-access.md](06-keys-and-access.md) | checklist done, **signups todo (human)** |
| Repo, compose, branches, board | this repo, [07-branch-rules.md](07-branch-rules.md), [board.md](board.md) | done |
| Consent & privacy rules | [04-privacy-consent.md](04-privacy-consent.md) | draft, needs legal read |
| Top risks | [05-risks.md](05-risks.md) | done |

**Done when** the remaining `needs-human` rows above (recordings, signups) have evidence attached
to their issues and `npm run testset:validate` passes on a fully recorded manifest.

## Phase 2 status — UX research & design system

| Item | Artifact | Status |
|---|---|---|
| 16 wireframes (brief listed 15, plus confirmation card) | [`design/wireframes.html`](../design/wireframes.html) | done |
| Design tokens | [`design/tokens.css`](../design/tokens.css) + [08 §2](08-design-system.md#2-tokens) | done |
| Components + every state | [`design/components.html`](../design/components.html) | done |
| Screen × state matrix (16 × 7) | [08 §4](08-design-system.md#4-screens--states-matrix) | done |
| Voice persona, sound cues | [08 §5](08-design-system.md#5-voice-persona) | done |
| Large-font / low-literacy mode | [08 §6](08-design-system.md#6-large-font--low-literacy-mode), `Aa+` in the prototype | done |
| Clickable core flow | [`design/prototype.html`](../design/prototype.html) | done |
| Test with 3 non-technical people | [09-usability-test.md](09-usability-test.md) + [09-usability-results.md](09-usability-results.md) | **todo (human)** — template ready, not run |
| Kannada copy review of the persona lines | 08 §5 + [kannada-review-results.md](kannada-review-results.md) | **todo (human, native speaker)** — packet ready, not run |

⚠ The dark theme in `src/theme.css` is superseded by these tokens. Migration happens per screen in
Phase 3; the prototype is the reference, not `src/`.

## Phase 3–6 status — engine to app

| Phase | Artifact | Status |
|---|---|---|
| 3 — Tamper-evident ledger engine | [10-ledger-engine.md](10-ledger-engine.md), `src/ledger/` | done |
| 4 — Deterministic numbers + NLU | [11-nlu.md](11-nlu.md), `src/nlu/` | done |
| 6 — App shell, onboarding, voice entry, PWA | [12-app-shell.md](12-app-shell.md), `src/app/` | done, browser-verified |
| 5 — Voice loop, confidence gate, read-back | [13-voice-loop.md](13-voice-loop.md), `src/app/lib/voice/` | done (relay/Gnani key needed for real STT/TTS; text-baseline noise recorded) |
| 7 — Customers, corrections, audit trail | [11-nlu.md](../README.md), `src/app/screens/Customers.jsx` | done |
| Core khata frontend gate (list/detail/confirm/audit) | `src/app/screens/Customers.jsx`, `src/app/components/ConfirmSheet.jsx`, `src/app/screens/AuditTrail.jsx` | done — search (name/alias/phone), ageing filters, detail with dispute state, edit/merge, privacy-safe anonymize (PII erased, hash chain intact; hash-committed transcripts stay, disclosed in UI), confirmation sheet with ambiguous choices + write-off reason + PIN gate, audit detail with actor/source/hash/prev/transcript. Voice and typed paths share `handleVoiceText` → same confirmation → same ledger result |
| 8 — Security, offline, accessibility foundations | [14-trust-layer.md](14-trust-layer.md), `src/app/lib/crypto.js` | done (encrypted ledger at rest; Vercel deploy gated on Vercel authorization) |
| 9 — Trust layer: receipts, disputes, staff mode, speaker enrollment | [14-trust-layer.md](14-trust-layer.md), `src/app/screens/DisputesInbox.jsx` | done (receipts queued locally; real WhatsApp/SMS send needs a backend relay) |
| 10 — Everyday power: statements, bahi import, supplier khata, bulk review | [15-everyday-power.md](15-everyday-power.md), `src/app/screens/{Statement,BahiImport,Suppliers}.jsx` | done (statements via customer detail; bahi + suppliers via Reports; OCR best-effort with paste fallback) |
| 11 — Offline-first & data safety | [16-offline-data-safety.md](16-offline-data-safety.md), `src/app/lib/backup.js`, `src/app/lib/storage.js` | implemented; manual airplane-mode sign-off remains |
| 12 — Chotu local companion | [17-chotu-local.md](17-chotu-local.md), `services/chotu/`, `src/app/screens/Chotu.jsx` | implemented; wake phrase uses the relay/browser speech service, or a trained local model for fully offline wake |
| 13 — Credit intelligence | [18-credit-intelligence.md](18-credit-intelligence.md), `src/app/lib/credit.js`, `backend/` | done; JS↔Python parity checked, native-speaker check of settlement wording remains |
| Backend sync + receipt drain | [19-sync-and-receipts.md](19-sync-and-receipts.md), `src/app/lib/sync.js`, `POST /api/shops/{id}/sync` | done; mirror sync is fast-forward-only (conflicts refused), receipts send via relay when provider keys are configured |
| 14 — Reminder calls & notifications | [19-reminder-calls.md](19-reminder-calls.md), `src/app/lib/reminders.js`, `src/app/components/ReminderCall.jsx` | done (in-app voice calls + browser notifications; real telephony/Web Push sending needs a backend) |
| 15 — Offline, sync & pilot hardening | [20-offline-sync-pilot.md](20-offline-sync-pilot.md), `src/app/lib/sync.js`, `src/app/lib/pilot.js` | done (pending-write indicator, offline self-check, append-only sync merge, pilot metrics; airplane-mode pass, recordings, interviews & pilot remain human tasks) |

`npm test` covers all layers. `npm run build` emits the app shell plus the developer ledger
inspector (`dist/ledger.html`, `noindex`, intentionally not linked in the shopkeeper UI).

## Phase 1–5 visibility check

Everything built through Phase 5 has a user-facing or developer-facing place to inspect it.

| Phase | Built artifact | Where to see it |
|---|---|---|
| 1 | Spec, tiers, privacy, risks, 60-row test manifest | `docs/`, `testset/manifest.csv`; human recordings/interviews still pending |
| 2 | Tokens, 16 wireframes, component gallery, clickable prototype, large-text mode | `design/*.html`; large-text switch in **Reports → Large text** |
| 3 | Tamper-evident ledger, derived balances, append-only audit | Home balances, **Reports → hash chain**, `/audit`, `dist/ledger.html` |
| 4 | Deterministic numbers, disambiguation, item notes | **Ask** tab; voice confirmation sheet shows transcript, items, note before save |
| 5 | Confidence gate, read-back, correction/undo by voice | Bottom-nav mic and Home mic; typed fallback in the voice overlay |

`design/` and `ledger.html` are proof/developer artifacts, not shopkeeper screens. The app's
own entry points are Home, Customers, Ask, Reports, Audit and Settings.

## Phase 6–10 visibility check

Everything built through Phase 10 is reachable in the app (verified in-browser).

| Phase | Built artifact | Where to see it |
|---|---|---|
| 6 | App shell, onboarding, PWA, bottom nav + mic | Home / Customers / Ask / Reports tabs |
| 7 | Customers, corrections, audit trail, voice edit/merge, ageing buckets | Customers tab + detail; **Reports → hash chain → Audit** |
| 8 | Encrypted ledger at rest, PIN gate, offline boot, large-text | Lock screen on PIN set (Settings); large-text switch in Reports |
| 9 | Receipts log, disputes inbox, staff mode, speaker enrollment | Settings sections; **Home dispute banner → `/disputes`** |
| 10 | Statements (WhatsApp/print), bahi import, supplier khata, bulk review, itemized entries | **Customer detail → Statement**; **Reports → Bahi import / Supplier khata**; bulk phrases open the review list |

Still gated on humans/infra (not code): real WhatsApp/SMS send needs a backend relay;
Vercel deploy needs the repo owner's Vercel authorization; Gnani needs its key/relay.

## What this prototype is, honestly

- React + Vite PWA; the ledger lives in IndexedDB (with an encrypted local snapshot when PIN is
  enabled). An optional Python backend mirrors it fast-forward-only, and an optional local Chotu
  companion runs on `127.0.0.1:8790` for speech, command understanding and Paytm MCP tools.
- The core voice loop uses browser Web Speech API or the Gnani relay. Chotu can also use Gnani
  STT/TTS and local SpeechBrain voice verification; see [17-chotu-local.md](17-chotu-local.md).
  Keys remain in ignored local storage and are never read from browser `VITE_*` variables (see
  [17-phase0-foundation.md](17-phase0-foundation.md)).
- Parsing is deterministic (`src/nlu/parse.js`) with an optional strict LLM cross-check, not open-ended generation.
  Paytm MCP has an explicit mock mode (`PAYTM_MCP_MOCK=1`) with fake data and no real money; real
  mode needs a merchant account with MCP access.
- So Phase 1's spec describes the *target* product; gaps against today's code are marked
  **GAP** so we don't claim behaviour we haven't built.
