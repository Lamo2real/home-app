"""GET and PUT /api/daylight (CONTRACT.md v1.7, v1.33 and v1.35, docs/DAYLIGHT.md).

Hue is called only by a PUT that is a press of Automatic (turned on, `takeBack`, or `giveBack` for one lamp)
or changes My day while Automatic is on: one worker run, so the lamps change within seconds.
"""

from __future__ import annotations

from dataclasses import replace

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import ValidationError

from home_api.daylight.hue_port import HueLampsPort
from home_api.daylight.status import status
from home_api.daylight.worker import LampsPort, run_once, site_of, sky_reader
from home_api.errors import ApiError
from home_api.log import logger
from home_api.models import DaylightResponse, DaylightSettings
from home_api.routes.common import home, json_body
from home_api.services import Services

router = APIGatewayHttpRouter()
PRESS_SEND_BUDGET = 7.0  # seconds for the press's commands; the API Lambda ends at 15


def _port(svc: Services) -> LampsPort:
    """The lamps for a press (tests put a fake here)."""
    return HueLampsPort(svc, budget=PRESS_SEND_BUDGET)


def _give_back(svc: Services, light_id: str) -> None:
    """One lamp set by the owner is Automatic's again: the next look takes it up."""
    store = svc.daylight
    if not store.take_lease():
        raise ApiError(409, "busy", "Lumen is busy with your lamps. Try again in a moment.")
    state = store.get_state()
    try:
        memory = store.get_auto()
        mem = memory.lamps.get(light_id)
        if mem is not None:  # also one changed a moment ago, before any look saw it
            memory.lamps[light_id] = replace(mem, held=False, last=None, prev=None, seen=None, asked=True)
            store.save_auto(memory)
    finally:
        store.save_state(state)  # gives the lease back


def _response(svc: Services, settings: DaylightSettings) -> DaylightResponse:
    site = site_of(svc)
    sky = sky_reader(svc)(site.lat, site.lon) if site is not None and settings.active else None
    linked = svc.tokens.load() is not None
    auto = svc.daylight.get_auto() if settings.auto else None
    st = status(settings, svc.daylight.get_state(), site, linked, sky, svc.clock.now(), auto)
    return {"settings": settings.out(), "status": st}


@router.get("/api/daylight")
def get_daylight() -> DaylightResponse:
    svc = home(router)
    return _response(svc, svc.daylight.get_settings())


@router.put("/api/daylight")
def put_daylight() -> DaylightResponse:
    svc = home(router)
    body = json_body(router)
    take_back = False
    give_back = None
    before = svc.daylight.get_settings()
    if isinstance(body, dict):
        take_back = body.pop("takeBack", False)
        if not isinstance(take_back, bool):
            raise ApiError(400, "invalid_request", "takeBack: must be true or false.")
        give_back = body.pop("giveBack", None)
        if give_back is not None and not (isinstance(give_back, str) and 0 < len(give_back) <= 64):
            raise ApiError(400, "invalid_request", "giveBack: must be a lamp.")
        # An app from before these keys must not switch Automatic off by leaving them out.
        body.setdefault("auto", before.auto)
        if "timeZone" not in body and "time_zone" not in body:
            body["timeZone"] = before.time_zone
        if "lightIds" not in body and "light_ids" not in body:
            body["lightIds"] = before.light_ids
        if "cycle" not in body and before.cycle is not None:
            body["cycle"] = before.cycle.model_dump(by_alias=True)
    try:
        settings = DaylightSettings.model_validate(body)
    except ValidationError as exc:
        err = exc.errors(include_input=False, include_url=False)[0]
        loc = ".".join(str(p) for p in err.get("loc", ()))
        message = f"{loc}: {err.get('msg', 'invalid')}" if loc else "Invalid settings."
        raise ApiError(400, "invalid_request", message) from exc
    pressed = settings.auto and (not before.auto or take_back)
    changed = settings.auto and settings.cycle != before.cycle
    off_at = settings.cycle.off_at if settings.cycle else None
    moved = off_at is not None and off_at != (before.cycle.off_at if before.cycle else None)
    now = svc.clock.now()
    svc.daylight.put_settings(
        settings,
        pressed_at=now if pressed else None,
        off_saved=now if moved else None,
        cycle_saved=now if changed else None,
    )
    if give_back is not None and settings.auto and not pressed:
        _give_back(svc, give_back)
    if pressed or changed or (give_back is not None and settings.auto):
        try:
            out = run_once(svc, lambda: _port(svc))
            logger.info("daylight press", extra={"phase": out.phase, "sent": out.sent, "failed": out.failed})
        except Exception as exc:  # the settings are saved; the worker finishes the press within a minute
            logger.warning("daylight press failed", extra={"errorType": type(exc).__name__})
    return _response(svc, settings)
