"""GET and PUT /api/daylight (CONTRACT.md v1.7, docs/DAYLIGHT.md). Neither route calls Hue."""

from __future__ import annotations

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import ValidationError

from home_api.daylight.status import status
from home_api.daylight.worker import site_of, sky_reader
from home_api.errors import ApiError
from home_api.models import DaylightResponse, DaylightSettings
from home_api.routes.common import claims, json_body
from home_api.services import get_services

router = APIGatewayHttpRouter()


def _response(settings: DaylightSettings) -> DaylightResponse:
    svc = get_services()
    site = site_of(svc)
    sky = sky_reader(svc)(site.lat, site.lon) if site is not None and settings.enabled else None
    linked = svc.tokens.load() is not None
    st = status(settings, svc.daylight.get_state(), site, linked, sky, svc.clock.now())
    return {"settings": settings.out(), "status": st}


@router.get("/api/daylight")
def get_daylight() -> DaylightResponse:
    claims(router)
    return _response(get_services().daylight.get_settings())


@router.put("/api/daylight")
def put_daylight() -> DaylightResponse:
    claims(router)
    body = json_body(router)
    try:
        settings = DaylightSettings.model_validate(body)
    except ValidationError as exc:
        err = exc.errors(include_input=False, include_url=False)[0]
        loc = ".".join(str(p) for p in err.get("loc", ()))
        message = f"{loc}: {err.get('msg', 'invalid')}" if loc else "Invalid settings."
        raise ApiError(400, "invalid_request", message) from exc
    get_services().daylight.put_settings(settings)
    return _response(settings)
