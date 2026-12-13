from app.credit import credit_check
from app.credit.config import CreditConfig
from app.ledger import derive
from tests.conftest import DAY, NOW

CFG = CreditConfig()


def ev(seq, type_, at, **data):
    return {"seq": seq, "id": f"e{seq}", "type": type_, "at": at, "actor": "owner",
            "data": {"customerId": "c", **data}}


def build(rows):
    return derive.replay([ev(i + 1, r[0], r[1], **r[2]) for i, r in enumerate(rows)])["c"]


def good_history(n=4):
    rows = []
    for i in range(n):
        opened = 120 - 20 * i
        rows += [("credit", NOW - opened * DAY, {"amount": 200}),
                 ("payment", NOW - (opened - 8) * DAY, {"amount": 200})]
    return rows


def test_green_for_reliable_customer_within_limit():
    r = credit_check.check(build(good_history()), 500, CFG, NOW)
    assert r["indicator"] == "green" and r["reliability"]["score"] == 100
    assert "Recommendation only" in r["disclaimer"]


def test_new_customer_is_grey_never_red():
    r = credit_check.check(None, 500, CFG, NOW)
    assert r["indicator"] == "grey" and r["reliability"]["status"] == "insufficient_data"
    assert [x["code"] for x in r["reasons"]] == ["INSUFFICIENT_DATA"]


def test_new_customer_over_limit_is_red_for_a_recorded_fact_not_for_being_new():
    r = credit_check.check(None, 9000, CFG, NOW)
    assert r["indicator"] == "red" and r["reasons"][0]["code"] == "LIMIT_EXCEEDED"


def test_limit_rules():
    led = build(good_history() + [("credit", NOW - 2 * DAY, {"amount": 3500})])
    assert credit_check.check(led, 600, CFG, NOW)["indicator"] == "amber"            # 4100 > 80% of 5000
    assert credit_check.check(led, 2000, CFG, NOW)["indicator"] == "red"             # 5500 > 5000
    assert credit_check.check(led, 2000, CFG, NOW, credit_limit=10000)["indicator"] == "green"


def test_overdue_rules():
    amber = build(good_history() + [("credit", NOW - 25 * DAY, {"amount": 100})])    # due day 15 -> 10 days overdue
    red = build(good_history() + [("credit", NOW - 50 * DAY, {"amount": 100})])      # 35 days overdue
    assert credit_check.check(amber, 100, CFG, NOW)["indicator"] == "amber"
    r = credit_check.check(red, 100, CFG, NOW)
    assert r["indicator"] == "red" and r["facts"]["daysOverdue"] == 35


def test_poor_reliability_is_red_and_lists_reasons():
    rows = []
    for i in range(4):
        opened = 200 - 40 * i
        rows += [("credit", NOW - opened * DAY, {"amount": 100}),
                 ("payment", NOW - (opened - 45) * DAY, {"amount": 100})]
    r = credit_check.check(build(rows), 100, CFG, NOW)
    assert r["indicator"] == "red"
    assert "LOW_RELIABILITY" in [x["code"] for x in r["reasons"]]


def test_broken_promises_escalate():
    rows = good_history() + [("promise", NOW - (60 - 10 * i) * DAY, {"amount": 100, "dueAt": NOW - (55 - 10 * i) * DAY})
                             for i in range(2)]
    amber = credit_check.check(build(rows), 100, CFG, NOW)
    assert any(x["code"] == "PROMISES_BROKEN" and x["severity"] == "amber" for x in amber["reasons"])


def test_same_inputs_same_answer():
    led = build(good_history())
    assert credit_check.check(led, 500, CFG, NOW) == credit_check.check(led, 500, CFG, NOW)
