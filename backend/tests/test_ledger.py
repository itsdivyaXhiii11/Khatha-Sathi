import pytest

from app import store
from app.ledger import chain, derive
from app.ledger.events import LedgerError
from tests.conftest import DAY, NOW


def setup_shop(conn):
    store.create_shop(conn, "Test Shop", "en", "shop1")
    store.create_customer(conn, "shop1", "Ramesh", customer_id="ramesh")


def add(conn, type_, amount=None, days_ago=0, **data):
    payload = {"customerId": "ramesh", **data}
    if amount is not None:
        payload["amount"] = amount
    return store.append_event(conn, "shop1", type_, payload, at=NOW - days_ago * DAY)


def test_balance_and_fifo(conn):
    setup_shop(conn)
    add(conn, "credit", 500, 20)
    add(conn, "credit", 300, 10)
    add(conn, "payment", 600, 5)
    led = derive.replay(store.load_events(conn, "shop1"))["ramesh"]
    assert led.balance == 200 and led.paid == 600 and led.given == 800
    assert [lot.remaining for lot in led.lots] == [0, 200]
    assert led.lots[0].closed_ts == NOW - 5 * DAY and led.lots[1].closed_ts is None


def test_overpayment_becomes_advance_for_next_credit(conn):
    setup_shop(conn)
    add(conn, "credit", 100, 10)
    add(conn, "payment", 300, 9)
    add(conn, "credit", 150, 8)
    led = derive.replay(store.load_events(conn, "shop1"))["ramesh"]
    assert led.balance == -50 and led.lots[1].remaining == 0 and led.lots[1].closed_ts == NOW - 8 * DAY


def test_correction_and_undo(conn):
    setup_shop(conn)
    c1 = add(conn, "credit", 500, 10)
    p1 = add(conn, "payment", 500, 9)
    store.append_event(conn, "shop1", "correction",
                       {"targetId": c1["id"], "patch": {"amount": 400}, "reason": "mis-heard"}, at=NOW - 8 * DAY)
    led = derive.replay(store.load_events(conn, "shop1"))["ramesh"]
    assert led.balance == -100
    store.append_event(conn, "shop1", "undo", {"targetId": p1["id"]}, at=NOW - 7 * DAY)
    led = derive.replay(store.load_events(conn, "shop1"))["ramesh"]
    assert led.balance == 400
    with pytest.raises(LedgerError) as e:
        store.append_event(conn, "shop1", "undo", {"targetId": p1["id"]}, at=NOW - 6 * DAY)
    assert e.value.code == "ALREADY_UNDONE"


def test_stored_chain_verifies_and_events_are_append_only(conn):
    setup_shop(conn)
    add(conn, "credit", 500, 3)
    add(conn, "payment", 200, 2)
    assert chain.verify_chain(store.load_events(conn, "shop1"))["ok"]
    with pytest.raises(Exception, match="append-only"):
        conn.execute("UPDATE events SET actor = 'x'")
    with pytest.raises(Exception, match="append-only"):
        conn.execute("DELETE FROM events")


def test_validation_rejects_bad_input(conn):
    setup_shop(conn)
    for bad in ({"amount": 0}, {"amount": -5}, {"amount": 12.5}, {"amount": "500"}):
        with pytest.raises(LedgerError):
            store.append_event(conn, "shop1", "credit", {"customerId": "ramesh", **bad}, at=NOW)
    with pytest.raises(LedgerError) as e:
        store.append_event(conn, "shop1", "credit", {"customerId": "ghost", "amount": 5}, at=NOW)
    assert e.value.code == "NO_CUSTOMER"
    with pytest.raises(LedgerError) as e:
        store.append_event(conn, "shop1", "writeoff", {"customerId": "ramesh", "amount": 5}, at=NOW)
    assert e.value.code == "NO_REASON"
