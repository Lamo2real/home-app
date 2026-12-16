"""Time: the `Clock` every service takes (tests pass a FakeClock), and the UTC formats CONTRACT.md section 1 uses."""

from __future__ import annotations

import time
from datetime import UTC, datetime
from typing import Protocol

DAY_SECONDS = 86_400


class Clock(Protocol):
    def now(self) -> float:
        """Seconds since the epoch."""
        ...

    def monotonic(self) -> float: ...

    def sleep(self, seconds: float) -> None: ...


class SystemClock:
    def now(self) -> float:
        return time.time()

    def monotonic(self) -> float:
        return time.monotonic()

    def sleep(self, seconds: float) -> None:
        if seconds > 0:
            time.sleep(seconds)


def iso(ts: float) -> str:
    """ISO 8601 UTC with a trailing Z, as CONTRACT.md section 1 asks."""
    return datetime.fromtimestamp(ts, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_iso(value: str) -> float:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def utc_day(ts: float) -> str:
    """The UTC day `ts` falls on, as `YYYY-MM-DD`: the key of every per-day counter."""
    return datetime.fromtimestamp(ts, UTC).strftime("%Y-%m-%d")


def next_utc_midnight(ts: float) -> float:
    day = datetime.fromtimestamp(ts, UTC)
    return datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp() + DAY_SECONDS
