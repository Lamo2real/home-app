"""LightCommand -> CLIP v2 PUT, one at a time, >= 100 ms apart, one retry on 429/503 after 1 s.

CONTRACT.md section 7: at most 10 per second, grouped_light counted the same. The whole batch has a
time budget below the Lambda timeout; commands not sent in time fail with `timeout`.
"""

from __future__ import annotations

from typing import Any

import httpx

from home_api.clock import Clock
from home_api.errors import ApiError
from home_api.hue.client import HueClient
from home_api.log import logger
from home_api.models import CommandResult, LightCommand

MIN_GAP = 0.1
RETRY_AFTER = 1.0
DEFAULT_TRANSITION_MS = 400
BATCH_BUDGET = 10.0
RETRY_STATUSES = {429, 503}


def command_body(cmd: LightCommand) -> dict[str, Any]:
    body: dict[str, Any] = {}
    if cmd.on is not None:
        body["on"] = {"on": cmd.on}
    if cmd.brightness is not None:
        body["dimming"] = {"brightness": cmd.brightness}
    if cmd.mirek is not None:
        body["color_temperature"] = {"mirek": cmd.mirek}
    if cmd.xy is not None:
        body["color"] = {"xy": {"x": cmd.xy.x, "y": cmd.xy.y}}
    body["dynamics"] = {"duration": cmd.transition_ms if cmd.transition_ms is not None else DEFAULT_TRANSITION_MS}
    return body


def _error_for(resp: httpx.Response) -> str | None:
    if resp.status_code == 404:
        return "not_found"
    if resp.status_code == 429:
        return "rate_limited"
    if resp.status_code == 503:
        return "unavailable"
    if resp.status_code in (401, 403):
        return "unauthorized"
    try:
        errors = resp.json().get("errors") or []
    except (ValueError, AttributeError):
        errors = []
    if resp.status_code >= 400 or errors:
        return "rejected"
    return None


class CommandSender:
    def __init__(self, client: HueClient, clock: Clock, budget: float = BATCH_BUDGET) -> None:
        self._client = client
        self._clock = clock
        self._budget = budget
        self._last_sent: float | None = None

    def _paced_put(self, path: str, body: dict[str, Any]) -> httpx.Response:
        if self._last_sent is not None:
            wait = self._last_sent + MIN_GAP - self._clock.monotonic()
            if wait > 0:
                self._clock.sleep(wait)
        self._last_sent = self._clock.monotonic()
        return self._client.request("PUT", path, body)

    def put(self, path: str, body: dict[str, Any]) -> httpx.Response:
        resp = self._paced_put(path, body)
        if resp.status_code in RETRY_STATUSES:
            self._clock.sleep(RETRY_AFTER)
            resp = self._paced_put(path, body)
        return resp

    def send(self, commands: list[LightCommand]) -> list[CommandResult]:
        start = self._clock.monotonic()
        results: list[CommandResult] = []
        for cmd in commands:
            target = {"type": cmd.target.type, "id": cmd.target.id}
            if self._clock.monotonic() - start > self._budget:
                results.append({"target": target, "ok": False, "error": "timeout"})
                continue
            try:
                resp = self.put(f"{cmd.target.type}/{cmd.target.id}", command_body(cmd))
                error = _error_for(resp)
            except httpx.TimeoutException:
                error = "timeout"
            except httpx.HTTPError:
                error = "unreachable"
            except ApiError:
                raise  # not linked / refresh failed: the whole request fails
            if error:
                logger.info("hue command failed", extra={"target": target, "error": error})
                results.append({"target": target, "ok": False, "error": error})
            else:
                results.append({"target": target, "ok": True})
        return results

    def recall_scene(self, scene_id: str) -> httpx.Response:
        return self.put(f"scene/{scene_id}", {"recall": {"action": "active"}})
