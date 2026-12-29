"""Automatic's curve (docs/DAYLIGHT.md "Automatic"). Pure; a made-up place at 59 N."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import pytest

from home_api.clock import iso
from home_api.daylight import curve, model
from home_api.daylight.rooms import TYPICAL, Room, Window

LAT, LON = 59.0, 10.0
ZONE = "Europe/Oslo"
NORTH = Room((Window(1.5, 0.0),), 16.0)
SOUTH = Room((Window(1.5, 180.0),), 16.0)


def look(month: int, hour: int, minute: int, factor: float = 1.0) -> curve.Look:
    now = datetime(2026, month, 21, hour, minute, tzinfo=ZoneInfo(ZONE)).timestamp()
    elevation = model.sun_elevation(now, LAT, LON)
    share = curve.sun_share(None, now, elevation) if factor == 1.0 else 0.0
    return curve.Look(
        elevation,
        model.sun_azimuth(now, LAT, LON),
        model.outdoor_lux_log(elevation, math.log10(factor)),
        share,
        hour + minute / 60,
    )


# The table of docs/DAYLIGHT.md "Automatic": Medium (70 %), 16 m2 with one 1.5 m2 window.
# (month, hour, minute, weather factor, north %, south %, kelvin)
ANCHORS = [
    (12, 7, 0, 1.0, 55, 55, 2700),
    (12, 12, 15, 1.0, 53, 25, 3700),
    (12, 12, 15, 0.4, 61, 61, 3400),
    (12, 14, 30, 1.0, 68, 50, 3350),
    (12, 14, 30, 0.4, 70, 70, 3150),
    (12, 15, 30, 1.0, 70, 70, 2950),
    (12, 20, 0, 1.0, 70, 70, 2700),
    (6, 7, 0, 1.0, 25, 34, 3550),
    (6, 12, 15, 1.0, 25, 24, 4400),
    (6, 12, 15, 0.4, 24, 24, 4250),
    (6, 20, 0, 1.0, 25, 37, 3400),
    (6, 22, 0, 1.0, 45, 45, 2500),
    (12, 23, 0, 0.4, 28, 28, 2300),
    (6, 1, 0, 1.0, 10, 10, 2200),
]


@pytest.mark.parametrize(("month", "hour", "minute", "factor", "north", "south", "kelvin"), ANCHORS)
def test_the_table(month: int, hour: int, minute: int, factor: float, north: int, south: int, kelvin: int) -> None:
    now = look(month, hour, minute, factor)
    for room, expected in ((NORTH, north), (SOUTH, south)):
        brightness, mirek = curve.target(now, room, 70)
        assert brightness == pytest.approx(expected, abs=3)
        assert 1e6 / mirek == pytest.approx(kelvin, abs=60)


def test_cloud_is_brighter_lamps_and_warmer_earlier() -> None:
    clear, cloudy = look(12, 12, 15), look(12, 12, 15, 0.4)
    assert curve.target(cloudy, SOUTH, 70)[0] > curve.target(clear, SOUTH, 70)[0]
    assert curve.white(cloudy) > curve.white(clear)  # more mirek: warmer


def test_the_late_cap_holds_whatever_the_room() -> None:
    dark_room = Room((), 16.0)
    assert curve.target(look(12, 1, 0), dark_room, 100) == (15.0, 454)
    assert curve.target(look(12, 23, 0), dark_room, 100)[0] == 40.0
    assert curve.target(look(12, 3, 0), dark_room, 40)[0] == 10.0  # never under 10 %


def test_a_room_without_a_window_is_never_dimmed_for_daylight() -> None:
    noon = look(6, 12, 15)
    assert curve.room_lux(noon, Room((), 16.0)) == 0
    assert curve.target(noon, Room((), 16.0), 70)[0] == 70.0
    assert curve.target(noon, TYPICAL, 70)[0] < 40


def reading(now: float, direct: float, diffuse: float, cloud: float = 0.0) -> dict[str, Any]:
    return {"cloudCover": cloud, "directRadiation": direct, "diffuseRadiation": diffuse, "fetchedAt": iso(now)}


def test_the_sunshine_share() -> None:
    now = 1_800_000_000.0
    assert curve.sun_share(reading(now, 300, 100), now, 30) == 0.75
    assert curve.sun_share(reading(now, 0, 0), now, 30) == 0
    clear = curve.sun_share(None, now, 30)
    assert 0.7 < clear < 0.95
    assert curve.sun_share(reading(now, 0, 0, cloud=50), now, 3) == pytest.approx(curve.sun_share(None, now, 3) / 2)
    assert curve.sun_share(None, now, -1) == 0
    assert curve.smooth_share(None, None, 0.8, now) == 0.8
    assert 0 < curve.smooth_share(0.0, now - 300, 1.0, now) < 0.5


def test_local_time_and_the_day_that_starts_at_four() -> None:
    def at(hour: int, zone: str | None) -> tuple[float, int]:
        return curve.local_time(datetime(2026, 6, 21, hour, 0, tzinfo=ZoneInfo("UTC")).timestamp(), zone, 15.0)

    assert at(10, ZONE)[0] == 12.0  # summer time
    assert at(10, None)[0] == 11.0  # solar time at 15 E
    assert at(1, ZONE)[1] + 1 == at(2, ZONE)[1]  # 03:00 is still yesterday, 04:00 is not


def test_azimuth_runs_east_south_west() -> None:
    def azimuth(hour: int) -> float:
        return model.sun_azimuth(datetime(2026, 3, 21, hour, 0, tzinfo=ZoneInfo("UTC")).timestamp(), LAT, 0.0)

    assert azimuth(6) == pytest.approx(90, abs=5)
    assert azimuth(12) == pytest.approx(180, abs=5)
    assert azimuth(18) == pytest.approx(270, abs=5)
