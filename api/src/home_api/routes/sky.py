"""`GET /api/sky` (docs/LIVE-SUN.md "Weather", CONTRACT.md v1.4): the clouds and sunlight over the saved home."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import ValidationError

from home_api.errors import ApiError
from home_api.models import Site
from home_api.routes.common import claims
from home_api.services import get_services

router = APIGatewayHttpRouter()


@router.get("/api/sky")
def get_sky() -> dict[str, Any]:
    """docs/LIVE-SUN.md "Weather": current cloud cover and sunlight over the stored layout's site."""
    claims(router)
    svc = get_services()
    layout = svc.store.get_layout()
    raw = layout.get("site") if layout else None
    try:
        site = Site.model_validate(raw) if raw is not None else None
    except ValidationError:
        site = None
    if site is None:
        raise ApiError(409, "no_site", "Set the home's location in Settings first.")
    return dict(svc.sky.current(site.lat, site.lon))
