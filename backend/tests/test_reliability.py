from app.credit import reliability
from app.credit.config import CreditConfig
from app.ledger import derive
from tests.conftest import DAY, NOW

CFG = CreditConfig()  # 15-day terms, 1 day grace, min 3 evaluated credits


def ev(seq, type_, at, **data):
    return {"seq": seq, "id": f"e{seq}", "type": type_, "at": at, "actor": "owner",
            "data": {"customerId": "c", **data}}


def build(rows):
    return derive.replay([ev(i + 1, *r[:2], **r[2]) if False else ev(i + 1, r[0], r[1], **r[2]) for i, r in enumerate(rows)])["c"]


def credit_paid_after(days_ago_opened, days_to_pay, amount=100):
    return [("credit", NOW - days_ago_opened * DAY, {"amount": amount}),
            ("payment", NOW - (days_ago_opened - days_to_pay) * DAY, {"amount": amount})]


def test_new_customer_is_insufficient_data_not_unreliable():
    led = build([("credit", NOW - 2 * DAY, {"amount": 300})])
    r = reliability.compute(led, CFG, NOW)
    assert r["status"] == "insufficient_data" and r["score"] is None and r["band"] is None
    assert "not a warning" in " ".join(r["explanation"]).lower()
    assert reliability.compute(None, CFG, NOW)["status"] == "insufficient_data"


def test_open_credit_not_yet_due_is_not_evaluated():
    rows = sum((credit_paid_after(100 - 10 * i, 5) for i in range(3)), []) + [("credit", NOW - 3 * DAY, {"amount": 50})]
    r = reliability.compute(build(rows), CFG, NOW)
    assert r["inputs"]["evaluatedCredits"] == 3


def test_perfect_customer_scores_100():
    rows = sum((credit_paid_after(100 - 15 * i, 10) for i in range(4)), [])
    r = reliability.compute(build(rows), CFG, NOW)
    assert r["status"] == "scored" and r["score"] == 100 and r["band"] == "good"
    assert r["inputs"]["onTimeRate"] == 1.0 and r["inputs"]["avgDelayDays"] == 0


def test_documented_example_numbers():
    # 10 credits: 9 repaid on time, 1 repaid 20 days after its due date.
    # 10 promises (one per credit): 8 kept, 2 broken (one paid too late, one repaid slowly).
    rows = []
    for i in range(9):
        opened = 300 - 20 * i
        rows += credit_paid_after(opened, 10)
        due = NOW - (opened - (10 if i < 8 else 3)) * DAY
        rows.append(("promise", NOW - opened * DAY, {"amount": 100, "dueAt": due}))
    rows += credit_paid_after(110, 35)  # due after 15 days, paid after 35 -> 20 days late
    rows.append(("promise", NOW - 110 * DAY, {"amount": 100, "dueAt": NOW - 100 * DAY}))
    r = reliability.compute(build(rows), CFG, NOW)
    inp = r["inputs"]
    assert (inp["evaluatedCredits"], inp["onTimeCredits"], inp["lateCredits"]) == (10, 9, 1)
    assert inp["avgDelayDays"] == 20.0
    assert (inp["promisesResolved"], inp["promisesKept"]) == (10, 8)
    # 100 * (0.5*0.9 + 0.25*(1-20/30) + 0.25*0.8) = 45 + 8.33 + 20 = 73.3 -> 73
    assert r["score"] == 73 and r["band"] == "fair"
    assert abs(sum(c["points"] for c in r["components"]) - 73.3) < 0.2


def test_overdue_open_credit_counts_as_late():
    rows = sum((credit_paid_after(200 - 15 * i, 10) for i in range(3)), []) + [("credit", NOW - 40 * DAY, {"amount": 100})]
    r = reliability.compute(build(rows), CFG, NOW)
    assert r["inputs"]["evaluatedCredits"] == 4 and r["inputs"]["lateCredits"] == 1
    assert r["inputs"]["avgDelayDays"] == 25.0  # due day 15, today is day 40


def test_writeoff_counts_as_not_on_time():
    rows = sum((credit_paid_after(200 - 15 * i, 10) for i in range(3)), [])
    rows += [("credit", NOW - 60 * DAY, {"amount": 100}), ("writeoff", NOW - 50 * DAY, {"amount": 100, "reason": "closed shop"})]
    r = reliability.compute(build(rows), CFG, NOW)
    assert r["inputs"]["lateCredits"] == 1
    assert any("written off" in line for line in r["explanation"])


def test_promise_weight_redistributed_when_no_promises():
    rows = sum((credit_paid_after(100 - 15 * i, 10) for i in range(3)), [])
    r = reliability.compute(build(rows), CFG, NOW)
    assert r["score"] == 100
    assert abs(sum(c["weight"] for c in r["components"]) - 1.0) < 1e-3
    assert any("No promises" in line for line in r["explanation"])


def test_promise_payment_counted_once():
    # one 100 payment must not satisfy two overlapping 100 promises
    rows = [("promise", NOW - 20 * DAY, {"amount": 100, "dueAt": NOW - 10 * DAY}),
            ("promise", NOW - 20 * DAY, {"amount": 100, "dueAt": NOW - 9 * DAY}),
            ("payment", NOW - 12 * DAY, {"amount": 100})]
    led = build([("credit", NOW - 30 * DAY, {"amount": 500})] + rows)
    statuses = [p["status"] for p in reliability.resolve_promises(led, CFG, NOW)]
    assert statuses == ["kept", "broken"]


def test_pending_promise_is_skipped():
    led = build([("credit", NOW - 5 * DAY, {"amount": 500}),
                 ("promise", NOW - 1 * DAY, {"amount": 100, "dueAt": NOW + 3 * DAY})])
    assert reliability.resolve_promises(led, CFG, NOW)[0]["status"] == "pending"


def test_deterministic():
    rows = sum((credit_paid_after(100 - 15 * i, 10) for i in range(4)), [])
    led = build(rows)
    assert reliability.compute(led, CFG, NOW) == reliability.compute(led, CFG, NOW)
