# Phase 6 — App shell, onboarding and voice-first entry

This phase turns the ledger engine and NLU from Phase 3–4 into the shopkeeper app. It is the
first build that a new user can open, set up, and record an entry in — without help, in under a
minute.

Run it:

```bash
npm install
npm start          # http://localhost:3000
npm test           # 104 tests (62 ledger, 30 NLU, 12 app)
npm run build      # dist/index.html + dist/ledger.html
```

`http://localhost:3000/?demo=1` opens a seeded 30-customer / 300-entry demo and skips onboarding.
Demo writes stay in memory, so they never touch the real shop book. Without `?demo=1`, a fresh
install starts with an empty, real ledger.

---

## 1. Done criteria and how this phase meets them

> **A new user records a first entry within one minute without help.**

The measured path is:

1. Open the app (welcome).
2. Pick Kannada / Hindi / English.
3. Type the shop name.
4. Set a 4-digit PIN.
5. Allow the microphone (or skip).
6. Three voice examples (udhaar, payment, balance).
7. Tap **Start recording**, speak one sentence, confirm the card.

Every step has one primary action and the tutorial uses the same phrase the Home empty state
shows. The confirmation card is the only place a write happens. During browser verification a
fresh profile completed this path and reached a recorded ₹340 entry; the shop then showed
“Total to collect ₹340” and “1 customer has a balance”.

Additional acceptance evidence:

| Check | Evidence |
|---|---|
| Home total, overdue and recent entries | seeded demo + fresh entry both verified at 390 × 844 |
| Two big amount buttons when the parser is unsure | “Ramesh ka do sau ya teen sau udhaar” → ₹200 / ₹300 buttons |
| Undo is a correction, not a delete | Home row → undo bar → `undo` event; chain still verifies |
| PIN lock survives reload | hashed PIN in settings, lock screen on reload, unlock with same PIN |
| PWA shell | `manifest.webmanifest`, SVG icon, service worker, offline fallback |
| Trilingual copy | `missingKeys()` returns `{ hi: [], kn: [] }` and is asserted in tests |

Browser verification was done with headless Chrome (CDP) at 390 × 844 @2x. Screens exercised:
onboarding (all six steps), first entry through typed fallback, Home empty/recorded, Customers
list and detail, Ask, Reports, voice overlay, normal confirmation, ambiguous-amount confirmation,
lock and unlock.

---

## 2. Where the code lives

```
src/app/
  main.jsx                 React root + production service-worker registration
  App.jsx                  flow controller: voice → parse → confirm/balance, routing shell
  store.jsx                ledger + settings provider, derived totals/customers, writes
  styles.css               warm-paper app UI built on design/tokens.css
  lib/
    i18n.js                kn / hi / en dictionary + missingKeys() guard
    settings.js            localStorage settings, PIN hash/verify
    speech.js              Web Speech wrapper + typed fallback + TTS
    feedback.js            haptics + quiet Web Audio cues
    draft.js               parser output → editable confirmation draft
    format.js              rupee formatting, relative days, merged customer rows
    router.js              tiny hash router
  components/
    Button.jsx Sheet.jsx Toast.jsx Avatar.jsx LanguageToggle.jsx
    BottomNav.jsx VoiceOverlay.jsx ConfirmSheet.jsx BalanceSheet.jsx
  screens/
    Onboarding.jsx Home.jsx Customers.jsx Ask.jsx Reports.jsx LockScreen.jsx
```

Phase 3's engine (`src/ledger/`) and Phase 4's parser (`src/nlu/`) are used as-is. Phase 6 only
adds app-level data that is not part of the event chain: customer profiles, shop name, language
and PIN preferences.

`index.html` points at `/src/app/main.jsx`. The old dark prototype was removed in the
repo cleanup (see git history); `ledger.html` is still the developer inspector.

---

## 3. Architecture and data flow

### One provider, one source of truth

`src/app/store.jsx` creates the ledger once:

- `?demo=1` → in-memory `createLedger` with `buildSeed()`.
- otherwise → `createLocalLedger({ seed: () => emptySeed(shopName) })`.

The provider subscribes to ledger events and bumps a version counter. Everything else is derived
from the event log on each change:

- `getBalances()` → customer balances, ageing buckets, last activity.
- `getTotals()` → outstanding, advances, net, debtors.
- `getAgeing()` → shop-wide buckets.
- `getEvents()` → the raw log used by Home/history.
- `getCustomers()` → every saved profile, including ones with no entries yet.

`mergeCustomerRows()` in `lib/format.js` joins profiles with balances for the Customers screen.
This matters because `getBalances()` can only know customers who already have an event.

Settings live under `ks-settings-v1` and are never written in demo mode. The ledger itself keeps
using the Phase 3 storage key. A reset removes both and reloads.

### Voice flow

```
mic tap
  → VoiceOverlay listening (live interim transcript)
  → stop / end
  → parseEntry(text, { customers, now })
  → balance?      → BalanceSheet (read-only answer)
  → unsupported?  → overlay error + typed fallback
  → otherwise     → buildDraft() → ConfirmSheet
  → Yes           → addCustomer (if new) → append(type, data) → Home + toast
```

`lib/draft.js` is the only bridge the UI has to parser internals. It produces:

- `type` (`credit` / `payment` / `writeoff`) and whether the intent was understood,
- a customer (`id`, or a new name, or `null`),
- `amount` and `amountOptions` (all distinct parsed amounts),
- `needs` (`intent`, `customer`, `amount`),
- `unsupported` for undo/correct intents that the card cannot record yet.

The ConfirmSheet never writes. It edits a local copy (type toggle, customer picker, amount,
note/write-off reason) and calls back only when the shopkeeper taps **Yes, record it**.

### Recording and new customers

- Existing customer → `append(type, { customerId, amount, source: 'voice', note? })`.
- New name → `addCustomer({ name })` first, then append with the returned id. `addCustomer` is
  idempotent for exact normalized names and aliases, so a double tap cannot create twins.
- Write-off → requires a short reason, stored as `data.reason`.
- The event keeps the transcript when the entry came from voice, so the audit trail explains it.

### Undo

Home's recent rows expose Undo. It appends an `undo` event pointing at the original. The row is
shown struck through rather than hidden, and the hash chain still verifies because no earlier
byte changed. The same pattern is used by the Phase 3 inspector.

---

## 4. Screen notes

### Onboarding (6 steps)

1. **Welcome** — one sentence, one chat example, one button.
2. **Language** — Kannada, Hindi, English as large script cards; changeable later from the header.
3. **Shop name** — optional; falls back to “My shop”.
4. **PIN** — custom keypad, exactly four digits, shown as four dots. Stored only as
   `sha256('khatha-sathi:pin:' + pin)`.
5. **Microphone** — uses `getUserMedia` to trigger the browser prompt, then releases the track.
   Denied/unsupported still continues: typing is always available.
6. **Tutorial** — three examples (udhaar, payment, balance), each with a “Hear it” TTS button.
   **Start recording** finishes onboarding and opens the voice overlay immediately.

### Home

- Dark hero: total to collect, debtors count, advance, verified-chain chip, and a mic prompt.
- Overdue card only when `d31_60 + d60p > 0`; red is used only here and for overdue customer rows.
- Recent money entries with relative day, signed amount, and per-row Undo confirmation.
- Empty state is the first-run teacher: example sentence, **Speak my first entry**, and
  **Type instead**.

### Voice overlay

- Full-screen ink panel, saffron orb (saffron is reserved for the mic/listening state).
- Labels: listening → thinking → confirm; live transcript; waveform while listening.
- Tap X or “Tap to cancel” aborts recognition. Nothing is written on cancel.
- Typed fallback is always one tap away and becomes the primary control when the browser has no
  Web Speech API or the mic is blocked.

### Confirmation card

- Large type selector, customer row/picker (with suggestions and “add as new”), amount.
- If the parser heard two amounts, the two largest candidates become large buttons, and the
  amount field is highlighted with the saffron “which amount?” treatment.
- Otherwise four quick amounts are shown.
- Note field; write-off requires a reason.
- **Change** closes without writing; **Yes, record it** is the commit.

### Customers

- Search across name, aliases and phone.
- Rows merge profiles + balances, sort by balance then recency, and mark 30+ day money in red.
- Detail shows balance, entry count, ageing bars, history, and “Give udhaar” / “Take payment”
  buttons that open a prefilled confirmation card.

### Ask and Reports

- Ask resolves a customer from a typed question with the Phase 4 resolver and shows the live
  balance; ambiguous names become tappable candidates.
- Reports shows outstanding/advances/net/debtors, shop ageing, hash-chain status, CSV and JSON
  downloads, large-text toggle, lock-now, and reset.

---

## 5. Language, formatting and feedback

- All UI copy goes through `t(lang, key, vars)` in `lib/i18n.js`. English is the fallback; a
  missing translation shows a real sentence, not `undefined`.
- `missingKeys()` is asserted in `tests/app.test.js`, so adding a key without Kannada/Hindi copy
  fails CI.
- Languages: `kn`, `hi`, `en`; speech locales `kn-IN`, `hi-IN`, `en-IN`.
- Rupees use `Intl.NumberFormat('en-IN')` → `₹1,24,000`.
- Days are calendar-aware (“today”, “yesterday”, “N days ago”).
- Haptics use `navigator.vibrate` where available; success/error/mic cues are short Web Audio
  tones. Both are best-effort and wrapped so unsupported browsers never break an action.
- Large-text mode sets `data-large` on `<html>` and scales the type tokens from `tokens.css`.

---

## 6. PWA and offline

Hand-written, no plugin:

| File | Purpose |
|---|---|
| `public/manifest.webmanifest` | name, standalone display, portrait, warm theme, SVG icon |
| `public/icon.svg` | ledger mark + saffron mic, works as `any maskable` |
| `public/sw.js` | precaches the shell; network-first navigation; stale-while-revalidate assets |

The service worker is registered only in production builds (`import.meta.env.PROD`), so Vite
dev HMR is never cached. Vite copies the three files into `dist/`; `npm run build` output was
checked to contain `manifest.webmanifest`, `sw.js`, and `icon.svg`.

Privacy: no network calls are needed to record, read or export. Voice uses the browser's speech
engine; the app itself sends nothing.

---

## 7. Tests added in this phase

`tests/app.test.js` (12 tests) covers:

- `addCustomer`: creation, normalized-name dedupe, alias dedupe, unique ids, empty-name rejection.
- persistence of a new profile through `createLocalLedger`.
- `updateShop` validation and emission; `getCustomers` includes profiles with no events.
- `buildDraft`: confident entry, ambiguous amount options, missing customer, new customer,
  unsupported undo, balance intent.
- customer matching suggestions and exact alias lookup.
- i18n completeness and interpolation across all three languages.
- Indian rupee grouping, calendar-aware relative days, initials.
- `mergeCustomerRows` for a profile with no events.
- PIN hashing/verification and settings persistence without storing raw digits.

`npm test` → **104 passing**. `npm run build` → success; the existing ledger inspector remains a
separate bundle.

---

## 8. Known limits (deliberately outside Phase 6)

- Voice undo/correction is not recorded through the card yet; Home's Undo button covers undo.
- No reminders or WhatsApp/SMS sending; Reports only exports.
- Browser speech quality varies by device; typed fallback is the guaranteed path.
- Customer edit/delete and multi-device sync are not part of this client-only phase.
- The old dark prototype was removed; the shipped shell is `src/app/` (plus `src/landing/`).
