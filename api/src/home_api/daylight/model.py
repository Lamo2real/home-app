"""How dark is it outside, and how far into the evening are the lamps? (docs/DAYLIGHT.md "How dark is it outside?")

Pure functions, no I/O. Times are UTC epoch seconds; nothing here reads the local clock, so daylight saving time
changes nothing. The sun's position follows NOAA's solar calculator, the same formulas as `web/src/lib/sun.ts`.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from home_api.clock import parse_iso

DAY = 86_400.0
RAD = math.pi / 180
DEG = 180 / math.pi

# Clear-sky illuminance on the ground (log10 lux) by apparent sun elevation (degrees), from published tables
# (sunset ~400 lux, end of civil twilight ~3 lux, end of nautical twilight ~0.01 lux). Interpolated linearly.
_LUX_CURVE: tuple[tuple[float, float], ...] = (
    (-90.0, -3.2),
    (-18.0, -3.2),
    (-12.0, -2.1),
    (-9.0, -0.8),
    (-6.0, 0.53),
    (-4.0, 1.4),
    (-2.0, 2.15),
    (0.0, 2.65),
    (2.0, 3.15),
    (5.0, 3.65),
    (10.0, 4.1),
    (20.0, 4.5),
    (30.0, 4.7),
    (60.0, 4.95),
    (90.0, 5.05),
)

START_LUX_LOG = 3.0  # 1000 lux outside: the first lamps come on
DARK_LUX_LOG = math.log10(3.0)  # 3 lux, the end of civil twilight: all the way on
# The weather never dims the outdoor light below this share of the clear sky. Near sunset the light falls about
# tenfold every 3-4 degrees, so this keeps a dark sky's head start to about half an hour at Nordic latitudes.
MIN_FACTOR = 0.4
RADIATION_MIN_ELEVATION = 5.0  # below this the measured radiation is too small and noisy to trust
WEATHER_MAX_AGE = 90 * 60.0  # an older reading counts as no reading
SMOOTHING_SECONDS = 15 * 60.0  # time constant of the weather factor's smoothing
START_MIN_ELEVATION = -12.0  # an evening never starts with the sun lower than this (no lamps at 3 am)
_CONDITION_FACTOR: Mapping[str, float] = {"rain": 0.7, "snow": 0.7, "fog": 0.6, "thunder": 0.5}


# ---- the sun (NOAA) -----------------------------------------------------------------------------------
def _solar_coords(ts: float) -> tuple[float, float]:
    """Declination (degrees) and equation of time (minutes) at an instant."""
    jd = ts / DAY + 2440587.5
    t = (jd - 2451545) / 36525
    l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360
    m = 357.52911 + t * (35999.05029 - 0.0001537 * t)
    e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
    mr = m * RAD
    c = (
        math.sin(mr) * (1.914602 - t * (0.004817 + 0.000014 * t))
        + math.sin(2 * mr) * (0.019993 - 0.000101 * t)
        + math.sin(3 * mr) * 0.000289
    )
    omega = (125.04 - 1934.136 * t) * RAD
    lam = (l0 + c - 0.00569 - 0.00478 * math.sin(omega)) * RAD
    mean_obliq = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60
    obliq = (mean_obliq + 0.00256 * math.cos(omega)) * RAD
    declination = math.asin(math.sin(obliq) * math.sin(lam)) * DEG
    y = math.tan(obliq / 2) ** 2
    l0r = l0 * RAD
    eq_time = (
        4
        * DEG
        * (
            y * math.sin(2 * l0r)
            - 2 * e * math.sin(mr)
            + 4 * e * y * math.sin(mr) * math.cos(2 * l0r)
            - 0.5 * y * y * math.sin(4 * l0r)
            - 1.25 * e * e * math.sin(2 * mr)
        )
    )
    return declination, eq_time


def _refraction(elevation: float) -> float:
    if elevation > 85:
        return 0.0
    te = math.tan(elevation * RAD)
    if elevation > 5:
        arcsec = 58.1 / te - 0.07 / te**3 + 0.000086 / te**5
    elif elevation > -0.575:
        arcsec = 1735 + elevation * (-518.2 + elevation * (103.4 + elevation * (-12.79 + elevation * 0.711)))
    else:
        arcsec = -20.772 / te
    return arcsec / 3600


def hour_angle(ts: float, lon: float) -> float:
    """The sun's hour angle in degrees, -180..180: 0 at solar noon, positive in the afternoon and evening."""
    _, eq_time = _solar_coords(ts)
    utc_min = (ts % DAY) / 60
    true_solar = (utc_min + eq_time + 4 * lon) % 1440
    return true_solar / 4 - 180


def sun_elevation(ts: float, lat: float, lon: float) -> float:
    """Apparent elevation of the sun in degrees (refraction included), negative below the horizon."""
    declination, _ = _solar_coords(ts)
    h = hour_angle(ts, lon) * RAD
    phi = lat * RAD
    dec = declination * RAD
    cos_zenith = math.sin(phi) * math.sin(dec) + math.cos(phi) * math.cos(dec) * math.cos(h)
    elevation = 90 - math.acos(min(1.0, max(-1.0, cos_zenith))) * DEG
    return elevation + _refraction(elevation)


def sun_azimuth(ts: float, lat: float, lon: float) -> float:
    """Compass bearing of the sun in degrees, clockwise from north, as `web/src/lib/sun.ts` works it out."""
    declination, _ = _solar_coords(ts)
    h = hour_angle(ts, lon) * RAD
    phi, dec = lat * RAD, declination * RAD
    from_south = math.atan2(math.sin(h), math.cos(h) * math.sin(phi) - math.tan(dec) * math.cos(phi))
    return (from_south * DEG + 180) % 360


# The sun's centre 0.833 degrees below the horizon: its top edge on it, refraction included (NOAA).
SUNRISE_ZENITH = 90.833


def sun_times(midnight: float, lat: float, lon: float) -> tuple[float | None, float | None]:
    """Sunrise and sunset (UTC epoch seconds) of the day whose UTC midnight is `midnight`, at a site. None for one
    that does not happen (midnight sun, polar night)."""
    noon = midnight + DAY / 2 - lon / 360 * DAY
    declination, eq_time = _solar_coords(noon)
    phi, dec = lat * RAD, declination * RAD
    below = math.cos(SUNRISE_ZENITH * RAD) - math.sin(phi) * math.sin(dec)
    reach = math.cos(phi) * math.cos(dec)
    if reach <= 0 or abs(below) > reach:
        return None, None
    half_day = math.acos(below / reach) * DEG * 240  # 240 seconds of time to a degree of hour angle
    solar_noon = midnight + (720 - 4 * lon - eq_time) * 60
    return solar_noon - half_day, solar_noon + half_day


def is_evening(ts: float, lon: float) -> bool:
    """The sun is on its way down: between solar noon and solar midnight."""
    return 0.0 <= hour_angle(ts, lon) < 180.0


def evening_key(ts: float, lon: float) -> int:
    """Which evening `ts` belongs to: changes at local mean solar noon (never at a clock change)."""
    return math.floor((ts + lon / 360 * DAY - DAY / 2) / DAY)


# ---- outdoor light ------------------------------------------------------------------------------------
def clear_sky_lux_log(elevation: float) -> float:
    """log10 of the clear-sky illuminance (lux) on the ground at a sun elevation."""
    pts = _LUX_CURVE
    if elevation <= pts[0][0]:
        return pts[0][1]
    for (e0, l0), (e1, l1) in itertools.pairwise(pts):
        if elevation <= e1:
            return l0 + (l1 - l0) * (elevation - e0) / (e1 - e0)
    return pts[-1][1]


def clear_sky_radiation(elevation: float) -> float:
    """Clear-sky direct + diffuse shortwave on a horizontal plane (W/m2), as `web/src/lib/sun.ts` models it."""
    if elevation <= 0:
        return 0.0
    zenith = 90 - elevation
    air_mass = 1 / (math.cos(zenith * RAD) + 0.50572 * (96.07995 - zenith) ** -1.6364)
    direct = 1353 * 0.7 ** (air_mass**0.678) * math.sin(elevation * RAD)
    diffuse = 120 * math.sqrt(math.sin(elevation * RAD))
    return float(direct + diffuse)


@dataclass(frozen=True)
class Weather:
    """How much the sky dims the clear-sky light right now. `live` False: no usable reading, a clear sky."""

    factor: float
    live: bool


CLEAR = Weather(1.0, False)


def weather_factor(sky: Mapping[str, Any] | None, now: float, elevation: float) -> Weather:
    """The weather's dimming factor (MIN_FACTOR..1) from a `GET /api/sky` reading; CLEAR when it is unusable."""
    if not sky:
        return CLEAR
    try:
        fetched = parse_iso(str(sky["fetchedAt"]))
        cloud = float(sky["cloudCover"])
        direct = float(sky.get("directRadiation") or 0.0)
        diffuse = float(sky.get("diffuseRadiation") or 0.0)
    except (KeyError, TypeError, ValueError):
        return CLEAR
    if not (math.isfinite(cloud) and math.isfinite(direct) and math.isfinite(diffuse)):
        return CLEAR
    if now - fetched > WEATHER_MAX_AGE or fetched - now > 300:
        return CLEAR
    if elevation >= RADIATION_MIN_ELEVATION:
        factor = (direct + diffuse) / clear_sky_radiation(elevation)
    else:
        c = min(max(cloud, 0.0), 100.0) / 100
        factor = (1 - 0.75 * c**3.4) * _CONDITION_FACTOR.get(str(sky.get("condition")), 1.0)
    return Weather(min(1.0, max(MIN_FACTOR, factor)), True)


def smooth_factor(previous_log: float | None, previous_at: float | None, observed: float, now: float) -> float:
    """The smoothed log10 weather factor: one passing cloud barely moves it, an overcast hour does."""
    obs = math.log10(observed)
    if previous_log is None or previous_at is None or not 0 <= now - previous_at <= 3600:
        return obs
    alpha = 1 - math.exp(-(now - previous_at) / SMOOTHING_SECONDS)
    return previous_log + (obs - previous_log) * alpha


def outdoor_lux_log(elevation: float, factor_log: float) -> float:
    return clear_sky_lux_log(elevation) + factor_log


def level_for(lux_log: float) -> float:
    """How far into the evening: 0 at 1000 lux outside or brighter, 1 at 3 lux or darker, smooth between."""
    t = (START_LUX_LOG - lux_log) / (START_LUX_LOG - DARK_LUX_LOG)
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def raw_level(ts: float, lat: float, lon: float, factor_log: float) -> float:
    """The level the sky asks for at `ts` (no ratchet). 0 while the sun is on its way up."""
    if not is_evening(ts, lon):
        return 0.0
    return level_for(outdoor_lux_log(sun_elevation(ts, lat, lon), factor_log))


# ---- the forecast for the status line -----------------------------------------------------------------
@dataclass(frozen=True)
class Forecast:
    starts_at: float | None  # first moment this or the next evening's level is above 0
    dark_at: float | None  # first moment after that it reaches 1
    too_light: bool  # no evening ramp in the next 24 h (midnight sun)


FORECAST_STEP = 300.0


def forecast(since: float, lat: float, lon: float, factor_log: float) -> Forecast:
    """When the lamps start and when they are all the way on, assuming the weather stays as it is.

    Looks from `since` up to 36 hours ahead (pass the evening's start to describe a ramp in progress). A ramp
    that could only start with the sun already below START_MIN_ELEVATION is skipped, as the worker skips it.
    """
    starts_at: float | None = None
    t = since
    end = since + 36 * 3600
    while t <= end:
        if starts_at is None:
            if raw_level(t, lat, lon, factor_log) > 0:
                if sun_elevation(t, lat, lon) >= START_MIN_ELEVATION:
                    starts_at = t
                else:
                    t = _next_noon(t, lon)
                    continue
        elif raw_level(t, lat, lon, factor_log) >= 1.0:
            return Forecast(starts_at, t, False)
        elif not is_evening(t, lon):
            return Forecast(starts_at, None, False)  # never fully dark (light summer nights)
        t += FORECAST_STEP
    return Forecast(starts_at, None, starts_at is None)


def _next_noon(t: float, lon: float) -> float:
    return (evening_key(t, lon) + 1) * DAY + DAY / 2 - lon / 360 * DAY
