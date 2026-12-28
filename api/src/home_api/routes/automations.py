"""Lumen's automations (CONTRACT.md v1.29, docs/HUE.md "Automations on the server"): the list, saving, removing,
play and stop. The Hue app's own are listed beside them (switched and deleted in routes/hue_scenes.py)."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import ValidationError

from home_api.automations.hue_port import HueAutomationPort
from home_api.automations.model import needs_site
from home_api.automations.run import Capped, Engine, Entry, saved_again, state_of
from home_api.daylight.worker import HueBusy, HueDown, NotLinked, site_of
from home_api.errors import ApiError
from home_api.hue.behaviours import BEHAVIOUR_TYPE, bridge_automations
from home_api.hue.commands import BATCH_BUDGET
from home_api.log import logger
from home_api.models import AUTOMATION, AUTOMATIONS_MAX, Automation, BridgeAutomationOut, Site, dump
from home_api.routes.common import first_error, home, json_body
from home_api.routes.hue_common import busy, not_busy, path_id, snapshot
from home_api.services import Services

router = APIGatewayHttpRouter()


def _entry(state: dict[str, Any], automation_id: str) -> Entry:
    return Entry.from_json((state.get("entries") or {}).get(automation_id))


def _find(automations: list[Automation], automation_id: str) -> Automation:
    found = next((a for a in automations if a.id == automation_id), None)
    if found is None:
        raise ApiError(404, "not_found", "That is not set any more.")
    return found


def _remember(svc: Services, automation_id: str, entry: Entry | None) -> None:
    def edit(doc: dict[str, Any]) -> None:
        entries = dict(doc.get("entries") or {})
        if entry is None:
            entries.pop(automation_id, None)
        else:
            entries[automation_id] = entry.to_json()
        doc["entries"] = entries

    svc.automations.update_state(edit)


def _engine(svc: Services, site: Site | None) -> Engine:
    # The API Lambda ends after 15 s: what is not sent in the app's budget, the worker carries on.
    return Engine(HueAutomationPort(svc, BATCH_BUDGET), svc.clock.now(), site, svc.prefs.zones())


def _quietly_stop(svc: Services, auto: Automation) -> None:
    """Before an automation is changed or removed: end a sunrise or sunset it started. Hue not answering does not
    keep it from being saved."""
    entry = _entry(svc.automations.state(), auto.id)
    if entry.run is None:
        return
    try:
        _engine(svc, site_of(svc)).stop(auto, entry)
    except (HueBusy, HueDown, NotLinked, Capped, ApiError) as exc:
        logger.info("automation not stopped on the bridge", extra={"errorType": type(exc).__name__})


def _bridge(svc: Services) -> list[BridgeAutomationOut]:
    """The Hue app's automations; none to show when Hue is not there to ask."""
    try:
        return bridge_automations(snapshot(svc, (BEHAVIOUR_TYPE,)).data[BEHAVIOUR_TYPE])
    except ApiError as exc:
        logger.info("bridge automations not read", extra={"code": exc.code})
        return []


@router.get("/api/automations")
def list_automations() -> dict[str, Any]:
    svc = home(router)
    automations = svc.automations.load()
    state = svc.automations.state()
    site = site_of(svc)
    now = svc.clock.now()
    return {
        "automations": [dump(a) for a in automations],
        "states": [state_of(a, _entry(state, a.id), now, site) for a in automations],
        "bridge": _bridge(svc),
    }


@router.put("/api/automations/<automation_id>")
def put_automation(automation_id: str) -> dict[str, Any]:
    svc = home(router)
    path_id(automation_id)
    try:
        auto = AUTOMATION.validate_python(json_body(router))
    except ValidationError as exc:
        raise ApiError(400, "invalid_request", first_error(exc)) from exc
    if auto.id != automation_id:
        raise ApiError(400, "invalid_request", "The id in the body is not the id in the address.")
    site = site_of(svc)
    if site is None and needs_site(auto):
        raise ApiError(409, "no_site", "Set your home's place first, so Lumen knows when the sun rises and sets.")
    old = next((a for a in svc.automations.load() if a.id == automation_id), None)
    if old is not None:
        goes_on, _ = saved_again(old, auto, _entry(svc.automations.state(), automation_id), svc.clock.now(), site)
        if not goes_on:
            _quietly_stop(svc, old)

    def edit(current: list[Automation]) -> list[Automation]:
        if any(a.id == automation_id for a in current):
            return [auto if a.id == automation_id else a for a in current]
        if len(current) >= AUTOMATIONS_MAX:
            raise ApiError(409, "too_many_automations", "Your Clock is full. Delete one first.")
        return [*current, auto]

    svc.automations.change(edit)
    now = svc.clock.now()
    entry = Entry(since=now, stamp=now)

    def remember(doc: dict[str, Any]) -> None:
        nonlocal entry
        # Worked out from what is there as it is written: the worker may have fired it since it was read above.
        if old is not None:
            entry = saved_again(old, auto, _entry(doc, automation_id), now, site)[1]
        doc["entries"] = {**(doc.get("entries") or {}), automation_id: entry.to_json()}

    svc.automations.update_state(remember)
    return {"automation": dump(auto), "state": state_of(auto, entry, now, site)}


@router.delete("/api/automations/<automation_id>")
def delete_automation(automation_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(automation_id)
    _quietly_stop(svc, _find(svc.automations.load(), automation_id))
    svc.automations.change(lambda current: [a for a in current if a.id != automation_id])
    _remember(svc, automation_id, None)
    return {"ok": True}


def _press(automation_id: str, play: bool) -> dict[str, Any]:
    svc = home(router)
    path_id(automation_id)
    auto = _find(svc.automations.load(), automation_id)
    site = site_of(svc)
    entry = _entry(svc.automations.state(), automation_id)
    engine = _engine(svc, site)
    # A timer only starts counting, and stopping a countdown asks nothing of Hue.
    needs_hue = not (auto.kind == "timer" or (not play and (entry.run or {}).get("stage") != "fade"))
    if needs_hue:
        not_busy(svc)
    try:
        if play:
            engine.play(auto, entry)
        else:
            engine.stop(auto, entry)
    except HueBusy as exc:
        raise busy() from exc
    except NotLinked as exc:
        raise ApiError(409, "hue_not_linked", "Hue refused the authorisation. Connect Hue again.") from exc
    except HueDown as exc:
        raise ApiError(
            502, "hue_unavailable", "Your Hue Bridge isn't answering. Check it has power and internet, then try again."
        ) from exc
    entry.stamp = svc.clock.now()
    _remember(svc, automation_id, entry)
    if entry.run is not None:
        svc.automations.register(True)
    return {"state": state_of(auto, entry, svc.clock.now(), site)}


@router.post("/api/automations/<automation_id>/run")
def run_automation(automation_id: str) -> dict[str, Any]:
    return _press(automation_id, play=True)


@router.post("/api/automations/<automation_id>/stop")
def stop_automation(automation_id: str) -> dict[str, Any]:
    return _press(automation_id, play=False)
