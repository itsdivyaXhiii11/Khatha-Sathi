import pytest

from app import store
from app.credit import settlement
from app.ledger import chain
from app.ledger.events import LedgerError
from app.util import format_inr
from tests.conftest import DAY, NOW


def shop_with_balance(conn, balance=1000, lang="en"):
    store.create_shop(conn, "Shop", lang, "s1")
    store.create_customer(conn, "s1", "Ramesh", customer_id="ramesh")
    store.append_event(conn, "s1", "credit", {"customerId": "ramesh", "amount": balance}, at=NOW - 3 * DAY)


def test_arithmetic_is_python_and_shopkeeper_chooses_amount():
    f = settlement.compute(1000, 900)
    assert f == {"balance": 1000, "settlementAmount": 900, "discount": 100, "discountPercent": 10.0}
    for bad in (1000, 1200, 0, -5):
        with pytest.raises(LedgerError) as e:
            settlement.compute(1000, bad)
        assert e.value.code == "BAD_SETTLEMENT"
    with pytest.raises(LedgerError) as e:
        settlement.compute(0, 50)
    assert e.value.code == "NOT_OWING"


def test_inr_formatting():
    assert [format_inr(n) for n in (5, 1000, 123456, 1234567)] == ["₹5", "₹1,000", "₹1,23,456", "₹12,34,567"]


def test_message_matches_the_documented_example(conn):
    shop_with_balance(conn)
    o = store.create_offer(conn, "s1", "ramesh", 900, now=NOW)
    assert o["message_body"] == "Hi Ramesh, your pending balance is ₹1,000. If you settle today, we can close it at ₹900. Thank you!"
    assert (o["status"], o["discount"]) == ("draft", 100)


def test_messages_in_hindi_and_kannada_and_future_deadline(conn):
    shop_with_balance(conn)
    hi = store.create_offer(conn, "s1", "ramesh", 900, language="hi", now=NOW)["message_body"]
    kn = store.create_offer(conn, "s1", "ramesh", 900, language="kn", now=NOW)["message_body"]
    later = store.create_offer(conn, "s1", "ramesh", 900, valid_days=3, now=NOW)["message_body"]
    assert "₹1,000" in hi and "₹900" in hi and "आज" in hi
    assert "₹900" in kn and "ಇಂದು" in kn
    assert "by " in later and "today" not in later


def test_full_lifecycle_writes_payment_and_writeoff(conn):
    shop_with_balance(conn)
    o = store.create_offer(conn, "s1", "ramesh", 900, now=NOW)
    oid = o["id"]
    before = len(store.load_events(conn, "s1"))
    sent = store.offer_action(conn, "s1", oid, "send", body="Edited text", now=NOW)
    assert sent["status"] == "sent" and sent["message_body"] == "Edited text" and sent["message_event_id"]
    assert store.offer_action(conn, "s1", oid, "accept", now=NOW)["status"] == "accepted"
    done = store.offer_action(conn, "s1", oid, "settle", now=NOW)
    assert done["status"] == "settled" and done["payment_event_id"] and done["writeoff_event_id"]
    assert store.customer_balance(conn, "s1", "ramesh") == 0
    events = store.load_events(conn, "s1")
    assert [e["type"] for e in events[before:]] == ["message", "payment", "writeoff"]
    assert events[-1]["data"]["amount"] == 100 and "Settlement" in events[-1]["data"]["reason"]
    assert chain.verify_chain(events)["ok"]


def test_declined_offer_changes_no_money(conn):
    shop_with_balance(conn)
    oid = store.create_offer(conn, "s1", "ramesh", 900, now=NOW)["id"]
    store.offer_action(conn, "s1", oid, "send", now=NOW)
    assert store.offer_action(conn, "s1", oid, "decline", now=NOW)["status"] == "declined"
    assert store.customer_balance(conn, "s1", "ramesh") == 1000
    with pytest.raises(LedgerError) as e:
        store.offer_action(conn, "s1", oid, "settle", now=NOW)
    assert e.value.code == "BAD_STATE"


def test_cannot_settle_unsent_stale_or_expired_offers(conn):
    shop_with_balance(conn)
    oid = store.create_offer(conn, "s1", "ramesh", 900, now=NOW)["id"]
    with pytest.raises(LedgerError) as e:
        store.offer_action(conn, "s1", oid, "settle", now=NOW)          # never sent
    assert e.value.code == "BAD_STATE"
    store.offer_action(conn, "s1", oid, "send", now=NOW)
    store.append_event(conn, "s1", "payment", {"customerId": "ramesh", "amount": 200}, at=NOW)
    with pytest.raises(LedgerError) as e:
        store.offer_action(conn, "s1", oid, "settle", now=NOW)          # balance moved
    assert e.value.code == "BALANCE_CHANGED"
    assert store.get_offer(conn, "s1", oid, now=NOW + 2 * DAY)["status"] == "expired"
    with pytest.raises(LedgerError) as e:
        store.offer_action(conn, "s1", oid, "accept", now=NOW + 2 * DAY)
    assert e.value.code == "OFFER_EXPIRED"
