"""GET and PUT /api/prefs (CONTRACT.md v1.29, docs/HUE.md "Lumen's own settings"). Neither calls Hue."""

from __future__ import annotations

from typing import Any

import pytest

from home_api.services import Services

from .conftest import USER, call, event


def put(prefs: dict[str, Any]) -> tuple[int, Any]:
    status, body, _ = call(event("PUT", "/api/prefs", body=prefs, claims=USER))
    return status, body


def get() -> Any:
    status, body, _ = call(event("GET", "/api/prefs", claims=USER))
    assert status == 200
    return body


SHORTCUT = {"id": "s1", "name": "Reading", "pinned": True, "action": {"type": "set", "groupId": "r1", "on": True}}


def test_nothing_saved_is_version_0_with_empty_lists(svc: Services) -> None:
    prefs = get()
    assert prefs["version"] == 0
    assert prefs["shortcuts"] == [] and prefs["zones"] == [] and prefs["readyScenes"] == {}


def test_saving_counts_the_version_and_a_stale_save_is_refused(svc: Services) -> None:
    zone = {"id": "z_0123456789abcdef", "name": "Corner", "archetype": "other", "lightIds": ["l1", "l2"]}
    status, saved = put({"version": 0, "shortcuts": [SHORTCUT], "zones": [zone]})
    assert status == 200 and saved["version"] == 1
    assert get() == saved
    assert svc.prefs.zones() == {"z_0123456789abcdef": ["l1", "l2"]}
    status, body = put({"version": 0})
    assert status == 409 and body["error"]["code"] == "version_conflict"


@pytest.mark.parametrize(
    ("change", "code"),
    [
        ({"shortcuts": [{**SHORTCUT, "id": f"s{i}"} for i in range(51)]}, "prefs_too_large"),
        ({"hiddenGroups": ["r"] * 501}, "prefs_too_large"),
        ({"shortcuts": [SHORTCUT, SHORTCUT]}, "invalid_request"),
        ({"shortcuts": [{**SHORTCUT, "name": "x" * 41}]}, "invalid_request"),
        (
            {"shortcuts": [{**SHORTCUT, "action": {"type": "set", "groupId": "r1", "on": True, "kelvin": 1999}}]},
            "invalid_request",
        ),
        ({"zones": [{"id": "kitchen", "name": "K", "archetype": "other", "lightIds": []}]}, "invalid_request"),
        ({"sectionOrder": ["garden"]}, "invalid_request"),
    ],
)
def test_what_is_refused(svc: Services, change: dict[str, Any], code: str) -> None:
    status, body = put({"version": 0, **change})
    assert status == 400 and body["error"]["code"] == code
    assert get()["version"] == 0
