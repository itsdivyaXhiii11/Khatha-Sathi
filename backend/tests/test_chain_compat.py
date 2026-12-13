"""The Python hash chain must produce exactly what src/ledger/chain.js produces."""
import json
from pathlib import Path

from app.ledger import chain

VECTORS = json.loads((Path(__file__).parent / "fixtures" / "js_chain_vectors.json").read_text(encoding="utf-8"))


def test_python_seal_matches_javascript_hashes():
    drafts = [{k: e[k] for k in ("type", "at", "actor", "data")} for e in VECTORS]
    assert chain.seal(drafts, {}) == VECTORS


def test_verify_accepts_js_chain_and_detects_tampering():
    assert chain.verify_chain(VECTORS) == {"ok": True, "checked": len(VECTORS)}
    bad = json.loads(json.dumps(VECTORS))
    bad[1]["data"]["amount"] = 3000
    result = chain.verify_chain(bad)
    assert result["ok"] is False and result["atSeq"] == 2


def test_removing_an_event_breaks_the_chain():
    assert chain.verify_chain(VECTORS[:1] + VECTORS[2:])["ok"] is False
