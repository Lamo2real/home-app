"""The daylight worker and /api/daylight (docs/DAYLIGHT.md).

Lamps are a fake `LampsPort` in memory: nothing here talks to Hue, mocked or not (docs/HUE.md). The weather is
a stub reader, except in the route tests, where Open-Meteo is mocked like in test_sky.py. Made-up places only.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
import respx

from home_api.clock import iso
from home_api.daylight import worker
from home_api.daylight.plan import Command, Lamp
from home_api.daylight.store import State
from home_api.daylight.worker import HueBusy, HueDown, NotLinked, run_once
from home_api.models import DaylightSettings
from home_api.services import Services
from home_api.sky import OPEN_METEO_URL
from tests.conftest import USER, FakeClock, call, event

SITE = {"lat": 59.0, "lon": 10.0, "northDeg": 0}  # a made-up place


def at(text: str) -> float:
    return datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp()


class FakeLamps:
    """Lamps that do what they are told. `owner(...)` changes one by hand."""

    def __init__(self, lamps: list[Lamp]) -> None:
        self.lamps = {lamp.id: lamp for lamp in lamps}
        self.calls = 0
        self.reads = 0
        self.sent: list[Command] = []
        self.busy = False
        self.fail_read: Exception | None = None
        self.refuse: set[str] = set()

    def backing_off(self) -> bool:
        return self.busy

    def read(self, newer_than: float, with_rooms: bool) -> list[Lamp]:
        self.calls += 1
        self.reads += 1
        if self.fail_read is not None:
            raise self.fail_read
        return list(self.lamps.values())

    def send(self, commands: list[Command]) -> list[bool]:
        oks: list[bool] = []
        for cmd in commands:
            self.calls += 1
            assert cmd.on, "the worker must never turn a lamp off"
            if cmd.light_id in self.refuse:
                oks.append(False)
                continue
            self.sent.append(cmd)
            lamp = self.lamps[cmd.light_id]
            self.lamps[cmd.light_id] = replace(
                lamp,
                on=True,
                brightness=cmd.brightness if cmd.brightness is not None else lamp.brightness,
                mirek=cmd.mirek if cmd.mirek is not None else lamp.mirek,
                color_mode="ct" if cmd.mirek is not None else lamp.color_mode,
            )
            oks.append(True)
        return oks

    def owner(self, lid: str, **kw: Any) -> None:
        self.lamps[lid] = replace(self.lamps[lid], **kw)


def lamp(lid: str, room: str = "r1", **kw: Any) -> Lamp:
    base = Lamp(lid, room, False, 0.0, None, "ct", True, True, (153, 454), True)
    return replace(base, **kw)


def clear_sky(lat: float, lon: float) -> dict[str, Any] | None:
    return None  # no reading: the clear-sky timing


class Sky:
    """A stub weather reader: overcast, read 'now'."""

    def __init__(self, clock: FakeClock, cloud: float = 100.0) -> None:
        self.clock = clock
        self.cloud = cloud
        self.calls = 0

    def __call__(self, lat: float, lon: float) -> dict[str, Any] | None:
        self.calls += 1
        return {
            "cloudCover": self.cloud,
            "directRadiation": 0.0,
            "diffuseRadiation": 0.0,
            "condition": "overcast",
            "fetchedAt": iso(self.clock.now()),
            "stale": False,
        }


LINKED = {"accessToken": "x", "refreshToken": "y", "appKey": "z"}  # made-up tokens: the link exists


def setup(svc: Services, **settings: Any) -> None:
    layout = {"version": 0, "name": "Flat", "placeholder": False, "rooms": [], "walls": [], "fixtures": [],
              "furniture": [], "site": SITE}  # fmt: skip
    svc.store.put_layout(layout)
    svc.daylight.put_settings(DaylightSettings.model_validate({"enabled": True, **settings}))
    svc.secrets.put_json(svc.settings.hue_tokens_secret_id, LINKED)


def unlink(svc: Services) -> None:
    svc.secrets.put_json(svc.settings.hue_tokens_secret_id, {})


def test_hue_not_linked_means_no_weather_and_no_hue(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    unlink(svc)
    port = FakeLamps([lamp("a")])
    sky = Sky(clock)
    outs = evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T17:00:00", sky)
    assert {o.phase for o in outs} == {"no_hue"}
    assert sky.calls == 0 and port.calls == 0
    assert svc.daylight.get_state().last_run_at is None  # no lease taken, nothing written


def evening(
    svc: Services, clock: FakeClock, port: FakeLamps, start: str, end: str, sky: Any = clear_sky
) -> list[worker.Outcome]:
    clock.t = at(start)
    out = []
    while clock.t <= at(end):
        out.append(run_once(svc, lambda: port, sky))
        clock.advance(300)
    return out


# ---- a whole evening -----------------------------------------------------------------------------------
def test_a_clear_evening_brightens_step_by_step_and_then_stops(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    port = FakeLamps([lamp("a"), lamp("b")])
    evening(svc, clock, port, "2026-12-13T11:00:00", "2026-12-14T06:00:00")
    a = [c for c in port.sent if c.light_id == "a"]
    assert a[0].brightness is not None and a[0].brightness <= 12 and a[0].mirek is not None and a[0].mirek <= 256
    assert a[-1].brightness == 70.0 and a[-1].mirek == 370
    assert [c.brightness for c in a] == sorted(c.brightness for c in a)  # only ever brighter
    assert 8 <= len(a) <= 20  # gradual, but not a command every 5 minutes for hours
    first = datetime.fromtimestamp(svc.daylight.get_state().last_command_at or 0, UTC)
    assert first.hour < 17
    # Every Hue call is part of a step: one read and the commands.
    assert port.calls == port.reads + len(port.sent)
    assert port.reads <= len(a) + 1
    st = svc.daylight.get_state()
    assert st.level == 1.0 and st.acted_level == 1.0


def test_no_hue_calls_and_no_weather_outside_the_evening(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    port = FakeLamps([lamp("a")])
    sky = Sky(clock)
    evening(svc, clock, port, "2026-12-14T00:00:00", "2026-12-14T12:00:00", sky)  # night and morning
    assert port.calls == 0 and sky.calls == 0
    evening(svc, clock, port, "2026-12-14T12:30:00", "2026-12-14T13:00:00", sky)  # bright afternoon
    assert port.calls == 0 and sky.calls == 0


def forget_state(svc: Services) -> None:
    svc.store._db.delete_item(
        TableName=svc.settings.table_name, Key={"pk": {"S": "HOME#default"}, "sk": {"S": "DAYLIGHT#STATE"}}
    )


def test_an_overcast_evening_starts_earlier(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    first: dict[str, float] = {}
    for name, sky in (("clear", clear_sky), ("cloudy", Sky(clock))):
        forget_state(svc)
        port = FakeLamps([lamp("a")])
        clock.t = at("2026-12-14T12:00:00")
        while not port.sent:
            run_once(svc, lambda p=port: p, sky)  # type: ignore[misc]
            clock.advance(300)
        first[name] = clock.t
    assert 15 * 60 <= first["clear"] - first["cloudy"] <= 40 * 60


def test_a_lamp_changed_by_hand_is_left_alone_until_the_next_evening(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    port = FakeLamps([lamp("a"), lamp("b")])
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T14:30:00")
    assert any(c.light_id == "a" for c in port.sent)
    port.owner("a", on=False)  # the owner turned it off
    port.owner("b", brightness=95.0)  # ...and this one up
    before = len(port.sent)
    evening(svc, clock, port, "2026-12-13T14:35:00", "2026-12-14T06:00:00")
    assert port.sent[before:] == []
    assert port.lamps["a"].on is False and port.lamps["b"].brightness == 95.0
    assert svc.daylight.get_state().hands_off() == ["a", "b"]
    # The next evening they are the worker's again.
    port.owner("a", on=False)
    port.owner("b", on=False)
    evening(svc, clock, port, "2026-12-14T12:00:00", "2026-12-14T16:00:00")
    assert {c.light_id for c in port.sent[before:]} == {"a", "b"}


def test_a_lamp_that_was_already_on_is_never_touched(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    port = FakeLamps([lamp("a", on=True, brightness=25.0, mirek=300), lamp("b")])
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-14T06:00:00")
    assert {c.light_id for c in port.sent} == {"b"}
    assert port.lamps["a"].brightness == 25.0


def test_only_the_chosen_rooms(svc: Services, clock: FakeClock) -> None:
    setup(svc, roomIds=["kitchen"])
    port = FakeLamps([lamp("a", "kitchen"), lamp("b", "bedroom")])
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T17:00:00")
    assert {c.light_id for c in port.sent} == {"a"}


def test_turned_off_does_nothing(svc: Services, clock: FakeClock) -> None:
    setup(svc, enabled=False)
    port = FakeLamps([lamp("a")])
    out = evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T17:00:00")
    assert port.calls == 0 and {o.phase for o in out} == {"off"}


def test_no_site_does_nothing(svc: Services, clock: FakeClock) -> None:
    svc.daylight.put_settings(DaylightSettings(enabled=True))
    port = FakeLamps([lamp("a")])
    out = evening(svc, clock, port, "2026-12-13T14:00:00", "2026-12-13T15:00:00")
    assert port.calls == 0 and {o.phase for o in out} == {"no_site"}


def test_switched_on_late_at_night_waits_for_tomorrow(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    port = FakeLamps([lamp("a")])
    evening(svc, clock, port, "2026-12-13T20:00:00", "2026-12-14T09:00:00")
    assert port.sent == []
    evening(svc, clock, port, "2026-12-14T12:00:00", "2026-12-14T16:00:00")
    assert port.sent


def test_hue_busy_down_or_unlinked_sends_nothing_and_tries_again(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    port = FakeLamps([lamp("a")])
    port.busy = True
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T14:30:00")
    assert port.calls == 0
    port.busy = False
    for failure, phase in ((HueBusy(), "following"), (HueDown("status 502"), "following"), (NotLinked(), "no_hue")):
        port.fail_read = failure
        assert run_once(svc, lambda: port, clear_sky).phase == phase
        assert port.sent == []
        clock.advance(300)
    port.fail_read = None
    run_once(svc, lambda: port, clear_sky)
    assert [c.light_id for c in port.sent] == ["a"]


def test_a_refused_command_is_tried_again(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    port = FakeLamps([lamp("a")])
    port.refuse = {"a"}
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T14:30:00")
    assert port.sent == [] and "a" not in svc.daylight.get_state().lamps
    port.refuse = set()
    run_once(svc, lambda: port, clear_sky)
    assert [c.light_id for c in port.sent] == ["a"]


def test_the_daily_call_cap(svc: Services, clock: FakeClock, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(worker, "DAILY_HUE_CALLS", 5)
    setup(svc)
    port = FakeLamps([lamp(f"l{i}") for i in range(10)])
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T23:00:00")
    assert port.calls <= 5
    # A new UTC day, a new allowance.
    evening(svc, clock, port, "2026-12-14T12:00:00", "2026-12-14T15:00:00")
    assert 5 < port.calls <= 10


def test_two_runs_never_act_at_once(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    assert svc.daylight.take_lease()
    assert run_once(svc, lambda: FakeLamps([]), clear_sky).phase == "busy"
    clock.advance(120)  # a crashed run's lease runs out
    assert run_once(svc, lambda: FakeLamps([]), clear_sky).phase != "busy"


def test_a_damaged_state_starts_fresh(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    svc.store._db.put_item(
        TableName=svc.settings.table_name,
        Item={"pk": {"S": "HOME#default"}, "sk": {"S": "DAYLIGHT#STATE"}, "doc": {"S": "{nope"}},
    )
    assert svc.daylight.get_state() == State()
    assert State.from_json({"level": 7, "lamps": "x", "evening": "y"}).level == 1.0


# ---- the routes ----------------------------------------------------------------------------------------
def meteo_ok(meteo: respx.MockRouter, cloud: float = 90) -> None:
    meteo.get(OPEN_METEO_URL).mock(
        return_value=httpx.Response(
            200,
            json={
                "current": {
                    "cloud_cover": cloud,
                    "direct_radiation_instant": 0,
                    "diffuse_radiation_instant": 0,
                    "is_day": 1,
                    "weather_code": 3,
                }
            },
        )
    )


def test_get_answers_the_defaults_first(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/daylight", claims=USER))
    assert status == 200
    assert body["settings"] == {"enabled": False, "roomIds": None, "brightness": 70}
    assert body["status"]["phase"] == "no_site"


def test_put_saves_and_reports_when_the_lamps_start(svc: Services, clock: FakeClock, meteo: respx.MockRouter) -> None:
    meteo_ok(meteo)
    setup(svc, enabled=False)
    unlink(svc)
    clock.t = at("2026-12-13T10:00:00")
    status, body, _ = call(
        event("PUT", "/api/daylight", claims=USER, body={"enabled": True, "roomIds": ["r1"], "brightness": 40})
    )
    assert status == 200, body
    assert body["settings"] == {"enabled": True, "roomIds": ["r1"], "brightness": 40}
    st = body["status"]
    assert st["phase"] == "no_hue"  # nothing linked in this test
    assert st["weather"] == "live"
    assert st["startsAt"] < st["darkAt"]
    assert st["startsAt"].startswith("2026-12-13T13:")  # overcast: before 14:00 UTC at 10 E
    assert call(event("GET", "/api/daylight", claims=USER))[1]["settings"]["brightness"] == 40


@pytest.mark.parametrize(
    "body",
    [
        {"enabled": "yes"},
        {"enabled": True, "brightness": 10},
        {"enabled": True, "brightness": 101},
        {"enabled": True, "brightness": 50.5},
        {"enabled": True, "roomIds": ["bad id!"]},
        {"enabled": True, "roomIds": ["r"] * 101},
        {"enabled": True, "address": "somewhere"},
        [],
    ],
)
def test_put_refuses_bad_settings(svc: Services, body: Any) -> None:
    status, err, _ = call(event("PUT", "/api/daylight", claims=USER, body=body))
    assert status == 400 and err["error"]["code"] == "invalid_request"


def test_status_while_following_and_done(svc: Services, clock: FakeClock, meteo: respx.MockRouter) -> None:
    meteo_ok(meteo)
    setup(svc)
    port = FakeLamps([lamp("a")])
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T14:45:00")
    st = call(event("GET", "/api/daylight", claims=USER))[1]["status"]
    assert st["phase"] == "following" and 0 < st["level"] < 1
    assert st["startsAt"] < iso(clock.now())
    evening(svc, clock, port, "2026-12-13T14:50:00", "2026-12-13T17:00:00")
    st = call(event("GET", "/api/daylight", claims=USER))[1]["status"]
    assert st["phase"] == "done" and st["level"] == 1.0 and st["lastRunAt"]


def test_routes_need_sign_in(svc: Services) -> None:
    assert call(event("GET", "/api/daylight"))[0] == 401
