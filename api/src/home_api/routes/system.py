"""`GET /api/health` and `GET /api/me` (CONTRACT.md section 7): the version, who is signed in and whether Hue
is linked (docs/HUE.md)."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter

from home_api.routes.common import claims
from home_api.services import get_services

router = APIGatewayHttpRouter()


@router.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True, "version": get_services().settings.version}


@router.get("/api/me")
def me() -> dict[str, Any]:
    svc = get_services()
    claim = claims(router)
    email = claim.get("email") or svc.users.email(str(claim.get("username") or claim["sub"]))
    user: dict[str, Any] = {"sub": claim["sub"]}
    if email:
        user["email"] = email
    tokens = svc.tokens.load(fresh=True)  # never report a link another container has already removed
    hue: dict[str, Any] = {
        "linked": tokens is not None,
        "clientConfigured": svc.tokens.client_config().configured,
    }
    if tokens:
        if tokens.get("bridgeId"):
            hue["bridgeId"] = tokens["bridgeId"]
        if tokens.get("linkedAt"):
            hue["linkedAt"] = tokens["linkedAt"]
    return {"user": user, "hue": hue}
