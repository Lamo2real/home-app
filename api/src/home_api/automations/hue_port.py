"""The automations' only door to Hue (docs/HUE.md "Automations on the server").

Thin on purpose and without automated tests: no test may talk to Hue, mocked or not (docs/HUE.md). It reads through
the app's shared cache and back-off (routes/hue_common.py), so a reading the app made a moment ago costs nothing.
"""

from __future__ import annotations

from typing import Any

from home_api.automations.steps import Values
from home_api.daylight.worker import HueBusy, HueDown, NotLinked
from home_api.errors import ApiError
from home_api.hue import scene_changes
from home_api.hue.client import HueApiError, retry_after
from home_api.hue.commands import CommandSender
from home_api.hue.normalise import CORE_TYPES, RESOURCE_TYPES, normalise
from home_api.models import HomeState, LightCommand
from home_api.routes.hue_common import Reading, snapshot
from home_api.services import Services

SEND_BUDGET = 25.0  # seconds for one batch of commands in the worker; a route passes the app's shorter one


def _translate(exc: ApiError) -> Exception:
    if exc.code == "hue_rate_limited":
        return HueBusy()
    if exc.code in ("hue_not_linked", "hue_client_not_configured"):
        return NotLinked()
    return HueDown(exc.code)


class HueAutomationPort:
    def __init__(self, svc: Services, budget: float = SEND_BUDGET) -> None:
        """`budget`: seconds for one batch of commands; it must fit in the Lambda's own timeout."""
        self._svc = svc
        self._budget = budget
        self.calls = 0

    def backing_off(self) -> bool:
        cache = self._svc.hue_cache
        cache.sync()
        return cache.backing_off() is not None

    def _snapshot(self, types: tuple[str, ...], required: tuple[str, ...]) -> Reading:
        cache = self._svc.hue_cache
        cache.freshen(types)
        self.calls += bool(cache.due(types))
        try:
            reading = snapshot(self._svc, types, required)
        except ApiError as exc:
            raise _translate(exc) from exc
        if reading.backoff is not None:
            raise HueBusy  # an old picture could switch on what somebody switched off
        if reading.failed:
            raise HueDown("stale")
        return reading

    def read(self) -> HomeState:
        return normalise(self._snapshot(RESOURCE_TYPES, CORE_TYPES).data, "")

    def scene(self, scene_id: str) -> dict[str, Values]:
        scenes = self._snapshot(("scene",), ("scene",)).data["scene"]
        found: dict[str, Any] | None = next((s for s in scenes if s.get("id") == scene_id), None)
        return {} if found is None else scene_changes.targets(found)

    def _sender(self) -> CommandSender:
        lights = self._svc.hue_cache.mem.entries.get("light")
        newer = {str(x.get("id")) for x in lights.data if "effects_v2" in x} if lights else set()
        return CommandSender(self._svc.hue, self._svc.clock, budget=self._budget, effects_v2=newer)

    def send(self, commands: list[LightCommand]) -> list[bool]:
        svc = self._svc
        sender = self._sender()
        try:
            results = sender.send(commands)
        except ApiError as exc:  # not linked, or the token refresh failed
            raise _translate(exc) from exc
        self.calls += sum(1 for r in results if r.get("error") != "timeout")
        limited = any(r.get("error") == "rate_limited" for r in results)
        if limited:
            svc.hue_cache.rate_limited(sender.retry_after)
        if any(r["ok"] for r in results):
            svc.hue_cache.mark_lights_dirty()
        elif limited:
            raise HueBusy
        return [bool(r["ok"]) for r in results]

    def recall(self, scene_id: str, transition_ms: int) -> bool:
        svc = self._svc
        self.calls += 1
        try:
            resp = self._sender().recall_scene(scene_id, {"recall": {"action": "active", "duration": transition_ms}})
        except HueApiError as exc:
            raise HueDown(f"status {exc.status}") from exc
        except ApiError as exc:
            raise _translate(exc) from exc
        if resp.status_code == 429:
            svc.hue_cache.rate_limited(retry_after(resp))
            raise HueBusy
        if resp.status_code == 401:
            raise NotLinked
        if resp.status_code >= 300:
            return False
        svc.hue_cache.mark_lights_dirty()
        return True

    def sleep(self, seconds: float) -> None:
        self._svc.clock.sleep(seconds)
