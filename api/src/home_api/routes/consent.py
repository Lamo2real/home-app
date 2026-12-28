"""Consent and the account (CONTRACT.md v1.17, docs/SIGNUP.md). These work before the tick, which is why they start at
`common.account` and not `common.home`.

- `GET    /api/consent`      this account's record and the wording to tick now
- `PUT    /api/consent`      tick, or stop the emails
- `DELETE /api/account`      delete my account and everything of mine
- `POST   /api/unsubscribe`  one click from an email, no sign-in (a signed token)
"""

from __future__ import annotations

import json
from typing import Annotated, Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import Field

from home_api import people
from home_api.consent import CONSENT_VERSION, WORDINGS, exempt
from home_api.errors import ApiError
from home_api.log import logger
from home_api.routes.common import RequestBody, account, parse_body
from home_api.services import Services, get_services

router = APIGatewayHttpRouter()


class ConsentChange(RequestBody):
    subscribed: Annotated[bool, Field(strict=True)]
    version: Annotated[str, Field(max_length=16)]
    how: Annotated[str, Field(max_length=16)] = "retick"


def _current() -> dict[str, str]:
    return {"version": CONSENT_VERSION, "wording": WORDINGS[CONSENT_VERSION]}


def apply(svc: Services, sub: str, subscribed: bool, how: str, version: str) -> None:
    """Record the change and start or stop what runs for them (their daylight and automations), like turning them off
    or on."""
    svc.consents.record(sub, subscribed, how, version)
    theirs = svc.for_home(sub)
    theirs.daylight.register(subscribed and theirs.daylight.get_settings().enabled)
    theirs.automations.register(subscribed and any(a.enabled for a in theirs.automations.load()))
    logger.info("consent changed", extra={"sub": sub, "subscribed": subscribed, "how": how})


@router.get("/api/consent")
def get_consent() -> dict[str, Any]:
    claim = account(router)
    svc = get_services()
    return {"consent": svc.consents.view(str(claim["sub"]), claim), "current": _current()}


@router.put("/api/consent")
def put_consent() -> dict[str, Any]:
    claim = account(router)
    svc = get_services()
    sub = str(claim["sub"])
    req = parse_body(router, ConsentChange)
    if exempt(claim):
        return {"consent": svc.consents.view(sub, claim)}
    if req.subscribed:
        if req.version != CONSENT_VERSION:
            raise ApiError(409, "consent_version", "The words changed. Read them again and tick the box.")
        # "signup" is only the first tick; any later tick is a re-tick, whatever the app said.
        how = "signup" if req.how == "signup" and svc.consents.get(sub) is None else "retick"
    else:
        how = "stop"
    apply(svc, sub, req.subscribed, how, CONSENT_VERSION)
    return {"consent": svc.consents.view(sub, claim)}


@router.delete("/api/account")
def delete_account() -> dict[str, Any]:
    claim = account(router)
    if exempt(claim):
        raise ApiError(403, "owner_protected", "This account can't be deleted here.")
    people.erase(get_services(), str(claim["sub"]))
    return {"ok": True}


def _token() -> str:
    event = router.current_event
    token = event.get_query_string_value("token")
    if not token and event.decoded_body:
        try:
            body = json.loads(event.decoded_body)
            token = body.get("token") if isinstance(body, dict) else None
        except json.JSONDecodeError:
            token = None
    return token if isinstance(token, str) else ""


@router.post("/api/unsubscribe")
def unsubscribe() -> dict[str, Any]:
    """No sign-in: the signed token is the proof. The same answer whether or not they were on the list."""
    svc = get_services()
    sub = svc.consents.sub_of(_token())
    if sub is None:
        raise ApiError(400, "bad_token", "That link does not work. Open Lumen, then Settings, then Stop emails.")
    try:
        svc.admin.get(sub)
    except ApiError:
        return {"ok": True}  # the account is gone: nothing to stop
    apply(svc, sub, False, "link", CONSENT_VERSION)
    return {"ok": True}
