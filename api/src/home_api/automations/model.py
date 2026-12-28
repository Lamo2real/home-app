"""When an automation is due (docs/HUE.md "Automations on the server"). Pure: no I/O, times are UTC epoch seconds,
and the only local clock is the automation's own time zone.

`time` means: `wake` when the lamps are fully on (the fade ends then), `sleep` and `schedule` when it starts.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from home_api.daylight.model import sun_times
from home_api.models import (
    WEEKDAYS,
    Automation,
    ClockTime,
    DayAutomation,
    DaySlot,
    ScheduleAutomation,
    Site,
    SleepAutomation,
    TimerAutomation,
    TimeSpec,
    WakeAutomation,
    Weekday,
)

LATE_SECONDS = 600.0  # an event found later than this is left out


def occurrence(spec: TimeSpec, day: date, zone: ZoneInfo, site: Site | None) -> float | None:
    """The instant of `spec` on a local date. None: a sun time without a site, or a day the sun does not do it.

    A clock time skipped by the spring change runs an hour later by the new clock; one repeated in autumn runs the
    first time.
    """
    if isinstance(spec, ClockTime):
        hours, minutes = spec.time.split(":")
        return datetime(day.year, day.month, day.day, int(hours), int(minutes), tzinfo=zone).timestamp()
    if site is None:
        return None
    midnight = datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp()
    rise, sets = sun_times(midnight, site.lat, site.lon)
    at = rise if spec.at == "sunrise" else sets
    return None if at is None else at + spec.offset_min * 60


def local_date(ts: float, zone: ZoneInfo) -> date:
    return datetime.fromtimestamp(ts, zone).date()


def on_day(days: Sequence[Weekday], day: date) -> bool:
    """No days at all: any day (it runs once)."""
    return not days or WEEKDAYS[day.weekday()] in days


def lead_seconds(auto: Automation) -> float:
    """How long before its `time` an automation starts."""
    return auto.fade_min * 60.0 if isinstance(auto, WakeAutomation) else 0.0


Timed = WakeAutomation | SleepAutomation | ScheduleAutomation


@dataclass(frozen=True)
class Due:
    at: float  # the automation's `time` as an instant
    day: str  # its local date: the event fires once a date


def due(auto: Timed, now: float, since: float, fired: str | None, site: Site | None) -> Due | None:
    """The event to start now. Times before `since` (when it was saved) and events more than 10 minutes late do
    not count. A wake is due from the start of its fade."""
    zone = ZoneInfo(auto.time_zone)
    today = local_date(now, zone)
    for offset in (-1, 0, 1):
        day = today + timedelta(days=offset)
        at = occurrence(auto.time, day, zone, site)
        if at is None or at < since or not on_day(auto.days, day) or fired == day.isoformat():
            continue
        if at - lead_seconds(auto) <= now <= at + LATE_SECONDS:
            return Due(at, day.isoformat())
    return None


def missed_once(auto: Timed, now: float, since: float, site: Site | None) -> str | None:
    """One without days: the local date of its one time, once that is more than 10 minutes gone. None: it has days,
    its time is still to come, or when it was saved is not known."""
    if auto.days or since <= 0:
        return None
    zone = ZoneInfo(auto.time_zone)
    saved = local_date(since, zone)
    for offset in range(-1, 9):
        day = saved + timedelta(days=offset)
        at = occurrence(auto.time, day, zone, site)
        if at is not None and at >= since:
            return day.isoformat() if now > at + LATE_SECONDS else None
    return None


def next_at(auto: Automation, now: float, since: float, fired: str | None, site: Site | None) -> float | None:
    """The next time it is set for (a day automation: its next step). None: off, a timer, or never."""
    if not auto.enabled or isinstance(auto, TimerAutomation):
        return None
    zone = ZoneInfo(auto.time_zone)
    today = local_date(now, zone)
    specs = [slot.time for slot in auto.slots] if isinstance(auto, DayAutomation) else [auto.time]
    for offset in range(-1, 9):
        day = today + timedelta(days=offset)
        if not on_day(auto.days, day) or (not isinstance(auto, DayAutomation) and fired == day.isoformat()):
            continue
        times = [t for spec in specs if (t := occurrence(spec, day, zone, site)) is not None and t >= max(now, since)]
        if times:
            return min(times)
    return None


def end_after(auto: ScheduleAutomation, start: float, site: Site | None) -> float | None:
    """When a schedule that starts at `start` switches off: its end that day, or the next day's."""
    if auto.end is None:
        return None
    zone = ZoneInfo(auto.time_zone)
    day = local_date(start, zone)
    for offset in (-1, 0, 1, 2):
        at = occurrence(auto.end, day + timedelta(days=offset), zone, site)
        if at is not None and at > start:
            return at
    return None


def current_slot(
    auto: DayAutomation, now: float, site: Site | None, any_day: bool = False
) -> tuple[str, DaySlot] | None:
    """The step the day is at: the latest one that has passed (before the first, yesterday's last), and a key that
    changes with it. None on a day the automation does not run (`any_day`: Play was pressed)."""
    zone = ZoneInfo(auto.time_zone)
    today = local_date(now, zone)
    if not any_day and not on_day(auto.days, today):
        return None
    passed = [
        (at, day.isoformat(), index)
        for day in (today - timedelta(days=1), today)
        for index, slot in enumerate(auto.slots)
        if (at := occurrence(slot.time, day, zone, site)) is not None and at <= now
    ]
    if not passed:
        return None
    _, day_name, index = max(passed)
    return f"{day_name}:{index}", auto.slots[index]


def needs_site(auto: Automation) -> bool:
    specs: list[TimeSpec] = []
    if isinstance(auto, DayAutomation):
        specs = [slot.time for slot in auto.slots]
    elif not isinstance(auto, TimerAutomation):
        specs = [auto.time]
        if isinstance(auto, ScheduleAutomation) and auto.end is not None:
            specs.append(auto.end)
    return any(not isinstance(spec, ClockTime) for spec in specs)
