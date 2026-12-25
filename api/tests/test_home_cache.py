"""The shared snapshot between containers (docs/HUE.md "Being gentle", CONTRACT.md v1.6): two `HueCache` objects on one
fake table are two servers. Only the cache and moto's table: nothing here has a Hue client, real or pretend."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest

from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME
from home_api.hue.cache import FAST_SECONDS, HueCache
from home_api.hue.normalise import RESOURCE_TYPES
from home_api.services import Services
from tests.conftest import TABLE, USER, FakeClock, call, event


@pytest.fixture
def pair(aws: dict[str, Any], clock: FakeClock) -> tuple[HueCache, HueCache]:
    """Two servers that both hold the same young snapshot."""
    a, b = (HueCache(aws["ddb"], TABLE, clock, DEFAULT_HOME) for _ in range(2))
    for rtype in RESOURCE_TYPES:
        a.save(rtype, [{"id": rtype}], clock.now())
    b.freshen(RESOURCE_TYPES)
    assert b.due(RESOURCE_TYPES) == []
    return a, b


def test_a_lamp_changed_through_one_server_is_due_on_the_other(
    pair: tuple[HueCache, HueCache], clock: FakeClock
) -> None:
    a, b = pair
    clock.advance(0.5)
    a.mark_lights_dirty()
    clock.advance(1.5)  # the app's next poll, long before the copy is too old by itself
    b.freshen(RESOURCE_TYPES)
    assert sorted(b.due(RESOURCE_TYPES)) == ["grouped_light", "light"]


def test_the_copy_the_first_server_fetched_after_the_change_is_used(
    pair: tuple[HueCache, HueCache], clock: FakeClock
) -> None:
    a, b = pair
    clock.advance(0.5)
    a.mark_lights_dirty()
    clock.advance(1)
    for rtype in ("light", "grouped_light"):
        a.save(rtype, [{"id": "new"}], clock.now())
    clock.advance(0.5)
    b.freshen(RESOURCE_TYPES)
    assert b.due(RESOURCE_TYPES) == []  # Hue is not asked twice
    assert b.mem.entries["light"].data == [{"id": "new"}]


def test_a_quiet_home_costs_one_small_read_a_second_and_no_whole_snapshot(
    pair: tuple[HueCache, HueCache], clock: FakeClock, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, b = pair
    looks, syncs = [], []
    look, sync = b._look_for_dirty, b.sync
    monkeypatch.setattr(b, "_look_for_dirty", lambda: (looks.append(1), look()))
    monkeypatch.setattr(b, "sync", lambda: (syncs.append(1), sync()))
    for _ in range(4):
        b.freshen(RESOURCE_TYPES)  # four open windows in the same moment as the first read
    assert (len(looks), len(syncs)) == (0, 0)
    clock.advance(2)
    for _ in range(4):
        b.freshen(RESOURCE_TYPES)
    assert (len(looks), len(syncs)) == (1, 0)
    clock.advance(FAST_SECONDS)
    b.freshen(RESOURCE_TYPES)
    assert (len(looks), len(syncs)) == (1, 1)


def test_a_table_that_does_not_answer_leaves_the_copy_in_use(
    pair: tuple[HueCache, HueCache], clock: FakeClock, aws: dict[str, Any]
) -> None:
    _, b = pair
    aws["ddb"].delete_table(TableName=TABLE)
    clock.advance(2)
    b.freshen(RESOURCE_TYPES)
    assert b.due(RESOURCE_TYPES) == []
    assert b.mem.entries["light"].data == [{"id": "light"}]


def test_nothing_is_read_while_hue_is_busy(pair: tuple[HueCache, HueCache], clock: FakeClock) -> None:
    a, b = pair
    b.rate_limited(None)
    clock.advance(0.5)
    a.mark_lights_dirty()
    clock.advance(2)
    b.freshen(RESOURCE_TYPES)
    assert b.mem.dirty_at == 0.0


def test_the_home_route_looks_at_what_the_other_server_did_before_it_asks_what_is_due(
    svc: Services, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The route stops at the question of what is due: nothing is ever fetched."""
    asked: list[str] = []

    def due(_: list[str]) -> list[str]:
        asked.append("due")
        raise ApiError(418, "far_enough", "The test ends here.")

    monkeypatch.setattr(svc, "tokens", SimpleNamespace(credentials=lambda: None))
    monkeypatch.setattr(svc, "hue_cache", SimpleNamespace(freshen=lambda _: asked.append("freshen"), due=due))
    assert call(event("GET", "/api/home", claims=USER))[0] == 418
    assert asked == ["freshen", "due"]
