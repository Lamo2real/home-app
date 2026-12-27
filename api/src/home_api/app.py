"""Lambda entry point: `home_api.app.handler` (API Gateway HTTP API, payload v2)."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler import APIGatewayHttpResolver, Response
from aws_lambda_powertools.utilities.typing import LambdaContext

from home_api.errors import ApiError
from home_api.log import logger
from home_api.routes import (
    automations,
    consent,
    daylight,
    devices,
    hue,
    hue_rooms,
    hue_scenes,
    importer,
    layout,
    mood,
    pairing,
    place,
    prefs,
    rooms,
    sky,
    snap,
    system,
    users,
    windows,
)
from home_api.routes.common import json_response

app = APIGatewayHttpResolver()
app.include_router(system.router)
app.include_router(hue.router)
app.include_router(layout.router)
app.include_router(sky.router)
app.include_router(importer.router)
app.include_router(rooms.router)
app.include_router(windows.router)
app.include_router(place.router)
app.include_router(pairing.router)
app.include_router(snap.router)
app.include_router(daylight.router)
app.include_router(users.router)
app.include_router(consent.router)
app.include_router(prefs.router)
app.include_router(devices.router)
app.include_router(hue_rooms.router)
app.include_router(hue_scenes.router)
app.include_router(automations.router)
app.include_router(mood.router)


def _error(status: int, code: str, message: str) -> Response[str]:
    return json_response(status, {"error": {"code": code, "message": message}})


@app.exception_handler(ApiError)
def _api_error(exc: ApiError) -> Response[str]:
    return _error(exc.status, exc.code, exc.message)


@app.not_found
def _not_found(_: Exception) -> Response[str]:
    return _error(404, "not_found", "No such route.")


@app.exception_handler(Exception)
def _unexpected(exc: Exception) -> Response[str]:
    # The message may carry request data; log only the type and the stack.
    logger.exception("unhandled error", extra={"errorType": type(exc).__name__})
    return _error(500, "internal_error", "Something went wrong.")


# Do not log the event: query strings carry the OAuth code and headers carry the bearer token.
@logger.inject_lambda_context(log_event=False, clear_state=True)
def handler(event: dict[str, Any], context: LambdaContext) -> dict[str, Any]:
    result = app.resolve(event, context)
    headers = result.setdefault("headers", {})
    headers.setdefault("Cache-Control", "no-store")
    return result
