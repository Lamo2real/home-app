from __future__ import annotations

import itertools
import json

import httpx
import pytest
import respx

from home_api.hue.client import CONNECT_TIMEOUT, READ_TIMEOUT, timeout_within
from home_api.hue.commands import BATCH_BUDGET, RETRY_AFTER, command_body
from home_api.models import LightCommand
from home_api.services import Services
from tests.conftest import USER, FakeClock, call, event, set_client, set_linked

LIGHT = "/route/clip/v2/resource/light/"
GROUP = "/route/clip/v2/resource/grouped_light/"


def cmd(**kw: object) -> dict[str, object]:
    return {"target": {"type": "light", "id": "l1"}, **kw}


def test_body_only_has_given_fields_and_default_duration() -> None:
    assert command_body(LightCommand.model_validate(cmd(on=True))) == {
        "on": {"on": True},
        "dynamics": {"duration": 400},
    }
    full = LightCommand.model_validate(cmd(on=True, brightness=40, mirek=300, xy={"x": 0.3, "y": 0.31}, transitionMs=0))
    assert command_body(full) == {
        "on": {"on": True},
        "dimming": {"brightness": 40},
        "color_temperature": {"mirek": 300},
        "color": {"xy": {"x": 0.3, "y": 0.31}},
        "dynamics": {"duration": 0},
    }


@pytest.fixture
def linked(svc: Services, clock: FakeClock) -> Services:
    set_client(svc)
    set_linked(svc, clock)
    return svc


def test_commands_are_sequential_and_paced(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    sent: list[tuple[float, str, dict[str, object]]] = []

    def record(request: httpx.Request) -> httpx.Response:
        sent.append((clock.monotonic(), request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={"errors": [], "data": [{"rid": "x", "rtype": "light"}]})

    hue.put(path__startswith=LIGHT).mock(side_effect=record)
    hue.put(path__startswith=GROUP).mock(side_effect=record)
    commands = [
        cmd(on=True),
        {"target": {"type": "grouped_light", "id": "g1"}, "brightness": 10},
        cmd(on=False),
    ]
    status, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": commands}))
    assert status == 200
    assert body["results"] == [
        {"target": {"type": "light", "id": "l1"}, "ok": True},
        {"target": {"type": "grouped_light", "id": "g1"}, "ok": True},
        {"target": {"type": "light", "id": "l1"}, "ok": True},
    ]
    assert [p for _, p, _ in sent] == [LIGHT + "l1", GROUP + "g1", LIGHT + "l1"]
    gaps = [b[0] - a[0] for a, b in itertools.pairwise(sent)]
    assert all(g >= 0.1 - 1e-9 for g in gaps), gaps
    assert sent[1][2] == {"dimming": {"brightness": 10}, "dynamics": {"duration": 400}}


def test_429_is_retried_once_after_one_second(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    route = hue.put(LIGHT + "l1").mock(
        side_effect=[httpx.Response(429), httpx.Response(200, json={"errors": [], "data": []})]
    )
    status, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": [cmd(on=True)]}))
    assert status == 200
    assert body["results"][0]["ok"] is True
    assert route.call_count == 2
    assert 1.0 in clock.sleeps


def test_503_twice_fails_without_a_third_try(linked: Services, hue: respx.MockRouter) -> None:
    route = hue.put(LIGHT + "l1").respond(503)
    _, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": [cmd(on=True)]}))
    assert body["results"] == [{"target": {"type": "light", "id": "l1"}, "ok": False, "error": "unavailable"}]
    assert route.call_count == 2


def test_hue_errors_in_body_are_rejected(linked: Services, hue: respx.MockRouter) -> None:
    hue.put(LIGHT + "l1").respond(207, json={"errors": [{"description": "device unreachable"}], "data": []})
    hue.put(LIGHT + "l2").respond(404, json={"errors": [{"description": "not found"}], "data": []})
    commands = [cmd(on=True), {"target": {"type": "light", "id": "l2"}, "on": True}]
    _, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": commands}))
    assert [r.get("error") for r in body["results"]] == ["rejected", "not_found"]


def test_timeouts_and_budget(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    def slow(request: httpx.Request) -> httpx.Response:
        clock.advance(4.0)
        raise httpx.ReadTimeout("slow", request=request)

    hue.put(path__startswith=LIGHT).mock(side_effect=slow)
    commands = [cmd(on=True)] * 5
    _, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": commands}))
    assert [r["error"] for r in body["results"]] == ["timeout"] * 5
    assert len(hue.calls) == 3  # 0 s, 4 s, 8 s; after 10 s the rest are not sent


def test_more_than_50_is_400(linked: Services, hue: respx.MockRouter) -> None:
    status, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": [cmd(on=True)] * 51}))
    assert status == 400
    assert body["error"]["code"] == "too_many_commands"
    assert len(hue.calls) == 0


@pytest.mark.parametrize(
    "bad",
    [
        cmd(brightness=101),
        cmd(mirek=100),
        cmd(xy={"x": 1.2, "y": 0.3}),
        cmd(),
        {"target": {"type": "zone", "id": "z"}, "on": True},
        {"target": {"type": "light", "id": "../bridge"}, "on": True},
    ],
)
def test_invalid_commands_are_400(linked: Services, bad: dict[str, object]) -> None:
    status, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": [bad]}))
    assert status == 400
    assert body["error"]["code"] == "invalid_request"


def test_scene_recall(linked: Services, hue: respx.MockRouter) -> None:
    route = hue.put("/route/clip/v2/resource/scene/s1").respond(200, json={"errors": [], "data": []})
    status, body, _ = call(event("POST", "/api/hue/scenes/s1/recall", claims=USER))
    assert (status, body) == (200, {"ok": True})
    assert json.loads(route.calls[0].request.content) == {"recall": {"action": "active"}}


def test_network_error_is_unreachable(linked: Services, hue: respx.MockRouter) -> None:
    hue.put(LIGHT + "l1").mock(side_effect=httpx.ConnectError("down"))
    status, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": [cmd(on=True)]}))
    assert status == 200
    assert body["results"] == [{"target": {"type": "light", "id": "l1"}, "ok": False, "error": "unreachable"}]


def test_a_hanging_hue_cannot_outlast_the_budget(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    """Every request waits its full connect and read timeouts. Both are cut to what is left, so it ends on time."""
    timeouts: list[dict[str, float]] = []

    def hang(request: httpx.Request) -> httpx.Response:
        t = request.extensions["timeout"]
        timeouts.append(t)
        clock.advance(t["connect"] + t["read"])  # slow connect, then a read that never answers
        raise httpx.ReadTimeout("hung", request=request)

    hue.put(path__startswith=LIGHT).mock(side_effect=hang)
    start = clock.monotonic()
    status, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": [cmd(on=True)] * 3}))
    assert status == 200
    assert [r["error"] for r in body["results"]] == ["timeout"] * 3
    assert timeouts[0]["connect"] + timeouts[0]["read"] <= BATCH_BUDGET
    assert len(timeouts) <= 2  # nothing is started with under MIN_REQUEST left
    assert clock.monotonic() - start <= BATCH_BUDGET + 1e-9
    assert BATCH_BUDGET + 4.0 < 15.0  # leaves room for routing and auth under the Lambda timeout (infra/api.tf)


@pytest.mark.parametrize("remaining", [0.5, 1.0, 3.0, 7.9, 10.0, 12.0, 30.0])
def test_timeout_within_fits_connect_and_read(remaining: float) -> None:
    t = timeout_within(remaining)
    assert t.connect is not None and t.read is not None
    assert t.connect + t.read <= remaining + 1e-9
    assert t.connect <= CONNECT_TIMEOUT and t.read <= READ_TIMEOUT
    assert t.connect > 0 and t.read > 0


def test_no_retry_when_it_would_not_fit(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    def slow_429(request: httpx.Request) -> httpx.Response:
        clock.advance(BATCH_BUDGET - 1.5)  # under RETRY_AFTER + MIN_REQUEST left afterwards
        return httpx.Response(429)

    route = hue.put(LIGHT + "l1").mock(side_effect=slow_429)
    _, body, _ = call(event("POST", "/api/lights/commands", claims=USER, body={"commands": [cmd(on=True)]}))
    assert body["results"] == [{"target": {"type": "light", "id": "l1"}, "ok": False, "error": "rate_limited"}]
    assert route.call_count == 1
    assert RETRY_AFTER not in clock.sleeps


@pytest.mark.parametrize("exc", [httpx.ConnectTimeout("slow"), httpx.ConnectError("down")])
def test_scene_recall_network_error_is_502(linked: Services, hue: respx.MockRouter, exc: Exception) -> None:
    hue.put("/route/clip/v2/resource/scene/s1").mock(side_effect=exc)
    status, body, _ = call(event("POST", "/api/hue/scenes/s1/recall", claims=USER))
    assert status == 502
    assert body["error"]["code"] == "hue_unavailable"
