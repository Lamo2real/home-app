"""What every router shares (CONTRACT.md section 7): JSON responses, the signed-in user's claims, and reading a
request body into a model, with the `invalid_request` error for a body that does not fit."""

from __future__ import annotations

import json
from typing import Any

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import BaseModel, ConfigDict, ValidationError
from pydantic.alias_generators import to_camel
from pydantic_core import ErrorDetails

from home_api.consent import exempt
from home_api.errors import ApiError
from home_api.homes import OWNER_GROUP, groups_of, home_of
from home_api.services import Services, get_services


class RequestBody(BaseModel):
    """A request body: camelCase on the wire (snake_case names also accepted), unknown fields ignored."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")


def json_response(status: int, body: Any, headers: dict[str, str] | None = None) -> Response[str]:
    return Response(
        status_code=status,
        content_type="application/json",
        body=json.dumps(body, separators=(",", ":")),
        headers=headers or {},
    )


def claims(router: APIGatewayHttpRouter) -> dict[str, Any]:
    claim = router.current_event.request_context.authorizer.jwt_claim
    if not claim or not claim.get("sub"):
        # API Gateway's JWT authorizer guards these routes; this only trips if it is misconfigured.
        raise ApiError(401, "unauthorized", "Sign in first.")
    return dict(claim)


def check_active(sub: str) -> None:
    """A person who was turned off or removed stops at once, though their token is good for minutes more."""
    if get_services().accounts.blocked(sub):
        raise ApiError(401, "account_off", "This account is turned off.")


def account(router: APIGatewayHttpRouter) -> dict[str, Any]:
    """The signed-in account, checked only for being on: the routes that must work before the tick (`/api/me`, the
    consent routes, deleting the account) start here, every route that touches a home starts at `home`."""
    claim = claims(router)
    check_active(str(claim["sub"]))
    return claim


def home(router: APIGatewayHttpRouter) -> Services:
    """The services for the signed-in user's own home. Every route that touches a home starts here, and so every one
    of them refuses an account that has not agreed to the emails (docs/SIGNUP.md "The gate")."""
    claim = account(router)
    try:
        home_id = home_of(claim)
    except ValueError as exc:
        raise ApiError(401, "unauthorized", "Sign in first.") from exc
    if not exempt(claim) and not get_services().consents.allowed(str(claim["sub"])):
        raise ApiError(403, "consent_required", "Lumen is free in return for our emails. Tick the box to go on.")
    return get_services().for_home(home_id)


def require_owner(router: APIGatewayHttpRouter) -> dict[str, Any]:
    """The claims of the owner; anyone else gets 403. Checked here, whatever the app shows."""
    claim = claims(router)
    if OWNER_GROUP not in groups_of(claim):
        raise ApiError(403, "not_owner", "Only the owner can do this.")
    check_active(str(claim["sub"]))
    return claim


def json_body(router: APIGatewayHttpRouter) -> Any:
    raw = router.current_event.decoded_body
    if not raw:
        raise ApiError(400, "invalid_request", "A JSON body is required.")
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ApiError(400, "invalid_json", "The body is not valid JSON.") from exc


def error_text(err: ErrorDetails) -> str:
    """One validation error as `where: what`, e.g. `rooms.0.polygon: List should have at least 3 items`."""
    loc = ".".join(str(p) for p in err.get("loc", ()))
    msg = str(err.get("msg", "invalid"))
    return f"{loc}: {msg}" if loc else msg


def first_error(exc: ValidationError) -> str:
    return error_text(exc.errors(include_input=False, include_url=False)[0])


def parse_body[M: BaseModel](router: APIGatewayHttpRouter, model: type[M], body: Any = None) -> M:
    """The request body (or `body`, when the caller has read it already) as `model`; else 400 invalid_request."""
    try:
        return model.model_validate(json_body(router) if body is None else body)
    except ValidationError as exc:
        raise ApiError(400, "invalid_request", first_error(exc)) from exc
