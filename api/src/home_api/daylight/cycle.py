"""My day: the owner's own light through the day (docs/DAYLIGHT.md "My day", CONTRACT v1.35).

Pure. The same sums as `web/src/lib/cycle.ts`, which draws the 24-hour circle under a clear sky; here with the real
light outdoors and the daylight in the lamp's room.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from home_api.daylight import curve
from home_api.daylight.rooms import Room
from home_api.models import DayCycle, DayPart, PartLight, hours_from

OFF_WINDOW = 1800.0  # an off time missed by more than this (an outage) waits for the next day


def hour_of(hhmm: str) -> float:
    return int(hhmm[:2]) + int(hhmm[3:]) / 60


def night_share(cycle: DayCycle, hour: float) -> float:
    """Night comes over the hour before `nightAt` and goes over the half hour before `morningAt`."""
    start = hour_of(cycle.night_at) - 1
    t = hours_from(start, hour)
    ends = hours_from(start, hour_of(cycle.morning_at))
    if t < 1:
        return t
    if t < ends - 0.5:
        return 1.0
    return (ends - t) / 0.5 if t < ends else 0.0


def shares(cycle: DayCycle, hour: float, dark: float, noon: float) -> dict[DayPart, float]:
    """How much of each part there is; they add up to 1. `noon`: the local hour the sun is highest."""
    morning_at = hour_of(cycle.morning_at)
    up = hours_from(morning_at, hour)
    waking = 1.0 if up >= 23.5 else min(1.0, max(0.0, 1.5 - up))  # night turns into morning, not into day
    noon_in = hours_from(morning_at, noon)
    late = 1.0 if noon_in > 12 else min(1.0, max(0.0, (up - noon_in + 1) / 2))
    lamp = max(dark, waking)
    am = max(waking, 1 - late)
    night = night_share(cycle, hour)
    awake = 1 - night
    return {
        "morning": awake * lamp * am,
        "day": awake * (1 - lamp),
        "evening": awake * lamp * (1 - am),
        "night": night,
    }


def _light(cycle: DayCycle, part: DayPart, light_id: str) -> PartLight:
    own = (cycle.lamps or {}).get(light_id, {})
    return own.get(part) or cycle.parts[part]


def noon_hour(hour: float, now: float, lon: float) -> float:
    return hours_from(0, hour + 12 - ((now / 3600) % 24 + lon / 15))


def target(cycle: DayCycle, look: curve.Look, room: Room, light_id: str, noon: float) -> tuple[float, int, bool]:
    """Brightness (whole percent), mirek, and whether one part alone decides them (so they are met exactly)."""
    share = shares(cycle, look.hour, look.level, noon)
    daylight = curve.daylight_share(curve.room_lux(look, room)) * (1 - look.level) if cycle.sun_dims else 0.0
    brightness = mirek = 0.0
    for part, much in share.items():
        light = _light(cycle, part, light_id)
        brightness += much * light.brightness * (1 - curve.SUNNY_ROOM * daylight if part == "day" else 1)
        mirek += much * light.mirek
    settled = max(share.values()) > 0.999 and (daylight == 0 or share["day"] < 0.5)
    return float(max(1, round(brightness))), round(mirek), settled


def off_due(off_at: str, now: float, time_zone: str | None, lon: float, since: float) -> int | None:
    """The off time that is due now, as a number that is its own for each day; None when there is none. `since`: when
    that time was saved or Automatic turned on; a time before that waits for the next day."""
    if time_zone is not None:
        zone = ZoneInfo(time_zone)
        local = datetime.fromtimestamp(now, zone)
        at = local.replace(hour=int(off_at[:2]), minute=int(off_at[3:]), second=0, microsecond=0)
        if at.timestamp() > now:
            at = at - timedelta(days=1)
        when, day = at.timestamp(), at.toordinal()
    else:
        shift = lon / 15 * 3600
        midnight = (now + shift) // 86_400 * 86_400
        solar = midnight + hour_of(off_at) * 3600
        if solar - shift > now:
            solar -= 86_400
        when, day = solar - shift, int(solar // 86_400)
    return day if now - when < OFF_WINDOW and when >= since else None
