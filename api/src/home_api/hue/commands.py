"""LightCommand -> CLIP v2 PUT, one at a time, one retry on 429/503 after 1 s (docs/HUE.md "Being gentle").

Pacing (CONTRACT.md v1.29): at least 100 ms between any two commands, and at least 1 s between two `grouped_light`
commands, because Hue takes about one group command a second. Where waiting that second would leave a command of the
batch unsent (only an old app asks for so many groups), it goes on the 100 ms gap, so the value a slider was left at,
which comes last, is still sent. The whole batch has a hard
deadline (`BATCH_BUDGET`) well below the Lambda timeout (15 s, infra/api.tf): every request, retry and token
refresh is cut to the time left, a retry is skipped when it would not fit, and commands not sent in time fail
with `timeout`. So a batch always answers with a result for every command.
"""

from __future__ import annotations

from collections.abc import Collection
from typing import Any

import httpx

from home_api.clock import Clock
from home_api.errors import ApiError
from home_api.hue.client import HueApiError, HueClient, retry_after
from home_api.log import logger
from home_api.models import CommandResult, Gradient, LightCommand, LightEffect

MIN_GAP = 0.1
GROUP_GAP = 1.0
RETRY_AFTER = 1.0
DEFAULT_TRANSITION_MS = 400
BATCH_BUDGET = 10.0  # plus routing, auth and secret reads, stays under the 15 s Lambda timeout
MIN_REQUEST = 1.0  # do not start a request (or a retry) with less time than this left
RETRY_STATUSES = {429, 503}


def gradient_body(gradient: Gradient) -> dict[str, Any]:
    out: dict[str, Any] = {"points": [{"color": {"xy": {"x": p.x, "y": p.y}}} for p in gradient.points]}
    if gradient.mode is not None:
        out["mode"] = gradient.mode
    return out


def effect_body(effect: LightEffect, effects_v2: bool) -> dict[str, Any]:
    """`effects_v2` (with colour, white and speed) on a lamp that has it, else the older `effects`: the name only."""
    if not effects_v2:
        return {"effects": {"effect": effect.name}}
    action: dict[str, Any] = {"effect": effect.name}
    parameters: dict[str, Any] = {}
    if effect.name != "no_effect":
        if effect.xy is not None:
            parameters["color"] = {"xy": {"x": effect.xy.x, "y": effect.xy.y}}
        if effect.mirek is not None:
            parameters["color_temperature"] = {"mirek": effect.mirek}
        if effect.speed is not None:
            parameters["speed"] = effect.speed
    if parameters:
        action["parameters"] = parameters
    return {"effects_v2": {"action": action}}


def command_body(cmd: LightCommand, effects_v2: bool = False) -> dict[str, Any]:
    body: dict[str, Any] = {}
    if cmd.on is not None:
        body["on"] = {"on": cmd.on}
    if cmd.brightness is not None:
        body["dimming"] = {"brightness": cmd.brightness}
    if cmd.mirek is not None:
        body["color_temperature"] = {"mirek": cmd.mirek}
    if cmd.xy is not None:
        body["color"] = {"xy": {"x": cmd.xy.x, "y": cmd.xy.y}}
    if cmd.gradient is not None:
        body["gradient"] = gradient_body(cmd.gradient)
    # A fade goes with a change of state: a timed effect has its own duration and a breath has none.
    if body or cmd.effect is not None or cmd.transition_ms is not None:
        body["dynamics"] = {"duration": cmd.transition_ms if cmd.transition_ms is not None else DEFAULT_TRANSITION_MS}
    if cmd.effect is not None:
        body.update(effect_body(cmd.effect, effects_v2))
    if cmd.timed_effect is not None:
        timed: dict[str, Any] = {"effect": cmd.timed_effect.name}
        if cmd.timed_effect.name != "no_effect":
            timed["duration"] = cmd.timed_effect.duration_ms
        body["timed_effects"] = timed
    if cmd.alert is not None:
        body["alert"] = {"action": cmd.alert}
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
    def __init__(
        self,
        client: HueClient,
        clock: Clock,
        budget: float = BATCH_BUDGET,
        effects_v2: Collection[str] = (),
    ) -> None:
        """`effects_v2`: the ids of the lights that take effects the newer way."""
        self._client = client
        self._clock = clock
        self._budget = budget
        self._effects_v2 = frozenset(effects_v2)
        self._last_sent: float | None = None
        self._last_group: float | None = None
        self.retry_after: float | None = None  # the longest Retry-After Hue sent with a 429 (seconds)

    def _paced(self, method: str, path: str, body: dict[str, Any] | None, deadline: float) -> httpx.Response:
        if self._last_sent is not None:
            wait = self._last_sent + MIN_GAP - self._clock.monotonic()
            if wait > 0:
                self._clock.sleep(wait)
        self._last_sent = self._clock.monotonic()
        if path.startswith("grouped_light/"):
            self._last_group = self._last_sent
        return self._client.request(method, path, body, deadline=deadline)

    def request(
        self, method: str, path: str, body: dict[str, Any] | None, deadline: float | None = None
    ) -> httpx.Response:
        """One write, paced, with one retry. A POST is retried only after a 429 (not taken): after a 503 it may have
        been, and a second one would make a second thing. Raises `HueApiError` when Hue cannot be reached."""
        if deadline is None:
            deadline = self._clock.monotonic() + self._budget
        resp = self._seen(self._paced(method, path, body, deadline))
        told_to_wait = resp.status_code == 429 and (retry_after(resp) or 0.0) > RETRY_AFTER
        fits = self._left(deadline) >= RETRY_AFTER + MIN_REQUEST
        retried = {429} if method == "POST" else RETRY_STATUSES
        if resp.status_code in retried and not told_to_wait and fits:
            self._clock.sleep(RETRY_AFTER)
            resp = self._seen(self._paced(method, path, body, deadline))
        return resp

    def put(self, path: str, body: dict[str, Any], deadline: float) -> httpx.Response:
        return self.request("PUT", path, body, deadline)

    def _seen(self, resp: httpx.Response) -> httpx.Response:
        if resp.status_code == 429:
            wait = retry_after(resp)
            if wait is not None:
                self.retry_after = max(self.retry_after or 0.0, wait)
        return resp

    def _left(self, deadline: float) -> float:
        return deadline - self._clock.monotonic()

    def _space_group(self, rest: list[LightCommand], deadline: float) -> None:
        """Before the group command `rest[0]`: wait until a second has passed since the last one, unless the batch
        would then run out of time before its last command."""
        if self._last_group is None:
            return
        wait = self._last_group + GROUP_GAP - self._clock.monotonic()
        if wait <= 0:
            return
        groups = sum(1 for c in rest[1:] if c.target.type == "grouped_light")
        lights = len(rest) - 1 - groups
        if self._left(deadline) - wait - groups * GROUP_GAP - lights * MIN_GAP >= MIN_REQUEST:
            self._clock.sleep(wait)

    def send(self, commands: list[LightCommand]) -> list[CommandResult]:
        deadline = self._clock.monotonic() + self._budget
        results: list[CommandResult] = []
        for i, cmd in enumerate(commands):
            target = {"type": cmd.target.type, "id": cmd.target.id}
            if cmd.target.type == "grouped_light":
                self._space_group(commands[i:], deadline)
            if self._left(deadline) < MIN_REQUEST:
                results.append({"target": target, "ok": False, "error": "timeout"})
                continue
            try:
                body = command_body(cmd, cmd.target.id in self._effects_v2)
                resp = self.put(f"{cmd.target.type}/{cmd.target.id}", body, deadline)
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

    def recall_scene(self, scene_id: str, body: dict[str, Any] | None = None) -> httpx.Response:
        """Raises `HueApiError` when Hue cannot be reached in time."""
        return self.request("PUT", f"scene/{scene_id}", body or {"recall": {"action": "active"}})
