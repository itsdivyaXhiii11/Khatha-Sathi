"""Learn Your Shop: customer aliases and corrected words. Deterministic string matching.

* Normalisation mirrors normalizeName() in the frontend's src/nlu/customers.js (NFKD,
  lowercase, punctuation and combining marks removed) so both sides agree on spellings.
* A name only becomes an alias when the shopkeeper confirms it. A fuzzy match ("Ramu" ~
  "Ramesh") is a SUGGESTION and is never applied on its own.
* Corrections map what speech recognition heard to what the shopkeeper meant.
"""

from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher

KINDS = ("customer", "item", "amount", "phrase")
SUGGEST_THRESHOLD = 0.75


def normalize(text: str) -> str:
    s = unicodedata.normalize("NFKD", str(text or "")).lower()
    s = re.sub(r"[₹,.;:!?()\"'“”‘’\-–—/\\|]", " ", s)
    s = "".join(ch for ch in s if not unicodedata.category(ch).startswith("M"))
    return re.sub(r"\s+", " ", s).strip()


HONORIFICS = {normalize(h) for h in
              ("ji", "anna", "akka", "bhai", "ben", "seth", "madam", "sir", "guru", "जी", "भाई", "अन्ना", "ಅಣ್ಣ", "ಅಕ್ಕ", "ಜಿ")}


def core_tokens(text: str) -> list[str]:
    return [t for t in normalize(text).split(" ") if t and t not in HONORIFICS]


def core(text: str) -> str:
    return " ".join(core_tokens(text))


def similarity(a: str, b: str) -> float:
    if a == b:
        return 1.0
    ratio = SequenceMatcher(None, a, b).ratio()
    prefix = 0
    for x, y in zip(a, b):
        if x != y:
            break
        prefix += 1
    short = min(len(a), len(b))
    if prefix >= 3 and prefix >= 0.6 * short:
        ratio = max(ratio, 0.8)
    return ratio


def resolve(text: str, customers: list[dict], aliases: list[dict], threshold: float = SUGGEST_THRESHOLD) -> dict:
    """Who does `text` refer to? status: matched | ambiguous | suggest | unknown."""
    query = core(text)
    result = {"query": query, "status": "unknown", "matches": [], "ask": None}
    if not query:
        return result
    qtokens = set(query.split(" "))

    keys: list[tuple[str, str, str]] = []  # (customer_id, key, via)
    for c in customers:
        keys.append((c["id"], core(c["name"]), "name"))
    for a in aliases:
        keys.append((a["customer_id"], a["alias_norm"], "alias"))
    names = {c["id"]: c["name"] for c in customers}

    best: dict[str, dict] = {}

    def offer(cid: str, score: float, via: str) -> None:
        if cid in names and (cid not in best or score > best[cid]["score"]):
            best[cid] = {"customerId": cid, "name": names[cid], "score": round(score, 3), "via": via}

    for cid, key, via in keys:
        if not key:
            continue
        if key == query:
            offer(cid, 1.0, via)
        elif qtokens <= set(key.split(" ")):
            offer(cid, 0.95, "name_part" if via == "name" else "alias_part")
    sure = sorted((m for m in best.values() if m["score"] >= 0.95), key=lambda m: (-m["score"], m["name"]))
    if len(sure) == 1:
        return {**result, "status": "matched", "matches": sure}
    if len(sure) > 1:
        return {**result, "status": "ambiguous", "matches": sure,
                "ask": "Which one? " + " or ".join(m["name"] for m in sure) + "?"}

    best.clear()
    for cid, key, via in keys:
        if key:
            offer(cid, similarity(query, key), "similar_" + via)
    close = sorted((m for m in best.values() if m["score"] >= threshold), key=lambda m: (-m["score"], m["name"]))[:3]
    if close:
        return {**result, "status": "suggest", "matches": close,
                "ask": "Did you mean " + " or ".join(m["name"] for m in close) + "?"}
    return result


def apply_corrections(transcript: str, corrections: list[dict]) -> dict:
    """Replace phrases the recogniser keeps getting wrong with what the shopkeeper meant."""
    rules = sorted(({**c, "heard": c["heard_norm"].split(" ")} for c in corrections if c["heard_norm"]),
                   key=lambda r: -len(r["heard"]))
    words = transcript.split()
    norm = [normalize(w) for w in words]
    out: list[str] = []
    applied: list[dict] = []
    i = 0
    while i < len(words):
        for r in rules:
            k = len(r["heard"])
            if i + k <= len(words) and norm[i:i + k] == r["heard"]:
                out.append(r["meant"])
                applied.append({"heard": " ".join(words[i:i + k]), "meant": r["meant"], "kind": r["kind"],
                                "targetId": r.get("target_id")})
                i += k
                break
        else:
            out.append(words[i])
            i += 1
    return {"original": transcript, "corrected": " ".join(out), "applied": applied}
