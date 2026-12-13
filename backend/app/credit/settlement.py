"""Settlement offers. The shopkeeper chooses the amount; Python does the arithmetic and
drafts the message. Chotu never decides a discount.

Lifecycle:  draft -> sent -> accepted | declined -> settled
(`expired` is derived: an unsettled offer past its valid_until time.)
Settling records two ordinary ledger events: a payment for the settlement amount and a
write-off for the discount, so balances and the hash chain stay the single source of truth.
"""

from __future__ import annotations

from ..ledger.events import LedgerError
from ..util import end_of_day_ist, format_inr, short_date

LANGUAGES = ("en", "hi", "kn")
OPEN_STATES = ("draft", "sent", "accepted")

# action -> states it may start from
TRANSITIONS = {
    "send": ("draft",),
    "accept": ("sent",),
    "decline": ("sent", "accepted"),
    "settle": ("sent", "accepted"),
}


def compute(balance: int, settlement_amount: int) -> dict:
    if balance <= 0:
        raise LedgerError("NOT_OWING", "this customer has no outstanding balance to settle")
    if not isinstance(settlement_amount, int) or isinstance(settlement_amount, bool) or settlement_amount < 1:
        raise LedgerError("BAD_SETTLEMENT", "settlement amount must be a whole rupee value of at least 1")
    if settlement_amount >= balance:
        raise LedgerError("BAD_SETTLEMENT",
                          f"settlement amount must be less than the outstanding {format_inr(balance)}")
    discount = balance - settlement_amount
    return {"balance": balance, "settlementAmount": settlement_amount, "discount": discount,
            "discountPercent": round(discount * 100 / balance, 1)}


def valid_until(as_of: int, valid_days: int) -> int:
    """End of the day (IST) that is `valid_days` after today. 0 means today."""
    if valid_days < 0 or valid_days > 60:
        raise LedgerError("BAD_VALIDITY", "valid_days must be between 0 and 60")
    return end_of_day_ist(as_of + valid_days * 86_400_000)


def draft_message(name: str, balance: int, amount: int, as_of: int, until: int, language: str) -> str:
    if language not in LANGUAGES:
        raise LedgerError("BAD_LANGUAGE", f"language must be one of {', '.join(LANGUAGES)}")
    today = end_of_day_ist(as_of) == until
    bal, amt, when = format_inr(balance), format_inr(amount), short_date(until)
    if language == "en":
        deadline = "today" if today else f"by {when}"
        return (f"Hi {name}, your pending balance is {bal}. If you settle {deadline}, "
                f"we can close it at {amt}. Thank you!")
    if language == "hi":
        deadline = "आज" if today else f"{when} तक"
        return (f"नमस्ते {name}, आपका बकाया {bal} है। अगर आप {deadline} चुका दें, "
                f"तो हम इसे {amt} में बंद कर देंगे। धन्यवाद!")
    deadline = "ಇಂದು" if today else f"{when} ರೊಳಗೆ"
    return (f"ನಮಸ್ಕಾರ {name}, ನಿಮ್ಮ ಬಾಕಿ {bal}. ನೀವು {deadline} ಪಾವತಿಸಿದರೆ, "
            f"{amt} ಗೆ ಖಾತೆ ಮುಚ್ಚುತ್ತೇವೆ. ಧನ್ಯವಾದಗಳು!")


def effective_status(status: str, valid_until_ts: int, now: int) -> str:
    return "expired" if status in OPEN_STATES and now > valid_until_ts else status


def require_transition(action: str, status: str) -> None:
    if status not in TRANSITIONS[action]:
        raise LedgerError("BAD_STATE", f"cannot {action} an offer that is {status}")
