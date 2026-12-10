from __future__ import annotations

import base64
from urllib.parse import parse_qs

import httpx
import pytest
import respx

from home_api.services import Services
from tests.conftest import ACCESS, REFRESH, USER, FakeClock, call, event, set_client, set_linked

TOKEN = "/v2/oauth2/token"
LIGHT = "/route/clip/v2/resource/light/l1"


def ok_put(hue: respx.MockRouter) -> respx.Route:
    return hue.put(LIGHT).respond(200, json={"errors": [], "data": []})


def new_tokens(expires: object = 604799) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "access_token": "new-access",
            "refresh_token": "new-refresh",
            "expires_in": expires,
            "token_type": "bearer",
        },
    )


def test_no_refresh_with_more_than_an_hour_left(svc: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    set_client(svc)
    set_linked(svc, clock, expires_in=3601)
    token = hue.post(TOKEN).mock(return_value=new_tokens())
    put = ok_put(hue)
    call(
        event(
            "POST",
            "/api/lights/commands",
            claims=USER,
            body={"commands": [{"target": {"type": "light", "id": "l1"}, "on": True}]},
        )
    )
    assert token.call_count == 0
    assert put.calls[0].request.headers["authorization"] == f"Bearer {ACCESS}"


def test_refresh_when_under_an_hour_left(svc: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    set_client(svc)
    set_linked(svc, clock, expires_in=3599)
    token = hue.post(TOKEN).mock(return_value=new_tokens("604799"))  # string form seen in one doc example
    put = ok_put(hue)
    call(
        event(
            "POST",
            "/api/lights/commands",
            claims=USER,
            body={"commands": [{"target": {"type": "light", "id": "l1"}, "on": True}]},
        )
    )
    req = token.calls[0].request
    basic = base64.b64encode(b"synthetic-client-id:synthetic-client-secret").decode()
    assert req.headers["authorization"] == f"Basic {basic}"
    assert parse_qs(req.content.decode()) == {"grant_type": ["refresh_token"], "refresh_token": [REFRESH]}
    assert put.calls[0].request.headers["authorization"] == "Bearer new-access"
    saved = svc.tokens.load(fresh=True)
    assert saved is not None
    assert saved["refreshToken"] == "new-refresh"  # refresh tokens rotate
    assert saved["accessExpiresAt"] == "2026-12-17T11:59:59.000Z"
    assert saved["appKey"] == "synthetic-app-key-CCCC"


def test_clip_401_forces_one_refresh_and_retry(svc: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    set_client(svc)
    set_linked(svc, clock)
    token = hue.post(TOKEN).mock(return_value=new_tokens())
    put = hue.put(LIGHT).mock(side_effect=[httpx.Response(401), httpx.Response(200, json={"errors": [], "data": []})])
    _, body, _ = call(
        event(
            "POST",
            "/api/lights/commands",
            claims=USER,
            body={"commands": [{"target": {"type": "light", "id": "l1"}, "on": True}]},
        )
    )
    assert body["results"][0]["ok"] is True
    assert token.call_count == 1
    assert put.call_count == 2


@pytest.mark.parametrize(
    "reply",
    [{"error": "invalid_grant"}, {"ErrorCode": "invalid_request", "Error": "Invalid Refresh Token"}],
)
def test_rejected_refresh_token_unlinks(
    svc: Services, clock: FakeClock, hue: respx.MockRouter, reply: dict[str, str]
) -> None:
    set_client(svc)
    set_linked(svc, clock, expires_in=60)
    hue.post(TOKEN).respond(400, json=reply)
    status, body, _ = call(event("GET", "/api/home", claims=USER))
    assert status == 409
    assert body["error"]["code"] == "hue_not_linked"
    assert svc.tokens.load(fresh=True) is None


@pytest.mark.parametrize("status", [401, 500])
def test_refresh_client_or_server_error_keeps_tokens(
    svc: Services, clock: FakeClock, hue: respx.MockRouter, status: int
) -> None:
    set_client(svc)
    set_linked(svc, clock, expires_in=60)
    hue.post(TOKEN).respond(status, json={"ErrorCode": "invalid_client"})
    status, _body, _ = call(event("GET", "/api/home", claims=USER))
    assert status == 502
    assert svc.tokens.load(fresh=True) is not None
