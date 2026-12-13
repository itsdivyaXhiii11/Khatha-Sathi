"""Derivation: balances, FIFO lots and promises are recomputed from events every time.

Python port of src/ledger/derive.js, extended so each FIFO lot remembers *when it was
closed*. The credit-intelligence layer needs that to measure how long a customer took to
repay each credit. Nothing derived is ever stored.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .events import LedgerError

DAY_MS = 86_400_000


@dataclass
class Lot:
    """One credit entry and what has been repaid against it (oldest credit is repaid first)."""
    event_id: str
    opened_ts: int
    amount: int
    remaining: int
    closed_ts: int | None = None
    written_off: int = 0  # part of this lot that was forgiven instead of paid

    @property
    def is_open(self) -> bool:
        return self.remaining > 0


@dataclass
class Payment:
    event_id: str
    ts: int
    amount: int


@dataclass
class Promise:
    event_id: str
    made_ts: int
    amount: int
    due_ts: int


@dataclass
class CustomerLedger:
    customer_id: str
    balance: int = 0
    given: int = 0
    paid: int = 0
    written_off: int = 0
    advance: int = 0
    entries: int = 0
    last_ts: int = 0
    lots: list[Lot] = field(default_factory=list)
    payments: list[Payment] = field(default_factory=list)
    promises: list[Promise] = field(default_factory=list)

    @property
    def open_lots(self) -> list[Lot]:
        return [lot for lot in self.lots if lot.is_open]

    @property
    def open_amount(self) -> int:
        return sum(lot.remaining for lot in self.lots)


def replay(events: list[dict]) -> dict[str, CustomerLedger]:
    """Replay a verified log (seq order) into one CustomerLedger per customer."""
    base: dict[str, dict] = {}
    overrides: dict[str, dict] = {}
    voided: set[str] = set()
    promises: list[tuple[int, dict, dict]] = []

    for ev in events:
        t, data = ev["type"], ev["data"]
        if t in ("credit", "payment", "writeoff"):
            base[ev["id"]] = {"event_id": ev["id"], "customer_id": data["customerId"],
                              "kind": t, "amount": data["amount"], "ts": ev["at"], "seq": ev["seq"]}
        elif t == "correction":
            cur = overrides.get(data["targetId"]) or base.get(data["targetId"])
            if cur is None:
                raise LedgerError("TARGET_NOT_FOUND",
                                  f"correction at seq {ev['seq']} points at unknown event {data['targetId']}")
            new = dict(cur)
            patch = data["patch"]
            if "amount" in patch:
                new["amount"] = patch["amount"]
            if "type" in patch:
                new["kind"] = patch["type"]
            if "customerId" in patch:
                new["customer_id"] = patch["customerId"]
            overrides[data["targetId"]] = new
        elif t == "undo":
            if data["targetId"] not in base:
                raise LedgerError("TARGET_NOT_FOUND",
                                  f"undo at seq {ev['seq']} points at unknown event {data['targetId']}")
            if data["targetId"] in voided:
                raise LedgerError("ALREADY_UNDONE", f"event {data['targetId']} was already undone")
            voided.add(data["targetId"])
        elif t == "promise":
            promises.append((ev["seq"], ev, data))

    effective = [overrides.get(i, e) for i, e in base.items() if i not in voided]
    effective.sort(key=lambda e: (e["ts"], e["seq"]))

    ledgers: dict[str, CustomerLedger] = {}

    def ledger(cid: str) -> CustomerLedger:
        if cid not in ledgers:
            ledgers[cid] = CustomerLedger(customer_id=cid)
        return ledgers[cid]

    for e in effective:
        c = ledger(e["customer_id"])
        c.entries += 1
        c.last_ts = max(c.last_ts, e["ts"])
        amount, ts = e["amount"], e["ts"]

        if e["kind"] == "credit":
            c.balance += amount
            c.given += amount
            left = amount
            if c.advance > 0:  # an earlier over-payment offsets this credit
                use = min(c.advance, left)
                c.advance -= use
                left -= use
            lot = Lot(event_id=e["event_id"], opened_ts=ts, amount=amount, remaining=left)
            if left == 0:
                lot.closed_ts = ts
            c.lots.append(lot)
        else:
            c.balance -= amount
            is_writeoff = e["kind"] == "writeoff"
            if is_writeoff:
                c.written_off += amount
            else:
                c.paid += amount
                c.payments.append(Payment(event_id=e["event_id"], ts=ts, amount=amount))
            left = amount
            for lot in c.lots:
                if left == 0:
                    break
                if lot.remaining == 0:
                    continue
                use = min(left, lot.remaining)
                lot.remaining -= use
                left -= use
                if is_writeoff:
                    lot.written_off += use
                if lot.remaining == 0:
                    lot.closed_ts = ts
            if left > 0:
                c.advance += left

    for _seq, ev, data in sorted(promises, key=lambda p: p[0]):
        ledger(data["customerId"]).promises.append(
            Promise(event_id=ev["id"], made_ts=ev["at"], amount=data["amount"], due_ts=data["dueAt"])
        )

    return ledgers
