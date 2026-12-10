from __future__ import annotations

import json
from typing import Any

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter

from home_api.errors import ApiError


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


def json_body(router: APIGatewayHttpRouter) -> Any:
    raw = router.current_event.decoded_body
    if not raw:
        raise ApiError(400, "invalid_request", "A JSON body is required.")
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ApiError(400, "invalid_json", "The body is not valid JSON.") from exc
