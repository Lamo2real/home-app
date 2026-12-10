from __future__ import annotations

from typing import Any

from home_api.services import Services
from tests.conftest import USER, FakeClock, call, event, set_client, set_linked


def test_health_needs_no_auth(svc: Services) -> None:
    status, body, headers = call(event("GET", "/api/health"))
    assert status == 200
    assert body == {"ok": True, "version": "test-1"}
    assert headers["Cache-Control"] == "no-store"


def test_unknown_route_uses_error_shape(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/nope", claims=USER))
    assert status == 404
    assert body == {"error": {"code": "not_found", "message": "No such route."}}


def test_authed_route_without_claims_is_401(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/me"))
    assert status == 401
    assert body["error"]["code"] == "unauthorized"


def test_me_not_linked_and_client_missing(svc: Services, aws: dict[str, Any]) -> None:
    claims = {"sub": USER["sub"], "username": aws["username"]}
    status, body, _ = call(event("GET", "/api/me", claims=claims))
    assert status == 200
    assert body == {
        "user": {"sub": USER["sub"], "email": "anna@example.com"},
        "hue": {"linked": False, "clientConfigured": False},
    }


def test_me_linked(svc: Services, clock: FakeClock) -> None:
    set_client(svc)
    set_linked(svc, clock)
    status, body, _ = call(event("GET", "/api/me", claims={**USER, "email": "bo@example.com"}))
    assert status == 200
    assert body["user"]["email"] == "bo@example.com"
    assert body["hue"] == {
        "linked": True,
        "clientConfigured": True,
        "bridgeId": "001788fffe0000aa",
        "linkedAt": "2026-12-01T10:00:00.000Z",
    }


def test_home_not_linked_is_409(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/home", claims=USER))
    assert status == 409
    assert body["error"]["code"] == "hue_not_linked"


def test_invalid_json_is_400(svc: Services) -> None:
    status, body, _ = call(event("PUT", "/api/layout", claims=USER, raw_body="{nope"))
    assert status == 400
    assert body["error"]["code"] == "invalid_json"


def test_unlink_forgets_tokens(svc: Services, clock: FakeClock) -> None:
    set_linked(svc, clock)
    status, body, _ = call(event("DELETE", "/api/hue/link", claims=USER))
    assert (status, body) == (200, {"ok": True})
    assert svc.tokens.load(fresh=True) is None
