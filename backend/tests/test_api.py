import re
from pathlib import Path

from app import seed
from app.ledger.derive import DAY_MS
from tests.conftest import NOW


def test_end_to_end_seeded_shop(client, tmp_path):
    from app import db
    conn = db.connect(str(tmp_path / "api.db"))
    seed.seed(conn, now=NOW)
    conn.close()

    base = "/api/shops/demo-shop"
    assert client.get(f"{base}/ledger/verify").json()["ok"] is True

    ramesh = client.get(f"{base}/customers/ramesh/reliability", params={"as_of_ms": NOW}).json()
    assert ramesh["status"] == "scored" and ramesh["band"] == "good" and ramesh["score"] >= 85
    assert ramesh["explanation"] and ramesh["components"]

    suresh = client.get(f"{base}/customers/suresh/credit-check", params={"amount": 500, "as_of_ms": NOW}).json()
    assert suresh["indicator"] == "red" and suresh["reasons"]

    mahesh = client.get(f"{base}/customers/mahesh/credit-check", params={"amount": 500, "as_of_ms": NOW}).json()
    assert mahesh["indicator"] == "grey" and mahesh["reliability"]["status"] == "insufficient_data"


def test_create_flow_and_errors(client):
    assert client.post("/api/shops", json={"name": "Shop", "language": "en", "id": "s1"}).status_code == 201
    assert client.post("/api/shops", json={"name": "Shop", "id": "s1"}).status_code == 409
    assert client.post("/api/shops/s1/customers", json={"name": "Ravi", "id": "ravi"}).status_code == 201

    r = client.post("/api/shops/s1/events", json={"type": "credit", "data": {"customerId": "ravi", "amount": 250}})
    assert r.status_code == 201 and r.json()["seq"] == 1

    bad = client.post("/api/shops/s1/events", json={"type": "credit", "data": {"customerId": "ravi", "amount": -1}})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "BAD_AMOUNT"
    assert client.post("/api/shops/s1/events", json={"type": "credit", "data": {"customerId": "zzz", "amount": 5}}).status_code == 404
    assert client.get("/api/shops/nope/customers").status_code == 404

    assert client.get("/api/shops/s1/customers/ravi/balance").json()["balance"] == 250
    chk = client.get("/api/shops/s1/customers/ravi/credit-check", params={"amount": 100}).json()
    assert chk["indicator"] == "grey"
    assert client.get("/api/shops/s1/customers/ravi/credit-check").status_code == 422  # amount required


def test_settings_and_per_customer_limit(client):
    client.post("/api/shops", json={"name": "Shop", "id": "s2"})
    client.post("/api/shops/s2/customers", json={"name": "Ravi", "id": "ravi"})
    cfg = client.get("/api/shops/s2/settings/credit").json()
    assert cfg["terms_days"] == 15
    cfg["default_credit_limit"] = 200
    assert client.put("/api/shops/s2/settings/credit", json=cfg).status_code == 200
    chk = client.get("/api/shops/s2/customers/ravi/credit-check", params={"amount": 300}).json()
    assert chk["indicator"] == "red" and chk["facts"]["creditLimit"] == 200
    client.put("/api/shops/s2/customers/ravi/credit-limit", json={"credit_limit": 1000})
    chk = client.get("/api/shops/s2/customers/ravi/credit-check", params={"amount": 300}).json()
    assert chk["indicator"] == "grey" and chk["facts"]["creditLimit"] == 1000
    cfg["weight_on_time"] = 0.9
    assert client.put("/api/shops/s2/settings/credit", json=cfg).status_code == 422  # weights must sum to 1


def test_no_language_model_in_the_credit_code():
    """Phase 13 rule: every number is computed by deterministic code, never by an LLM."""
    root = Path(__file__).resolve().parent.parent / "app"
    banned = re.compile(r"\b(anthropic|openai|langchain|litellm|random|llm)\b", re.I)
    for path in list((root / "credit").glob("*.py")) + list((root / "ledger").glob("*.py")):
        text = path.read_text(encoding="utf-8")
        code = "\n".join(l for l in text.splitlines() if not l.strip().startswith("#"))
        hits = [m.group(0) for line in code.splitlines() if re.match(r"\s*(import|from)\s", line)
                for m in [banned.search(line)] if m]
        assert not hits, f"{path.name} imports {hits}"


def _seeded(client, tmp_path):
    from app import db
    conn = db.connect(str(tmp_path / "api.db"))
    seed.seed(conn)  # real clock: the HTTP endpoints use the real clock too
    conn.close()
    return "/api/shops/demo-shop"


def test_forecast_endpoint(client, tmp_path):
    base = _seeded(client, tmp_path)
    r = client.get(f"{base}/forecast/collections").json()
    assert r["promisedTotal"] == 1000 and r["range"]["low"] <= r["range"]["expected"] <= r["range"]["high"]
    assert {c["name"] for c in r["customers"]} == {"Suresh", "Mahesh (new)"}
    assert client.get(f"{base}/forecast/collections", params={"days": 1}).json()["promisedTotal"] == 0


def test_settlement_flow_over_http(client, tmp_path):
    base = _seeded(client, tmp_path)
    bal = client.get(f"{base}/customers/mahesh/balance").json()["balance"]
    assert bal == 300
    assert client.post(f"{base}/customers/mahesh/settlements", json={"settlement_amount": 300}).status_code == 422
    r = client.post(f"{base}/customers/mahesh/settlements", json={"settlement_amount": 250, "language": "en"})
    assert r.status_code == 201
    offer = r.json()
    assert offer["discount"] == 50 and "₹300" in offer["message_body"] and "₹250" in offer["message_body"]
    oid = offer["id"]
    assert client.post(f"{base}/settlements/{oid}/paid").status_code == 409            # not sent yet
    assert client.post(f"{base}/settlements/{oid}/sent", json={}).json()["status"] == "sent"
    assert client.post(f"{base}/settlements/{oid}/outcome", json={"outcome": "accepted"}).json()["status"] == "accepted"
    assert client.post(f"{base}/settlements/{oid}/paid").json()["status"] == "settled"
    assert client.get(f"{base}/customers/mahesh/balance").json()["balance"] == 0
    assert client.get(f"{base}/ledger/verify").json()["ok"] is True
    assert [o["id"] for o in client.get(f"{base}/settlements", params={"customer_id": "mahesh"}).json()] == [oid]
    assert client.post(f"{base}/customers/mahesh/settlements", json={"settlement_amount": 5}).status_code == 409  # owes nothing


def test_learn_your_shop_over_http(client, tmp_path):
    base = _seeded(client, tmp_path)
    r = client.get(f"{base}/learn/resolve", params={"text": "Ramu"}).json()
    assert r["status"] == "suggest" and r["matches"][0]["customerId"] == "ramesh"
    assert client.post(f"{base}/customers/ramesh/aliases", json={"alias": "Ramu"}).status_code == 201
    assert client.get(f"{base}/learn/resolve", params={"text": "ramu anna"}).json()["status"] == "matched"
    assert client.post(f"{base}/customers/suresh/aliases", json={"alias": "Ramu"}).status_code == 409

    assert client.post(f"{base}/learn/corrections", json={"heard": "haku", "meant": "haaku"}).status_code == 201
    fixed = client.post(f"{base}/learn/apply", json={"transcript": "Chotu Ramu ge 500 credit haku"}).json()
    assert fixed["corrected"].endswith("credit haaku") and fixed["applied"][0]["heard"] == "haku"
    vocab = client.get(f"{base}/learn/vocabulary").json()
    assert "Ramu" in vocab["phrases"] and "haaku" in vocab["phrases"] and "Ramesh" in vocab["phrases"]
    assert client.delete(f"{base}/learn/aliases", params={"alias": "Ramu"}).status_code == 204
    assert client.delete(f"{base}/learn/aliases", params={"alias": "Ramu"}).status_code == 404
