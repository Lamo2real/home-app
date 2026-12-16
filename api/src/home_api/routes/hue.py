from __future__ import annotations

import math
import re
import secrets
from typing import Any
from urllib.parse import urlencode

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import ValidationError

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.hue import oauth
from home_api.hue.client import HueApiError, retry_after
from home_api.hue.commands import CommandSender
from home_api.hue.normalise import RESOURCE_TYPES, normalise
from home_api.log import logger
from home_api.models import CommandsRequest, HomeState
from home_api.routes.common import claims, json_body, json_response
from home_api.services import get_services

router = APIGatewayHttpRouter()

# Hue down (not busy) for longer than this: the real error, not an ever older snapshot. A 429 always serves the
# snapshot: the back-off is what makes Hue answer again, and `staleSince` says how old it is.
STALE_MAX_SECONDS = 600.0

MAX_COMMANDS = 50
_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _redirect(query: dict[str, str]) -> Response[str]:
    # Relative: CloudFront serves the app and /api on the same origin.
    return Response(status_code=302, headers={"Location": f"/settings?{urlencode(query)}"}, body="")


def _require_client() -> oauth.ClientConfig:
    cfg = get_services().tokens.client_config(fresh=True)  # rare, owner-only: never act on a stale copy
    if not cfg.configured:
        raise ApiError(
            409,
            "hue_client_not_configured",
            "The Hue client id and secret are not set (scripts/set-hue-client.sh).",
        )
    return cfg


@router.get("/api/hue/authorize")
def authorize() -> dict[str, Any]:
    svc = get_services()
    sub = str(claims(router)["sub"])
    cfg = _require_client()
    state = secrets.token_urlsafe(32)
    svc.store.put_oauth_state(state, sub)
    return {"url": oauth.authorize_url(svc.settings.hue_api_base, cfg.client_id, state)}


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
    sub = svc.store.consume_oauth_state(state)
    if sub is None:
        logger.info("hue callback with unknown or expired state")
        return _redirect({"hue": "error", "reason": "invalid_state"})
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
    svc.tokens.save_link(tokens, app_key, None)
    svc.hue_cache.forget()  # a new link may be another bridge: nothing cached belongs to it
    bridge_id: str | None = None
    try:
        bridges = svc.hue.get_resources("bridge")
        bridge_id = str(bridges[0].get("bridge_id")) if bridges and bridges[0].get("bridge_id") else None
    except Exception as exc:  # best effort; the link itself worked
        logger.warning("bridge id lookup failed", extra={"errorType": type(exc).__name__})
    if bridge_id:
        current = svc.tokens.load() or {}
        svc.secrets.put_json(svc.settings.hue_tokens_secret_id, {**current, "bridgeId": bridge_id})
    logger.info("hue linked", extra={"sub": sub, "bridgeId": bridge_id})
    return _redirect({"hue": "linked"})


@router.delete("/api/hue/link")
def unlink() -> dict[str, Any]:
    sub = claims(router)["sub"]
    svc = get_services()
    svc.tokens.clear()
    svc.hue_cache.forget()
    logger.info("hue unlinked", extra={"sub": sub})
    return {"ok": True}


def _hue_failure(exc: HueApiError) -> ApiError:
    if exc.status == 429:
        return ApiError(503, "hue_rate_limited", "Hue is busy. Try again in a moment.")
    if exc.status in (401, 403):
        # A 401 here already survived a forced refresh (HueClient.request); a 403 means the application key
        # was revoked (bridge reset, or removed in the Hue app). The stored link is dead: forget it so
        # /api/me says `linked: false` and the app offers Connect again.
        logger.warning("hue link revoked", extra={"status": exc.status, "resource": exc.path})
        svc = get_services()
        svc.tokens.clear()
        svc.hue_cache.forget()
        return ApiError(409, "hue_not_linked", "Hue refused the authorisation. Connect Hue again.")
    logger.warning("hue unavailable", extra={"status": exc.status, "resource": exc.path})
    return ApiError(
        502, "hue_unavailable", "Your Hue Bridge isn't answering. Check it has power and internet, then try again."
    )


def _fetch(rtypes: list[str]) -> tuple[dict[str, list[dict[str, Any]]], list[HueApiError]]:
    """Fetch `rtypes` from Hue without bursts: the Hue cloud answers 429 to several calls at once.

    More than one type due: ONE call to `resource`, split by type (Hue counts every call against a daily
    allowance of 50 000). A single type: one call.
    """
    svc = get_services()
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
    svc = get_services()
    cache = svc.hue_cache
    claims(router)
    svc.tokens.credentials()  # 409 hue_not_linked before any fan-out; refreshes once, not seven times
    if cache.due(RESOURCE_TYPES) and cache.backing_off() is None:
        cache.sync()  # another container may have fetched it already, or started a back-off
    due = cache.due(RESOURCE_TYPES)
    backoff = cache.backing_off()
    failure: HueApiError | None = None
    if due and backoff is None:
        fetched_at = svc.clock.now()
        got, errors = _fetch(due)
        for rtype, data in got.items():
            cache.save(rtype, data, fetched_at)
        if errors:
            failure = _worst(errors)
            logger.warning("hue fetch failed", extra={"status": failure.status, "resource": failure.path})
            if failure.status in (401, 403):
                raise _hue_failure(failure) from failure
            if failure.status == 429:
                limited = [e.retry_after for e in errors if e.status == 429 and e.retry_after]
                backoff = cache.rate_limited(max(limited) if limited else None)
        else:
            cache.recovered()
    entries = cache.mem.entries
    if any(rtype not in entries for rtype in RESOURCE_TYPES):
        # Nothing good to fall back on.
        if failure is not None:
            raise _hue_failure(failure)
        raise _hue_failure(HueApiError(429, "home"))  # backing off before the first snapshot
    lights_at = entries["light"].fetched
    if failure is not None and failure.status != 429 and svc.clock.now() - lights_at > STALE_MAX_SECONDS:
        raise _hue_failure(failure)
    state = normalise({rtype: entries[rtype].data for rtype in RESOURCE_TYPES}, iso(lights_at))
    if backoff is not None or failure is not None:
        state["stale"] = True
        state["staleSince"] = iso(backoff.since if backoff is not None else lights_at)
        if backoff is not None:
            state["retryInSeconds"] = max(1, math.ceil(backoff.until - svc.clock.now()))
    return state


@router.post("/api/lights/commands")
def commands() -> dict[str, Any]:
    svc = get_services()
    claims(router)
    body = json_body(router)
    if isinstance(body, dict) and isinstance(body.get("commands"), list) and len(body["commands"]) > MAX_COMMANDS:
        raise ApiError(400, "too_many_commands", f"At most {MAX_COMMANDS} commands per request.")
    try:
        req = CommandsRequest.model_validate(body)
    except ValidationError as exc:
        raise ApiError(400, "invalid_request", _first_error(exc)) from exc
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
    svc = get_services()
    claims(router)
    if not _ID.match(scene_id):
        raise ApiError(400, "invalid_request", "Invalid scene id.")
    try:
        resp = CommandSender(svc.hue, svc.clock).recall_scene(scene_id)
    except HueApiError as exc:  # timeout or network error
        logger.warning("hue scene recall failed", extra={"status": exc.status})
        raise _hue_failure(exc) from exc
    if resp.status_code == 404:
        raise ApiError(404, "not_found", "No such Hue scene.")
    if resp.status_code == 429:
        svc.hue_cache.rate_limited(retry_after(resp))
    if resp.status_code >= 400:
        raise _hue_failure(HueApiError(resp.status_code, "scene"))
    svc.hue_cache.mark_lights_dirty()  # a scene changes lights: the next poll fetches them again
    return json_response(200, {"ok": True})


def _first_error(exc: ValidationError) -> str:
    err = exc.errors(include_input=False, include_url=False)[0]
    loc = ".".join(str(p) for p in err.get("loc", ()))
    return f"{loc}: {err.get('msg', 'invalid')}" if loc else str(err.get("msg", "invalid"))
