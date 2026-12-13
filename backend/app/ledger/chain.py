"""Hash chain: sealing, canonical serialisation and verification.

Byte-for-byte compatible with src/ledger/chain.js: the same event hashes to the same value
in the browser and here, so a log exported from the app verifies on the server.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any

GENESIS = "0" * 64
CHAIN_VERSION = 1


def canonical_json(value: Any) -> str:
    """Deterministic JSON: keys sorted at every level, no whitespace, non-ASCII kept as-is."""
    if value is None or isinstance(value, (bool, int, str)):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, float):
        raise TypeError("floats are not allowed in ledger events")
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(canonical_json(v) for v in value) + "]"
    if isinstance(value, dict):
        return "{" + ",".join(
            json.dumps(k, ensure_ascii=False) + ":" + canonical_json(value[k]) for k in sorted(value)
        ) + "}"
    raise TypeError(f"unsupported type in event: {type(value).__name__}")


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def hash_input(ev: dict, prev_hash: str) -> str:
    return canonical_json({
        "v": CHAIN_VERSION,
        "seq": ev["seq"],
        "type": ev["type"],
        "at": ev["at"],
        "actor": ev["actor"],
        "data": ev["data"],
        "prev": prev_hash,
    })


def event_hash(ev: dict, prev_hash: str) -> str:
    return sha256_hex(hash_input(ev, prev_hash))


def event_id(hash_: str) -> str:
    return f"evt_{hash_[:16]}"


def seal(drafts: list[dict], head: dict | None = None) -> list[dict]:
    """Turn validated drafts into sealed events. `head` is {seq, prev} of the last event."""
    head = head or {}
    seq = head.get("seq", 0) + 1
    prev = head.get("prev") or GENESIS
    out = []
    for draft in drafts:
        base = {"seq": seq, "type": draft["type"], "at": draft["at"],
                "actor": draft["actor"], "data": draft["data"]}
        h = event_hash(base, prev)
        out.append({**base, "id": event_id(h), "prev": prev, "hash": h})
        prev = h
        seq += 1
    return out


def head_of(events: list[dict]) -> dict:
    if not events:
        return {"seq": 0, "prev": GENESIS}
    return {"seq": events[-1]["seq"], "prev": events[-1]["hash"]}


def verify_chain(events: list[dict]) -> dict:
    """Recompute the chain from scratch."""
    prev = GENESIS
    for i, ev in enumerate(events):
        expect_seq = i + 1
        if ev.get("seq") != expect_seq:
            return {"ok": False, "checked": i, "atSeq": expect_seq,
                    "reason": f"sequence gap: expected {expect_seq}, found {ev.get('seq')}"}
        if ev.get("prev") != prev:
            return {"ok": False, "checked": i, "atSeq": ev["seq"],
                    "reason": "previous hash does not match the preceding event"}
        expected = event_hash(ev, prev)
        if ev.get("hash") != expected:
            return {"ok": False, "checked": i, "atSeq": ev["seq"],
                    "reason": "event hash does not match its contents (tampered)"}
        if ev.get("id") != event_id(ev["hash"]):
            return {"ok": False, "checked": i, "atSeq": ev["seq"],
                    "reason": "event id does not match its hash"}
        prev = ev["hash"]
    return {"ok": True, "checked": len(events)}
