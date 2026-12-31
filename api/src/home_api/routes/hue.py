"""Hue routes (docs/HUE.md, CONTRACT.md sections 2, 3 and 7, v1.27 and v1.28): link and unlink, the HomeState, light
commands, Hue scene recall, finding new lamps, naming a scanned one and putting one in a room. Every Hue call goes
through the shared cache and back-off (home_api/hue/cache.py, routes/hue_common.py)."""

from __future__ import annotations

import hashlib
import math
import secrets
from typing import Any
from urllib.parse import urlencode

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter

from home_api.clock import iso
from home_api.daylight import switch
from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME
from home_api.hue import lamps, oauth
from home_api.hue.client import READ_BUDGET, HueApiError, retry_after
from home_api.hue.commands import BATCH_BUDGET, CommandSender
from home_api.hue.normalise import CORE_TYPES, RESOURCE_TYPES, normalise
from home_api.log import logger
from home_api.models import (
    ID_RE,
    CommandsRequest,
    HomeState,
    IdentifyRequest,
    LampRoomRequest,
    SceneRecall,
    SearchRequest,
)
from home_api.routes.common import claims, json_body, json_response, parse_body
from home_api.routes.common import home as my_home
from home_api.routes.hue_common import hue_failure, not_busy, not_done, read_everything, rooms_lock, snapshot
from home_api.services import Services, get_services

router = APIGatewayHttpRouter()

STATE_COOKIE = "lumen_hue"

MAX_COMMANDS = 50


def _redirect(query: dict[str, str]) -> Response[str]:
    # Relative: CloudFront serves the app and /api on the same origin.
    return Response(status_code=302, headers={"Location": f"/settings?{urlencode(query)}"}, body="")


def _require_client(svc: Services) -> oauth.ClientConfig:
    cfg = svc.tokens.client_config(fresh=True)  # rare: never act on a stale copy
    if not cfg.configured:
        raise ApiError(
            409,
            "hue_client_not_configured",
            "The Hue client id and secret are not set (scripts/set-hue-client.sh).",
        )
    return cfg


@router.get("/api/hue/authorize")
def authorize() -> Response[str]:
    svc = my_home(router)
    sub = str(claims(router)["sub"])
    cfg = _require_client(svc)
    state = secrets.token_urlsafe(32)
    home_id = str(svc.home)
    svc.store.put_oauth_state(state, sub, home_id)
    url = oauth.authorize_url(svc.settings.hue_api_base, cfg.client_id, state)
    headers = {} if home_id == DEFAULT_HOME else {"Set-Cookie": _browser_cookie(_browser_mark(state), 600)}
    return json_response(200, {"url": url}, headers)


def _browser_mark(state: str) -> str:
    return hashlib.sha256(state.encode()).hexdigest()


def _browser_cookie(value: str, max_age: int) -> str:
    return f"{STATE_COOKIE}={value}; Path=/api/hue; Max-Age={max_age}; HttpOnly; Secure; SameSite=Lax"


def _same_browser(state: str) -> bool:
    """The browser finishing the link is the one that started it (docs/PEOPLE.md "Connecting Hue"). Without this,
    one person could send another their Philips sign-in link and end up with the other's lights in their home."""
    want = f"{STATE_COOKIE}={_browser_mark(state)}".encode()
    sent = router.current_event.raw_event.get("cookies") or []
    return any(secrets.compare_digest(str(c).strip().encode(), want) for c in sent)


@router.get("/api/hue/callback")
def callback() -> Response[str]:
    svc = get_services()
    params = router.current_event.query_string_parameters or {}
    if params.get("error"):
        reason = "access_denied" if params.get("error") == "access_denied" else "authorization_failed"
        logger.info("hue authorization declined", extra={"reason": reason})
        return _redirect({"hue": "error", "reason": reason})
    code, state = params.get("code"), params.get("state")
    if not code or not state or len(state) > 128:
        return _redirect({"hue": "error", "reason": "missing_params"})
    found = svc.store.consume_oauth_state(state)
    if found is None:
        logger.info("hue callback with unknown or expired state")
        return _redirect({"hue": "error", "reason": "invalid_state"})
    sub, home_id = found
    if home_id != DEFAULT_HOME and not _same_browser(state):
        logger.info("hue callback from another browser", extra={"sub": sub})
        return _redirect({"hue": "error", "reason": "invalid_state"})
    if svc.accounts.blocked(sub):
        return _redirect({"hue": "error", "reason": "invalid_state"})
    svc = svc.for_home(home_id)
    cfg = svc.tokens.client_config(fresh=True)  # the one-time state is already used up: no stale copy here
    if not cfg.configured:
        return _redirect({"hue": "error", "reason": "client_not_configured"})
    try:
        tokens = oauth.exchange_code(svc.http, cfg, code)
        oauth.press_link_button(svc.http, tokens.access_token)
        app_key = oauth.create_app_key(svc.http, tokens.access_token, svc.settings.hue_devicetype, svc.clock)
    except oauth.HueAuthError as exc:
        logger.warning("hue link failed", extra={"reason": exc.reason, "status": exc.status, "sub": sub})
        return _redirect({"hue": "error", "reason": exc.reason})
    svc.tokens.save_link(tokens, app_key)
    svc.hue_cache.forget()  # a new link may be another bridge: nothing cached belongs to it
    bridge_id: str | None = None
    try:
        bridges = svc.hue.get_resources("bridge")
        bridge_id = str(bridges[0].get("bridge_id")) if bridges and bridges[0].get("bridge_id") else None
    except Exception as exc:  # best effort; the link itself worked
        logger.warning("bridge id lookup failed", extra={"errorType": type(exc).__name__})
    if bridge_id:
        svc.tokens.set_bridge_id(bridge_id)
    logger.info("hue linked", extra={"sub": sub, "bridgeId": bridge_id})
    return _redirect({"hue": "linked"})


@router.delete("/api/hue/link")
def unlink() -> dict[str, Any]:
    svc = my_home(router)
    sub = claims(router)["sub"]
    svc.tokens.clear()
    svc.hue_cache.forget()
    logger.info("hue unlinked", extra={"sub": sub})
    return {"ok": True}


@router.get("/api/home")
def home() -> HomeState:
    """HomeState from the shared Hue cache (home_api/hue/cache.py): Hue is only asked for what is due.

    When Hue is busy (429) or down, the last good snapshot is served with `stale: true`; with no snapshot at
    all the old errors stand (503 hue_rate_limited, 502 hue_unavailable).
    """
    svc = my_home(router)
    reading = snapshot(svc, RESOURCE_TYPES, CORE_TYPES)
    state = normalise(reading.data, iso(reading.fetched))
    if reading.stale:
        state["stale"] = True
        state["staleSince"] = iso(reading.backoff.since if reading.backoff is not None else reading.fetched)
        if reading.backoff is not None:
            state["retryInSeconds"] = max(1, math.ceil(reading.backoff.until - svc.clock.now()))
    return state


def _effects_v2(svc: Services) -> set[str]:
    """The lights that take effects the newer way (`effects_v2`)."""
    lights = snapshot(svc, ("light",)).data["light"]
    return {str(light.get("id")) for light in lights if "effects_v2" in light}


@router.post("/api/lights/commands")
def commands() -> dict[str, Any]:
    svc = my_home(router)
    body = json_body(router)
    if isinstance(body, dict) and isinstance(body.get("commands"), list) and len(body["commands"]) > MAX_COMMANDS:
        raise ApiError(400, "too_many_commands", f"At most {MAX_COMMANDS} commands per request.")
    req = parse_body(router, CommandsRequest, body)
    if not req.commands:
        return {"results": []}
    newer = _effects_v2(svc) if any(c.effect is not None for c in req.commands) else set()
    sender = CommandSender(svc.hue, svc.clock, effects_v2=newer)
    results = switch.press(svc, req.commands, sender.send)
    if any(r.get("error") == "rate_limited" for r in results):
        svc.hue_cache.rate_limited(sender.retry_after)  # polls stop asking Hue too, so the commands get through sooner
    if any(r["ok"] for r in results):
        svc.hue_cache.mark_lights_dirty()
    return {"results": results}


def _recall_body(req: SceneRecall) -> dict[str, Any]:
    recall: dict[str, Any] = {"action": req.action or "active"}
    if req.transition_ms is not None:
        recall["duration"] = req.transition_ms
    if req.brightness is not None:
        recall["dimming"] = {"brightness": req.brightness}
    body: dict[str, Any] = {"recall": recall}
    if req.speed is not None:
        body["speed"] = req.speed
    return body


@router.post("/api/hue/scenes/<scene_id>/recall")
def recall(scene_id: str) -> Response[str]:
    """Run a Hue scene. v1.29, all optional: play it (`dynamic_palette`), stop playing (`active`), speed, brightness
    and a fade."""
    svc = my_home(router)
    if not ID_RE.match(scene_id):
        raise ApiError(400, "invalid_request", "Invalid scene id.")
    req = parse_body(router, SceneRecall) if router.current_event.decoded_body else SceneRecall()
    asked_more = bool(req.model_fields_set)
    try:
        resp = CommandSender(svc.hue, svc.clock).recall_scene(scene_id, _recall_body(req))
    except HueApiError as exc:  # timeout or network error
        logger.warning("hue scene recall failed", extra={"status": exc.status})
        raise hue_failure(svc, exc) from exc
    if resp.status_code == 404:
        raise ApiError(404, "not_found", "No such Hue scene.")
    if resp.status_code == 429:
        svc.hue_cache.rate_limited(retry_after(resp))
    elif asked_more and lamps.said_no(resp):
        raise ApiError(409, "hue_scene_unavailable", "Lumen couldn't change that scene. Change it in the Hue app.")
    if resp.status_code >= 400:
        raise hue_failure(svc, HueApiError(resp.status_code, "scene"))
    svc.hue_cache.mark_lights_dirty()  # a scene changes lights: the next poll fetches them again
    return json_response(200, {"ok": True})


def _search_unavailable(accessory: bool = False) -> ApiError:
    message = (
        "Lumen can't search for switches and sensors with your bridge. Add it in the Hue app: tap Add device."
        if accessory
        else "Lumen can't search for lamps with your bridge. Add it in the Hue app: tap Add device, then Lights."
    )
    return ApiError(409, "hue_search_unavailable", message)


def _code_refused() -> ApiError:
    return ApiError(
        409,
        "hue_code_refused",
        "Your bridge didn't take the lamp's code. Add the lamp in the Hue app, then scan it again.",
    )


@router.post("/api/hue/search")
def search() -> dict[str, Any]:
    """The bridge looks for new lamps (CONTRACT.md v1.27), with a scanned lamp's install code when there is one
    (v1.28). NOT VERIFIED over Hue's cloud (docs/HUE.md)."""
    svc = my_home(router)
    req = parse_body(router, SearchRequest)
    not_busy(svc)
    scanned = req.install_code
    refusal = _code_refused() if scanned else _search_unavailable(req.for_ == "accessory")
    deadline = svc.clock.monotonic() + BATCH_BUDGET
    try:
        found = lamps.discovery(svc.hue)
        if found is None:
            raise refusal
        path = f"{lamps.DISCOVERY}/{found['id']}"
        if scanned is None:
            lamps.done(svc.hue.request("PUT", path, lamps.search_body(req.code)), lamps.DISCOVERY)
        elif lamps.INSTALL_CODES not in found:
            logger.info("hue takes no install codes")
            raise refusal
        else:
            sender = CommandSender(svc.hue, svc.clock)  # paced, one retry, inside the deadline
            if not lamps.add_install_code(sender, path, scanned.mac, scanned.code, deadline):
                raise refusal
    except HueApiError as exc:
        raise not_done(svc, exc, refusal) from exc
    svc.hue_cache.mark_arrived()
    return {"ok": True}


@router.post("/api/hue/identify")
def identify() -> dict[str, Any]:
    """Which lamp has a scanned QR code's Zigbee address (CONTRACT.md v1.28). Reads only, so it works whether or not
    the bridge takes install codes. A lamp Lumen knows is named without asking the bridge, also while it is slow."""
    svc = my_home(router)
    req = parse_body(router, IdentifyRequest)
    deadline = svc.clock.monotonic() + READ_BUDGET  # a refresh of the link counts too
    svc.tokens.credentials()  # 409 hue_not_linked first
    svc.hue_cache.freshen(RESOURCE_TYPES)
    entries = svc.hue_cache.mem.entries
    known = [x for rtype in ("zigbee_connectivity", "device") if rtype in entries for x in entries[rtype].data]
    if (light_id := lamps.lamp_at(known, req.mac)) is not None:
        return {"lightId": light_id}
    not_busy(svc)
    try:
        light_id = lamps.lamp_at_address(svc.hue, req.mac, deadline)
    except HueApiError as exc:
        raise not_done(svc, exc) from exc
    if light_id is not None:
        svc.hue_cache.mark_arrived()  # perhaps just added in the Hue app: the next poll shows it
    return {"lightId": light_id}


@router.get("/api/hue/search")
def searching() -> dict[str, Any]:
    """Whether the bridge is still looking. Every ask also makes the next poll of the home fetch what arrived."""
    svc = my_home(router)
    not_busy(svc)
    try:
        found = lamps.discovery(svc.hue)
    except HueApiError as exc:
        raise not_done(svc, exc, _search_unavailable()) from exc
    if found is None:
        raise _search_unavailable()
    svc.hue_cache.mark_arrived()
    return {"active": found.get("status") == "active"}


@router.put("/api/hue/lights/<light_id>/room")
def lamp_room(light_id: str) -> dict[str, Any]:
    """Put a lamp in a Hue room. The rooms are read fresh: a room's PUT replaces its whole list of devices."""
    svc = my_home(router)
    if not ID_RE.match(light_id):
        raise ApiError(400, "invalid_request", "Invalid light id.")
    req = parse_body(router, LampRoomRequest)
    not_busy(svc)
    with rooms_lock(svc):  # one move at a time in a home
        _move_lamp(svc, light_id, req.room_id)
    return {"ok": True}


def _move_lamp(svc: Services, light_id: str, target: str | None) -> None:
    deadline = svc.clock.monotonic() + BATCH_BUDGET
    changes = lamps.room_changes(read_everything(svc), light_id, target)  # a `HueApiError` here changes nothing
    sender = CommandSender(svc.hue, svc.clock)  # paced, one retry, inside the deadline
    refusal = ApiError(409, "hue_room_unavailable", "Lumen couldn't put it in a room. Choose the room in the Hue app.")
    try:
        for room_id, body in changes:
            lamps.done(sender.put(f"room/{room_id}", body, deadline), "room")
    except HueApiError as exc:
        raise not_done(svc, exc, refusal) from exc
    finally:
        if changes:
            svc.hue_cache.mark_arrived()  # also after a half-done move: the app shows what Hue now says
