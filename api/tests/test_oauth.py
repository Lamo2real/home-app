from __future__ import annotations

import json
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
import respx

from home_api.services import Services
from tests.conftest import USER, FakeClock, call, event, set_client

TOKEN = "/v2/oauth2/token"
SECRET_CODE = "synthetic-oauth-code-DDDD"


def authorize(svc: Services) -> str:
    status, body, _ = call(event("GET", "/api/hue/authorize", claims=USER))
    assert status == 200
    url = urlparse(body["url"])
    assert f"{url.scheme}://{url.netloc}{url.path}" == "https://api.meethue.com/v2/oauth2/authorize"
    q = parse_qs(url.query)
    assert q["client_id"] == ["synthetic-client-id"]
    assert q["response_type"] == ["code"]
    return q["state"][0]


def mock_link_flow(hue: respx.MockRouter, *, key_replies: list[httpx.Response] | None = None) -> dict[str, respx.Route]:
    return {
        "token": hue.post(TOKEN).respond(
            200, json={"access_token": "acc-1", "refresh_token": "ref-1", "expires_in": 604799, "token_type": "bearer"}
        ),
        "button": hue.put("/route/api/0/config").respond(200, json=[{"success": {"/config/linkbutton": True}}]),
        "key": hue.post("/route/api").mock(
            side_effect=key_replies or [httpx.Response(200, json=[{"success": {"username": "key-1"}}])]
        ),
        "bridge": hue.get("/route/clip/v2/resource/bridge").respond(
            200, json={"errors": [], "data": [{"id": "b", "type": "bridge", "bridge_id": "001788fffe0000aa"}]}
        ),
    }


def callback(code: str, state: str) -> tuple[int, Any, dict[str, str]]:
    return call(event("GET", "/api/hue/callback", query={"code": code, "state": state}))


def test_authorize_needs_client_config(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/hue/authorize", claims=USER))
    assert status == 409
    assert body["error"]["code"] == "hue_client_not_configured"


def test_full_link_flow(svc: Services, hue: respx.MockRouter, capsys: pytest.CaptureFixture[str]) -> None:
    set_client(svc)
    routes = mock_link_flow(hue)
    state = authorize(svc)
    status, _, headers = callback(SECRET_CODE, state)
    assert status == 302
    assert headers["Location"] == "/settings?hue=linked"

    assert parse_qs(routes["token"].calls[0].request.content.decode()) == {
        "grant_type": ["authorization_code"],
        "code": [SECRET_CODE],
    }
    button = routes["button"].calls[0].request
    assert json.loads(button.content) == {"linkbutton": True}
    assert button.headers["authorization"] == "Bearer acc-1"
    assert json.loads(routes["key"].calls[0].request.content) == {"devicetype": "home-app#aws"}
    assert routes["bridge"].calls[0].request.headers["hue-application-key"] == "key-1"

    saved = svc.tokens.load(fresh=True)
    assert saved is not None
    assert saved["accessToken"] == "acc-1"
    assert saved["refreshToken"] == "ref-1"
    assert saved["appKey"] == "key-1"
    assert saved["bridgeId"] == "001788fffe0000aa"
    assert saved["refreshExpiresAt"] is None
    assert saved["linkedAt"] == "2026-12-10T12:00:00.000Z"

    out = capsys.readouterr()
    logs = out.out + out.err
    for secret in (SECRET_CODE, "acc-1", "ref-1", "key-1", "synthetic-client-secret"):
        assert secret not in logs


def test_state_is_single_use(svc: Services, hue: respx.MockRouter) -> None:
    set_client(svc)
    mock_link_flow(hue)
    state = authorize(svc)
    assert callback(SECRET_CODE, state)[2]["Location"] == "/settings?hue=linked"
    assert callback(SECRET_CODE, state)[2]["Location"] == "/settings?hue=error&reason=invalid_state"


def test_unknown_state(svc: Services, hue: respx.MockRouter) -> None:
    set_client(svc)
    routes = mock_link_flow(hue)
    assert callback(SECRET_CODE, "forged")[2]["Location"] == "/settings?hue=error&reason=invalid_state"
    assert routes["token"].call_count == 0


def test_expired_state(svc: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    set_client(svc)
    mock_link_flow(hue)
    state = authorize(svc)
    clock.advance(601)
    assert callback(SECRET_CODE, state)[2]["Location"] == "/settings?hue=error&reason=invalid_state"


def test_missing_params_and_denied(svc: Services) -> None:
    _, _, h = call(event("GET", "/api/hue/callback", query={"state": "x"}))
    assert h["Location"] == "/settings?hue=error&reason=missing_params"
    _, _, h = call(event("GET", "/api/hue/callback", query={"error": "access_denied", "state": "x"}))
    assert h["Location"] == "/settings?hue=error&reason=access_denied"


def test_token_exchange_failure(svc: Services, hue: respx.MockRouter) -> None:
    set_client(svc)
    routes = mock_link_flow(hue)
    routes["token"].respond(401, json={"error": "invalid_client"})
    state = authorize(svc)
    assert callback(SECRET_CODE, state)[2]["Location"] == "/settings?hue=error&reason=token_exchange_failed"
    assert svc.tokens.load(fresh=True) is None


def test_link_button_error(svc: Services, hue: respx.MockRouter) -> None:
    set_client(svc)
    routes = mock_link_flow(hue)
    routes["button"].respond(200, json=[{"error": {"type": 1, "address": "/config", "description": "unauthorized"}}])
    state = authorize(svc)
    assert callback(SECRET_CODE, state)[2]["Location"] == "/settings?hue=error&reason=link_button_failed"
    assert routes["key"].call_count == 0


def test_app_key_retries_link_button_not_pressed(svc: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    set_client(svc)
    not_pressed = httpx.Response(
        200, json=[{"error": {"type": 101, "address": "", "description": "link button not pressed"}}]
    )
    routes = mock_link_flow(
        hue, key_replies=[not_pressed, httpx.Response(200, json=[{"success": {"username": "key-2"}}])]
    )
    state = authorize(svc)
    assert callback(SECRET_CODE, state)[2]["Location"] == "/settings?hue=linked"
    assert routes["key"].call_count == 2
    assert clock.sleeps == [1.0]


def test_app_key_gives_up(svc: Services, hue: respx.MockRouter) -> None:
    set_client(svc)
    not_pressed = httpx.Response(
        200, json=[{"error": {"type": 101, "address": "", "description": "link button not pressed"}}]
    )
    routes = mock_link_flow(hue, key_replies=[not_pressed] * 3)
    state = authorize(svc)
    assert callback(SECRET_CODE, state)[2]["Location"] == "/settings?hue=error&reason=app_key_failed"
    assert routes["key"].call_count == 3
