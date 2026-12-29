"""The daylight worker's only door to Hue (docs/DAYLIGHT.md "Being gentle with Hue").

Thin on purpose and without automated tests: no test may talk to Hue, mocked or not (docs/HUE.md). It reuses
the app's shared cache (home_api/hue/cache.py), so a reading the app made a moment ago costs nothing, a reading
made here makes the app's next poll free, and a back-off started by either is respected by both.
"""

from __future__ import annotations

from home_api.daylight.plan import Command, Lamp
from home_api.daylight.worker import HueBusy, HueDown, NotLinked
from home_api.errors import ApiError
from home_api.hue.client import HueApiError
from home_api.hue.commands import CommandSender
from home_api.hue.normalise import RESOURCE_TYPES, normalise
from home_api.models import LightCommand
from home_api.services import Services

FRESH_SECONDS = 20.0  # a cached reading this young (and newer than our last command) is used as is
SEND_BUDGET = 25.0  # seconds for one run's commands; the Lambda has 60


class HueLampsPort:
    def __init__(self, svc: Services, budget: float = SEND_BUDGET) -> None:
        self._svc = svc
        self._budget = budget
        self.calls = 0

    def backing_off(self) -> bool:
        cache = self._svc.hue_cache
        cache.sync()
        return cache.backing_off() is not None

    def read(self, newer_than: float, with_rooms: bool, full: bool = False) -> list[Lamp]:
        svc = self._svc
        cache = svc.hue_cache
        try:
            svc.tokens.credentials()
        except ApiError as exc:
            if exc.code in ("hue_not_linked", "hue_client_not_configured"):
                raise NotLinked from exc
            raise HueDown(exc.code) from exc
        now = svc.clock.now()
        entries = cache.mem.entries
        light = entries.get("light")
        structure_missing = any(t not in entries for t in RESOURCE_TYPES if t != "light")
        cached_ok = light is not None and light.fetched > newer_than and now - light.fetched < FRESH_SECONDS
        if full and cached_ok:  # Automatic also needs to hear which lamps have power again
            power = entries.get("zigbee_connectivity")
            cached_ok = power is not None and power.fetched > newer_than and now - power.fetched < FRESH_SECONDS
        if not cached_ok or structure_missing or with_rooms:
            everything = with_rooms or structure_missing or full
            try:
                self.calls += 1
                got = svc.hue.get_resources("" if everything else "light")
            except HueApiError as exc:
                if exc.status == 429:
                    cache.rate_limited(exc.retry_after)
                    raise HueBusy from exc
                if exc.status in (401, 403):
                    raise NotLinked from exc
                raise HueDown(f"status {exc.status}") from exc
            cache.recovered()
            if everything:
                for rtype in RESOURCE_TYPES:
                    cache.save(rtype, [item for item in got if item.get("type") == rtype], now)
            else:
                cache.save("light", got, now)
        resources = {rtype: e.data for rtype, e in cache.mem.entries.items()}
        state = normalise(resources, "")
        return [Lamp.from_light(light) for light in state["lights"]]

    def send(self, commands: list[Command]) -> list[bool]:
        if not commands:
            return []
        svc = self._svc
        lights = svc.hue_cache.mem.entries.get("light")
        newer = [str(x["id"]) for x in (lights.data if lights else []) if x.get("effects_v2") and "id" in x]
        sender = CommandSender(svc.hue, svc.clock, budget=self._budget, effects_v2=newer)
        try:
            results = sender.send([LightCommand.model_validate(c.to_contract()) for c in commands])
        except ApiError as exc:  # not linked, or the token refresh failed
            raise NotLinked from exc
        self.calls += sum(1 for r in results if r.get("error") != "timeout")
        if any(r.get("error") == "rate_limited" for r in results):
            svc.hue_cache.rate_limited(sender.retry_after)
        if any(r["ok"] for r in results):
            svc.hue_cache.mark_lights_dirty()
        return [bool(r["ok"]) for r in results]
