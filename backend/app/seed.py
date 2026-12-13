"""Demo data: a shop with a reliable, a slipping and a brand-new customer.

    python -m app.seed            # writes into $CHOTU_DB (default chotu.db)
"""

from __future__ import annotations

import os

from . import db, store
from .ledger.derive import DAY_MS

SHOP_ID = "demo-shop"


def seed(conn, now: int | None = None) -> dict:
    now = now or store.now_ms()
    day = lambda n: now - n * DAY_MS  # noqa: E731  n days ago
    store.create_shop(conn, "Lakshmi Provisions", "kn", SHOP_ID)
    cust = {cid: store.create_customer(conn, SHOP_ID, name, customer_id=cid)["id"]
            for cid, name in (("ramesh", "Ramesh"), ("suresh", "Suresh"), ("mahesh", "Mahesh (new)"))}

    def ev(type_, who, amount, days_ago, **extra):
        return store.append_event(conn, SHOP_ID, type_, {"customerId": cust[who], "amount": amount, **extra},
                                  at=day(days_ago), actor="owner")

    # Ramesh: repays within terms every time, keeps promises.
    for opened, closed, amt in ((110, 100, 400), (90, 82, 650), (70, 52, 300), (45, 38, 500), (25, 20, 450)):
        ev("credit", "ramesh", amt, opened)
        ev("payment", "ramesh", amt, closed)
    ev("promise", "ramesh", 500, 12, dueAt=day(5))
    ev("credit", "ramesh", 500, 12)
    ev("payment", "ramesh", 500, 6)

    # Suresh: pays late, breaks promises, still owes.
    ev("credit", "suresh", 800, 100)
    ev("payment", "suresh", 800, 60)
    ev("credit", "suresh", 600, 70)
    ev("payment", "suresh", 600, 35)
    ev("credit", "suresh", 900, 50)
    ev("promise", "suresh", 900, 40, dueAt=day(30))
    ev("promise", "suresh", 900, 28, dueAt=day(20))
    ev("credit", "suresh", 700, 20)

    # Mahesh: one open credit, no repayment history yet.
    ev("credit", "mahesh", 300, 3)

    # Promises falling due soon, for the collections forecast demo.
    ev("promise", "suresh", 700, 1, dueAt=now + 3 * DAY_MS)
    ev("promise", "mahesh", 300, 1, dueAt=now + 2 * DAY_MS)
    return cust


if __name__ == "__main__":
    path = os.environ.get("CHOTU_DB", "chotu.db")
    conn = db.connect(path)
    db.init_db(conn)
    print("seeded:", seed(conn), "->", path)
