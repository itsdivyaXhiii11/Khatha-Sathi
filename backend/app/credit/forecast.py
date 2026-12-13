"""Collections forecast: how much money the shopkeeper may receive in the next few days.

It is an ESTIMATE, never promised income. Only recorded promises count; it does not guess
payments nobody has promised. For each customer:

  counted promise = min(promised amount - already received toward it, what they still owe)
  probability p   = share of past promises kept            (if >= forecast_min_promises resolved)
                    else share of credits repaid on time    (if the customer has a score)
                    else forecast_default_probability       (no history; the range is widest)
  spread          = 0.5 / sqrt(n + 1), where n is the number of past outcomes p is based on
  low / expected / high = counted * (p - spread) / p / (p + spread), kept within 0..counted

More history means a narrower range. Deterministic: the same events give the same answer.
"""

from __future__ import annotations

import math

from ..ledger.derive import DAY_MS, CustomerLedger
from ..util import format_inr, ist_date_key, short_date
from . import reliability
from .config import CreditConfig

FORMULA_VERSION = "forecast-v1"


def _round(x: float) -> int:
    return int(x + 0.5)


def _odds(rel: dict, cfg: CreditConfig) -> tuple[float, int, str]:
    inp = rel["inputs"]
    if inp["promisesResolved"] >= cfg.forecast_min_promises:
        n = inp["promisesResolved"]
        return inp["promisesKept"] / n, n, "promise_history"
    if rel["status"] == "scored":
        return inp["onTimeRate"], inp["evaluatedCredits"], "repayment_history"
    return cfg.forecast_default_probability, 0, "no_history"


def compute(ledgers: dict[str, CustomerLedger], cfg: CreditConfig, as_of: int,
            horizon_days: int | None = None, names: dict[str, str] | None = None) -> dict:
    names = names or {}
    horizon = horizon_days or cfg.forecast_horizon_days
    horizon_end = as_of + horizon * DAY_MS

    lines: list[dict] = []
    by_day: dict[str, float] = {}
    tot = {"low": 0.0, "expected": 0.0, "high": 0.0, "promised": 0}
    unpromised = 0

    for cid, led in sorted(ledgers.items()):
        owed = max(led.balance, 0)
        if owed == 0:
            continue
        rel = reliability.compute(led, cfg, as_of)
        pending = sorted((p for p in rel["promises"] if p["status"] == "pending" and p["dueTs"] <= horizon_end),
                         key=lambda p: p["dueTs"])
        if not pending:
            unpromised += owed
            continue

        p, n, basis = _odds(rel, cfg)
        spread = 0.5 / math.sqrt(n + 1)
        room = owed
        counted_rows = []
        for pr in pending:
            counted = min(pr["amount"] - pr["collected"], room)
            room -= counted
            counted_rows.append({"eventId": pr["eventId"], "dueTs": pr["dueTs"], "promised": pr["amount"],
                                 "alreadyReceived": pr["collected"], "counted": counted})
        promised = sum(r["counted"] for r in counted_rows)
        if promised == 0:
            continue

        lo, ex, hi = (promised * max(0.0, p - spread), promised * p, promised * min(1.0, p + spread))
        for r in counted_rows:
            by_day[ist_date_key(r["dueTs"])] = by_day.get(ist_date_key(r["dueTs"]), 0.0) + r["counted"] * p
        tot["low"] += lo
        tot["expected"] += ex
        tot["high"] += hi
        tot["promised"] += promised

        why = {
            "promise_history": f"kept {inp_kept(rel)} of {n} earlier promises",
            "repayment_history": f"repaid {rel['inputs']['onTimeCredits']} of {n} credits on time",
            "no_history": "no repayment history yet, so the range is wide",
        }[basis]
        lines.append({
            "customerId": cid, "name": names.get(cid),
            "promises": counted_rows, "promisedTotal": promised,
            "probability": round(p, 3), "basis": basis, "evidence": n,
            "confidence": "low" if n < 3 else "medium" if n < 8 else "high",
            "low": int(lo), "expected": _round(ex), "high": -int(-hi // 1),
            "explanation": (f"Promised {format_inr(promised)} by {short_date(counted_rows[-1]['dueTs'])}; "
                            f"{why}. Expect about {format_inr(_round(ex))} "
                            f"(range {format_inr(int(lo))}-{format_inr(-int(-hi // 1))})."),
        })

    lines.sort(key=lambda l: (-l["promisedTotal"], l["customerId"]))
    return {
        "formulaVersion": FORMULA_VERSION,
        "asOf": as_of,
        "horizonDays": horizon,
        "range": {"low": int(tot["low"]), "expected": _round(tot["expected"]), "high": -int(-tot["high"] // 1)},
        "promisedTotal": tot["promised"],
        "customers": lines,
        "byDay": [{"date": d, "expected": _round(v)} for d, v in sorted(by_day.items())],
        "outstandingWithoutPromise": unpromised,
        "summary": (f"Expected collections in the next {horizon} days: {format_inr(int(tot['low']))}"
                    f"-{format_inr(-int(-tot['high'] // 1))}" if lines else
                    f"No promised payments are due in the next {horizon} days."),
        "disclaimer": "An estimate from recorded promises and past repayment. Not guaranteed income.",
    }


def inp_kept(rel: dict) -> int:
    return rel["inputs"]["promisesKept"]
