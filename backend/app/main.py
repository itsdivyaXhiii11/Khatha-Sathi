"""FastAPI app. Run with:  uvicorn app.main:app --reload"""

from __future__ import annotations

import os
import sqlite3
from collections.abc import Iterator

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import db, store
from . import learning
from .credit import credit_check, forecast, reliability
from .credit.config import CreditConfig
from .ledger import chain, derive
from .ledger.events import LedgerError

DB_PATH = os.environ.get("CHOTU_DB", "chotu.db")

STATUS = {"NO_SHOP": 404, "NO_CUSTOMER": 404, "TARGET_NOT_FOUND": 404, "NO_OFFER": 404,
          "NO_ALIAS": 404, "NO_CORRECTION": 404,
          "SHOP_EXISTS": 409, "CUSTOMER_EXISTS": 409, "ALREADY_UNDONE": 409, "NOT_OWING": 409,
          "DIVERGED": 409,
          "BAD_STATE": 409, "OFFER_EXPIRED": 409, "BALANCE_CHANGED": 409, "ALIAS_TAKEN": 409}


# ---- request models ----------------------------------------------------
class ShopIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    language: str = Field("hi", pattern="^(kn|hi|en)$")
    id: str | None = None

class CustomerIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str | None = Field(None, max_length=20)
    id: str | None = None

class EventIn(BaseModel):
    type: str
    data: dict
    at: int | None = None
    actor: str = "owner"

class LimitIn(BaseModel):
    credit_limit: int | None = Field(None, ge=1, le=10_000_000)


class OfferIn(BaseModel):
    settlement_amount: int = Field(ge=1, le=10_000_000, description="Rupees the shopkeeper will accept to close the balance")
    valid_days: int = Field(0, ge=0, le=60, description="0 = valid until the end of today")
    language: str | None = Field(None, pattern="^(en|hi|kn)$")


class SendIn(BaseModel):
    body: str | None = Field(None, max_length=500, description="Edited message; omit to send the draft as is")


class OutcomeIn(BaseModel):
    outcome: str = Field(pattern="^(accepted|declined)$")


class AliasIn(BaseModel):
    alias: str = Field(min_length=1, max_length=80)


class CorrectionIn(BaseModel):
    heard: str = Field(min_length=1, max_length=120)
    meant: str = Field(min_length=1, max_length=120)
    kind: str = "phrase"
    target_id: str | None = None


class TranscriptIn(BaseModel):
    transcript: str = Field(max_length=500)


class ImportIn(BaseModel):
    shop: dict = Field(default_factory=dict)
    customers: list[dict] = Field(default_factory=list)
    events: list[dict] = Field(default_factory=list, description="Sealed events from the PWA ledger (seq/id/hash/prev included)")


def create_app(db_path: str | None = None) -> FastAPI:
    path = db_path or DB_PATH
    with db.connect(path) as conn:
        db.init_db(conn)

    app = FastAPI(title="Chotu.ai backend", version="0.13.0",
                  description="Ledger + Phase 13 credit intelligence. Every number is computed by code.")
    origins = [o for o in os.environ.get("CHOTU_CORS_ORIGINS", "http://localhost:5173,http://localhost:3000").split(",") if o]
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["*"])

    def get_conn() -> Iterator[sqlite3.Connection]:
        conn = db.connect(path)
        try:
            yield conn
        finally:
            conn.close()

    @app.exception_handler(LedgerError)
    async def ledger_error(_: Request, exc: LedgerError):
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=STATUS.get(exc.code, 422),
                            content={"error": {"code": exc.code, "message": exc.message}})

    Conn = Depends(get_conn)

    # ---- helpers -----------------------------------------------------------
    def snapshot(conn, shop_id: str, customer_id: str, as_of: int | None):
        store.get_customer(conn, shop_id, customer_id)
        cfg = store.get_config(conn, shop_id)
        when = as_of if as_of is not None else store.now_ms()
        ledgers = derive.replay(store.load_events(conn, shop_id))
        return ledgers.get(customer_id), cfg, when

    # ---- routes ------------------------------------------------------------
    @app.get("/health")
    def health():
        return {"ok": True, "service": "chotu-backend", "phase": 13}

    @app.post("/api/shops", status_code=201)
    def create_shop(body: ShopIn, conn=Conn):
        return store.create_shop(conn, body.name, body.language, body.id)

    @app.get("/api/shops/{shop_id}")
    def get_shop(shop_id: str, conn=Conn):
        return store.get_shop(conn, shop_id)

    @app.post("/api/shops/{shop_id}/customers", status_code=201)
    def create_customer(shop_id: str, body: CustomerIn, conn=Conn):
        return store.create_customer(conn, shop_id, body.name, body.phone, body.id)

    @app.get("/api/shops/{shop_id}/customers")
    def list_customers(shop_id: str, include_removed: bool = False, conn=Conn):
        return store.list_customers(conn, shop_id, include_removed=include_removed)

    @app.post("/api/shops/{shop_id}/import")
    def import_log(shop_id: str, body: ImportIn, conn=Conn):
        """PWA mirror sync: fast-forward-only import of a verified sealed log."""
        return store.import_log(conn, shop_id, body.shop, body.customers, body.events)

    @app.post("/api/shops/{shop_id}/events", status_code=201)
    def add_event(shop_id: str, body: EventIn, conn=Conn):
        return store.append_event(conn, shop_id, body.type, body.data, body.at, body.actor)

    @app.get("/api/shops/{shop_id}/events")
    def list_events(shop_id: str, customer_id: str | None = None, conn=Conn):
        store.get_shop(conn, shop_id)
        events = store.load_events(conn, shop_id)
        if customer_id:
            events = [e for e in events if e["data"].get("customerId") == customer_id]
        return events

    @app.get("/api/shops/{shop_id}/ledger/verify")
    def verify(shop_id: str, conn=Conn):
        store.get_shop(conn, shop_id)
        return chain.verify_chain(store.load_events(conn, shop_id))

    @app.get("/api/shops/{shop_id}/customers/{customer_id}/balance")
    def balance(shop_id: str, customer_id: str, conn=Conn):
        ledger, _cfg, _when = snapshot(conn, shop_id, customer_id, None)
        if ledger is None:
            return {"customerId": customer_id, "balance": 0, "given": 0, "paid": 0,
                    "writtenOff": 0, "advance": 0, "open": 0}
        return {"customerId": customer_id, "balance": ledger.balance, "given": ledger.given,
                "paid": ledger.paid, "writtenOff": ledger.written_off, "advance": ledger.advance,
                "open": ledger.open_amount}

    @app.get("/api/shops/{shop_id}/settings/credit")
    def get_credit_settings(shop_id: str, conn=Conn):
        return store.get_config(conn, shop_id)

    @app.put("/api/shops/{shop_id}/settings/credit")
    def put_credit_settings(shop_id: str, cfg: CreditConfig, conn=Conn):
        return store.set_config(conn, shop_id, cfg)

    @app.put("/api/shops/{shop_id}/customers/{customer_id}/credit-limit")
    def put_limit(shop_id: str, customer_id: str, body: LimitIn, conn=Conn):
        return {"customerId": customer_id,
                "creditLimit": store.set_credit_limit(conn, shop_id, customer_id, body.credit_limit)}

    # ---- Phase 13: credit intelligence --------------------------------------
    @app.get("/api/shops/{shop_id}/customers/{customer_id}/reliability")
    def get_reliability(shop_id: str, customer_id: str,
                        as_of_ms: int | None = Query(None, description="evaluate at this time (testing/demos)"),
                        conn=Conn):
        ledger, cfg, when = snapshot(conn, shop_id, customer_id, as_of_ms)
        return {"customerId": customer_id, **reliability.compute(ledger, cfg, when)}

    @app.get("/api/shops/{shop_id}/customers/{customer_id}/credit-check")
    def get_credit_check(shop_id: str, customer_id: str,
                         amount: int = Query(..., ge=1, le=10_000_000, description="rupees the shopkeeper wants to give"),
                         as_of_ms: int | None = None, conn=Conn):
        ledger, cfg, when = snapshot(conn, shop_id, customer_id, as_of_ms)
        limit = store.get_credit_limit(conn, shop_id, customer_id)
        return {"customerId": customer_id,
                **credit_check.check(ledger, amount, cfg, when, credit_limit=limit)}

    # ---- Phase 13: settlement offers ------------------------------------------
    @app.post("/api/shops/{shop_id}/customers/{customer_id}/settlements", status_code=201)
    def create_offer(shop_id: str, customer_id: str, body: OfferIn, conn=Conn):
        return store.create_offer(conn, shop_id, customer_id, body.settlement_amount, body.valid_days, body.language)

    @app.get("/api/shops/{shop_id}/settlements")
    def list_offers(shop_id: str, customer_id: str | None = None, conn=Conn):
        return store.list_offers(conn, shop_id, customer_id)

    @app.get("/api/shops/{shop_id}/settlements/{offer_id}")
    def get_offer(shop_id: str, offer_id: str, conn=Conn):
        return store.get_offer(conn, shop_id, offer_id)

    @app.post("/api/shops/{shop_id}/settlements/{offer_id}/sent")
    def offer_sent(shop_id: str, offer_id: str, body: SendIn | None = None, conn=Conn):
        """The shopkeeper reviewed the draft and sent it on WhatsApp themselves."""
        return store.offer_action(conn, shop_id, offer_id, "send", body.body if body else None)

    @app.post("/api/shops/{shop_id}/settlements/{offer_id}/outcome")
    def offer_outcome(shop_id: str, offer_id: str, body: OutcomeIn, conn=Conn):
        action = "accept" if body.outcome == "accepted" else "decline"
        return store.offer_action(conn, shop_id, offer_id, action)

    @app.post("/api/shops/{shop_id}/settlements/{offer_id}/paid")
    def offer_paid(shop_id: str, offer_id: str, conn=Conn):
        """The customer paid the settled amount: records the payment and the discount write-off."""
        return store.offer_action(conn, shop_id, offer_id, "settle")

    # ---- Phase 13: collections forecast ----------------------------------------
    @app.get("/api/shops/{shop_id}/forecast/collections")
    def collections_forecast(shop_id: str, days: int | None = Query(None, ge=1, le=60),
                             as_of_ms: int | None = None, conn=Conn):
        cfg = store.get_config(conn, shop_id)
        ledgers = derive.replay(store.load_events(conn, shop_id))
        names = {c["id"]: c["name"] for c in store.list_customers(conn, shop_id)}
        when = as_of_ms if as_of_ms is not None else store.now_ms()
        return forecast.compute(ledgers, cfg, when, days, names)

    # ---- Phase 13: Learn Your Shop ----------------------------------------------
    @app.get("/api/shops/{shop_id}/learn/resolve")
    def resolve_name(shop_id: str, text: str = Query(..., min_length=1, max_length=120), conn=Conn):
        """Who does the shopkeeper mean? A 'suggest' result must be confirmed before it is used."""
        return learning.resolve(text, store.list_customers(conn, shop_id), store.list_aliases(conn, shop_id))

    @app.get("/api/shops/{shop_id}/learn/aliases")
    def list_aliases(shop_id: str, customer_id: str | None = None, conn=Conn):
        return store.list_aliases(conn, shop_id, customer_id)

    @app.post("/api/shops/{shop_id}/customers/{customer_id}/aliases", status_code=201)
    def add_alias(shop_id: str, customer_id: str, body: AliasIn, conn=Conn):
        """The shopkeeper confirmed that this name means this customer."""
        return store.add_alias(conn, shop_id, customer_id, body.alias)

    @app.delete("/api/shops/{shop_id}/learn/aliases", status_code=204)
    def delete_alias(shop_id: str, alias: str = Query(..., min_length=1), conn=Conn):
        store.remove_alias(conn, shop_id, alias)

    @app.get("/api/shops/{shop_id}/learn/corrections")
    def list_corrections(shop_id: str, conn=Conn):
        return store.list_corrections(conn, shop_id)

    @app.post("/api/shops/{shop_id}/learn/corrections", status_code=201)
    def add_correction(shop_id: str, body: CorrectionIn, conn=Conn):
        return store.add_correction(conn, shop_id, body.heard, body.meant, body.kind, body.target_id)

    @app.delete("/api/shops/{shop_id}/learn/corrections", status_code=204)
    def delete_correction(shop_id: str, heard: str = Query(..., min_length=1), kind: str = "phrase", conn=Conn):
        store.remove_correction(conn, shop_id, heard, kind)

    @app.post("/api/shops/{shop_id}/learn/apply")
    def apply_corrections(shop_id: str, body: TranscriptIn, conn=Conn):
        """Fix a transcript with the shop's learned corrections before the command is parsed."""
        return learning.apply_corrections(body.transcript, store.list_corrections(conn, shop_id))

    @app.get("/api/shops/{shop_id}/learn/vocabulary")
    def vocabulary(shop_id: str, conn=Conn):
        """Names and phrases to feed to speech recognition as hints."""
        return store.vocabulary(conn, shop_id)

    return app


app = create_app() if os.environ.get("CHOTU_AUTOCREATE", "1") == "1" else None
