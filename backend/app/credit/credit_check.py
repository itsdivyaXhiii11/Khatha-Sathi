"""Safe credit check: fixed rules over recorded data. No model calls, no randomness.

Question: "Can I give this customer another Rs N on credit?"
Answer: green / amber / red, or grey when there is not enough history, plus every reason
and the numbers behind it. It is a recommendation only: the shopkeeper decides.

Rules (the worst triggered severity wins):
  LIMIT_EXCEEDED   red    balance after this credit is above the customer's credit limit
  NEAR_LIMIT       amber  balance after this credit is above near_limit_ratio of the limit
  OVERDUE_RED      red    oldest open credit is overdue by >= overdue_red_days
  OVERDUE_AMBER    amber  oldest open credit is overdue by >= overdue_amber_days
  LOW_RELIABILITY  red    scored and band is poor
  FAIR_RELIABILITY amber  scored and band is fair
  PROMISES_BROKEN  red/amber  broken promises among the last `promise_window` resolved ones

If no rule fires: green when the customer has a score, otherwise grey ("insufficient
data"). A new customer is never red just for being new.
"""

from __future__ import annotations

from ..ledger.derive import DAY_MS, CustomerLedger
from . import reliability
from .config import CreditConfig

RULES_VERSION = "credit-check-v1"
SEVERITY_ORDER = {"info": 0, "amber": 1, "red": 2}


def _days_overdue(ledger: CustomerLedger | None, cfg: CreditConfig, as_of: int) -> int:
    if ledger is None:
        return 0
    worst = 0
    for lot in ledger.open_lots:
        grace_end = lot.opened_ts + (cfg.terms_days + cfg.grace_days) * DAY_MS
        if as_of > grace_end:
            due = lot.opened_ts + cfg.terms_days * DAY_MS
            worst = max(worst, -(-(as_of - due) // DAY_MS))
    return worst


def check(
    ledger: CustomerLedger | None,
    requested: int,
    cfg: CreditConfig,
    as_of: int,
    credit_limit: int | None = None,
    score: dict | None = None,
) -> dict:
    score = score if score is not None else reliability.compute(ledger, cfg, as_of)
    owed = max(ledger.balance, 0) if ledger else 0
    after = owed + requested
    limit = credit_limit if credit_limit else cfg.default_credit_limit
    overdue_days = _days_overdue(ledger, cfg, as_of)

    recent = [p for p in score["promises"] if p["status"] in ("kept", "broken")][-cfg.promise_window:]
    broken = sum(1 for p in recent if p["status"] == "broken")

    reasons: list[dict] = []

    def add(code: str, severity: str, text: str) -> None:
        reasons.append({"code": code, "severity": severity, "text": text})

    if after > limit:
        add("LIMIT_EXCEEDED", "red",
            f"Owes Rs {owed}; with Rs {requested} more that is Rs {after}, above the Rs {limit} limit.")
    elif after > limit * cfg.near_limit_ratio:
        add("NEAR_LIMIT", "amber",
            f"Owes Rs {owed}; with Rs {requested} more that is Rs {after}, close to the Rs {limit} limit.")

    if overdue_days >= cfg.overdue_red_days:
        add("OVERDUE_RED", "red", f"Oldest unpaid credit is {overdue_days} days past due.")
    elif overdue_days >= cfg.overdue_amber_days:
        add("OVERDUE_AMBER", "amber", f"Oldest unpaid credit is {overdue_days} days past due.")

    if score["status"] == "scored":
        if score["band"] == "poor":
            add("LOW_RELIABILITY", "red", f"Reliability score is {score['score']}/100 (poor).")
        elif score["band"] == "fair":
            add("FAIR_RELIABILITY", "amber", f"Reliability score is {score['score']}/100 (fair).")

    if broken >= cfg.broken_red:
        add("PROMISES_BROKEN", "red", f"{broken} of the last {len(recent)} promises were not kept.")
    elif broken >= cfg.broken_amber:
        add("PROMISES_BROKEN", "amber", f"{broken} of the last {len(recent)} promises were not kept.")

    worst = max((SEVERITY_ORDER[r["severity"]] for r in reasons), default=0)
    if worst == 2:
        indicator = "red"
        headline = "High risk. Giving more credit may not be advisable."
    elif worst == 1:
        indicator = "amber"
        headline = "Be careful. There are some repayment concerns."
    elif score["status"] == "scored":
        indicator = "green"
        headline = "Giving this credit looks relatively safe."
        add("RECORD_OK", "info",
            f"Reliability score is {score['score']}/100 and nothing is overdue.")
    else:
        indicator = "grey"
        headline = "Not enough history to judge. This is not a warning."
        add("INSUFFICIENT_DATA", "info", score["explanation"][0])

    return {
        "rulesVersion": RULES_VERSION,
        "asOf": as_of,
        "indicator": indicator,
        "headline": headline,
        "reasons": reasons,
        "facts": {
            "requested": requested,
            "currentlyOwes": owed,
            "balanceAfter": after,
            "creditLimit": limit,
            "daysOverdue": overdue_days,
            "recentPromisesChecked": len(recent),
            "recentPromisesBroken": broken,
        },
        "reliability": {"status": score["status"], "score": score["score"], "band": score["band"]},
        "disclaimer": "Recommendation only. The shopkeeper makes the final decision.",
    }
