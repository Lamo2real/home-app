"""The status line behind Settings → Sun and weather → Automatic lamps (CONTRACT.md v1.7 and v1.33)."""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import replace
from typing import Any

from home_api.clock import iso
from home_api.daylight import curve, model, rooms
from home_api.daylight.store import AutoState, State
from home_api.daylight.worker import look_at
from home_api.models import DaylightAuto, DaylightSettings, DaylightStatus, Site

SHOWN_SECONDS = 900.0  # what a run worked out this recently is what the lamps are doing


def status(
    settings: DaylightSettings,
    state: State,
    site: Site | None,
    linked: bool,
    sky: Mapping[str, Any] | None,
    now: float,
    auto: AutoState | None = None,
) -> DaylightStatus:
    current = site is not None and state.evening == model.evening_key(now, site.lon)
    level = state.level if current else 0.0
    out: DaylightStatus = {
        "phase": "off",
        "level": round(level, 3),
        "startsAt": None,
        "darkAt": None,
        "weather": "clear_sky",
        "handsOff": state.hands_off() if current else [],
        "lastRunAt": iso(state.last_run_at) if state.last_run_at else None,
    }
    if settings.auto and auto is not None:
        if settings.light_ids is not None:  # a lamp un-picked since the last look is not counted
            auto = replace(auto, lamps={k: m for k, m in auto.lamps.items() if k in settings.light_ids})
        out["handsOff"] = auto.held()
    out["auto"] = None
    if site is None:
        out["phase"] = "no_site"
        return out
    elevation = model.sun_elevation(now, site.lat, site.lon)
    weather = model.weather_factor(sky, now, elevation)
    out["weather"] = "live" if weather.live else "clear_sky"
    factor_log = math.log10(weather.factor)
    if current and level > 0 and state.factor_log is not None:
        factor_log = state.factor_log  # describe the ramp the worker is on
    since = now
    if current and level > 0:
        since = (state.evening or 0) * model.DAY + model.DAY / 2 - site.lon / 360 * model.DAY
    if settings.auto and auto is not None:
        out["auto"], factor_log = _automatic(settings, auto, site, sky, now)
        evening = model.is_evening(now, site.lon)
        level = model.level_for(model.outdoor_lux_log(elevation, factor_log)) if evening else 0.0
        out["level"] = round(level, 3)
        since = now
        if evening:  # from this evening's noon, so what already happened is still told
            since = model.evening_key(now, site.lon) * model.DAY + model.DAY / 2 - site.lon / 360 * model.DAY
        current = True
    fc = model.forecast(since, site.lat, site.lon, factor_log)
    starts_at = fc.starts_at
    too_light = fc.too_light
    # Automatic turns lamps on between 12:00 and 23:00 only: never promise a start it will not make.
    ramp = settings.auto and settings.enabled and starts_at is not None
    if ramp and not 12 <= curve.local_time(starts_at or 0.0, settings.time_zone, site.lon)[0] < 23:
        starts_at, too_light = None, True
    out["startsAt"] = iso(starts_at) if starts_at is not None else None
    out["darkAt"] = iso(fc.dark_at) if fc.dark_at is not None else None
    if not settings.active:
        out["phase"] = "off"
    elif not linked:
        out["phase"] = "no_hue"
    elif current and level >= 1:
        out["phase"] = "done"
    elif current and level > 0:
        out["phase"] = "following"
    elif too_light:
        out["phase"] = "too_light"
    else:
        out["phase"] = "waiting"
    return out


def _automatic(
    settings: DaylightSettings, memory: AutoState, site: Site, sky: Mapping[str, Any] | None, now: float
) -> tuple[DaylightAuto, float]:
    """What Automatic is doing, and the smoothed weather factor. The memory passed in is not saved."""
    live = model.weather_factor(sky, now, model.sun_elevation(now, site.lat, site.lon)).live
    brightness, mirek = memory.shown_brightness, memory.shown_mirek
    fresh = memory.shown_at is not None and 0 <= now - memory.shown_at <= SHOWN_SECONDS
    look = look_at(memory, sky, now, site, settings.time_zone)
    if not fresh:
        target, mirek = curve.target(look, rooms.TYPICAL, float(settings.brightness))
        brightness = round(target)
    out: DaylightAuto = {
        "brightness": brightness,
        "mirek": mirek,
        "sky": sky.get("condition") if live and sky is not None else None,
        "following": memory.following(),
    }
    assert memory.factor_log is not None
    return out, memory.factor_log
