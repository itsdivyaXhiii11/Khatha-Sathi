"""PWA mirror sync: /import fast-forward rules.

The PWA seals its own chain; importing must reproduce it byte-for-byte.
Divergent logs are refused (409), tampered logs rejected (422) — sync must
never silently overwrite either side.
"""
import copy

from fastapi.testclient import TestClient

from app import db, store
from app.main import create_app


def source_log():
    """A sealed log built the way the PWA builds it (via store appends)."""
    conn = db.connect(":memory:")
    db.init_db(conn)
    store.create_shop(conn, "Lakshmi Provisions", "kn", "shop-a")
    cust = store.create_customer(conn, "shop-a", "Ramesh", phone="9845011299", customer_id="c_ramesh")
    store.add_alias(conn, "shop-a", "c_ramesh", "Ramu")
    store.append_event(conn, "shop-a", "credit", {"customerId": "c_ramesh", "amount": 340, "transcript": "Ramesh ka 340 udhaar"})
    store.append_event(conn, "shop-a", "payment", {"customerId": "c_ramesh", "amount": 100})
    payload = {
        "shop": {"name": "Lakshmi Provisions", "language": "kn"},
        "customers": [{
            "id": cust["id"], "name": "Ramesh", "phone": "9845011299",
            "aliases": ["ramu"], "createdAt": cust["created_at"],
        }],
        "events": store.load_events(conn, "shop-a"),
    }
    return payload


def client(tmp_path):
    return TestClient(create_app(str(tmp_path / "sync.db")))


def test_import_into_empty_server_then_idempotent_and_fast_forward(tmp_path):
    c = client(tmp_path)
    payload = source_log()
    r = c.post("/api/shops/shop-a/import", json=payload)
    assert r.status_code == 200, r.text
    assert r.json()["added"] == 2

    # Same log again: nothing added, still ok.
    r = c.post("/api/shops/shop-a/import", json=payload)
    assert r.status_code == 200 and r.json()["added"] == 0

    # Server now verifies and serves the identical chain.
    assert c.get("/api/shops/shop-a/ledger/verify").json()["ok"] is True
    events = c.get("/api/shops/shop-a/events").json()
    assert [e["hash"] for e in events] == [e["hash"] for e in payload["events"]]
    customers = c.get("/api/shops/shop-a/customers").json()
    assert customers[0]["aliases"] == ["ramu"]


def test_import_refuses_divergent_log(tmp_path):
    c = client(tmp_path)
    payload = source_log()
    assert c.post("/api/shops/shop-a/import", json=payload).status_code == 200
    # Server-side writer appends its own event (e.g. settlement via API)…
    ev = c.post("/api/shops/shop-a/events", json={
        "type": "payment", "data": {"customerId": "c_ramesh", "amount": 10}}).json()
    assert ev["seq"] == 3
    # …then the PWA pushes a different third event: must be refused, not overwritten.
    fork = copy.deepcopy(payload)
    fork["events"] = fork["events"] + [{
        **copy.deepcopy(payload["events"][-1]),
        "seq": 3,
        "data": {"customerId": "c_ramesh", "amount": 999},
    }]
    fork["events"][2]["prev"] = payload["events"][-1]["hash"]
    # Re-seal fork event 3 with the real chain helper so only divergence (not tampering) is tested.
    from app.ledger import chain
    base = {k: fork["events"][2][k] for k in ("seq", "type", "at", "actor", "data")}
    h = chain.event_hash(base, fork["events"][2]["prev"])
    fork["events"][2].update({"id": chain.event_id(h), "hash": h})
    r = c.post("/api/shops/shop-a/import", json=fork)
    assert r.status_code == 409, r.text
    assert r.json()["error"]["code"] == "DIVERGED"
    # Server log untouched.
    assert len(c.get("/api/shops/shop-a/events").json()) == 3


def test_import_rejects_tampered_chain(tmp_path):
    c = client(tmp_path)
    payload = source_log()
    payload["events"][0]["data"]["amount"] = 999999  # hash no longer matches
    r = c.post("/api/shops/shop-a/import", json=payload)
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] == "BAD_CHAIN"


def test_customers_include_removed_for_pull(tmp_path):
    c = client(tmp_path)
    payload = source_log()
    payload["customers"][0]["removedAt"] = 1765500000000
    assert c.post("/api/shops/shop-a/import", json=payload).status_code == 200
    assert c.get("/api/shops/shop-a/customers").json() == []
    pulled = c.get("/api/shops/shop-a/customers?include_removed=true").json()
    assert pulled[0]["name"] == "Ramesh" and pulled[0]["archived_at"] == 1765500000000
