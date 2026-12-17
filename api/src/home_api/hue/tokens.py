"""Hue tokens, one link per home, refreshed when under 1 hour remains. The default home's are in Secrets Manager
(`home-app/hue-tokens`), a person's in the table (`TableTokens`).

Stored JSON: {accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, appKey, bridgeId, linkedAt}.
`refreshExpiresAt` is null: the v2 refresh token has no documented expiry (S1). Each refresh returns a
new refresh token, so the new one is always saved.

Refreshes are serialised only inside one container. Two containers can refresh with the same refresh token at
once; Hue then rejects the second use. A rejected refresh therefore re-reads the secret (twice, `RACE_WAIT`
apart) and clears the link only when the stored refresh token is still the one Hue rejected.
"""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Protocol

import httpx

from home_api.clock import Clock, iso, parse_iso
from home_api.errors import ApiError, not_linked
from home_api.homes import Scope
from home_api.hue import oauth
from home_api.log import logger
from home_api.secrets import SecretsStore

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

REFRESH_MARGIN = 3600.0
RACE_WAIT = 1.0  # time for another container's refresh to reach Secrets Manager before we give up on it


@dataclass(frozen=True)
class Credentials:
    access_token: str
    app_key: str


class TokenStore(Protocol):
    """Where one home's tokens are kept: Secrets Manager for the default home, the table for a person's."""

    def get_json(self, secret_id: str, *, fresh: bool = False) -> dict[str, Any]: ...

    def put_json(self, secret_id: str, value: dict[str, Any]) -> None: ...


class TableTokens:
    """A person's tokens: `HOME#<home>` / `HUELINK`, encrypted at rest like the rest of the table. One secret
    per person would cost money each and need rights to create and delete secrets."""

    def __init__(self, client: DynamoDBClient, table: str, home: str | None) -> None:
        self._db = client
        self._table = table
        self._scope = Scope(home)

    def _key(self) -> dict[str, Any]:
        return {"pk": {"S": self._scope.pk}, "sk": {"S": "HUELINK"}}

    def get_json(self, secret_id: str, *, fresh: bool = False) -> dict[str, Any]:
        item = self._db.get_item(TableName=self._table, Key=self._key(), ConsistentRead=True).get("Item")
        value = json.loads(item["doc"]["S"]) if item else {}
        return value if isinstance(value, dict) else {}

    def put_json(self, secret_id: str, value: dict[str, Any]) -> None:
        if not value:
            self._db.delete_item(TableName=self._table, Key=self._key())
            return
        self._db.put_item(TableName=self._table, Item={**self._key(), "doc": {"S": json.dumps(value)}})


class TokenManager:
    def __init__(
        self,
        secrets: SecretsStore,
        client_secret_id: str,
        tokens_secret_id: str,
        http: httpx.Client,
        clock: Clock,
        store: TokenStore | None = None,
    ) -> None:
        self._secrets = secrets  # the Hue app's client id and secret: one for everybody
        self._store: TokenStore = store or secrets
        self._client_id = client_secret_id
        self._tokens_id = tokens_secret_id
        self._http = http
        self._clock = clock
        self._lock = threading.Lock()

    def client_config(self, *, fresh: bool = False) -> oauth.ClientConfig:
        value = self._secrets.get_json(self._client_id, fresh=fresh)
        cfg = oauth.ClientConfig.from_secret(value)
        # `{}` is never served from the cache, so only a cached, half-filled value needs a second read.
        if value and not cfg.configured and not fresh:
            cfg = oauth.ClientConfig.from_secret(self._secrets.get_json(self._client_id, fresh=True))
        return cfg

    def load(self, *, fresh: bool = False) -> dict[str, Any] | None:
        tokens = self._store.get_json(self._tokens_id, fresh=fresh)
        # `{}` is never served from the cache, so only a cached, half-filled value needs a second read.
        if tokens and not _complete(tokens) and not fresh:
            tokens = self._store.get_json(self._tokens_id, fresh=True)
        return tokens if _complete(tokens) else None

    def save_link(self, tokens: oauth.TokenSet, app_key: str) -> dict[str, Any]:
        """A new link. Its bridge id is not known until the bridge is asked with these tokens (`set_bridge_id`)."""
        now = self._clock.now()
        value: dict[str, Any] = {
            "accessToken": tokens.access_token,
            "refreshToken": tokens.refresh_token,
            "accessExpiresAt": iso(now + tokens.expires_in),
            "refreshExpiresAt": None,
            "appKey": app_key,
            "bridgeId": None,
            "linkedAt": iso(now),
        }
        self._store.put_json(self._tokens_id, value)
        return value

    def set_bridge_id(self, bridge_id: str) -> None:
        """Note the linked bridge's id (shown in Settings). Nothing to do once the link is gone again."""
        tokens = self.load()
        if tokens is not None:
            self._store.put_json(self._tokens_id, {**tokens, "bridgeId": bridge_id})

    def clear(self) -> None:
        self._store.put_json(self._tokens_id, {})

    def credentials(self, *, force_refresh: bool = False, timeout: httpx.Timeout | None = None) -> Credentials:
        """`timeout` caps the token refresh, if one is needed (the command batch passes what is left of it)."""
        tokens = self.load()
        if tokens is None:
            raise not_linked()
        if force_refresh or self._expires_soon(tokens):
            tokens = self._refresh(tokens, force=force_refresh, timeout=timeout)
        return Credentials(tokens["accessToken"], tokens["appKey"])

    def _expires_soon(self, tokens: dict[str, Any]) -> bool:
        try:
            return parse_iso(str(tokens["accessExpiresAt"])) - self._clock.now() < REFRESH_MARGIN
        except (KeyError, ValueError):
            return True

    def _refresh(self, stale: dict[str, Any], *, force: bool, timeout: httpx.Timeout | None) -> dict[str, Any]:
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
                new = oauth.refresh(self._http, cfg, str(current["refreshToken"]), timeout=timeout)
            except oauth.HueAuthError as exc:
                logger.warning("hue token refresh failed", extra={"reason": exc.reason, "status": exc.status})
                if exc.reason == "invalid_grant":
                    latest = self._rotated_elsewhere(str(current["refreshToken"]))
                    if latest is not None:
                        return latest
                    self.clear()
                    raise not_linked() from exc
                raise ApiError(502, "hue_unavailable", "Could not refresh the Hue authorisation.") from exc
            value = {
                **current,
                "accessToken": new.access_token,
                "refreshToken": new.refresh_token,
                "accessExpiresAt": iso(self._clock.now() + new.expires_in),
            }
            self._store.put_json(self._tokens_id, value)
            logger.info("hue token refreshed", extra={"accessExpiresAt": value["accessExpiresAt"]})
            return value

    def _rotated_elsewhere(self, rejected: str) -> dict[str, Any] | None:
        """After Hue rejected `rejected`: the tokens another container saved meanwhile, or None if there are none.

        Raises `not_linked` without touching the secret when it was already cleared (unlinked elsewhere).
        """
        for attempt in range(2):
            latest = self.load(fresh=True)
            if latest is None:
                raise not_linked()
            if latest["refreshToken"] != rejected:
                logger.info("hue token was refreshed by another container")
                return latest
            if attempt == 0:
                self._clock.sleep(RACE_WAIT)
        return None


def _complete(tokens: dict[str, Any]) -> bool:
    return bool(tokens.get("accessToken") and tokens.get("refreshToken") and tokens.get("appKey"))
