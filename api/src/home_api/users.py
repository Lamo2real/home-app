"""Email for `GET /api/me`. Cognito *access* tokens carry `sub` and `username` but no `email` claim, so
when the claim is missing the address is read once per warm container with AdminGetUser."""

from __future__ import annotations

from typing import TYPE_CHECKING

from botocore.exceptions import BotoCoreError, ClientError

from home_api.log import logger

if TYPE_CHECKING:
    from mypy_boto3_cognito_idp import CognitoIdentityProviderClient


class UserDirectory:
    def __init__(self, client: CognitoIdentityProviderClient | None, user_pool_id: str) -> None:
        self._client = client
        self._pool = user_pool_id
        self._cache: dict[str, str | None] = {}

    def email(self, username: str) -> str | None:
        if not self._client or not self._pool or not username:
            return None
        if username in self._cache:
            return self._cache[username]
        email: str | None = None
        try:
            user = self._client.admin_get_user(UserPoolId=self._pool, Username=username)
            email = next((a["Value"] for a in user.get("UserAttributes", []) if a["Name"] == "email"), None)
        except (ClientError, BotoCoreError) as exc:
            logger.warning("email lookup failed", extra={"errorType": type(exc).__name__})
        self._cache[username] = email
        return email
