"""SQLite storage. Same shape as db/schema.sql in the frontend repo (the Postgres target),
trimmed to what the backend uses so far. Times are epoch milliseconds, like the app.

`events` is append-only: triggers reject UPDATE and DELETE, so history can only grow.
"""

from __future__ import annotations

import sqlite3

SCHEMA = """
CREATE TABLE IF NOT EXISTS shops (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  language    TEXT NOT NULL DEFAULT 'hi' CHECK (language IN ('kn', 'hi', 'en')),
  currency    TEXT NOT NULL DEFAULT 'INR',
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id          TEXT PRIMARY KEY,
  shop_id     TEXT NOT NULL REFERENCES shops(id),
  name        TEXT NOT NULL,
  phone       TEXT,
  created_at  INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE INDEX IF NOT EXISTS customers_by_shop ON customers (shop_id, name);

CREATE TABLE IF NOT EXISTS events (
  shop_id      TEXT NOT NULL REFERENCES shops(id),
  seq          INTEGER NOT NULL CHECK (seq >= 1),
  id           TEXT NOT NULL,
  type         TEXT NOT NULL,
  at           INTEGER NOT NULL,
  actor        TEXT NOT NULL,
  customer_id  TEXT REFERENCES customers(id),
  amount_paise INTEGER CHECK (amount_paise IS NULL OR amount_paise > 0),
  data         TEXT NOT NULL,            -- canonical event payload; this is what the hash commits to
  prev_hash    TEXT NOT NULL,
  hash         TEXT NOT NULL,
  PRIMARY KEY (shop_id, seq),
  UNIQUE (shop_id, id)
);
CREATE INDEX IF NOT EXISTS events_by_customer ON events (shop_id, customer_id, at);

CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;

-- Per-shop credit settings (JSON of app.credit.config.CreditConfig overrides).
CREATE TABLE IF NOT EXISTS shop_settings (
  shop_id       TEXT PRIMARY KEY REFERENCES shops(id),
  credit_config TEXT NOT NULL
);

-- Optional per-customer credit limit in whole rupees. Settings, not money.
CREATE TABLE IF NOT EXISTS customer_credit_limits (
  shop_id      TEXT NOT NULL REFERENCES shops(id),
  customer_id  TEXT NOT NULL REFERENCES customers(id),
  credit_limit INTEGER NOT NULL CHECK (credit_limit > 0),
  PRIMARY KEY (shop_id, customer_id)
);

-- Settlement offers: shopkeeper-chosen amount, drafted message, outcome. Money itself is only
-- ever moved by ledger events (a payment + a write-off) written when an offer is settled.
CREATE TABLE IF NOT EXISTS settlement_offers (
  id               TEXT PRIMARY KEY,
  shop_id          TEXT NOT NULL REFERENCES shops(id),
  customer_id      TEXT NOT NULL REFERENCES customers(id),
  balance          INTEGER NOT NULL CHECK (balance > 0),
  settlement_amount INTEGER NOT NULL CHECK (settlement_amount > 0),
  discount         INTEGER NOT NULL CHECK (discount > 0),
  language         TEXT NOT NULL,
  message_body     TEXT NOT NULL,
  valid_until      INTEGER NOT NULL,
  status           TEXT NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'sent', 'accepted', 'declined', 'settled')),
  created_at       INTEGER NOT NULL,
  sent_at          INTEGER,
  resolved_at      INTEGER,
  message_event_id TEXT,
  payment_event_id TEXT,
  writeoff_event_id TEXT
);
CREATE INDEX IF NOT EXISTS offers_by_customer ON settlement_offers (shop_id, customer_id, created_at);

-- Names the shopkeeper has confirmed ("Ramu", "Ramesh anna" -> Ramesh). Suggestions are never stored.
CREATE TABLE IF NOT EXISTS customer_aliases (
  shop_id     TEXT NOT NULL REFERENCES shops(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  alias       TEXT NOT NULL,
  alias_norm  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (shop_id, alias_norm)
);

-- Corrected words: what speech recognition heard -> what the shopkeeper meant. Not money:
-- losing these only makes the app ask one more question.
CREATE TABLE IF NOT EXISTS hot_words (
  shop_id      TEXT NOT NULL REFERENCES shops(id),
  heard        TEXT NOT NULL,
  heard_norm   TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('customer', 'item', 'amount', 'phrase')),
  meant        TEXT NOT NULL,
  target_id    TEXT,
  hits         INTEGER NOT NULL DEFAULT 1 CHECK (hits >= 1),
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (shop_id, heard_norm, kind)
);
"""


def connect(path: str) -> sqlite3.Connection:
    conn = sqlite3.connect(path, isolation_level=None, check_same_thread=False, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    if path != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL")
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
