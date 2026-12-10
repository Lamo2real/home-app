"""Secrets Manager access with a small in-memory cache for the warm Lambda container.

`home-app/hue-client` is set by the owner (`scripts/set-hue-client.sh`); `home-app/hue-tokens` is
written only by this Lambda. A secret with no value yet (Terraform creates both without one) reads as `{}`.

Several warm containers can run at once and each has its own cache, so a write in one is not seen by the
others until their copy expires. Empty values are never served from the cache (a new link or new client
credentials show up at once everywhere), and the cache is short so an unlink reaches every container quickly.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.clock import Clock

if TYPE_CHECKING:
    from mypy_boto3_secretsmanager import SecretsManagerClient

CACHE_SECONDS = 30.0


class SecretsStore:
    def __init__(self, client: SecretsManagerClient, clock: Clock) -> None:
        self._client = client
        self._clock = clock
        self._cache: dict[str, tuple[float, dict[str, Any]]] = {}

    def get_json(self, secret_id: str, *, fresh: bool = False) -> dict[str, Any]:
        cached = self._cache.get(secret_id)
        # `cached[1]` is falsy for `{}`: a missing value is always read again, never cached.
        if not fresh and cached and cached[1] and self._clock.monotonic() - cached[0] < CACHE_SECONDS:
            return cached[1]
        try:
            raw = self._client.get_secret_value(SecretId=secret_id).get("SecretString") or "{}"
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ResourceNotFoundException":
                raw = "{}"  # secret exists without a value yet (or not at all): treat as empty
            else:
                raise
        try:
            value = json.loads(raw)
        except json.JSONDecodeError:
            value = {}
        if not isinstance(value, dict):
            value = {}
        self._cache[secret_id] = (self._clock.monotonic(), value)
        return value

    def put_json(self, secret_id: str, value: dict[str, Any]) -> None:
        self._client.put_secret_value(SecretId=secret_id, SecretString=json.dumps(value))
        self._cache[secret_id] = (self._clock.monotonic(), dict(value))

    def invalidate(self, secret_id: str) -> None:
        self._cache.pop(secret_id, None)
