"""GET and PUT /api/prefs (CONTRACT.md v1.29, docs/HUE.md "Lumen's own settings"). Neither calls Hue."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import ValidationError

from home_api.errors import ApiError
from home_api.models import HomePrefs, dump
from home_api.prefs import too_large
from home_api.routes.common import first_error, home, json_body

router = APIGatewayHttpRouter()


@router.get("/api/prefs")
def get_prefs() -> dict[str, Any]:
    return home(router).prefs.get()


@router.put("/api/prefs")
def put_prefs() -> dict[str, Any]:
    svc = home(router)
    try:
        prefs = HomePrefs.model_validate(json_body(router))
    except ValidationError as exc:
        # Too many of something is its own error; a wrong value is `invalid_request`.
        if any(e.get("type") == "too_long" for e in exc.errors(include_input=False, include_url=False)):
            raise too_large() from exc
        raise ApiError(400, "invalid_request", first_error(exc)) from exc
    return svc.prefs.put(dump(prefs))
