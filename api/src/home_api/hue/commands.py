"""LightCommand -> CLIP v2 PUT, one at a time, >= 100 ms apart, one retry on 429/503 after 1 s.

CONTRACT.md section 7: at most 10 per second, grouped_light counted the same. The whole batch has a hard
deadline (`BATCH_BUDGET`) well below the Lambda timeout (15 s, infra/api.tf): every request, retry and token
refresh is cut to the time left, a retry is skipped when it would not fit, and commands not sent in time fail
with `timeout`. So a batch always answers with a result for every command.
"""

from __future__ import annotations

from typing import Any

import httpx

from home_api.clock import Clock
from home_api.errors import ApiError
from home_api.hue.client import HueApiError, HueClient, retry_after
from home_api.log import logger
from home_api.models import CommandResult, LightCommand

MIN_GAP = 0.1
RETRY_AFTER = 1.0
DEFAULT_TRANSITION_MS = 400
BATCH_BUDGET = 10.0  # plus routing, auth and secret reads, stays under the 15 s Lambda timeout
MIN_REQUEST = 1.0  # do not start a request (or a retry) with less time than this left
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
        self.retry_after: float | None = None  # the longest Retry-After Hue sent with a 429 (seconds)

    def _paced_put(self, path: str, body: dict[str, Any], deadline: float) -> httpx.Response:
        if self._last_sent is not None:
            wait = self._last_sent + MIN_GAP - self._clock.monotonic()
            if wait > 0:
                self._clock.sleep(wait)
        self._last_sent = self._clock.monotonic()
        return self._client.request("PUT", path, body, deadline=deadline)

    def put(self, path: str, body: dict[str, Any], deadline: float) -> httpx.Response:
        resp = self._seen(self._paced_put(path, body, deadline))
        told_to_wait = resp.status_code == 429 and (retry_after(resp) or 0.0) > RETRY_AFTER
        fits = self._left(deadline) >= RETRY_AFTER + MIN_REQUEST
        if resp.status_code in RETRY_STATUSES and not told_to_wait and fits:
            self._clock.sleep(RETRY_AFTER)
            resp = self._seen(self._paced_put(path, body, deadline))
        return resp

    def _seen(self, resp: httpx.Response) -> httpx.Response:
        if resp.status_code == 429:
            wait = retry_after(resp)
            if wait is not None:
                self.retry_after = max(self.retry_after or 0.0, wait)
        return resp

    def _left(self, deadline: float) -> float:
        return deadline - self._clock.monotonic()

    def send(self, commands: list[LightCommand]) -> list[CommandResult]:
        deadline = self._clock.monotonic() + self._budget
        results: list[CommandResult] = []
        for cmd in commands:
            target = {"type": cmd.target.type, "id": cmd.target.id}
            if self._left(deadline) < MIN_REQUEST:
                results.append({"target": target, "ok": False, "error": "timeout"})
                continue
            try:
                resp = self.put(f"{cmd.target.type}/{cmd.target.id}", command_body(cmd), deadline)
                error = _error_for(resp)
            except HueApiError as exc:  # network error or timeout (see HueClient.request)
                error = "timeout" if exc.status == 504 else "unreachable"
            except ApiError:
                raise  # not linked / refresh failed: the whole request fails
            if error:
                logger.info("hue command failed", extra={"target": target, "error": error})
                results.append({"target": target, "ok": False, "error": error})
            else:
                results.append({"target": target, "ok": True})
        return results

    def recall_scene(self, scene_id: str) -> httpx.Response:
        """Raises `HueApiError` when Hue cannot be reached in time."""
        return self.put(f"scene/{scene_id}", {"recall": {"action": "active"}}, self._clock.monotonic() + self._budget)
