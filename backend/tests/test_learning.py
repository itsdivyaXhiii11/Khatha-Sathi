import pytest

from app import learning, store
from app.ledger.events import LedgerError

CUSTOMERS = [{"id": "c1", "name": "Ramesh"}, {"id": "c2", "name": "Suresh"}, {"id": "c3", "name": "Mahesh Kumar"}]


def test_normalize_matches_frontend_rules():
    assert learning.normalize("  Ramesh,  ANNA! ") == "ramesh anna"
    assert learning.normalize("ರಮೇಶ್") == learning.normalize("ರಮೇಶ")  # virama/marks dropped
    assert learning.core("Ramesh anna") == "ramesh"


def test_exact_and_honorific_match():
    for text in ("Ramesh", "ramesh anna", "RAMESH ji"):
        r = learning.resolve(text, CUSTOMERS, [])
        assert r["status"] == "matched" and r["matches"][0]["customerId"] == "c1"


def test_first_name_of_full_name_matches():
    assert learning.resolve("Mahesh", CUSTOMERS, [])["matches"][0]["customerId"] == "c3"


def test_unconfirmed_nickname_is_only_a_suggestion():
    r = learning.resolve("Ramu", CUSTOMERS, [])
    assert r["status"] == "suggest" and r["matches"][0]["customerId"] == "c1"
    assert r["ask"] == "Did you mean Ramesh?"


def test_confirmed_alias_matches_exactly():
    aliases = [{"customer_id": "c1", "alias": "Ramu", "alias_norm": "ramu"}]
    r = learning.resolve("ramu anna", CUSTOMERS, aliases)
    assert r["status"] == "matched" and r["matches"][0]["via"] == "alias"


def test_different_names_are_not_suggested_and_two_rameshes_are_ambiguous():
    assert learning.resolve("Ravi", CUSTOMERS, [])["status"] == "unknown"
    assert learning.resolve("Suresh", CUSTOMERS, [])["matches"][0]["customerId"] == "c2"
    two = CUSTOMERS + [{"id": "c4", "name": "Ramesh Gowda"}]
    r = learning.resolve("Ramesh", two, [])
    assert r["status"] == "ambiguous" and len(r["matches"]) == 2 and r["ask"].startswith("Which one?")
    assert learning.resolve("", CUSTOMERS, [])["status"] == "unknown"


def test_apply_corrections_multiword_and_longest_first():
    rules = [{"heard_norm": "haku", "meant": "haaku", "kind": "phrase"},
             {"heard_norm": "mukkal", "meant": "250", "kind": "amount"},
             {"heard_norm": "ramesh ge", "meant": "Ramesh ge", "kind": "phrase"}]
    out = learning.apply_corrections("Chotu Ramesh ge haku mukkal", rules)
    assert out["corrected"] == "Chotu Ramesh ge haaku 250"
    assert [a["meant"] for a in out["applied"]] == ["Ramesh ge", "haaku", "250"]
    assert learning.apply_corrections("nothing here", rules)["applied"] == []


@pytest.fixture
def shop(conn):
    store.create_shop(conn, "Shop", "kn", "s1")
    store.create_customer(conn, "s1", "Ramesh", customer_id="c1")
    store.create_customer(conn, "s1", "Suresh", customer_id="c2")
    return conn


def test_alias_store_rules(shop):
    assert store.add_alias(shop, "s1", "c1", "Ramu")["alreadyKnown"] is False
    assert store.add_alias(shop, "s1", "c1", "ramu anna")["alreadyKnown"] is True   # idempotent
    with pytest.raises(LedgerError) as e:
        store.add_alias(shop, "s1", "c2", "Ramu")                                    # belongs to Ramesh
    assert e.value.code == "ALIAS_TAKEN"
    with pytest.raises(LedgerError):
        store.add_alias(shop, "s1", "c1", "Suresh")                                  # another customer's name
    with pytest.raises(LedgerError):
        store.add_alias(shop, "s1", "c1", "anna")                                    # only an honorific
    store.remove_alias(shop, "s1", "Ramu")
    assert store.list_aliases(shop, "s1") == []


def test_corrections_count_confirmations_and_validate(shop):
    first = store.add_correction(shop, "s1", "Haku", "haaku")
    again = store.add_correction(shop, "s1", "haku", "haaku")
    assert first["hits"] == 1 and again["hits"] == 2
    with pytest.raises(LedgerError):
        store.add_correction(shop, "s1", "x", "x")
    with pytest.raises(LedgerError):
        store.add_correction(shop, "s1", "mukkal", "two fifty", kind="amount")
    with pytest.raises(LedgerError):
        store.add_correction(shop, "s1", "ramu", "Ramesh", kind="customer")           # needs target
    store.add_correction(shop, "s1", "mukkal", "250", kind="amount")
    store.add_correction(shop, "s1", "ramu", "Ramesh", kind="customer", target_id="c1")
    vocab = store.vocabulary(shop, "s1")
    assert "haaku" in vocab["phrases"] and "Ramesh" in vocab["phrases"] and "250" not in vocab["phrases"]
    store.remove_correction(shop, "s1", "haku")
    with pytest.raises(LedgerError):
        store.remove_correction(shop, "s1", "haku")
