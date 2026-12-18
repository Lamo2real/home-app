"""`/api/users` (CONTRACT.md v1.16, docs/PEOPLE.md): the owner adds and looks after people. Every route checks the
owner group on the server first.

- `GET    /api/users`               everyone, with who agreed to the emails (v1.17)
- `GET    /api/users/subscribers.csv`  the email list: subscribed people only (v1.17)
- `POST   /api/users`               add a person (name, email); they get the invite email
- `PUT    /api/users/{id}`          change the name or email
- `POST   /api/users/{id}/invite`   send the invite again (only before their first sign-in)
- `PUT    /api/users/{id}/active`   turn them off or on
- `DELETE /api/users/{id}`          delete them, their home and their photos
"""

from __future__ import annotations

import re
from typing import Annotated, Any

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import Field, StringConstraints

from home_api import people
from home_api.errors import ApiError
from home_api.routes.common import RequestBody, json_response, parse_body, require_owner
from home_api.services import get_services

router = APIGatewayHttpRouter()

_ID = re.compile(r"^[A-Za-z0-9._@+-]{1,128}$")
# Lower case, no spaces, quotes or angle brackets: it goes into a Cognito filter and an email link.
_EMAIL = r"^[^\s@\"'<>\\]+@[^\s@\"'<>\\]+\.[^\s@\"'<>\\]+$"
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60, pattern=r"^[^\x00-\x1f<>]+$")
]
Email = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, max_length=128, pattern=_EMAIL)]


class NewPerson(RequestBody):
    name: Name
    email: Email


class PersonChange(RequestBody):
    name: Name | None = None
    email: Email | None = None


class Active(RequestBody):
    active: Annotated[bool, Field(strict=True)]


def _caller() -> str:
    return str(require_owner(router)["sub"])


def _check(person_id: str) -> None:
    if not _ID.match(person_id):
        raise ApiError(404, "no_person", "That person is not there any more.")


@router.get("/api/users")
def list_users() -> dict[str, Any]:
    caller = _caller()
    everyone = people.list_people(get_services(), caller)
    return {"people": everyone, "subscribers": len(people.subscribers(everyone))}


@router.get("/api/users/subscribers.csv")
def subscribers_csv() -> Response[str]:
    """The email list, subscribed people only (CONTRACT.md v1.17). Opened by the web app with the owner's token."""
    caller = _caller()
    body = people.subscribers_csv(people.list_people(get_services(), caller))
    return Response(
        status_code=200,
        content_type="text/csv",
        body=body,
        headers={"Content-Disposition": 'attachment; filename="lumen-subscribers.csv"'},
    )


@router.post("/api/users")
def add_user() -> Response[str]:
    caller = _caller()
    req = parse_body(router, NewPerson)
    return json_response(201, {"person": people.add(get_services(), req.name, req.email, caller)})


@router.put("/api/users/<person_id>")
def change_user(person_id: str) -> dict[str, Any]:
    caller = _caller()
    _check(person_id)
    req = parse_body(router, PersonChange)
    return {"person": people.change(get_services(), person_id, req.name, req.email, caller)}


@router.post("/api/users/<person_id>/invite")
def invite_user(person_id: str) -> dict[str, Any]:
    caller = _caller()
    _check(person_id)
    return {"person": people.invite_again(get_services(), person_id, caller)}


@router.put("/api/users/<person_id>/active")
def set_user_active(person_id: str) -> dict[str, Any]:
    caller = _caller()
    _check(person_id)
    req = parse_body(router, Active)
    return {"person": people.set_active(get_services(), person_id, req.active, caller)}


@router.delete("/api/users/<person_id>")
def delete_user(person_id: str) -> dict[str, Any]:
    caller = _caller()
    _check(person_id)
    people.delete(get_services(), person_id, caller)
    return {"ok": True}
