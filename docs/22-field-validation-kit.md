# Field validation kit — closing the "user fit for voice" deductions

Status: **kit ready, studies not run yet.** This file makes the three human studies
executable in one shop visit each. It does not claim any of them happened.

The deductions come from our own docs: 3–5 owner interviews, a 3-person usability
test, and a native Kannada review are still `todo (human)`. Until evidence exists,
the honest answer to "have real shopkeepers used this?" is **not yet**.

## The one-visit runbook (per shop, 60–75 min)

| Block | Time | Artifact to fill |
|---|---|---|
| Consent + setup | 5 min | Consent script in [04-privacy-consent.md](04-privacy-consent.md) §6; note phone model + noise |
| Interview | 15 min | `interviews/<shop-slug>.md` from [`interviews/shop-template.md`](../interviews/shop-template.md) |
| Usability tasks | 20 min | `docs/09-usability-results.md` observation sheet (one per tester) |
| Recording | 30 min | `testset/recordings/<id>.wav` per [`testset/manifest.csv`](../testset/manifest.csv), then annotate |
| Debrief | 5 min | Five questions in [09-usability-test.md](09-usability-test.md) §5; capture one demo quote |

Recruit: 3–5 kirana owners total across visits, including at least one Kannada-first
owner aged 50+ with low smartphone confidence. None should have seen the app before.
Run the usability tasks on the shipped app (`?demo=1` is fine for tasks 2–6), on the
phone that will be used in the pilot, at the counter — not in a quiet office.

## What "done" looks like for each deduction

### 1. Owner interviews (3–5)

- One file per shop in `interviews/` (Shop A/B/C — no real names in git).
- Must answer, in the owner's words: how udhaar is written today, when writing is
  skipped, which language is spoken with which customer type, what happens when an
  entry lands on the wrong person, and how the phone/mic is held.
- Exit evidence: ≥3 completed files + vocabulary changes merged into
  [08-design-system.md](08-design-system.md) §8.

### 2. Usability test (3 people)

Protocol: [09-usability-test.md](09-usability-test.md). Results file:
[09-usability-results.md](09-usability-results.md) (template; currently **NOT RUN**).

Pass bar (unchanged): 6 core tasks attempted per tester; screen-naming ≥14/16
screens correct by ≥2 of 3 testers; every S1 issue logged with an owner and phase.
Fix rule: S1 before the next study round, S2 as copy/order/size fixes, S3 log-only.

Adaptation note: the protocol was written against wireframes/prototype. Run the same
tasks on the shipped screens (Home, Customers, Ask/Chotu, Reports, Notifications,
Statement, Audit) and record which shipped screen mapped to each wireframe number.

### 3. Native Kannada review

Packet: [kannada-review-results.md](kannada-review-results.md) (template; **NOT RUN**).
The reviewer checks, with a 1–5 naturalness score and written corrections:

1. The customer consent line ([04-privacy-consent.md](04-privacy-consent.md) §6).
2. The six voice-persona lines ([08-design-system.md](08-design-system.md) §5).
3. All 20 Kannada prompts in [`testset/prompts.json`](../testset/prompts.json)
   (`text.kn`, P01–P20), including number words and case endings
   (ರಮೇಶನಿಗೆ / ಶಾಂತಿಗೆ / ಮೀನಾಳಿಗೆ).
4. High-visibility spoken/UI Kannada strings: read-back sentences, gate questions,
   balance/answer lines, error prompts — search `kn` values in
   [`src/app/lib/i18n.js`](../src/app/lib/i18n.js) for keys containing `readback`,
   `gate`, `voice`, `ask`, `confirm`.
5. TTS listen-through: each corrected line read aloud by the target TTS voice;
   note mispronunciations separately from text errors.

Sign-off requires: reviewer name/date, per-item corrections applied or rejected with
reason, and a re-listen pass. Dialect notes (e.g. Bengaluru Kannada vs textbook
Kannada) must be recorded, not silently normalised.

## Scoring honesty

- Completing this kit raises no score by itself.
- Interviews alone: partial credit only when files exist with verbatim quotes.
- Usability: credit only with per-tester pass/fail, timings, screen-naming score,
  and the S1 list.
- Kannada: credit only with a named reviewer sign-off and applied corrections.
- No results file = study not done. Empty templates must stay labelled NOT RUN.
