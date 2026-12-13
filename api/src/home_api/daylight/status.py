"""The status line behind Settings → Sun and weather → Lights follow the daylight (CONTRACT.md v1.7)."""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any

from home_api.clock import iso
from home_api.daylight import model
from home_api.daylight.store import State
from home_api.models import DaylightSettings, DaylightStatus, Site


def status(
    settings: DaylightSettings,
    state: State,
    site: Site | None,
    linked: bool,
    sky: Mapping[str, Any] | None,
    now: float,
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
    fc = model.forecast(since, site.lat, site.lon, factor_log)
    out["startsAt"] = iso(fc.starts_at) if fc.starts_at is not None else None
    out["darkAt"] = iso(fc.dark_at) if fc.dark_at is not None else None
    if not settings.enabled:
        out["phase"] = "off"
    elif not linked:
        out["phase"] = "no_hue"
    elif current and level >= 1:
        out["phase"] = "done"
    elif current and level > 0:
        out["phase"] = "following"
    elif fc.too_light:
        out["phase"] = "too_light"
    else:
        out["phase"] = "waiting"
    return out
