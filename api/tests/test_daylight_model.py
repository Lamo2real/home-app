"""How dark is it outside (docs/DAYLIGHT.md): sun, outdoor light, weather, level, forecast. Made-up places only."""

from __future__ import annotations

import math
from datetime import UTC, datetime

import pytest

from home_api.clock import iso
from home_api.daylight import model

NORTH = (59.0, 10.0)  # a made-up place at Nordic latitude
SOUTH = (40.0, 0.0)


def ts(text: str) -> float:
    return datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp()


def day(text: str) -> float:
    return ts(text + "T00:00:00")


# ---- the sun -------------------------------------------------------------------------------------------
def test_noon_elevation_matches_the_textbook() -> None:
    # Winter solstice at 59 N: 90 - 59 - 23.44 = 7.56 degrees, plus ~0.12 of refraction.
    noon = ts("2026-12-21T11:20:00")  # 10 E: solar noon is ~40 min before 12:00 UTC (plus the equation of time)
    best = max(model.sun_elevation(noon + m * 60, *NORTH) for m in range(-30, 31))
    assert best == pytest.approx(7.68, abs=0.1)
    # Equinox at the equator: nearly overhead.
    best = max(model.sun_elevation(ts("2026-03-20T12:00:00") + m * 60, 0.0, 0.0) for m in range(-30, 31))
    assert best > 89.0


def test_evening_is_after_solar_noon_and_the_key_changes_at_noon() -> None:
    lon = NORTH[1]
    morning, evening = ts("2026-12-13T08:00:00"), ts("2026-12-13T15:00:00")
    assert not model.is_evening(morning, lon)
    assert model.is_evening(evening, lon)
    assert model.is_evening(ts("2026-12-13T22:00:00"), lon)
    assert not model.is_evening(ts("2026-12-14T02:00:00"), lon)
    # One evening runs from one solar noon to the next, whatever the clock says.
    assert model.evening_key(evening, lon) == model.evening_key(ts("2026-12-14T02:00:00"), lon)
    assert model.evening_key(evening, lon) != model.evening_key(morning, lon)


# ---- outdoor light -------------------------------------------------------------------------------------
def test_clear_sky_light_at_reference_points() -> None:
    assert 10 ** model.clear_sky_lux_log(0.0) == pytest.approx(447, rel=0.05)
    assert 10 ** model.clear_sky_lux_log(-6.0) == pytest.approx(3.4, rel=0.05)
    assert model.clear_sky_lux_log(-30) == model.clear_sky_lux_log(-90)
    values = [model.clear_sky_lux_log(e / 2) for e in range(-180, 181)]
    assert values == sorted(values)  # brighter the higher the sun


def test_level_runs_from_1000_lux_to_3_lux_smoothly() -> None:
    assert model.level_for(3.5) == 0
    assert model.level_for(3.0) == 0
    assert model.level_for(math.log10(3)) == pytest.approx(1)
    assert model.level_for(-1) == 1
    mid = (3.0 + math.log10(3)) / 2
    assert model.level_for(mid) == pytest.approx(0.5)


def sky(**kw: object) -> dict[str, object]:
    base: dict[str, object] = {
        "cloudCover": 0.0,
        "directRadiation": 0.0,
        "diffuseRadiation": 0.0,
        "condition": "clear",
        "fetchedAt": iso(ts("2026-12-13T14:00:00")),
        "stale": False,
    }
    return {**base, **kw}


NOW = ts("2026-12-13T14:05:00")


def test_weather_from_clouds_near_the_horizon() -> None:
    assert model.weather_factor(sky(cloudCover=0), NOW, 1.0) == model.Weather(1.0, True)
    half = model.weather_factor(sky(cloudCover=50), NOW, 1.0).factor
    assert half == pytest.approx(1 - 0.75 * 0.5**3.4, abs=1e-6)
    full = model.weather_factor(sky(cloudCover=100), NOW, 1.0).factor
    assert full == pytest.approx(model.MIN_FACTOR)  # 0.25 by the formula, floored
    rain = model.weather_factor(sky(cloudCover=60, condition="rain"), NOW, 1.0).factor
    dry = model.weather_factor(sky(cloudCover=60), NOW, 1.0).factor
    assert rain < dry


def test_weather_from_measured_radiation_when_the_sun_is_up() -> None:
    clear = model.clear_sky_radiation(20.0)
    got = model.weather_factor(sky(directRadiation=clear * 0.4, diffuseRadiation=clear * 0.2), NOW, 20.0)
    assert got.factor == pytest.approx(0.6)
    bright = model.weather_factor(sky(directRadiation=clear * 2), NOW, 20.0)
    assert bright.factor == 1.0  # never brighter than the clear sky


@pytest.mark.parametrize(
    "reading",
    [
        None,
        {},
        sky(fetchedAt=iso(NOW - model.WEATHER_MAX_AGE - 1)),  # too old
        sky(fetchedAt=iso(NOW + 3600)),  # from the future
        sky(cloudCover="lots"),
        sky(cloudCover=float("nan")),
        {"cloudCover": 50},  # no time
    ],
)
def test_unusable_weather_means_a_clear_sky(reading: dict[str, object] | None) -> None:
    assert model.weather_factor(reading, NOW, 1.0) == model.CLEAR


def test_one_passing_cloud_barely_moves_the_smoothed_factor() -> None:
    clear = model.smooth_factor(None, None, 1.0, NOW)
    assert clear == 0.0
    cloudy = model.smooth_factor(clear, NOW, 0.4, NOW + 300)
    assert 0.3 * math.log10(0.4) < cloudy < 0  # under a third of the way after one 5-minute run
    assert model.smooth_factor(clear, NOW - 7200, 0.4, NOW) == pytest.approx(math.log10(0.4))  # too old: reset


# ---- the owner's rule: cloudy evenings start earlier, by up to about half an hour --------------------------
def start_and_dark(place: tuple[float, float], date: str, factor: float) -> tuple[float, float]:
    fc = model.forecast(day(date), *place, math.log10(max(factor, model.MIN_FACTOR)))
    assert fc.starts_at is not None and fc.dark_at is not None
    return fc.starts_at, fc.dark_at


@pytest.mark.parametrize(
    ("place", "date", "low", "high"),
    [
        (NORTH, "2026-12-13", 20, 35),
        (NORTH, "2026-06-21", 15, 35),
        (SOUTH, "2026-12-13", 10, 25),
        (SOUTH, "2026-06-21", 10, 25),
    ],
)
def test_overcast_starts_earlier_than_clear(place: tuple[float, float], date: str, low: int, high: int) -> None:
    clear_start, clear_dark = start_and_dark(place, date, 1.0)
    dark_start, dark_dark = start_and_dark(place, date, 0.1)
    assert low * 60 <= clear_start - dark_start <= high * 60
    assert dark_dark <= clear_dark
    assert clear_start < clear_dark


def test_a_clear_evening_starts_around_sunset() -> None:
    start, dark = start_and_dark(NORTH, "2026-12-13", 1.0)
    assert 0.5 <= model.sun_elevation(start, *NORTH) <= 2.0
    assert -6.5 <= model.sun_elevation(dark, *NORTH) <= -5.5


def test_daylight_saving_changes_nothing() -> None:
    # Clock changes are local; everything here is UTC and solar time. The evening the clocks go back is just
    # a few minutes off its neighbours, never an hour.
    starts = [start_and_dark(NORTH, f"2026-10-{d}", 1.0)[0] % 86400 for d in (24, 25, 26)]
    assert max(starts) - min(starts) < 15 * 60


def test_midnight_sun_never_starts() -> None:
    fc = model.forecast(day("2026-06-21"), 70.0, 20.0, 0.0)
    assert fc.too_light and fc.starts_at is None


def test_light_summer_nights_start_but_never_get_fully_dark() -> None:
    fc = model.forecast(day("2026-06-21"), 66.0, 20.0, math.log10(model.MIN_FACTOR))
    assert fc.starts_at is not None and fc.dark_at is None and not fc.too_light


def test_polar_night_starts_at_solar_noon() -> None:
    fc = model.forecast(day("2026-12-21"), 70.0, 20.0, 0.0)
    assert fc.starts_at is not None
    assert model.hour_angle(fc.starts_at, 20.0) == pytest.approx(0.0, abs=2.0)


def test_deep_polar_night_never_starts() -> None:
    fc = model.forecast(day("2026-12-21"), 85.0, 20.0, 0.0)
    assert fc.starts_at is None


def test_morning_darkness_is_not_an_evening() -> None:
    assert model.raw_level(ts("2026-12-13T06:00:00"), *NORTH, 0.0) == 0.0
    assert model.raw_level(ts("2026-12-13T17:00:00"), *NORTH, 0.0) == 1.0
