"""Event types and validation. An event is a fact that happened; it is never edited.

Python port of src/ledger/events.js in the Khatha-Sathi frontend. Amounts are whole
rupees (ints), exactly like the app. Corrections and undos are events that point at the
original one.
"""

from __future__ import annotations

from typing import Any

MONEY_TYPES = ("credit", "payment", "writeoff")
META_TYPES = ("promise", "message")
ALL_TYPES = (*MONEY_TYPES, "correction", "undo", "dispute", "resolve", *META_TYPES)
TARGETABLE = frozenset(MONEY_TYPES)

MAX_AMOUNT = 10_000_000


class LedgerError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _is_int(n: Any) -> bool:
    return isinstance(n, int) and not isinstance(n, bool)


def _is_amount(n: Any) -> bool:
    return _is_int(n) and 0 < n <= MAX_AMOUNT


def _is_id(s: Any) -> bool:
    return isinstance(s, str) and 0 < len(s) <= 64


def _need(cond: bool, code: str, msg: str) -> None:
    if not cond:
        raise LedgerError(code, msg)


def make_event(type_: str, data: dict | None, *, at: int, actor: str = "owner") -> dict:
    """Build an unsealed event. Sealing (seq/prev/hash) happens in chain.seal."""
    _need(type_ in ALL_TYPES, "BAD_TYPE", f'Unknown event type "{type_}"')
    _need(isinstance(actor, str) and len(actor) > 0, "BAD_ACTOR", "actor is required")
    _need(_is_int(at) and at > 0, "BAD_TIME", "at must be epoch milliseconds")
    return {"type": type_, "at": at, "actor": actor, "data": validate_data(type_, data or {})}


def validate_data(type_: str, data: dict) -> dict:
    if type_ in MONEY_TYPES:
        _need(_is_id(data.get("customerId")), "NO_CUSTOMER", f"{type_}: customerId is required")
        amount = data.get("amount")
        _need(_is_amount(amount), "BAD_AMOUNT",
              f"{type_}: amount must be a whole rupee value >= 1 (got {amount})")
        out: dict[str, Any] = {"customerId": data["customerId"], "amount": amount}
        if type_ == "writeoff":
            reason = data.get("reason")
            _need(isinstance(reason, str) and len(reason.strip()) >= 3, "NO_REASON",
                  "writeoff: a reason is required")
        if data.get("note"):
            out["note"] = str(data["note"])[:120]
        if data.get("transcript"):
            out["transcript"] = str(data["transcript"])[:300]
        if data.get("source"):
            out["source"] = str(data["source"])[:40]
        if isinstance(data.get("items"), list):
            out["items"] = [str(i)[:40] for i in data["items"][:20]]
        if type_ == "writeoff":
            out["reason"] = str(data["reason"]).strip()[:200]
        return out

    if type_ == "correction":
        _need(_is_id(data.get("targetId")), "NO_TARGET", "correction: targetId is required")
        reason = data.get("reason")
        _need(isinstance(reason, str) and len(reason.strip()) >= 3, "NO_REASON",
              "correction: a reason is required")
        raw = data.get("patch") or {}
        patch: dict[str, Any] = {}
        if raw.get("amount") is not None:
            _need(_is_amount(raw["amount"]), "BAD_AMOUNT",
                  "correction: patch.amount must be a whole rupee value >= 1")
            patch["amount"] = raw["amount"]
        if raw.get("customerId") is not None:
            _need(_is_id(raw["customerId"]), "NO_CUSTOMER", "correction: patch.customerId is invalid")
            patch["customerId"] = raw["customerId"]
        if raw.get("type") is not None:
            _need(raw["type"] in ("credit", "payment"), "BAD_TYPE",
                  "correction: patch.type must be credit or payment")
            patch["type"] = raw["type"]
        _need(len(patch) > 0, "EMPTY_PATCH", "correction: nothing to change")
        return {"targetId": data["targetId"], "patch": patch, "reason": reason.strip()[:200]}

    if type_ == "undo":
        _need(_is_id(data.get("targetId")), "NO_TARGET", "undo: targetId is required")
        out = {"targetId": data["targetId"]}
        if data.get("reason"):
            out["reason"] = str(data["reason"])[:200]
        return out

    if type_ == "promise":
        _need(_is_id(data.get("customerId")), "NO_CUSTOMER", "promise: customerId is required")
        _need(_is_amount(data.get("amount")), "BAD_AMOUNT",
              "promise: amount must be a whole rupee value >= 1")
        _need(_is_int(data.get("dueAt")), "BAD_DUE", "promise: dueAt (epoch ms) is required")
        return {"customerId": data["customerId"], "amount": data["amount"], "dueAt": data["dueAt"]}

    if type_ == "dispute":
        _need(_is_id(data.get("targetId")), "NO_TARGET", "dispute: targetId is required")
        out = {"targetId": data["targetId"]}
        for key, limit in (("reason", 200), ("source", 40), ("channel", 40)):
            if data.get(key) is not None:
                out[key] = str(data[key]).strip()[:limit]
        return out

    if type_ == "resolve":
        _need(_is_id(data.get("targetId")), "NO_TARGET", "resolve: targetId is required")
        action = data.get("action") if data.get("action") in ("confirm", "dismiss") else "confirm"
        return {"targetId": data["targetId"], "action": action}

    if type_ == "message":
        _need(_is_id(data.get("customerId")), "NO_CUSTOMER", "message: customerId is required")
        _need(data.get("channel") in ("whatsapp", "sms", "print"), "BAD_CHANNEL",
              "message: channel must be whatsapp, sms or print")
        body = data.get("body")
        _need(isinstance(body, str) and len(body.strip()) > 0, "NO_BODY", "message: body is required")
        status = data.get("status") if data.get("status") in ("queued", "sent", "failed", "blocked") else "queued"
        return {"customerId": data["customerId"], "channel": data["channel"],
                "body": body[:500], "status": status}

    raise LedgerError("BAD_TYPE", f'Unknown event type "{type_}"')


def signed_effect(ev: dict) -> int:
    t = ev["type"]
    if t == "credit":
        return ev["data"]["amount"]
    if t in ("payment", "writeoff"):
        return -ev["data"]["amount"]
    return 0
