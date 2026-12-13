"""Small formatting helpers shared by settlement messages and the forecast."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def format_inr(n: int) -> str:
    """Rs amount with Indian digit grouping: 1000 -> ₹1,000 ; 1234567 -> ₹12,34,567."""
    s = str(abs(int(n)))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ",".join(groups + [tail])
    return ("-" if n < 0 else "") + "₹" + s


def ist(ts_ms: int) -> datetime:
    return datetime.fromtimestamp(ts_ms / 1000, IST)


def ist_date_key(ts_ms: int) -> str:
    return ist(ts_ms).strftime("%Y-%m-%d")


def short_date(ts_ms: int) -> str:
    d = ist(ts_ms)
    return f"{d.day} {d.strftime('%b')}"


def end_of_day_ist(ts_ms: int) -> int:
    d = ist(ts_ms).replace(hour=23, minute=59, second=59, microsecond=999000)
    return int(d.timestamp() * 1000)
