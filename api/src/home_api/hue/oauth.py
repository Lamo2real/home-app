"""Hue Remote API OAuth2 and remote pairing. Wire shapes and their sources: docs/HUE.md (S1-S6).

Nothing in this module logs a token, the authorization code or the application key.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

import httpx

from home_api.clock import Clock

AUTHORIZE_PATH = "/v2/oauth2/authorize"  # S1
TOKEN_PATH = "/v2/oauth2/token"  # noqa: S105 - a URL path, not a secret (S1)
LINK_BUTTON_PATH = "/route/api/0/config"  # S2, S3
CREATE_USER_PATH = "/route/api"  # S2, S3


class HueAuthError(Exception):
    """`reason` is a short code safe to put in the redirect URL and the logs."""

    def __init__(self, reason: str, status: int | None = None) -> None:
        super().__init__(reason)
        self.reason = reason
        self.status = status


@dataclass(frozen=True)
class ClientConfig:
    client_id: str
    client_secret: str
    app_id: str

    @property
    def configured(self) -> bool:
        return bool(self.client_id and self.client_secret)

    @staticmethod
    def from_secret(value: dict[str, Any]) -> ClientConfig:
        return ClientConfig(
            client_id=str(value.get("clientId") or ""),
            client_secret=str(value.get("clientSecret") or ""),
            app_id=str(value.get("appId") or ""),
        )


@dataclass(frozen=True)
class TokenSet:
    access_token: str
    refresh_token: str
    expires_in: int


def authorize_url(base: str, client_id: str, state: str) -> str:
    # deviceid/devicename/appid are optional in v2 (S1); appid "might be removed in the future".
    query = urlencode({"client_id": client_id, "response_type": "code", "state": state})
    return f"{base}{AUTHORIZE_PATH}?{query}"


def _token_request(
    http: httpx.Client,
    cfg: ClientConfig,
    form: dict[str, str],
    fail: str,
    timeout: httpx.Timeout | None = None,
) -> TokenSet:
    try:
        resp = http.post(
            TOKEN_PATH,
            data=form,
            auth=(cfg.client_id, cfg.client_secret),
            timeout=timeout if timeout is not None else httpx.USE_CLIENT_DEFAULT,
        )
    except httpx.HTTPError as exc:
        raise HueAuthError(fail) from exc
    if resp.status_code != 200:
        # A rejected refresh token is a 400: `{"error": "invalid_grant"}` (OAuth2) or
        # `{"ErrorCode": "invalid_request", "Error": "Invalid Refresh Token"}` (S7). 401 means a bad client.
        # Any other 400 is not proof the token is dead, so it must not unlink.
        if resp.status_code == 400 and form.get("grant_type") == "refresh_token" and _rejects_grant(resp):
            raise HueAuthError("invalid_grant", resp.status_code)
        raise HueAuthError(fail, resp.status_code)
    body = _safe_json(resp)
    if not isinstance(body, dict) or not body.get("access_token") or not body.get("refresh_token"):
        raise HueAuthError(fail, resp.status_code)
    try:
        expires_in = int(body.get("expires_in", 604799))  # one doc example sends it as a string (S1)
    except (TypeError, ValueError):
        expires_in = 604799
    return TokenSet(str(body["access_token"]), str(body["refresh_token"]), expires_in)


def exchange_code(http: httpx.Client, cfg: ClientConfig, code: str) -> TokenSet:
    return _token_request(http, cfg, {"grant_type": "authorization_code", "code": code}, "token_exchange_failed")


def refresh(
    http: httpx.Client, cfg: ClientConfig, refresh_token: str, timeout: httpx.Timeout | None = None
) -> TokenSet:
    return _token_request(
        http, cfg, {"grant_type": "refresh_token", "refresh_token": refresh_token}, "token_refresh_failed", timeout
    )


def _rejects_grant(resp: httpx.Response) -> bool:
    """True when a 400 body says the grant (refresh token) itself was rejected."""
    text = " ".join(_strings(_safe_json(resp))).lower()
    return "invalid_grant" in text or "refresh token" in text


def _strings(value: Any) -> list[str]:
    """Every string value in a JSON body, nested ones included (gateway errors wrap theirs in `fault`)."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    if isinstance(value, list):
        return [s for v in value for s in _strings(v)]
    return []


def _v1_error(body: Any) -> dict[str, Any] | None:
    """The v1 /route/api endpoints answer 200 with `[{"error": {...}}]` on failure."""
    if isinstance(body, list):
        for entry in body:
            if isinstance(entry, dict) and isinstance(entry.get("error"), dict):
                error: dict[str, Any] = entry["error"]
                return error
    return None


def press_link_button(http: httpx.Client, access_token: str) -> None:
    try:
        resp = http.put(
            LINK_BUTTON_PATH, json={"linkbutton": True}, headers={"Authorization": f"Bearer {access_token}"}
        )
    except httpx.HTTPError as exc:
        raise HueAuthError("link_button_failed") from exc
    if resp.status_code != 200 or _v1_error(_safe_json(resp)) is not None:
        raise HueAuthError("link_button_failed", resp.status_code)


def create_app_key(http: httpx.Client, access_token: str, devicetype: str, clock: Clock) -> str:
    """POST /route/api after the virtual link-button press. Error 101 (link button not pressed) is retried
    twice, 1 s apart; the brief window after the press is assumed, not documented (docs/HUE.md)."""
    for attempt in range(3):
        try:
            resp = http.post(
                CREATE_USER_PATH,
                json={"devicetype": devicetype},
                headers={"Authorization": f"Bearer {access_token}"},
            )
        except httpx.HTTPError as exc:
            raise HueAuthError("app_key_failed") from exc
        body = _safe_json(resp)
        err = _v1_error(body)
        if resp.status_code == 200 and err is None and isinstance(body, list):
            for entry in body:
                username = entry.get("success", {}).get("username") if isinstance(entry, dict) else None
                if username:
                    return str(username)
        if err is not None and err.get("type") == 101 and attempt < 2:
            clock.sleep(1.0)
            continue
        break
    raise HueAuthError("app_key_failed", resp.status_code)


def _safe_json(resp: httpx.Response) -> Any:
    try:
        return resp.json()
    except ValueError:
        return None
