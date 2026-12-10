from __future__ import annotations

import base64
import json
from urllib.parse import parse_qs

import httpx
import pytest
import respx

from home_api.hue.tokens import RACE_WAIT
from home_api.secrets import CACHE_SECONDS
from home_api.services import Services, build_services, set_services
from tests.conftest import (
    ACCESS,
    HUE,
    REFRESH,
    USER,
    FakeClock,
    call,
    event,
    mock_clip,
    set_client,
    set_linked,
)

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
    [
        {"error": "invalid_grant"},
        {"ErrorCode": "invalid_request", "Error": "Invalid Refresh Token"},
        {"fault": {"faultstring": "Invalid Refresh Token", "detail": {"errorcode": "invalid_grant"}}},
    ],
)
def test_rejected_refresh_token_unlinks(
    svc: Services, clock: FakeClock, hue: respx.MockRouter, reply: dict[str, object]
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


def test_refresh_lost_to_another_container_keeps_the_link(
    svc: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    """Two containers refresh with the same refresh token; Hue rejects the second. The winner's tokens stay."""
    set_client(svc)
    set_linked(svc, clock, expires_in=60)
    winner = {**(svc.tokens.load(fresh=True) or {}), "accessToken": "winner-access", "refreshToken": "winner-refresh"}
    winner["accessExpiresAt"] = "2026-12-17T12:00:00.000Z"

    def rejected(request: httpx.Request) -> httpx.Response:
        svc.secrets._client.put_secret_value(SecretId="home-app/hue-tokens", SecretString=json.dumps(winner))
        return httpx.Response(400, json={"error": "invalid_grant"})

    hue.post(TOKEN).mock(side_effect=rejected)
    put = ok_put(hue)
    status, body, _ = call(
        event(
            "POST",
            "/api/lights/commands",
            claims=USER,
            body={"commands": [{"target": {"type": "light", "id": "l1"}, "on": True}]},
        )
    )
    assert status == 200
    assert body["results"][0]["ok"] is True
    assert put.calls[0].request.headers["authorization"] == "Bearer winner-access"
    saved = svc.tokens.load(fresh=True)
    assert saved is not None
    assert saved["refreshToken"] == "winner-refresh"


def test_refresh_saved_by_another_container_during_the_wait_keeps_the_link(
    svc: Services, clock: FakeClock, hue: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The other container's Hue call finished first but its save lands a moment later."""
    set_client(svc)
    set_linked(svc, clock, expires_in=60)
    winner = {**(svc.tokens.load(fresh=True) or {}), "accessToken": "winner-access", "refreshToken": "winner-refresh"}
    winner["accessExpiresAt"] = "2026-12-17T12:00:00.000Z"
    hue.post(TOKEN).respond(400, json={"ErrorCode": "invalid_request", "Error": "Invalid Refresh Token"})
    mock_clip(hue)
    real_sleep = clock.sleep

    def sleep(seconds: float) -> None:
        if seconds == RACE_WAIT:
            svc.secrets._client.put_secret_value(SecretId="home-app/hue-tokens", SecretString=json.dumps(winner))
        real_sleep(seconds)

    monkeypatch.setattr(clock, "sleep", sleep)
    status, _body, _ = call(event("GET", "/api/home", claims=USER))
    assert status == 200
    assert RACE_WAIT in clock.sleeps
    saved = svc.tokens.load(fresh=True)
    assert saved is not None
    assert saved["refreshToken"] == "winner-refresh"


def test_other_400_on_refresh_keeps_tokens(svc: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    set_client(svc)
    set_linked(svc, clock, expires_in=60)
    hue.post(TOKEN).respond(400, json={"error": "invalid_request", "error_description": "missing parameter"})
    status, body, _ = call(event("GET", "/api/home", claims=USER))
    assert status == 502
    assert body["error"]["code"] == "hue_unavailable"
    assert svc.tokens.load(fresh=True) is not None


def _second_container(svc: Services, clock: FakeClock) -> Services:
    """Another warm Lambda container: same Secrets Manager, its own cache."""
    return build_services(svc.settings, clock=clock, http=httpx.Client(base_url=HUE))


def test_new_link_and_client_are_seen_by_other_containers_at_once(svc: Services, clock: FakeClock) -> None:
    other = _second_container(svc, clock)
    # The other container read both secrets before the owner set them up (and so cached nothing useful).
    assert other.tokens.client_config().configured is False
    assert other.tokens.load() is None
    set_client(svc)
    set_linked(svc, clock)
    clock.advance(1)  # far less than the cache lifetime
    assert other.tokens.client_config().configured is True
    tokens = other.tokens.load()
    assert tokens is not None
    assert tokens["accessToken"] == ACCESS


def test_unlink_reaches_other_containers(svc: Services, clock: FakeClock) -> None:
    set_client(svc)
    set_linked(svc, clock)
    other = _second_container(svc, clock)
    assert other.tokens.load() is not None  # cached in the other container
    status, _body, _ = call(event("DELETE", "/api/hue/link", claims=USER))
    assert status == 200
    # /api/me always reads the link fresh, in any container.
    set_services(other)
    status, body, _ = call(event("GET", "/api/me", claims=USER))
    assert body["hue"]["linked"] is False
    # Everything else sees it once the short cache expires.
    clock.advance(CACHE_SECONDS + 1)
    assert other.tokens.load() is None


def test_unlinked_reads_each_secret_once(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    """`{}` is never cached, so it is read fresh, but only once per call (no second, redundant read)."""
    reads: list[str] = []
    real = svc.secrets._client.get_secret_value

    def counted(**kwargs: str) -> object:
        reads.append(kwargs["SecretId"])
        return real(**kwargs)

    monkeypatch.setattr(svc.secrets._client, "get_secret_value", counted)
    for _ in range(2):
        assert svc.tokens.load() is None
        assert svc.tokens.client_config().configured is False
    assert reads == ["home-app/hue-tokens", "home-app/hue-client"] * 2
