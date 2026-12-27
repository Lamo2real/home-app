"""Hue routes (docs/HUE.md, CONTRACT.md sections 2, 3 and 7, v1.27 and v1.28): link and unlink, the HomeState, light
commands, Hue scene recall, finding new lamps, naming a scanned one and putting one in a room. Every Hue call goes
through the shared cache and back-off (home_api/hue/cache.py)."""

from __future__ import annotations

import hashlib
import math
import secrets
from typing import Any
from urllib.parse import urlencode

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME
from home_api.hue import lamps, oauth
from home_api.hue.client import HueApiError, retry_after
from home_api.hue.commands import BATCH_BUDGET, CommandSender
from home_api.hue.normalise import RESOURCE_TYPES, normalise
from home_api.log import logger
from home_api.models import ID_RE, CommandsRequest, HomeState, IdentifyRequest, LampRoomRequest, SearchRequest
from home_api.routes.common import claims, json_body, json_response, parse_body
from home_api.routes.common import home as my_home
from home_api.services import Services, get_services

router = APIGatewayHttpRouter()

# Hue down (not busy) for longer than this: the real error, not an ever older snapshot. A 429 always serves the
# snapshot: the back-off is what makes Hue answer again, and `staleSince` says how old it is.
STALE_MAX_SECONDS = 600.0
STATE_COOKIE = "lumen_hue"

MAX_COMMANDS = 50
# A room move holds the home's lock no longer than this: longer than the API function may run (infra/api.tf).
ROOMS_LOCK_SECONDS = 20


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


def _hue_failure(svc: Services, exc: HueApiError) -> ApiError:
    if exc.status == 429:
        return ApiError(503, "hue_rate_limited", "Hue is busy. Try again in a moment.")
    if exc.status in (401, 403):
        # A 401 here already survived a forced refresh (HueClient.request); a 403 means the application key
        # was revoked (bridge reset, or removed in the Hue app). The stored link is dead: forget it so
        # /api/me says `linked: false` and the app offers Connect again.
        logger.warning("hue link revoked", extra={"status": exc.status, "resource": exc.path})
        svc.tokens.clear()
        svc.hue_cache.forget()
        return ApiError(409, "hue_not_linked", "Hue refused the authorisation. Connect Hue again.")
    logger.warning("hue unavailable", extra={"status": exc.status, "resource": exc.path})
    return ApiError(
        502, "hue_unavailable", "Your Hue Bridge isn't answering. Check it has power and internet, then try again."
    )


def _fetch(svc: Services, rtypes: list[str]) -> tuple[dict[str, list[dict[str, Any]]], list[HueApiError]]:
    """Fetch `rtypes` from Hue without bursts: the Hue cloud answers 429 to several calls at once.

    More than one type due: ONE call to `resource`, split by type (Hue counts every call against a daily
    allowance of 50 000). A single type: one call.
    """
    got: dict[str, list[dict[str, Any]]] = {}
    errors: list[HueApiError] = []
    if len(rtypes) > 1:
        try:
            everything = svc.hue.get_resources("")
        except HueApiError as exc:
            return got, [exc]
        for rtype in rtypes:
            got[rtype] = [item for item in everything if item.get("type") == rtype]
        return got, errors
    for rtype in rtypes:
        try:
            got[rtype] = svc.hue.get_resources(rtype)
        except HueApiError as exc:
            errors.append(exc)
            if exc.status in (401, 403, 429):
                break  # asking again now only makes it worse
    return got, errors


def _worst(errors: list[HueApiError]) -> HueApiError:
    """The error that decides the answer: a refused link first, then a rate limit, then anything else."""
    for statuses in ((401, 403), (429,)):
        for exc in errors:
            if exc.status in statuses:
                return exc
    return errors[0]


@router.get("/api/home")
def home() -> HomeState:
    """HomeState from the shared Hue cache (home_api/hue/cache.py): Hue is only asked for what is due.

    When Hue is busy (429) or down, the last good snapshot is served with `stale: true`; with no snapshot at
    all the old errors stand (503 hue_rate_limited, 502 hue_unavailable).
    """
    svc = my_home(router)
    cache = svc.hue_cache
    svc.tokens.credentials()  # 409 hue_not_linked before any fan-out; refreshes once, not seven times
    cache.freshen(RESOURCE_TYPES)  # another container may have changed a lamp, fetched already or started a back-off
    due = cache.due(RESOURCE_TYPES)
    backoff = cache.backing_off()
    failure: HueApiError | None = None
    if due and backoff is None:
        fetched_at = svc.clock.now()
        got, errors = _fetch(svc, due)
        for rtype, data in got.items():
            cache.save(rtype, data, fetched_at)
        if errors:
            failure = _worst(errors)
            logger.warning("hue fetch failed", extra={"status": failure.status, "resource": failure.path})
            if failure.status in (401, 403):
                raise _hue_failure(svc, failure) from failure
            if failure.status == 429:
                limited = [e.retry_after for e in errors if e.status == 429 and e.retry_after]
                backoff = cache.rate_limited(max(limited) if limited else None)
        else:
            cache.recovered()
    entries = cache.mem.entries
    if any(rtype not in entries for rtype in RESOURCE_TYPES):
        # Nothing good to fall back on.
        if failure is not None:
            raise _hue_failure(svc, failure)
        raise _hue_failure(svc, HueApiError(429, "home"))  # backing off before the first snapshot
    lights_at = entries["light"].fetched
    if failure is not None and failure.status != 429 and svc.clock.now() - lights_at > STALE_MAX_SECONDS:
        raise _hue_failure(svc, failure)
    state = normalise({rtype: entries[rtype].data for rtype in RESOURCE_TYPES}, iso(lights_at))
    if backoff is not None or failure is not None:
        state["stale"] = True
        state["staleSince"] = iso(backoff.since if backoff is not None else lights_at)
        if backoff is not None:
            state["retryInSeconds"] = max(1, math.ceil(backoff.until - svc.clock.now()))
    return state


@router.post("/api/lights/commands")
def commands() -> dict[str, Any]:
    svc = my_home(router)
    body = json_body(router)
    if isinstance(body, dict) and isinstance(body.get("commands"), list) and len(body["commands"]) > MAX_COMMANDS:
        raise ApiError(400, "too_many_commands", f"At most {MAX_COMMANDS} commands per request.")
    req = parse_body(router, CommandsRequest, body)
    if not req.commands:
        return {"results": []}
    sender = CommandSender(svc.hue, svc.clock)
    results = sender.send(req.commands)
    if any(r.get("error") == "rate_limited" for r in results):
        svc.hue_cache.rate_limited(sender.retry_after)  # polls stop asking Hue too, so the commands get through sooner
    if any(r["ok"] for r in results):
        svc.hue_cache.mark_lights_dirty()
    return {"results": results}


@router.post("/api/hue/scenes/<scene_id>/recall")
def recall(scene_id: str) -> Response[str]:
    svc = my_home(router)
    if not ID_RE.match(scene_id):
        raise ApiError(400, "invalid_request", "Invalid scene id.")
    try:
        resp = CommandSender(svc.hue, svc.clock).recall_scene(scene_id)
    except HueApiError as exc:  # timeout or network error
        logger.warning("hue scene recall failed", extra={"status": exc.status})
        raise _hue_failure(svc, exc) from exc
    if resp.status_code == 404:
        raise ApiError(404, "not_found", "No such Hue scene.")
    if resp.status_code == 429:
        svc.hue_cache.rate_limited(retry_after(resp))
    if resp.status_code >= 400:
        raise _hue_failure(svc, HueApiError(resp.status_code, "scene"))
    svc.hue_cache.mark_lights_dirty()  # a scene changes lights: the next poll fetches them again
    return json_response(200, {"ok": True})


def _not_busy(svc: Services) -> None:
    """Before a Hue call somebody asked for: none during a back-off, since it would only be refused again."""
    svc.tokens.credentials()  # 409 hue_not_linked first
    svc.hue_cache.freshen(RESOURCE_TYPES)  # another container may have started the back-off
    if svc.hue_cache.backing_off() is not None:
        raise ApiError(503, "hue_rate_limited", "Hue is busy. Try again in a moment.")


def _not_done(svc: Services, exc: HueApiError, refusal: ApiError | None = None) -> ApiError:
    """The answer for a Hue call that failed. `refusal`: what to say when Hue does not offer or allow this call;
    without it a 401 or 403 means the link itself is gone, as for every read."""
    if exc.status == 429:
        svc.hue_cache.rate_limited(exc.retry_after)
    if refusal is not None and exc.status in lamps.NOT_OFFERED:
        logger.info("hue does not offer this", extra={"status": exc.status, "resource": exc.path})
        return refusal
    return _hue_failure(svc, exc)


def _search_unavailable() -> ApiError:
    return ApiError(
        409,
        "hue_search_unavailable",
        "Lumen can't search for lamps with your bridge. Add it in the Hue app: tap Add device, then Lights.",
    )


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
    _not_busy(svc)
    scanned = req.install_code
    refusal = _code_refused() if scanned else _search_unavailable()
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
        raise _not_done(svc, exc, refusal) from exc
    svc.hue_cache.mark_arrived()
    return {"ok": True}


@router.post("/api/hue/identify")
def identify() -> dict[str, Any]:
    """Which lamp has a scanned QR code's Zigbee address (CONTRACT.md v1.28). Reads only, so it works whether or not
    the bridge takes install codes."""
    svc = my_home(router)
    req = parse_body(router, IdentifyRequest)
    _not_busy(svc)
    try:
        light_id = lamps.lamp_at(svc.hue.get_resources(""), req.mac)
    except HueApiError as exc:
        raise _not_done(svc, exc) from exc
    if light_id is not None:
        svc.hue_cache.mark_arrived()  # perhaps just added in the Hue app: the next poll shows it
    return {"lightId": light_id}


@router.get("/api/hue/search")
def searching() -> dict[str, Any]:
    """Whether the bridge is still looking. Every ask also makes the next poll of the home fetch what arrived."""
    svc = my_home(router)
    _not_busy(svc)
    try:
        found = lamps.discovery(svc.hue)
    except HueApiError as exc:
        raise _not_done(svc, exc, _search_unavailable()) from exc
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
    _not_busy(svc)
    # One move at a time in a home: each one reads the rooms' lists and writes them back whole.
    held = svc.store.lock("rooms", ROOMS_LOCK_SECONDS)
    if held is None:
        raise ApiError(409, "hue_room_busy", "Another lamp is being moved. Try again in a moment.")
    try:
        _move_lamp(svc, light_id, req.room_id)
    finally:
        svc.store.unlock("rooms", held)
    return {"ok": True}


def _move_lamp(svc: Services, light_id: str, target: str) -> None:
    deadline = svc.clock.monotonic() + BATCH_BUDGET
    try:
        changes = lamps.room_changes(svc.hue.get_resources(""), light_id, target)
    except HueApiError as exc:
        raise _not_done(svc, exc) from exc  # nothing was read, so nothing is changed
    sender = CommandSender(svc.hue, svc.clock)  # paced, one retry, inside the deadline
    refusal = ApiError(409, "hue_room_unavailable", "Lumen couldn't put it in a room. Choose the room in the Hue app.")
    try:
        for room_id, body in changes:
            lamps.done(sender.put(f"room/{room_id}", body, deadline), "room")
    except HueApiError as exc:
        raise _not_done(svc, exc, refusal) from exc
    finally:
        if changes:
            svc.hue_cache.mark_arrived()  # also after a half-done move: the app shows what Hue now says
