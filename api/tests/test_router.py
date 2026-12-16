"""The Lambda router (CONTRACT.md section 7): the error shape, sign-in, bad JSON, and the network guard."""

from __future__ import annotations

import httpx
import pytest

from home_api.services import Services
from tests.conftest import USER, call, event
from tests.helpers import owner_routes, with_ids


def test_health_needs_no_auth(svc: Services) -> None:
    status, body, headers = call(event("GET", "/api/health"))
    assert status == 200
    assert body == {"ok": True, "version": "test-1"}
    assert headers["Cache-Control"] == "no-store"


def test_unknown_route_uses_error_shape(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/nope", claims=USER))
    assert status == 404
    assert body == {"error": {"code": "not_found", "message": "No such route."}}


@pytest.mark.parametrize(("method", "path"), owner_routes())
def test_every_owner_route_needs_sign_in(svc: Services, method: str, path: str) -> None:
    status, body, _ = call(event(method, with_ids(path), body={}))
    assert (status, body["error"]["code"]) == (401, "unauthorized")


def test_invalid_json_is_400(svc: Services) -> None:
    status, body, _ = call(event("PUT", "/api/layout", claims=USER, raw_body="{nope"))
    assert status == 400
    assert body["error"]["code"] == "invalid_json"


def test_tests_cannot_reach_the_real_hue() -> None:
    """The guard in conftest: a real call to Hue fails before it leaves this machine."""
    with pytest.raises(RuntimeError, match="may not use the network"), httpx.Client() as client:
        client.get("https://203.0.113.7/route/clip/v2/resource")  # an address: no DNS lookup either
