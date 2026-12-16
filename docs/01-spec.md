# Acceptance spec — core flows

Version 0.1 · Phase 1 · Owner: product
Status: **reviewed after Phase 5**. Historical GAP notes now name the phase and code that closed them.

## 1. Who this is for

A kirana owner in Bengaluru, 28–55, running a single shop with 40–300 regular udhaar customers.
They already keep a paper khata. They speak Kannada with customers, Hindi/Hinglish with family and
suppliers, and enough English for numbers and UPI. They are standing at the counter, mid-transaction,
often with a queue, a fan, traffic and customers talking. **They will not type much and will not
navigate menus.** One hand, one sentence, done.

Primary job: *record and recall who owes what, without losing money or a customer's trust.*

## 2. Vocabulary (use these words in code and UI)

- **udhaar** — credit given to a customer (increases balance)
- **payment / jama** — money received (decreases balance)
- **entry** — one immutable ledger row: `{id, customer, amount, type, note, date, ts}`
- **draft** — parsed entry not yet saved; editable
- **balance** — derived sum, never stored (replay-derived in `src/ledger/derive.js`)

## 3. Global rules (apply to every flow)

| ID | Rule | Verify |
|---|---|---|
| G1 | No entry is written without an explicit confirm step (voice read-back or tap). | `main.jsx` review stage |
| G2 | Balance is always derived from entries; deleting an entry can never leave a stale total. | unit test |
| G3 | Amounts are whole rupees ≥ 1; ≠ 0; `Math.round` before save. | `addEntry` throws on invalid |
| G4 | A wrong-customer write is **Sev-1**. When unsure, ask; never guess silently. | eval + review |
| G5 | Every write is reversible from the same screen (undo). | `deleteEntry` + toast |
| G6 | Typed input is always available and must reach feature parity with voice. | manual |
| G7 | If STT is unavailable or the key is missing, the app says so and stays usable. | `voiceStatus()` |
| G8 | Transcript is shown to the user before save and stored with the entry. | Done — shown in `ConfirmSheet`, stored as `event.data.transcript` |

## 4. Flow A — Add udhaar

**Utterance:** "Ramesh ka teen sau chaalis udhaar" / "ರಮೇಶನಿಗೆ ಮುನ್ನೂರ ನಲವತ್ತು ಉಧಾರ" / "three forty on Ramesh's khata"

| ID | Given | When | Then |
|---|---|---|---|
| A1 | A known customer and a parsable amount | the sentence is captured | draft has `intent=udhaar`, `customer`, `amount`, `type=udhaar` |
| A2 | Any add | draft is shown | amount, customer, note and transcript are visible and editable before save |
| A3 | Draft is confirmed | save is tapped | one entry appended; balance for that customer increases by exactly the amount |
| A4 | A name not in the customer list | parsed | customer is created with that spelling, flagged "new customer" for confirmation |
| A5 | Amount in words (Hindi/Hinglish, incl. `dedh sau`, `dhai hazaar`, `sadhe teen sau`) | parsed | numeric amount matches the spoken value |
| A6 | Digits in Latin, Devanagari or Kannada | parsed | same numeric amount |
| A7 | Item mentioned ("atta aur tel ke liye") | parsed | item phrases are kept as `items[]` (≤ 20 × 40 chars), shown/editable before save; amount unaffected |
| A8 | Amount missing or intent unclear | parsed | draft is flagged with a plain-language issue; nothing is saved |
| A9 | Two customers could match the name | parsed | Done — asks "Shanti ya Shanta?"; `src/nlu/customers.js` never picks the higher score |

**Acceptance:** A1–A8 pass on the recorded test set at the targets in §8. A9 is required before pilot.

## 5. Flow B — Repay

**Utterance:** "Ramesh ne pachaas diye" / "ಲಕ್ಷ್ಮಿ ಇನ್ನೂರು ಹಿಂದಿರುಗಿಸಿದರು" / "Meena paid one hundred"

| ID | Given | When | Then |
|---|---|---|---|
| B1 | Known customer + amount + paid/chukaaya/wapas/diye/jama | parsed | draft `intent=payment`, `type=payment` |
| B2 | Payment larger than the balance | confirmed | Done — allowed and surfaced as an advance in Home, Ask and Customers; not clamped |
| B3 | Partial payment | confirmed | balance decreases by exactly the amount, entry retained |
| B4 | Ambiguous "diya" with no amount | parsed | issue "Amount nahi mila"; no save |
| B5 | Payment saved | shown | read-back "Ramesh, pachaas jama. Baaki do sau nabbe." |

## 6. Flow C — Correct

Two different corrections; both are Core, not nice-to-have.

**C-before-save (edit draft):** change customer, amount, type or note on the review screen; issues
clear on edit; save writes the corrected values.

| ID | Given | When | Then |
|---|---|---|---|
| C1 | A draft on screen | amount is edited | amount updates, `issues` cleared |
| C2 | A draft on screen | customer is edited | entry is attributed to the edited customer only |
| C3 | "galat hai, hata do" said instead of a new entry | parsed | app asks which entry; never guesses |
| C4 | A saved entry is wrong | delete/undo used | entry removed; balance recomputed; action reversible for 10 s |

**Closed in Phase 5/7:** saved-entry corrections are append-only `correction` and `undo` events
pointing at the original. The original and every change stay visible in `/audit` and on the
customer's history. Nothing is deleted or overwritten.

## 7. Flow D — Disambiguate

| ID | Given | When | Then |
|---|---|---|---|
| D1 | Exactly one customer matches | parsed | proceed without asking |
| D2 | Two customers within the fuzzy threshold | parsed | ask a yes/no or pick-one question; **nothing saved** until answered |
| D3 | No match but a plausible new name | parsed | offer "Naya customer: Rakesh?" |
| D4 | Name never resolvable | parsed | block save, let user open the customer list |

**Closed in Phase 4:** `resolveCustomer` returns `ambiguous` with candidate names, and both the
voice gate and the Ask screen ask the shopkeeper to choose. Ties are never silently resolved.

## 8. Flow E — Balance query

**Utterance:** "Ramesh ka kitna baaki hai" / "ಒಟ್ಟು ಎಷ್ಟು?" / "how much does Shanti owe"

| ID | Given | When | Then |
|---|---|---|---|
| E1 | A customer is named | asked | answer = derived balance for that customer, spoken and shown |
| E2 | No customer named ("aaj ka total") | asked | answer = total outstanding across customers + count of debtors |
| E3 | Balance is zero | asked | says "hisab clear" / "zero", not an error |
| E4 | Query asked | answered | no entry is written; ledger unchanged |
| E5 | Query mentions a customer who doesn't exist | asked | says so and offers to add |

## 9. Non-functional targets (judged in Phase 10)

| Metric | Quiet | Fan | Street | Crowd |
|---|---|---|---|---|
| Intent accuracy (5 flows) | ≥ 97% | ≥ 95% | ≥ 90% | ≥ 85% |
| Amount exact match | ≥ 99% | ≥ 97% | ≥ 94% | ≥ 90% |
| Customer match (after one clarification allowed) | ≥ 98% | ≥ 96% | ≥ 92% | ≥ 88% |
| Wrong-customer writes | 0 | 0 | 0 | 0 |
| End-to-end voice→draft p95 | ≤ 2.0 s (cloud STT) / ≤ 1.0 s (browser) | | | |
| Undo available after any write | 100% | | | |

Definitions: **intent accuracy** = correct flow + correct customer + correct amount. Partial credit is
not used to hit a target. Scoring rules in [02-test-set.md](02-test-set.md#scoring).

## 10. Out of scope for the pilot (say no now)

Multi-shop accounts, GST/invoicing, inventory, credit scoring that talks to lenders, customer-facing
app, automatic UPI reconciliation, syncing two phones. These are Smart/Proof tier and are cut first
(see [03-feature-tiers.md](03-feature-tiers.md)).

## 11. Definition of done for this spec

- 3–5 interviews confirm the vocabulary and the two corrections in §6 are real.
- Each GAP has an issue on the board with a phase.
- A non-engineer can read §4–§8 and say whether a build is acceptable.
