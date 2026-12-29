"""What a lamp in a room should be right now (docs/DAYLIGHT.md "Automatic", CONTRACT v1.33).

Pure: the sun, the weather, the clock and the room's windows in; a brightness and a white out. The room itself is
read from the floor plan by `rooms.py`.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from home_api.clock import parse_iso
from home_api.daylight import model
from home_api.daylight.plan import MIN_BRIGHTNESS
from home_api.daylight.rooms import Room, shade

NIGHT_ENDS = 4  # 04:00 local: a new day begins, and lamps set by hand are Automatic's again
CLEAR_DIFFUSE = 120.0  # W/m2, the diffuse part of `model.clear_sky_radiation`
DIM_LUX, BRIGHT_LUX = 20.0, 300.0  # daylight in a room: below the first it counts for nothing, above the second fully
SUNNY_ROOM = 0.65  # how much a sunny room by day takes off the chosen brightness

# (local hour, share of the chosen brightness); hours past 24 are after midnight.
_LATE: tuple[tuple[float, float], ...] = ((0.5, 0.15), (5.5, 0.15), (7.5, 1), (20.5, 1), (23, 0.4), (24.5, 0.15))
_LATE_MIREK: tuple[tuple[float, float], ...] = (
    (0.5, 454), (5.5, 454), (7.5, 222), (19, 222), (21, 370), (23, 435), (24.5, 454),
)  # fmt: skip
_SUN_MIREK: tuple[tuple[float, float], ...] = ((0.53, 370), (2.65, 333), (3.65, 286), (4.4, 238), (5.1, 222))


@dataclass(frozen=True)
class Look:
    """The world at one moment."""

    elevation: float
    azimuth: float
    lux_log: float  # log10 of the light outdoors, weather included
    share: float  # how much of it comes straight from the sun, 0..1
    hour: float  # local clock, 0..24

    @property
    def level(self) -> float:
        """How dark it is outside: 0 at 1000 lux, 1 at 3 lux."""
        return model.level_for(self.lux_log)


def local_time(now: float, time_zone: str | None, lon: float) -> tuple[float, int]:
    """The local hour, and which day it is when days begin at 04:00. Without a zone: solar time at the site."""
    if time_zone is not None:
        at = datetime.fromtimestamp(now, ZoneInfo(time_zone))
    else:
        at = datetime.fromtimestamp(now + lon / 15 * 3600, ZoneInfo("UTC"))
    hour = at.hour + at.minute / 60 + at.second / 3600
    return hour, at.toordinal() - (1 if at.hour < NIGHT_ENDS else 0)


def sun_share(sky: Mapping[str, Any] | None, now: float, elevation: float) -> float:
    """How much of the light outdoors is direct sunshine (0..1)."""
    if elevation <= 0:
        return 0.0
    live = model.weather_factor(sky, now, elevation).live and sky is not None
    if live and elevation >= model.RADIATION_MIN_ELEVATION:
        assert sky is not None
        direct = max(0.0, float(sky.get("directRadiation") or 0.0))
        total = direct + max(0.0, float(sky.get("diffuseRadiation") or 0.0))
        return direct / total if total > 0 else 0.0
    clear = model.clear_sky_radiation(elevation)
    share = (clear - CLEAR_DIFFUSE * math.sqrt(math.sin(elevation * model.RAD))) / clear
    cloud = 0.0
    if live and sky is not None and parse_iso(str(sky["fetchedAt"])) <= now + 300:
        cloud = min(max(float(sky["cloudCover"]), 0.0), 100.0)
    return min(1.0, max(0.0, share * (1 - cloud / 100)))


def smooth_share(previous: float | None, previous_at: float | None, observed: float, now: float) -> float:
    """The smoothed sunshine share, with the weather factor's time constant."""
    if previous is None or previous_at is None or not 0 <= now - previous_at <= 3600:
        return observed
    return previous + (observed - previous) * (1 - math.exp(-(now - previous_at) / model.SMOOTHING_SECONDS))


def _smoothstep(t: float) -> float:
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def _between(points: Sequence[tuple[float, float]], x: float) -> float:
    if x <= points[0][0]:
        return points[0][1]
    for (x0, y0), (x1, y1) in itertools.pairwise(points):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return points[-1][1]


def _clock(points: Sequence[tuple[float, float]], hour: float) -> float:
    return _between(points, hour + 24 if hour < points[0][0] else hour)


def room_lux(look: Look, room: Room) -> float:
    """The daylight inside a room, from what falls on its windows."""
    if room.floor <= 0:
        return 0.0
    el = look.elevation * model.RAD
    outdoors = 10**look.lux_log
    direct = outdoors * look.share
    diffuse = outdoors - direct
    sunbeam = direct / max(math.sin(el), math.sin(5 * model.RAD)) if look.elevation > 0 else 0.0
    sky_on_glass = 0.5 * diffuse + 0.1 * outdoors
    total = 0.0
    for window in room.windows:
        sun = 0.0
        if window.bearing is not None and sunbeam > 0:
            facing = max(0.0, math.cos((look.azimuth - window.bearing) * model.RAD))
            sun = sunbeam * math.cos(el) * facing * shade(window, look.azimuth, look.elevation)
        total += window.area * (sky_on_glass + 0.3 * sun)
    return 0.25 * total / room.floor


def daylight_share(lux: float) -> float:
    if lux <= 0:
        return 0.0
    lo, hi = math.log10(DIM_LUX), math.log10(BRIGHT_LUX)
    return _smoothstep((math.log10(lux) - lo) / (hi - lo))


def white(look: Look) -> int:
    """The white for this moment in mirek: from the light outdoors, never cooler than the hour allows."""
    return round(max(_between(_SUN_MIREK, look.lux_log), _clock(_LATE_MIREK, look.hour)))


def target(look: Look, room: Room, top: float) -> tuple[float, int]:
    """Brightness (whole percent) and mirek for a lamp in `room`, with the owner's `top`."""
    sun_factor = 1 - SUNNY_ROOM * daylight_share(room_lux(look, room)) * (1 - look.level)
    brightness = max(MIN_BRIGHTNESS, round(top * min(sun_factor, _clock(_LATE, look.hour))))
    return float(brightness), white(look)
