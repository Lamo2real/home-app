"""Hue tokens in Secrets Manager (`home-app/hue-tokens`), refreshed when under 1 hour remains.

Stored JSON: {accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, appKey, bridgeId, linkedAt}.
`refreshExpiresAt` is null: the v2 refresh token has no documented expiry (S1). Each refresh returns a
new refresh token, so the new one is always saved.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass
from typing import Any

import httpx

from home_api.clock import Clock, iso, parse_iso
from home_api.errors import ApiError, not_linked
from home_api.hue import oauth
from home_api.log import logger
from home_api.secrets import SecretsStore

REFRESH_MARGIN = 3600.0


@dataclass(frozen=True)
class Credentials:
    access_token: str
    app_key: str


class TokenManager:
    def __init__(
        self,
        secrets: SecretsStore,
        client_secret_id: str,
        tokens_secret_id: str,
        http: httpx.Client,
        clock: Clock,
    ) -> None:
        self._secrets = secrets
        self._client_id = client_secret_id
        self._tokens_id = tokens_secret_id
        self._http = http
        self._clock = clock
        self._lock = threading.Lock()

    def client_config(self) -> oauth.ClientConfig:
        return oauth.ClientConfig.from_secret(self._secrets.get_json(self._client_id))

    def load(self, *, fresh: bool = False) -> dict[str, Any] | None:
        tokens = self._secrets.get_json(self._tokens_id, fresh=fresh)
        if tokens.get("accessToken") and tokens.get("refreshToken") and tokens.get("appKey"):
            return tokens
        return None

    def save_link(self, tokens: oauth.TokenSet, app_key: str, bridge_id: str | None) -> dict[str, Any]:
        now = self._clock.now()
        value: dict[str, Any] = {
            "accessToken": tokens.access_token,
            "refreshToken": tokens.refresh_token,
            "accessExpiresAt": iso(now + tokens.expires_in),
            "refreshExpiresAt": None,
            "appKey": app_key,
            "bridgeId": bridge_id,
            "linkedAt": iso(now),
        }
        self._secrets.put_json(self._tokens_id, value)
        return value

    def clear(self) -> None:
        self._secrets.put_json(self._tokens_id, {})

    def credentials(self, *, force_refresh: bool = False) -> Credentials:
        tokens = self.load()
        if tokens is None:
            raise not_linked()
        if force_refresh or self._expires_soon(tokens):
            tokens = self._refresh(tokens, force=force_refresh)
        return Credentials(tokens["accessToken"], tokens["appKey"])

    def _expires_soon(self, tokens: dict[str, Any]) -> bool:
        try:
            return parse_iso(str(tokens["accessExpiresAt"])) - self._clock.now() < REFRESH_MARGIN
        except (KeyError, ValueError):
            return True

    def _refresh(self, stale: dict[str, Any], *, force: bool) -> dict[str, Any]:
        with self._lock:
            # Another container may have refreshed already; refresh tokens rotate, so re-read first.
            current = self.load(fresh=True)
            if current is None:
                raise not_linked()
            if current["accessToken"] != stale["accessToken"] and not self._expires_soon(current):
                return current
            if not force and not self._expires_soon(current):
                return current
            cfg = self.client_config()
            if not cfg.configured:
                raise ApiError(409, "hue_client_not_configured", "The Hue client id and secret are not set.")
            try:
                new = oauth.refresh(self._http, cfg, str(current["refreshToken"]))
            except oauth.HueAuthError as exc:
                logger.warning("hue token refresh failed", extra={"reason": exc.reason, "status": exc.status})
                if exc.reason == "invalid_grant":
                    self.clear()
                    raise not_linked() from exc
                raise ApiError(502, "hue_unavailable", "Could not refresh the Hue authorisation.") from exc
            value = {
                **current,
                "accessToken": new.access_token,
                "refreshToken": new.refresh_token,
                "accessExpiresAt": iso(self._clock.now() + new.expires_in),
            }
            self._secrets.put_json(self._tokens_id, value)
            logger.info("hue token refreshed", extra={"accessExpiresAt": value["accessExpiresAt"]})
            return value
