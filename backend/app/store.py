"""Data access. All writes to the ledger go through append_event, which validates,
checks references, seals into the hash chain and inserts in one transaction."""

from __future__ import annotations

import json
import re
import sqlite3
import time
import uuid

from .credit.config import CreditConfig
from .ledger import chain
from .ledger.events import TARGETABLE, LedgerError, make_event

CLOCK_SKEW_MS = 5 * 60 * 1000


def now_ms() -> int:
    return int(time.time() * 1000)


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


_SLUG = re.compile(r"^[a-z0-9][a-z0-9_-]{1,63}$")


# ---- shops -----------------------------------------------------------------

def create_shop(conn: sqlite3.Connection, name: str, language: str = "hi", shop_id: str | None = None) -> dict:
    shop_id = shop_id or new_id("shop")
    if not _SLUG.match(shop_id):
        raise LedgerError("BAD_ID", "shop id must be 2-64 chars: a-z, 0-9, _ or -")
    try:
        conn.execute("INSERT INTO shops (id, name, language, created_at) VALUES (?, ?, ?, ?)",
                     (shop_id, name.strip(), language, now_ms()))
    except sqlite3.IntegrityError as e:
        raise LedgerError("SHOP_EXISTS", f"could not create shop: {e}") from e
    return get_shop(conn, shop_id)


def get_shop(conn: sqlite3.Connection, shop_id: str) -> dict:
    row = conn.execute("SELECT id, name, language, currency, created_at FROM shops WHERE id = ?",
                       (shop_id,)).fetchone()
    if row is None:
        raise LedgerError("NO_SHOP", f"shop {shop_id} not found")
    return dict(row)


# ---- customers -------------------------------------------------------------

def create_customer(conn: sqlite3.Connection, shop_id: str, name: str, phone: str | None = None,
                    customer_id: str | None = None) -> dict:
    get_shop(conn, shop_id)
    customer_id = customer_id or new_id("cus")
    if not (0 < len(customer_id) <= 64):
        raise LedgerError("BAD_ID", "customer id must be 1-64 chars")
    try:
        conn.execute("INSERT INTO customers (id, shop_id, name, phone, created_at) VALUES (?, ?, ?, ?, ?)",
                     (customer_id, shop_id, name.strip(), phone, now_ms()))
    except sqlite3.IntegrityError as e:
        raise LedgerError("CUSTOMER_EXISTS", f"could not create customer: {e}") from e
    return get_customer(conn, shop_id, customer_id)


def get_customer(conn: sqlite3.Connection, shop_id: str, customer_id: str) -> dict:
    row = conn.execute(
        "SELECT id, shop_id, name, phone, created_at, archived_at FROM customers WHERE id = ? AND shop_id = ?",
        (customer_id, shop_id)).fetchone()
    if row is None:
        raise LedgerError("NO_CUSTOMER", f"customer {customer_id} not found in shop {shop_id}")
    return dict(row)


def list_customers(conn: sqlite3.Connection, shop_id: str, include_removed: bool = False) -> list[dict]:
    get_shop(conn, shop_id)
    q = ("SELECT id, shop_id, name, phone, created_at, archived_at FROM customers "
         "WHERE shop_id = ?")
    if not include_removed:
        q += " AND archived_at IS NULL"
    rows = conn.execute(q + " ORDER BY name COLLATE NOCASE", (shop_id,)).fetchall()
    aliases: dict[str, list[str]] = {}
    for r in conn.execute("SELECT customer_id, alias FROM customer_aliases WHERE shop_id = ?", (shop_id,)):
        aliases.setdefault(r["customer_id"], []).append(r["alias"])
    return [{**dict(r), "aliases": aliases.get(r["id"], [])} for r in rows]


# ---- events ----------------------------------------------------------------

def _row_to_event(row: sqlite3.Row) -> dict:
    return {"seq": row["seq"], "id": row["id"], "type": row["type"], "at": row["at"],
            "actor": row["actor"], "data": json.loads(row["data"]),
            "prev": row["prev_hash"], "hash": row["hash"]}


def load_events(conn: sqlite3.Connection, shop_id: str) -> list[dict]:
    rows = conn.execute(
        "SELECT seq, id, type, at, actor, data, prev_hash, hash FROM events WHERE shop_id = ? ORDER BY seq",
        (shop_id,)).fetchall()
    return [_row_to_event(r) for r in rows]


def _customer_exists(conn: sqlite3.Connection, shop_id: str, customer_id: str) -> bool:
    return conn.execute("SELECT 1 FROM customers WHERE id = ? AND shop_id = ? AND archived_at IS NULL",
                        (customer_id, shop_id)).fetchone() is not None


def _check_references(conn: sqlite3.Connection, shop_id: str, draft: dict) -> None:
    data = draft["data"]
    for cid in (data.get("customerId"), (data.get("patch") or {}).get("customerId")):
        if cid is not None and not _customer_exists(conn, shop_id, cid):
            raise LedgerError("NO_CUSTOMER", f"customer {cid} not found in shop {shop_id}")

    if draft["type"] in ("correction", "undo", "dispute"):
        target = conn.execute("SELECT type FROM events WHERE shop_id = ? AND id = ?",
                              (shop_id, data["targetId"])).fetchone()
        if target is None:
            raise LedgerError("TARGET_NOT_FOUND", f"event {data['targetId']} not found")
        if target["type"] not in TARGETABLE:
            raise LedgerError("BAD_TARGET", f"a {draft['type']} cannot point at a {target['type']} event")
        if draft["type"] == "undo":
            for row in conn.execute("SELECT data FROM events WHERE shop_id = ? AND type = 'undo'", (shop_id,)):
                if json.loads(row["data"]).get("targetId") == data["targetId"]:
                    raise LedgerError("ALREADY_UNDONE", f"event {data['targetId']} was already undone")


def append_event(conn: sqlite3.Connection, shop_id: str, type_: str, data: dict,
                 at: int | None = None, actor: str = "owner") -> dict:
    """Validate, seal and store one event. Returns the sealed event."""
    get_shop(conn, shop_id)
    at = at if at is not None else now_ms()
    if at > now_ms() + CLOCK_SKEW_MS and type_ != "promise":
        raise LedgerError("FUTURE_EVENT", "events cannot be dated in the future")
    draft = make_event(type_, data, at=at, actor=actor)

    conn.execute("BEGIN IMMEDIATE")
    try:
        _check_references(conn, shop_id, draft)
        head_row = conn.execute("SELECT seq, hash FROM events WHERE shop_id = ? ORDER BY seq DESC LIMIT 1",
                                (shop_id,)).fetchone()
        head = {"seq": head_row["seq"], "prev": head_row["hash"]} if head_row else {}
        (ev,) = chain.seal([draft], head)
        amount = ev["data"].get("amount")
        conn.execute(
            "INSERT INTO events (shop_id, seq, id, type, at, actor, customer_id, amount_paise, data, prev_hash, hash) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (shop_id, ev["seq"], ev["id"], ev["type"], ev["at"], ev["actor"], ev["data"].get("customerId"),
             amount * 100 if amount else None, chain.canonical_json(ev["data"]), ev["prev"], ev["hash"]))
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    return ev


def import_log(conn: sqlite3.Connection, shop_id: str, shop: dict, customers: list[dict],
               events: list[dict]) -> dict:
    """Mirror import from the PWA: fast-forward only.

    The incoming sealed log must extend the server's log (id+hash prefix match).
    Divergence is refused (DIVERGED) — never silently overwritten — because two
    writers sealing independently produce two valid but different chains.
    The hash chain is the integrity gate: events are stored byte-for-byte as
    received (canonical JSON of data), after verify_chain passes.
    """
    if not _SLUG.match(shop_id):
        raise LedgerError("BAD_ID", "shop id must be 2-64 chars: a-z, 0-9, _ or -")
    for ev in events:
        if not isinstance(ev, dict) or not {"seq", "id", "type", "at", "actor", "data", "prev", "hash"} <= set(ev):
            raise LedgerError("BAD_CHAIN", "imported event is missing sealed fields (seq/id/type/at/actor/data/prev/hash)")
    verdict = chain.verify_chain(events)
    if not verdict.get("ok"):
        raise LedgerError("BAD_CHAIN", f"imported log does not verify: {verdict.get('reason')}")
    try:
        existing = load_events(conn, shop_id)
    except LedgerError:
        existing = []

    conn.execute("BEGIN IMMEDIATE")
    try:
        for i, old in enumerate(existing):
            new = events[i] if i < len(events) else None
            if new is None or new["id"] != old["id"] or new["hash"] != old["hash"]:
                raise LedgerError("DIVERGED",
                                  "server log is not a prefix of the imported log; sync refused (no silent overwrite)")
        conn.execute(
            "INSERT INTO shops (id, name, language, created_at) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET name = excluded.name, language = excluded.language",
            (shop_id, str(shop.get("name") or "Shop").strip()[:120] or "Shop",
             shop.get("language") if shop.get("language") in ("kn", "hi", "en") else "hi", now_ms()))
        from . import learning
        conn.execute("DELETE FROM customer_aliases WHERE shop_id = ?", (shop_id,))
        for c in customers:
            cid = c.get("id")
            if not cid:
                continue
            conn.execute(
                "INSERT INTO customers (id, shop_id, name, phone, created_at, archived_at) VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET name = excluded.name, phone = excluded.phone, archived_at = excluded.archived_at",
                (cid, shop_id, str(c.get("name") or cid)[:120], c.get("phone"),
                 c.get("createdAt") or now_ms(), c.get("removedAt")))
            for alias in c.get("aliases") or []:
                norm = learning.core(alias)
                if norm:
                    conn.execute(
                        "INSERT OR IGNORE INTO customer_aliases (shop_id, customer_id, alias, alias_norm, created_at) "
                        "VALUES (?, ?, ?, ?, ?)",
                        (shop_id, cid, str(alias)[:80], norm, now_ms()))
        added = 0
        for ev in events[len(existing):]:
            amount = ev["data"].get("amount")
            conn.execute(
                "INSERT INTO events (shop_id, seq, id, type, at, actor, customer_id, amount_paise, data, prev_hash, hash) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (shop_id, ev["seq"], ev["id"], ev["type"], ev["at"], ev["actor"],
                 ev["data"].get("customerId"), amount * 100 if amount else None,
                 chain.canonical_json(ev["data"]), ev["prev"], ev["hash"]))
            added += 1
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    return {"shopId": shop_id, "imported": len(events), "added": added,
            "head": events[-1]["hash"] if events else None}


# ---- settings ---------------------------------------------------------------

def get_config(conn: sqlite3.Connection, shop_id: str) -> CreditConfig:
    get_shop(conn, shop_id)
    row = conn.execute("SELECT credit_config FROM shop_settings WHERE shop_id = ?", (shop_id,)).fetchone()
    return CreditConfig(**json.loads(row["credit_config"])) if row else CreditConfig()


def set_config(conn: sqlite3.Connection, shop_id: str, cfg: CreditConfig) -> CreditConfig:
    get_shop(conn, shop_id)
    conn.execute(
        "INSERT INTO shop_settings (shop_id, credit_config) VALUES (?, ?) "
        "ON CONFLICT(shop_id) DO UPDATE SET credit_config = excluded.credit_config",
        (shop_id, cfg.model_dump_json()))
    return cfg


def get_credit_limit(conn: sqlite3.Connection, shop_id: str, customer_id: str) -> int | None:
    row = conn.execute("SELECT credit_limit FROM customer_credit_limits WHERE shop_id = ? AND customer_id = ?",
                       (shop_id, customer_id)).fetchone()
    return row["credit_limit"] if row else None


def set_credit_limit(conn: sqlite3.Connection, shop_id: str, customer_id: str, limit: int | None) -> int | None:
    get_customer(conn, shop_id, customer_id)
    if limit is None:
        conn.execute("DELETE FROM customer_credit_limits WHERE shop_id = ? AND customer_id = ?",
                     (shop_id, customer_id))
        return None
    conn.execute(
        "INSERT INTO customer_credit_limits (shop_id, customer_id, credit_limit) VALUES (?, ?, ?) "
        "ON CONFLICT(shop_id, customer_id) DO UPDATE SET credit_limit = excluded.credit_limit",
        (shop_id, customer_id, limit))
    return limit


# ---- balances ---------------------------------------------------------------

def customer_balance(conn: sqlite3.Connection, shop_id: str, customer_id: str) -> int:
    from .ledger import derive
    led = derive.replay(load_events(conn, shop_id)).get(customer_id)
    return led.balance if led else 0


# ---- settlement offers --------------------------------------------------------

def _offer_row(row: sqlite3.Row, now: int) -> dict:
    from .credit import settlement
    d = dict(row)
    d["stored_status"] = d["status"]
    d["status"] = settlement.effective_status(d["status"], d["valid_until"], now)
    return d


def create_offer(conn, shop_id: str, customer_id: str, settlement_amount: int, valid_days: int = 0,
                 language: str | None = None, now: int | None = None) -> dict:
    from .credit import settlement
    now = now if now is not None else now_ms()
    shop = get_shop(conn, shop_id)
    cust = get_customer(conn, shop_id, customer_id)
    figures = settlement.compute(customer_balance(conn, shop_id, customer_id), settlement_amount)
    until = settlement.valid_until(now, valid_days)
    lang = language or shop["language"]
    body = settlement.draft_message(cust["name"], figures["balance"], settlement_amount, now, until, lang)
    offer_id = new_id("sof")
    conn.execute(
        "INSERT INTO settlement_offers (id, shop_id, customer_id, balance, settlement_amount, discount, language, "
        "message_body, valid_until, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)",
        (offer_id, shop_id, customer_id, figures["balance"], settlement_amount, figures["discount"], lang,
         body, until, now))
    return get_offer(conn, shop_id, offer_id, now)


def get_offer(conn, shop_id: str, offer_id: str, now: int | None = None) -> dict:
    row = conn.execute("SELECT * FROM settlement_offers WHERE id = ? AND shop_id = ?", (offer_id, shop_id)).fetchone()
    if row is None:
        raise LedgerError("NO_OFFER", f"settlement offer {offer_id} not found")
    return _offer_row(row, now if now is not None else now_ms())


def list_offers(conn, shop_id: str, customer_id: str | None = None, now: int | None = None) -> list[dict]:
    get_shop(conn, shop_id)
    q, args = "SELECT * FROM settlement_offers WHERE shop_id = ?", [shop_id]
    if customer_id:
        q, args = q + " AND customer_id = ?", args + [customer_id]
    t = now if now is not None else now_ms()
    return [_offer_row(r, t) for r in conn.execute(q + " ORDER BY created_at DESC", args)]


def offer_action(conn, shop_id: str, offer_id: str, action: str, body: str | None = None,
                 now: int | None = None) -> dict:
    """send | accept | decline | settle. Settling writes the ledger events."""
    from .credit import settlement
    now = now if now is not None else now_ms()
    offer = get_offer(conn, shop_id, offer_id, now)
    if offer["status"] == "expired":
        raise LedgerError("OFFER_EXPIRED", "this offer has expired; create a new one")
    settlement.require_transition(action, offer["status"])

    if action == "send":
        text = (body if body is not None else offer["message_body"]).strip()
        if not text:
            raise LedgerError("NO_BODY", "message body cannot be empty")
        ev = append_event(conn, shop_id, "message",
                          {"customerId": offer["customer_id"], "channel": "whatsapp", "body": text, "status": "sent"},
                          at=now)
        conn.execute("UPDATE settlement_offers SET status='sent', sent_at=?, message_body=?, message_event_id=? WHERE id=?",
                     (now, text, ev["id"], offer_id))
    elif action in ("accept", "decline"):
        conn.execute("UPDATE settlement_offers SET status=?, resolved_at=? WHERE id=?",
                     ("accepted" if action == "accept" else "declined", now, offer_id))
    else:  # settle
        if customer_balance(conn, shop_id, offer["customer_id"]) != offer["balance"]:
            raise LedgerError("BALANCE_CHANGED",
                              "the customer's balance changed since this offer was made; create a new offer")
        pay = append_event(conn, shop_id, "payment",
                           {"customerId": offer["customer_id"], "amount": offer["settlement_amount"],
                            "note": f"Settlement offer {offer_id}", "source": "api"}, at=now)
        off = append_event(conn, shop_id, "writeoff",
                           {"customerId": offer["customer_id"], "amount": offer["discount"],
                            "reason": f"Settlement discount (offer {offer_id})", "source": "api"}, at=now)
        conn.execute("UPDATE settlement_offers SET status='settled', resolved_at=?, payment_event_id=?, "
                     "writeoff_event_id=? WHERE id=?", (now, pay["id"], off["id"], offer_id))
    return get_offer(conn, shop_id, offer_id, now)


# ---- Learn Your Shop ------------------------------------------------------------

def list_aliases(conn, shop_id: str, customer_id: str | None = None) -> list[dict]:
    get_shop(conn, shop_id)
    q, args = "SELECT customer_id, alias, alias_norm, created_at FROM customer_aliases WHERE shop_id = ?", [shop_id]
    if customer_id:
        q, args = q + " AND customer_id = ?", args + [customer_id]
    return [dict(r) for r in conn.execute(q + " ORDER BY alias_norm", args)]


def add_alias(conn, shop_id: str, customer_id: str, alias: str) -> dict:
    from . import learning
    get_customer(conn, shop_id, customer_id)
    norm = learning.core(alias)
    if not norm:
        raise LedgerError("BAD_ALIAS", "alias must contain a name")
    for c in list_customers(conn, shop_id):
        if c["id"] != customer_id and learning.core(c["name"]) == norm:
            raise LedgerError("ALIAS_TAKEN", f"'{alias.strip()}' is already the name of {c['name']}")
    row = conn.execute("SELECT customer_id FROM customer_aliases WHERE shop_id = ? AND alias_norm = ?",
                       (shop_id, norm)).fetchone()
    if row and row["customer_id"] != customer_id:
        raise LedgerError("ALIAS_TAKEN", f"'{alias.strip()}' already points at another customer")
    if not row:
        conn.execute("INSERT INTO customer_aliases (shop_id, customer_id, alias, alias_norm, created_at) "
                     "VALUES (?, ?, ?, ?, ?)", (shop_id, customer_id, alias.strip(), norm, now_ms()))
    return {"customerId": customer_id, "alias": alias.strip(), "aliasNorm": norm, "alreadyKnown": bool(row)}


def remove_alias(conn, shop_id: str, alias: str) -> None:
    from . import learning
    cur = conn.execute("DELETE FROM customer_aliases WHERE shop_id = ? AND alias_norm = ?",
                       (shop_id, learning.core(alias)))
    if cur.rowcount == 0:
        raise LedgerError("NO_ALIAS", f"alias '{alias}' not found")


def list_corrections(conn, shop_id: str) -> list[dict]:
    get_shop(conn, shop_id)
    return [dict(r) for r in conn.execute(
        "SELECT heard, heard_norm, kind, meant, target_id, hits, last_seen_at FROM hot_words "
        "WHERE shop_id = ? ORDER BY hits DESC, heard_norm", (shop_id,))]


def add_correction(conn, shop_id: str, heard: str, meant: str, kind: str = "phrase",
                   target_id: str | None = None) -> dict:
    from . import learning
    get_shop(conn, shop_id)
    if kind not in learning.KINDS:
        raise LedgerError("BAD_KIND", f"kind must be one of {', '.join(learning.KINDS)}")
    heard_norm, meant = learning.normalize(heard), meant.strip()
    if not heard_norm or not meant:
        raise LedgerError("BAD_CORRECTION", "both 'heard' and 'meant' are required")
    if learning.normalize(meant) == heard_norm:
        raise LedgerError("BAD_CORRECTION", "'heard' and 'meant' are the same")
    if kind == "customer":
        if not target_id:
            raise LedgerError("NO_CUSTOMER", "a customer correction needs the customer id")
        get_customer(conn, shop_id, target_id)
    if kind == "amount" and not meant.isdigit():
        raise LedgerError("BAD_CORRECTION", "an amount correction must be a whole number")
    conn.execute(
        "INSERT INTO hot_words (shop_id, heard, heard_norm, kind, meant, target_id, hits, last_seen_at) "
        "VALUES (?, ?, ?, ?, ?, ?, 1, ?) ON CONFLICT(shop_id, heard_norm, kind) DO UPDATE SET "
        "meant = excluded.meant, target_id = excluded.target_id, heard = excluded.heard, "
        "hits = hits + 1, last_seen_at = excluded.last_seen_at",
        (shop_id, heard.strip(), heard_norm, kind, meant, target_id, now_ms()))
    return dict(conn.execute("SELECT heard, heard_norm, kind, meant, target_id, hits, last_seen_at FROM hot_words "
                             "WHERE shop_id = ? AND heard_norm = ? AND kind = ?", (shop_id, heard_norm, kind)).fetchone())


def remove_correction(conn, shop_id: str, heard: str, kind: str = "phrase") -> None:
    from . import learning
    cur = conn.execute("DELETE FROM hot_words WHERE shop_id = ? AND heard_norm = ? AND kind = ?",
                       (shop_id, learning.normalize(heard), kind))
    if cur.rowcount == 0:
        raise LedgerError("NO_CORRECTION", f"correction for '{heard}' not found")


def vocabulary(conn, shop_id: str) -> dict:
    """Phrases to bias speech recognition: names, confirmed aliases, corrected words."""
    names = [c["name"] for c in list_customers(conn, shop_id)]
    aliases = [a["alias"] for a in list_aliases(conn, shop_id)]
    meant = [c["meant"] for c in list_corrections(conn, shop_id) if c["kind"] != "amount"]
    seen: set[str] = set()
    phrases = [p for p in names + aliases + meant if not (p.lower() in seen or seen.add(p.lower()))]
    return {"customerNames": names, "aliases": aliases, "correctedPhrases": meant, "phrases": phrases}
