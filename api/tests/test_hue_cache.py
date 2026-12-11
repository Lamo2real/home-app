"""GET /api/home asks Hue only for what is due, shares it through DynamoDB, and rides out a 429."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
import respx

from home_api.hue.cache import BACKOFF_FIRST, BACKOFF_MAX, FAST_SECONDS, HueCache
from home_api.services import Services
from home_api.store import HOME_PK
from tests.conftest import TABLE, USER, FakeClock, call, event, mock_clip, set_client, set_linked

CLIP = "/route/clip/v2/resource/"
ALL = ("light", "room", "device", "grouped_light", "scene", "zigbee_connectivity", "bridge")


@pytest.fixture
def linked(svc: Services, clock: FakeClock, hue: respx.MockRouter) -> Services:
    set_client(svc)
    set_linked(svc, clock)
    mock_clip(hue)
    return svc


def calls(hue: respx.MockRouter) -> dict[str, int]:
    """How often each resource type was read from Hue so far. One GET /resource reads every type at once."""
    out: dict[str, int] = {}
    for c in hue.calls:
        path = c.request.url.path
        if c.request.method != "GET" or c.request.headers.get("x-test-inner"):
            continue  # the test mock building GET /resource from the per-type mocks
        if path == CLIP.rstrip("/"):
            for rtype in ALL:
                out[rtype] = out.get(rtype, 0) + 1
        elif path.startswith(CLIP):
            rtype = path[len(CLIP) :]
            out[rtype] = out.get(rtype, 0) + 1
    return out


def hue_requests(hue: respx.MockRouter) -> int:
    """Real GET calls to Hue (each counts against Hue's daily allowance)."""
    return sum(1 for c in hue.calls if c.request.method == "GET" and not c.request.headers.get("x-test-inner"))


def get_home() -> tuple[int, Any]:
    status, body, _ = call(event("GET", "/api/home", claims=USER))
    return status, body


def new_container(svc: Services) -> None:
    """A cold Lambda container: same DynamoDB, empty memory."""
    svc.hue_cache = HueCache(svc.hue_cache._db, TABLE, svc.clock)


def test_first_load_fetches_everything_once(linked: Services, hue: respx.MockRouter) -> None:
    status, body = get_home()
    assert status == 200
    assert body["stale"] is False
    assert "staleSince" not in body
    assert calls(hue) == dict.fromkeys(ALL, 1)


def test_polls_within_two_seconds_do_not_call_hue(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    clock.advance(FAST_SECONDS - 0.5)
    status, _ = get_home()
    assert status == 200
    assert calls(hue) == dict.fromkeys(ALL, 1)


def test_lights_refresh_fast_and_the_rest_slowly(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    for _ in range(5):
        clock.advance(FAST_SECONDS + 1)  # the app's usual poll
        assert get_home()[0] == 200
    # Each due poll is ONE call to Hue that reads everything (Hue counts calls, not bytes).
    assert hue_requests(hue) == 6
    assert calls(hue) == dict.fromkeys(ALL, 6)


def test_cache_is_shared_between_containers(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    new_container(linked)
    clock.advance(0.5)
    status, body = get_home()
    assert status == 200
    assert body["lights"]
    assert calls(hue) == dict.fromkeys(ALL, 1)


def test_a_light_command_makes_the_next_poll_fetch_lights(
    linked: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    hue.put(path__startswith=CLIP + "light/").respond(200, json={"errors": [], "data": []})
    get_home()
    clock.advance(0.2)
    status, _, _ = call(
        event(
            "POST",
            "/api/lights/commands",
            claims=USER,
            body={"commands": [{"target": {"type": "light", "id": "l1"}, "on": True}]},
        )
    )
    assert status == 200
    clock.advance(0.2)
    new_container(linked)  # the dirty mark is shared too
    get_home()
    assert calls(hue) == dict.fromkeys(ALL, 2)
    assert hue_requests(hue) == 2


def test_429_serves_the_last_snapshot_as_stale(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    status, first = get_home()
    clock.advance(FAST_SECONDS + 1)
    hue.get(CLIP + "light").respond(429)
    status, body = get_home()
    assert status == 200
    assert body["stale"] is True
    assert body["lights"] == first["lights"]
    assert body["fetchedAt"] == first["fetchedAt"]
    assert body["staleSince"] == "2026-12-10T12:00:07.000Z"
    assert body["retryInSeconds"] == BACKOFF_FIRST


def test_no_one_calls_hue_during_the_back_off(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    clock.advance(FAST_SECONDS + 1)
    light = hue.get(CLIP + "light").respond(429)
    get_home()
    before = light.call_count
    clock.advance(10)
    new_container(linked)  # the back-off is shared: a cold container stays quiet as well
    status, body = get_home()
    assert (status, body["stale"]) == (200, True)
    assert body["retryInSeconds"] == BACKOFF_FIRST - 10
    assert light.call_count == before


def test_back_off_doubles_to_five_minutes_and_ends_on_success(
    linked: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    get_home()
    light = hue.get(CLIP + "light")
    light.respond(429)
    delays = []
    for _ in range(6):
        clock.advance(BACKOFF_MAX + 1)  # past any back-off
        _, body = get_home()
        delays.append(body["retryInSeconds"])
    assert delays == [30, 60, 120, 240, 300, 300]
    light.respond(200, json={"data": []})
    clock.advance(BACKOFF_MAX + 1)
    status, body = get_home()
    assert (status, body["stale"]) == (200, False)
    item = linked.hue_cache._db.get_item(TableName=TABLE, Key={"pk": {"S": HOME_PK}, "sk": {"S": "HUE#BACKOFF"}})
    assert "Item" not in item


def test_retry_after_is_respected(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    clock.advance(FAST_SECONDS + 1)
    hue.get(CLIP + "light").respond(429, headers={"Retry-After": "90"})
    _, body = get_home()
    assert body["retryInSeconds"] == 90


def test_429_without_any_snapshot_is_still_503(linked: Services, hue: respx.MockRouter) -> None:
    hue.get(CLIP + "room").respond(429)
    status, body = get_home()
    assert status == 503
    assert body["error"]["code"] == "hue_rate_limited"
    # The types that worked are kept, and during the back-off Hue is left alone.
    status, body = get_home()
    assert status == 503
    assert calls(hue)["light"] == 1


def test_other_hue_errors_serve_stale_without_back_off(
    linked: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    get_home()
    clock.advance(FAST_SECONDS + 1)
    light = hue.get(CLIP + "light")
    light.mock(side_effect=httpx.ConnectError("down"))
    status, body = get_home()
    assert (status, body["stale"]) == (200, True)
    assert "retryInSeconds" not in body
    clock.advance(FAST_SECONDS + 1)
    get_home()
    assert light.call_count == 3  # asked again: no back-off for a network error


def test_scene_recall_429_starts_the_back_off(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    hue.put(CLIP + "scene/s1").respond(429)
    status, body, _ = call(event("POST", "/api/hue/scenes/s1/recall", claims=USER))
    assert (status, body["error"]["code"]) == (503, "hue_rate_limited")
    clock.advance(FAST_SECONDS + 1)
    _, home = get_home()
    assert home["stale"] is True
    assert calls(hue)["light"] == 1


def test_command_rate_limited_starts_the_back_off(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    hue.put(path__startswith=CLIP + "light/").respond(429)
    status, body, _ = call(
        event(
            "POST",
            "/api/lights/commands",
            claims=USER,
            body={"commands": [{"target": {"type": "light", "id": "l1"}, "on": True}]},
        )
    )
    assert status == 200
    assert body["results"][0]["error"] == "rate_limited"
    clock.advance(FAST_SECONDS + 1)
    _, home = get_home()
    assert home["stale"] is True
    assert calls(hue)["light"] == 1


def test_dynamodb_failure_does_not_break_home(linked: Services, hue: respx.MockRouter, monkeypatch: Any) -> None:
    def boom(**_: Any) -> Any:
        from botocore.exceptions import ClientError

        raise ClientError({"Error": {"Code": "InternalServerError", "Message": "x"}}, "Query")

    monkeypatch.setattr(linked.hue_cache._db, "query", boom)
    monkeypatch.setattr(linked.hue_cache._db, "put_item", boom)
    status, body = get_home()
    assert (status, body["stale"]) == (200, False)


def test_unlink_drops_the_cache_in_every_container(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    other = linked.hue_cache  # a warm container that keeps its copy in memory
    new_container(linked)
    status, _, _ = call(event("DELETE", "/api/hue/link", claims=USER))
    assert status == 200
    set_linked(linked, clock)  # linked again (maybe another bridge)
    linked.hue_cache = other
    clock.advance(FAST_SECONDS + 0.1)
    assert get_home()[0] == 200
    # The old rooms, devices and scenes are not served for another minute: everything is asked again.
    assert calls(hue) == dict.fromkeys(ALL, 2)


def test_a_revoked_link_drops_the_cache(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    get_home()
    clock.advance(FAST_SECONDS + 1)
    light = hue.get(CLIP + "light").respond(403)
    status, body = get_home()
    assert (status, body["error"]["code"]) == (409, "hue_not_linked")
    assert linked.hue_cache.mem.entries == {}
    light.respond(200, json={"data": []})


def test_hue_down_too_long_gives_the_real_error(linked: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    from home_api.routes.hue import STALE_MAX_SECONDS

    get_home()
    hue.get(CLIP + "light").respond(502)
    clock.advance(60)
    assert get_home()[0] == 200  # a minute behind: the snapshot, marked stale
    clock.advance(STALE_MAX_SECONDS)
    status, body = get_home()
    assert (status, body["error"]["code"]) == (502, "hue_unavailable")


def test_success_does_not_end_a_newer_back_off_from_another_container(
    linked: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    get_home()
    clock.advance(FAST_SECONDS + 1)
    light = hue.get(CLIP + "light").respond(429)
    get_home()  # back-off 1
    clock.advance(BACKOFF_FIRST + 1)
    light.respond(200, json={"data": []})
    cache = linked.hue_cache
    cache.sync()  # this container read back-off 1 ...
    other = HueCache(cache._db, TABLE, linked.clock)
    other.sync()
    other.rate_limited(None)  # ... then another container got a 429 and wrote back-off 2
    cache.recovered()
    item = cache._db.get_item(TableName=TABLE, Key={"pk": {"S": HOME_PK}, "sk": {"S": "HUE#BACKOFF"}})
    assert "Item" in item


def test_command_429_with_retry_after_is_not_retried_and_sets_the_back_off(
    linked: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    get_home()
    put = hue.put(path__startswith=CLIP + "light/").respond(429, headers={"Retry-After": "120"})
    status, body, _ = call(
        event(
            "POST",
            "/api/lights/commands",
            claims=USER,
            body={"commands": [{"target": {"type": "light", "id": "l1"}, "on": True}]},
        )
    )
    assert (status, body["results"][0]["error"]) == (200, "rate_limited")
    assert put.call_count == 1
    clock.advance(FAST_SECONDS + 1)
    _, home = get_home()
    assert home["retryInSeconds"] == 120 - (FAST_SECONDS + 1)


def test_a_used_up_daily_allowance_waits_until_hue_resets_it(
    linked: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    """Hue allows 50 000 calls a day; with none left it says when the allowance comes back."""
    get_home()
    clock.advance(FAST_SECONDS + 1)
    every = hue.get(CLIP.rstrip("/")).respond(
        429,
        headers={
            "X-RateLimit-Limit": "50000, 50000;w=86400",
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": "8632",
        },
    )
    status, body = get_home()
    assert (status, body["stale"], body["retryInSeconds"]) == (200, True, 8632)
    before = every.call_count
    clock.advance(BACKOFF_MAX + 1)  # far past the usual back-off: still quiet until the reset
    assert get_home()[1]["stale"] is True
    assert every.call_count == before


def test_a_day_of_polling_stays_far_below_the_daily_allowance(
    linked: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    """A window polling every 5 s for an hour: at most one Hue call per FAST_SECONDS."""
    get_home()
    for _ in range(720):
        clock.advance(5)
        get_home()
    per_day = hue_requests(hue) * 24
    assert per_day <= 86_400 / FAST_SECONDS + 24
    assert per_day < 20_000
