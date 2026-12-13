import json

from app.credit import forecast
from app.credit.config import CreditConfig
from app.ledger import derive
from tests.conftest import DAY, NOW

CFG = CreditConfig()


def ev(seq, cid, type_, at, **data):
    return {"seq": seq, "id": f"e{seq}", "type": type_, "at": at, "actor": "owner",
            "data": {"customerId": cid, **data}}


def run(rows, **kw):
    ledgers = derive.replay([ev(i + 1, *r[:3], **r[3]) for i, r in enumerate(rows)])
    return forecast.compute(ledgers, CFG, NOW, names={"ramesh": "Ramesh", "suresh": "Suresh", "mahesh": "Mahesh"}, **kw)


def history(cid, kept, broken):
    """`kept` honoured and `broken` missed promises, each against its own 100 credit."""
    rows, t = [], 500
    for i in range(kept + broken):
        rows.append((cid, "credit", NOW - t * DAY, {"amount": 100}))
        rows.append((cid, "promise", NOW - t * DAY, {"amount": 100, "dueAt": NOW - (t - 5) * DAY}))
        if i < kept:
            rows.append((cid, "payment", NOW - (t - 5) * DAY, {"amount": 100}))
        else:
            rows.append((cid, "payment", NOW - (t - 12) * DAY, {"amount": 100}))
        t -= 40
    return rows


def test_the_documented_example_shape():
    rows = []
    for cid, amt, days in (("ramesh", 500, 1), ("suresh", 300, 2), ("mahesh", 700, 3)):
        rows += history(cid, 8, 2)
        rows.append((cid, "credit", NOW - 2 * DAY, {"amount": amt}))
        rows.append((cid, "promise", NOW - 1 * DAY, {"amount": amt, "dueAt": NOW + days * DAY}))
    r = run(rows)
    assert r["promisedTotal"] == 1500
    lo, ex, hi = r["range"]["low"], r["range"]["expected"], r["range"]["high"]
    assert lo < ex < hi <= 1500
    assert ex == round(1500 * 0.8) and "not guaranteed" in r["disclaimer"].lower()
    assert [c["name"] for c in r["customers"]] == ["Mahesh", "Ramesh", "Suresh"]
    assert all(c["basis"] == "promise_history" for c in r["customers"])
    assert len(r["byDay"]) == 3


def test_more_history_means_narrower_range():
    thin = run(history("ramesh", 1, 0) + [("ramesh", "credit", NOW - 2 * DAY, {"amount": 400}),
                                          ("ramesh", "promise", NOW - DAY, {"amount": 400, "dueAt": NOW + 2 * DAY})])
    rich = run(history("ramesh", 12, 0) + [("ramesh", "credit", NOW - 2 * DAY, {"amount": 400}),
                                           ("ramesh", "promise", NOW - DAY, {"amount": 400, "dueAt": NOW + 2 * DAY})])
    width = lambda r: r["range"]["high"] - r["range"]["low"]  # noqa: E731
    assert width(rich) < width(thin)


def test_new_customer_uses_default_odds_with_widest_range():
    r = run([("mahesh", "credit", NOW - 2 * DAY, {"amount": 600}),
             ("mahesh", "promise", NOW - DAY, {"amount": 600, "dueAt": NOW + 2 * DAY})])
    c = r["customers"][0]
    assert c["basis"] == "no_history" and c["confidence"] == "low" and c["probability"] == 0.5
    assert (r["range"]["low"], r["range"]["high"]) == (0, 600)


def test_promise_capped_at_what_is_owed_and_outside_horizon_ignored():
    r = run([("ramesh", "credit", NOW - 2 * DAY, {"amount": 300}),
             ("ramesh", "promise", NOW - DAY, {"amount": 900, "dueAt": NOW + 2 * DAY}),
             ("ramesh", "promise", NOW - DAY, {"amount": 100, "dueAt": NOW + 30 * DAY})])
    assert r["promisedTotal"] == 300
    assert run([("ramesh", "credit", NOW - DAY, {"amount": 300}),
                ("ramesh", "promise", NOW, {"amount": 100, "dueAt": NOW + 30 * DAY})])["customers"] == []
    far = run([("ramesh", "credit", NOW - DAY, {"amount": 300}),
               ("ramesh", "promise", NOW, {"amount": 100, "dueAt": NOW + 30 * DAY})], horizon_days=60)
    assert far["promisedTotal"] == 100


def test_partial_payment_toward_a_promise_is_not_counted_twice():
    r = run([("ramesh", "credit", NOW - 3 * DAY, {"amount": 500}),
             ("ramesh", "promise", NOW - 2 * DAY, {"amount": 500, "dueAt": NOW + 2 * DAY}),
             ("ramesh", "payment", NOW - DAY, {"amount": 200})])
    assert r["promisedTotal"] == 300 and r["customers"][0]["promises"][0]["alreadyReceived"] == 200


def test_no_promises_means_empty_forecast_and_deterministic():
    rows = [("ramesh", "credit", NOW - DAY, {"amount": 300})]
    r = run(rows)
    assert r["range"] == {"low": 0, "expected": 0, "high": 0} and r["outstandingWithoutPromise"] == 300
    assert json.dumps(run(rows), sort_keys=True) == json.dumps(run(rows), sort_keys=True)
