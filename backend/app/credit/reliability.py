"""Reliability score. Pure, deterministic Python: no I/O, no model calls.

Inputs are the recorded events (via derive.replay). Output is a score plus every number
that produced it, so the UI can show "why".

Definitions (all recorded in the output so they can be shown to the shopkeeper):

* A credit is *evaluated* once it has been fully repaid, or is still open and past due.
  Credits that are open but not yet due say nothing about the customer and are skipped.
* due date   = credit date + terms_days.  On time = fully repaid by due date + grace_days.
  A credit closed by a write-off counts as not on time.
* Delay      = whole days (rounded up) between the due date and the day it was repaid
  (or, for still-open credits, today). Average delay is over late credits only.
* A promise is *kept* if payments made between the day it was recorded and its due date
  (+ grace) add up to at least the promised amount. Each payment counts toward one
  promise only. A promise that is not yet due and not yet paid is pending and skipped.

Score = 100 * (w_on_time * on_time_rate
             + w_delay   * max(0, 1 - avg_delay / delay_cap_days)
             + w_promise * promises_kept_rate)

With no resolved promises the promise weight is shared out proportionally, and the
output says so. With fewer than `min_evaluated_credits` evaluated credits there is NO
score: the customer is reported as "insufficient_data", never as unreliable.
"""

from __future__ import annotations

from ..ledger.derive import DAY_MS, CustomerLedger
from .config import CreditConfig

FORMULA_VERSION = "reliability-v1"


def _ceil_days(ms: int) -> int:
    return -(-ms // DAY_MS)


def _round_half_up(x: float) -> int:
    return int(x + 0.5)


def evaluate_credits(ledger: CustomerLedger | None, cfg: CreditConfig, as_of: int) -> list[dict]:
    rows: list[dict] = []
    if ledger is None:
        return rows
    for lot in ledger.lots:
        due = lot.opened_ts + cfg.terms_days * DAY_MS
        grace_end = due + cfg.grace_days * DAY_MS
        row = {"eventId": lot.event_id, "amount": lot.amount, "dueTs": due}
        if lot.closed_ts is not None:
            if lot.written_off > 0:
                status, on_time = "written_off", False
            elif lot.closed_ts <= grace_end:
                status, on_time = "paid_on_time", True
            else:
                status, on_time = "paid_late", False
            delay = 0 if on_time else max(1, _ceil_days(lot.closed_ts - due))
            rows.append({**row, "status": status, "onTime": on_time, "delayDays": delay,
                         "closedTs": lot.closed_ts})
        elif as_of > grace_end:
            rows.append({**row, "status": "overdue", "onTime": False,
                         "delayDays": max(1, _ceil_days(as_of - due)), "closedTs": None})
        # else: open and not yet due -> not evaluated
    return rows


def resolve_promises(ledger: CustomerLedger | None, cfg: CreditConfig, as_of: int) -> list[dict]:
    rows: list[dict] = []
    if ledger is None:
        return rows
    pool = [[p.ts, p.amount] for p in sorted(ledger.payments, key=lambda p: p.ts)]
    for pr in sorted(ledger.promises, key=lambda p: (p.due_ts, p.made_ts)):
        deadline = pr.due_ts + cfg.grace_days * DAY_MS
        collected = 0
        for item in pool:
            if collected >= pr.amount:
                break
            ts, remaining = item
            if remaining > 0 and pr.made_ts <= ts <= deadline:
                use = min(remaining, pr.amount - collected)
                item[1] -= use
                collected += use
        if collected >= pr.amount:
            status = "kept"
        elif as_of > deadline:
            status = "broken"
        else:
            status = "pending"
        rows.append({"eventId": pr.event_id, "amount": pr.amount, "dueTs": pr.due_ts,
                     "collected": collected, "status": status})
    return rows


def compute(ledger: CustomerLedger | None, cfg: CreditConfig, as_of: int) -> dict:
    credits = evaluate_credits(ledger, cfg, as_of)
    promises = resolve_promises(ledger, cfg, as_of)

    evaluated = len(credits)
    on_time = sum(1 for c in credits if c["onTime"])
    late = [c for c in credits if not c["onTime"]]
    avg_delay = (sum(c["delayDays"] for c in late) / len(late)) if late else 0.0
    resolved = [p for p in promises if p["status"] in ("kept", "broken")]
    kept = sum(1 for p in resolved if p["status"] == "kept")

    inputs = {
        "evaluatedCredits": evaluated,
        "onTimeCredits": on_time,
        "lateCredits": len(late),
        "onTimeRate": round(on_time / evaluated, 4) if evaluated else None,
        "avgDelayDays": round(avg_delay, 1),
        "promisesResolved": len(resolved),
        "promisesKept": kept,
        "promisesBroken": len(resolved) - kept,
        "promisesPending": sum(1 for p in promises if p["status"] == "pending"),
        "termsDays": cfg.terms_days,
        "graceDays": cfg.grace_days,
    }
    result = {
        "formulaVersion": FORMULA_VERSION,
        "asOf": as_of,
        "inputs": inputs,
        "credits": credits,
        "promises": promises,
    }

    if evaluated < cfg.min_evaluated_credits:
        result.update({
            "status": "insufficient_data",
            "score": None,
            "band": None,
            "components": [],
            "explanation": [
                f"Not enough history to score yet: {evaluated} of {cfg.min_evaluated_credits} "
                "repaid or overdue credits recorded.",
                "This is not a warning about the customer. Chotu has simply not seen enough repayments.",
            ],
        })
        return result

    on_time_rate = on_time / evaluated
    delay_value = max(0.0, 1.0 - avg_delay / cfg.delay_cap_days)
    weights = {"on_time": cfg.weight_on_time, "delay": cfg.weight_delay, "promises": cfg.weight_promises}
    notes: list[str] = []
    if resolved:
        promise_rate = kept / len(resolved)
    else:
        promise_rate = None
        share = weights["promises"]
        rest = weights["on_time"] + weights["delay"]
        weights = {"on_time": weights["on_time"] + share * weights["on_time"] / rest,
                   "delay": weights["delay"] + share * weights["delay"] / rest,
                   "promises": 0.0}
        notes.append("No promises have come due yet, so the score uses on-time payments and delay only.")

    components = [
        {"key": "on_time", "label": "On-time rate", "value": on_time_rate, "weight": weights["on_time"],
         "points": 100 * weights["on_time"] * on_time_rate,
         "detail": f"{on_time} of {evaluated} credits repaid on time"},
        {"key": "delay", "label": "Average delay", "value": delay_value, "weight": weights["delay"],
         "points": 100 * weights["delay"] * delay_value,
         "detail": (f"late credits were {round(avg_delay, 1)} days late on average"
                    if late else "no late credits")},
    ]
    if promise_rate is not None:
        components.append(
            {"key": "promises", "label": "Promises kept", "value": promise_rate,
             "weight": weights["promises"], "points": 100 * weights["promises"] * promise_rate,
             "detail": f"{kept} of {len(resolved)} promises kept"})

    raw = sum(c["points"] for c in components)
    score = max(0, min(100, _round_half_up(raw)))
    band = "good" if score >= cfg.good_score else "fair" if score >= cfg.fair_score else "poor"
    for c in components:
        c["value"] = round(c["value"], 4)
        c["weight"] = round(c["weight"], 4)
        c["points"] = round(c["points"], 1)

    explanation = [f"{round(on_time_rate * 100)}% of credits repaid on time ({on_time} of {evaluated})."]
    explanation.append(
        f"Average delay when late: {round(avg_delay, 1)} days." if late else "No late credits.")
    if promise_rate is not None:
        explanation.append(f"Promises kept: {kept} out of {len(resolved)}.")
    if any(c["status"] == "written_off" for c in credits):
        explanation.append("At least one credit was written off, which counts as not on time.")
    explanation.extend(notes)

    result.update({"status": "scored", "score": score, "band": band,
                   "components": components, "explanation": explanation})
    return result
