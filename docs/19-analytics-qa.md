# 19 — Phase 3: unified voice/text assistant with analytics Q&A

One deterministic analytics engine (`src/app/lib/analyticsQa.js`) serves the Ask
screen, the voice overlay (STT text), and Chotu's offline fallback — so the same
question returns identical numbers by voice and by text, in English, Hindi and
Kannada. Gnani (when configured) handles STT/TTS transport only; Groq, in Chotu,
may propose structured intent; **numbers are always computed locally** from
`replay()` effective events (corrections and undos applied). Anything the engine
cannot compute answers “I cannot calculate that yet” — never an invented number.

## Questions it can answer

| id | Example | Computation |
|---|---|---|
| `paymentsReceived` | “This week how much did customers pay?” | Σ payment effects in period window |
| `creditGiven` | “How much credit did I give this month?” | Σ credit effects in period window |
| `topDebtors` | “Who are my top five debtors?” | Per-customer balance > 0, sorted desc (N from the question, default 5) |
| `overdue30` | “What is overdue by more than 30 days?” | FIFO lots: credits queue, payments/write-offs consume oldest first; remaining lots older than 30 days |
| `longestUnpaid` | “Which customers have not paid for the longest?” | Oldest remaining FIFO lot per debtor |
| `recoveryTrend` | “Is recovery improving compared with last week?” | Collections last 7 days vs previous 7 days (₹ and % change) |
| `shopTotals` | “What is my total outstanding?” | Σ positive balances, advances held, all-time given/collected |
| `customerHistory` | “Ramesh ka hisaab dikhao” | Named customer: balance, given, repaid, entry count → opens customer |

Periods: today, yesterday, this week (last 7 days incl. today), last week,
this month (calendar), last month, last 30 days, all time.

Entry commands (“Ramesh ka 340 udhaar likho”) and per-customer balance asks
(“Ramesh ka kitna baaki hai?”) are **not** intercepted — detection requires
analytics wording (plus an interrogative for money-flow questions), and the
voice path skips analytics while a clarification is in progress.

## Wake Mode (“Hey Chotu”)

Saying the wake phrase anywhere outside the Chotu screen lights the whole page
into Wake Mode (`ChotuWakeMode.jsx`): the current screen stays preserved
underneath a warm saffron glow, Chotu's orb pulses while listening, and the
live transcript appears in a caption bar. The following command goes through
the same `handleVoiceText` pipeline as the mic button (entries, balance,
analytics, clarifications with tappable choices, confirmation before writes),
then Wake Mode sleeps back to the previous screen once the flow finishes
(9 s no-speech timeout, 30 s safety timeout, or the ✕ button). Suggestion
chips and a typed fallback are built into the caption bar.

Wake sources, in Settings: **Browser speech** (Web Speech, en/hi/kn — needs
Chrome and microphone permission; the app must be open) or **On this computer**
(local openWakeWord model via the Chotu service; untrained model = unavailable,
browser mode remains). The BottomNav mic button is the push-to-talk fallback
when wake listening is off or unsupported.

## Surfaces

- **Ask screen**: same input accepts customer names or analytics questions;
  sample-question chips in the current language; mic button opens the normal
  voice flow, whose answers land in the same card.
- **Voice overlay**: spoken question → answer sheet + concise spoken sentence.
- **Chotu**: when the local service is unreachable, analytics questions fall
  back to this engine locally instead of erroring.

## Gate

`tests/analytics-qa.test.js` asks the sample questions in English, Hindi and
Kannada against a ledger with a correction and an undone payment, and asserts
identical amounts, FIFO overdue ageing, and that entry/balance commands are
not hijacked. Voice uses the identical text path after STT, so voice/text
parity holds by construction; live mic/STT verification still needs a browser
with a microphone (and a Gnani key for Gnani transport).

## Limits

- Period wording is keyword-based over the pilot vocabulary (en/hi/kn);
  unseen phrasings fall through to the normal parser or “not found”.
- “This week” is a rolling 7 days, not a calendar week.
- Oldest-lot ageing is FIFO by effective timestamp.
