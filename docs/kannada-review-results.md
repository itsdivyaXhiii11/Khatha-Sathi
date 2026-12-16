# Native Kannada review — NOT RUN YET

Template created with the field validation kit ([22-field-validation-kit.md](22-field-validation-kit.md)).
No native-speaker review has happened yet. Do not cite this file as sign-off until a named reviewer completes it.

Reviewer: ______________________  Date: __________  Dialect/variety noted: ☐ Bengaluru colloquial ☐ other: __________

Score each item: **5** natural as-is · **4** minor fix · **3** understandable but odd · **2** wrong word/form · **1** would confuse a shopkeeper.
Record corrections verbatim; note dialect preferences instead of silently normalising them.

## 1. Customer consent line — [04-privacy-consent.md](04-privacy-consent.md) §6

> ನಿಮ್ಮ ಹೆಸರು ಮತ್ತು ಬಾಕಿ ನನ್ನ ಖಾತೆ ಪುಸ್ತಕದಲ್ಲಿ ಬರೆಯುತ್ತೇನೆ, ಫೋನ್‌ನಲ್ಲಿ. ಬೇಕಿದ್ರೆ ನೋಡಿ, ಅಳಿಸಬಹುದು.

| Score | Correction | Notes |
|---|---|---|
| /5 | | |

## 2. Voice persona lines — [08-design-system.md](08-design-system.md) §5

| Moment | Kannada line | Score | Correction | TTS listen-through OK? |
|---|---|---|---|---|
| Ready | ಹೇಳಿ | /5 | | ☐ |
| Thinking | ಒಂದು ಕ್ಷಣ | /5 | | ☐ |
| Saved | ರಮೇಶ, ಮುನ್ನೂರ ನಲವತ್ತು ಉಧಾರ. ಈಗ ಬಾಕಿ ಆರುನೂರ ಎಂಬತ್ತು. | /5 | | ☐ |
| Ask back | ಶಾಂತಿ ಅಥವಾ ಶಾಂತ? | /5 | | ☐ |
| Not heard | ಕೇಳಿಸಲಿಲ್ಲ. ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ. | /5 | | ☐ |
| Answer | ರಮೇಶನ ಬಾಕಿ ಮುನ್ನೂರ ನಲವತ್ತು. | /5 | | ☐ |

## 3. Test-set prompts P01–P20 — `text.kn` in ../testset/prompts.json

Check number words (0–100, hundreds, thousands, lakhs), payment verbs, and case
endings (ರಮೇಶನಿಗೆ, ಶಾಂತಿಗೆ, ಮೀನಾಳಿಗೆ). One row per prompt; attach corrections to the prompt ID.

| ID | Score | Correction | Number-word / case-ending note |
|---|---|---|---|
| P01 | /5 | | |
| P02 | /5 | | |
| P03 | /5 | | |
| P04 | /5 | | |
| P05 | /5 | | |
| P06 | /5 | | |
| P07 | /5 | | |
| P08 | /5 | | |
| P09 | /5 | | |
| P10 | /5 | | |
| P11 | /5 | | |
| P12 | /5 | | |
| P13 | /5 | | |
| P14 | /5 | | |
| P15 | /5 | | |
| P16 | /5 | | |
| P17 | /5 | | |
| P18 | /5 | | |
| P19 | /5 | | |
| P20 | /5 | | |

## 4. Spoken/UI Kannada strings

Review `kn` values in [`src/app/lib/i18n.js`](../src/app/lib/i18n.js) for keys containing
`readback`, `gate`, `voice`, `ask`, `confirm` (and any string spoken aloud).

| Key(s) | Score | Correction | Notes |
|---|---|---|---|
| | /5 | | |

## 5. TTS listen-through

Play every corrected line through the target Kannada TTS voice. Note mispronunciations,
wrong pauses, or number-reading errors separately from text errors.

| Line | Voice used | Problem heard | Fix (text / voice setting) |
|---|---|---|---|
| | | | |

## Sign-off

- [ ] All sections scored; corrections applied or explicitly rejected with reason
- [ ] Corrected prompts re-listen pass done
- [ ] Dialect notes recorded above

Reviewer signature/name: ______________________  Date: __________
