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
from home_api.daylight.status import status
from home_api.daylight.store import AutoState, State
from home_api.daylight.worker import HueBusy, HueDown, NotLinked, daylight_due, run_once
from home_api.models import DaylightSettings, Site
from home_api.routes import daylight as routes
from home_api.services import Services
from home_api.sky import OPEN_METEO_URL
from tests.conftest import USER, FakeClock, call, event
from tests.helpers import lamp, ts

SITE = {"lat": 59.0, "lon": 10.0, "northDeg": 0}  # a made-up place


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
        self.may_turn_off = False

    def backing_off(self) -> bool:
        return self.busy

    def read(self, newer_than: float, with_rooms: bool, full: bool = False) -> list[Lamp]:
        self.calls += 1
        self.reads += 1
        if self.fail_read is not None:
            raise self.fail_read
        return list(self.lamps.values())

    def send(self, commands: list[Command]) -> list[bool]:
        oks: list[bool] = []
        for cmd in commands:
            self.calls += 1
            assert cmd.on is not False or self.may_turn_off, "only the off time turns a lamp off"
            assert cmd.on or self.lamps[cmd.light_id].on, "a lamp that is off hears nothing but on"
            if cmd.light_id in self.refuse:
                oks.append(False)
                continue
            self.sent.append(cmd)
            lamp = self.lamps[cmd.light_id]
            self.lamps[cmd.light_id] = replace(
                lamp,
                on=lamp.on if cmd.on is None else cmd.on,
                brightness=cmd.brightness if cmd.brightness is not None else lamp.brightness,
                mirek=cmd.mirek if cmd.mirek is not None else lamp.mirek,
                color_mode="ct" if cmd.mirek is not None else lamp.color_mode,
            )
            oks.append(True)
        return oks

    def owner(self, lid: str, **kw: Any) -> None:
        self.lamps[lid] = replace(self.lamps[lid], **kw)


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
    clock.t = ts(start)
    out = []
    while clock.t <= ts(end):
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
        clock.t = ts("2026-12-14T12:00:00")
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


@pytest.mark.parametrize(("picked", "lit"), [(["a"], {"a"}), ([], set())])
def test_the_evening_switch_keeps_to_the_picked_lamps(
    svc: Services, clock: FakeClock, picked: list[str], lit: set[str]
) -> None:
    setup(svc, lightIds=picked, roomIds=["bedroom"])  # the picked lamps decide alone, not the rooms
    port = FakeLamps([lamp("a", "kitchen"), lamp("b", "bedroom")])
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T17:00:00")
    assert {c.light_id for c in port.sent} == lit
    assert port.lamps["b"].on is False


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
    assert body["settings"] == {"enabled": False, "roomIds": None, "brightness": 70, "auto": False}
    assert body["status"]["phase"] == "no_site"


def test_put_saves_and_reports_when_the_lamps_start(svc: Services, clock: FakeClock, meteo: respx.MockRouter) -> None:
    meteo_ok(meteo)
    setup(svc, enabled=False)
    unlink(svc)
    clock.t = ts("2026-12-13T10:00:00")
    status, body, _ = call(
        event("PUT", "/api/daylight", claims=USER, body={"enabled": True, "roomIds": ["r1"], "brightness": 40})
    )
    assert status == 200, body
    assert body["settings"] == {"enabled": True, "roomIds": ["r1"], "brightness": 40, "auto": False}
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


# ---- Automatic (CONTRACT v1.33) ------------------------------------------------------------------------
def on_lamp(lid: str, **kw: Any) -> Lamp:
    return lamp(lid, **{"on": True, "brightness": 90.0, "mirek": 250, **kw})


def press(svc: Services, monkeypatch: pytest.MonkeyPatch, port: FakeLamps, **body: Any) -> Any:
    monkeypatch.setattr(routes, "_port", lambda _: port)
    status, out, _ = call(event("PUT", "/api/daylight", claims=USER, body={"enabled": False, "brightness": 70, **body}))
    assert status == 200, out
    return out


def test_a_whole_day_stays_under_the_call_cap(svc: Services, clock: FakeClock) -> None:
    setup(svc, enabled=False, auto=True, timeZone="Europe/Oslo")
    port = FakeLamps([on_lamp(f"l{i}") for i in range(15)])
    outs = evening(svc, clock, port, "2026-12-14T00:00:00", "2026-12-14T23:55:00")
    assert {o.phase for o in outs} == {"auto"}
    assert port.reads == 288
    assert port.calls == port.reads + len(port.sent) < 1500
    assert port.calls == svc.daylight.get_auto().calls
    per_lamp = len(port.sent) / 15
    assert 10 <= per_lamp <= 60
    assert all(x.on for x in port.lamps.values())
    assert svc.daylight.get_state().last_run_at is not None


def test_automatic_stops_at_its_cap(svc: Services, clock: FakeClock, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(worker, "AUTO_DAILY_CALLS", 4)
    setup(svc, auto=True)
    port = FakeLamps([on_lamp(f"l{i}") for i in range(10)])
    evening(svc, clock, port, "2026-12-14T10:00:00", "2026-12-14T11:00:00")
    assert port.calls == 4 and len(port.sent) == 3
    assert "l9" not in svc.daylight.get_auto().lamps


def test_turning_automatic_on_changes_the_lamps_at_once(
    svc: Services, clock: FakeClock, meteo: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    meteo_ok(meteo)
    setup(svc, enabled=False)
    port = FakeLamps([on_lamp("a"), on_lamp("b", color_mode="xy", mirek=None), lamp("c")])
    clock.t = ts("2026-12-13T18:00:00")
    out = press(svc, monkeypatch, port, auto=True, timeZone="Europe/Oslo")
    assert [c.light_id for c in port.sent] == ["a", "b"]
    assert {c.transition_ms for c in port.sent} == {3000}
    assert out["settings"] == {
        "enabled": False, "roomIds": None, "brightness": 70, "auto": True, "timeZone": "Europe/Oslo"
    }  # fmt: skip
    auto = out["status"]["auto"]
    assert auto["following"] == 2 and auto["sky"] == "overcast"
    assert auto["brightness"] == port.sent[0].brightness and auto["mirek"] == port.sent[0].mirek
    assert out["status"]["phase"] == "done" and out["status"]["handsOff"] == []
    assert not daylight_due(svc)

    # By hand, then taken back.
    port.owner("a", brightness=100.0)
    clock.advance(300)
    run_once(svc, lambda: port, Sky(clock))
    st = call(event("GET", "/api/daylight", claims=USER))[1]["status"]
    assert st["handsOff"] == ["a"] and st["auto"]["following"] == 1
    before = len(port.sent)
    out = press(svc, monkeypatch, port, takeBack=True)
    assert "a" in [c.light_id for c in port.sent[before:]] and out["status"]["handsOff"] == []
    assert "takeBack" not in out["settings"]


def test_an_old_app_keeps_automatic_on(
    svc: Services, clock: FakeClock, meteo: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    meteo_ok(meteo)
    setup(svc, enabled=False)
    unlink(svc)
    port = FakeLamps([on_lamp("a")])
    press(svc, monkeypatch, port, auto=True, timeZone="Europe/Oslo")
    pressed = svc.daylight.get_pressed_at()
    clock.advance(60)
    out = press(svc, monkeypatch, port, enabled=True)
    assert out["settings"]["auto"] is True and out["settings"]["timeZone"] == "Europe/Oslo"
    assert svc.daylight.get_pressed_at() == pressed  # no new press
    assert press(svc, monkeypatch, port, auto=False)["status"]["auto"] is None
    assert port.calls == 0


@pytest.mark.parametrize("extra", [{"takeBack": "yes"}, {"auto": 1}, {"timeZone": "Nowhere/Town"}, {"pressedAt": 1}])
def test_put_refuses_bad_automatic_settings(svc: Services, extra: dict[str, Any]) -> None:
    status, err, _ = call(event("PUT", "/api/daylight", claims=USER, body={"enabled": False, **extra}))
    assert status == 400 and err["error"]["code"] == "invalid_request"


def test_a_press_while_another_run_holds_the_lease_is_finished_next_minute(
    svc: Services, clock: FakeClock, meteo: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    meteo_ok(meteo)
    setup(svc, enabled=False)
    port = FakeLamps([on_lamp("a")])
    assert svc.daylight.take_lease()
    press(svc, monkeypatch, port, auto=True)
    assert port.sent == []
    clock.advance(120)
    assert daylight_due(svc)
    run_once(svc, lambda: port, clear_sky)
    assert [c.light_id for c in port.sent] == ["a"] and not daylight_due(svc)


def test_a_lamp_that_keeps_refusing_does_not_keep_the_press_open(
    svc: Services, clock: FakeClock, meteo: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    meteo_ok(meteo)
    setup(svc, enabled=False)
    port = FakeLamps([on_lamp("a"), on_lamp("b")])
    port.refuse = {"b"}
    press(svc, monkeypatch, port, auto=True)
    clock.advance(60)
    assert daylight_due(svc)
    run_once(svc, lambda: port, clear_sky)
    assert [c.light_id for c in port.sent] == ["a"]  # only the one that failed is asked again
    clock.advance(600)
    run_once(svc, lambda: port, clear_sky)
    clock.advance(60)
    assert not daylight_due(svc)


def test_a_failure_in_the_press_still_saves(
    svc: Services, clock: FakeClock, meteo: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    meteo_ok(meteo)
    setup(svc, enabled=False)
    port = FakeLamps([on_lamp("a")])
    port.fail_read = RuntimeError("boom")
    assert press(svc, monkeypatch, port, auto=True)["settings"]["auto"] is True
    clock.advance(60)
    assert daylight_due(svc)  # the press is still pending


def test_dusk_in_automatic_turns_lamps_on_once_in_the_evening(svc: Services, clock: FakeClock) -> None:
    setup(svc, auto=True, timeZone="Europe/Oslo")
    port = FakeLamps([lamp("a")])
    evening(svc, clock, port, "2026-12-13T08:00:00", "2026-12-13T12:00:00")
    assert port.sent == []
    evening(svc, clock, port, "2026-12-13T12:05:00", "2026-12-13T20:00:00")
    assert port.sent[0].brightness is not None and port.sent[0].brightness <= 20
    assert port.lamps["a"].brightness == pytest.approx(70, abs=5)
    port.owner("a", on=False)
    before = len(port.sent)
    evening(svc, clock, port, "2026-12-13T20:05:00", "2026-12-14T09:00:00")
    assert port.sent[before:] == []


def test_automatic_without_dusk_leaves_lamps_off(svc: Services, clock: FakeClock) -> None:
    setup(svc, enabled=False, auto=True)
    port = FakeLamps([lamp("a")])
    evening(svc, clock, port, "2026-12-13T12:00:00", "2026-12-13T20:00:00")
    assert port.sent == [] and port.reads > 0


def test_a_home_with_only_automatic_is_on_the_round(svc: Services) -> None:
    store = svc.daylight.__class__(svc.ddb, svc.settings.table_name, svc.clock, "someone")
    store.put_settings(DaylightSettings(auto=True))
    assert "someone" in svc.daylight.homes()
    store.put_settings(DaylightSettings())
    assert "someone" not in svc.daylight.homes()


def test_a_damaged_automatic_memory_starts_fresh(svc: Services) -> None:
    svc.store._db.put_item(
        TableName=svc.settings.table_name,
        Item={"pk": {"S": "HOME#default"}, "sk": {"S": "DAYLIGHT#AUTO"}, "doc": {"S": "{nope"}},
    )
    assert svc.daylight.get_auto() == AutoState()


def test_turning_automatic_off_never_relights_a_lamp_switched_off(svc: Services, clock: FakeClock) -> None:
    setup(svc, auto=True)
    port = FakeLamps([on_lamp("a"), lamp("b")])
    clock.t = ts("2026-12-13T12:30:00")
    run_once(svc, lambda: port, clear_sky)
    port.owner("a", on=False)
    clock.advance(300)
    run_once(svc, lambda: port, clear_sky)
    svc.daylight.put_settings(DaylightSettings.model_validate({"enabled": True, "auto": False}))
    port.sent.clear()
    evening(svc, clock, port, "2026-12-13T13:00:00", "2026-12-13T17:00:00")
    assert {c.light_id for c in port.sent} == {"b"}  # the ramp still works for a lamp not used today
    assert not port.lamps["a"].on


def test_pressing_automatic_never_relights_a_lamp_switched_off_during_the_ramp(svc: Services, clock: FakeClock) -> None:
    setup(svc)
    port = FakeLamps([lamp("a"), lamp("b")])
    evening(svc, clock, port, "2026-12-13T13:00:00", "2026-12-13T14:30:00")
    assert port.lamps["a"].on
    port.owner("a", on=False)
    svc.daylight.put_settings(DaylightSettings.model_validate({"enabled": True, "auto": True}), pressed_at=clock.now())
    port.sent.clear()
    evening(svc, clock, port, "2026-12-13T14:35:00", "2026-12-13T17:00:00")
    assert not port.lamps["a"].on
    assert "a" not in {c.light_id for c in port.sent}


def test_one_lamp_can_be_given_back(
    svc: Services, clock: FakeClock, monkeypatch: pytest.MonkeyPatch, meteo: respx.MockRouter
) -> None:
    meteo_ok(meteo)
    setup(svc, enabled=False)
    port = FakeLamps([on_lamp("a"), on_lamp("b")])
    clock.t = ts("2026-12-13T12:00:00")
    press(svc, monkeypatch, port, auto=True)
    port.owner("a", brightness=5.0)
    port.owner("b", brightness=6.0)
    clock.advance(300)
    run_once(svc, lambda: port, clear_sky)
    assert svc.daylight.get_auto().held() == ["a", "b"]
    port.sent.clear()
    res = press(svc, monkeypatch, port, auto=True, giveBack="a")
    assert res["status"]["handsOff"] == ["b"]
    assert [c.light_id for c in port.sent] == ["a"]


def test_no_start_is_promised_that_automatic_will_not_make() -> None:
    site = Site.model_validate({"lat": 64.0, "lon": -22.0, "northDeg": 0})
    settings = DaylightSettings.model_validate({"enabled": True, "auto": True, "timeZone": "Atlantic/Reykjavik"})
    st = status(settings, State(), site, True, None, ts("2026-06-21T14:00:00"), AutoState())
    assert (st["phase"], st["startsAt"]) == ("too_light", None)
    evening_only = DaylightSettings.model_validate({"enabled": True})
    assert status(evening_only, State(), site, True, None, ts("2026-06-21T14:00:00"))["startsAt"] is not None


def test_the_picked_lamps_are_saved_and_kept_when_left_out(
    svc: Services, clock: FakeClock, meteo: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    meteo_ok(meteo)
    clock.t = ts("2026-12-13T18:00:00")
    setup(svc, enabled=False)
    port = FakeLamps([on_lamp("a"), on_lamp("b")])
    out = press(svc, monkeypatch, port, auto=True, lightIds=["a"])
    assert out["settings"]["lightIds"] == ["a"] and out["status"]["auto"]["following"] == 1
    assert press(svc, monkeypatch, port, auto=True)["settings"]["lightIds"] == ["a"]
    assert "lightIds" not in press(svc, monkeypatch, port, auto=True, lightIds=None)["settings"]
