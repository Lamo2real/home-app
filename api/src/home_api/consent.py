"""Who agreed to the emails, and may therefore use Lumen (docs/SIGNUP.md, CONTRACT.md v1.17).

Lumen is free; the price is emails from the owner. `CONSENTS` / `SUB#<sub>` holds one record per account, kept outside
the home so it can be listed in one query: `subscribed`, `at`, `version` (which wording they saw), `how`, and the last
20 changes in `events`. It is deleted with the account. Nothing here sends an email.

The unsubscribe token for a future email link is `v1.<sub>.<hmac>` with a random key kept in the table.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from typing import TYPE_CHECKING, Any, Final

from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.exceptions import ClientError

from home_api.clock import Clock, iso
from home_api.errors import ApiError
from home_api.homes import HOUSEHOLD_GROUP, OWNER_GROUP, groups_of
from home_api.models import Consent
from home_api.store import failed_condition

if TYPE_CHECKING:
    from collections.abc import Mapping

    from mypy_boto3_dynamodb import DynamoDBClient

# The wording people tick. web/src/ui/SignIn.tsx shows the same words; test_consent.py keeps them equal. A new
# wording is a new version: everyone who ticked an older one is asked to tick again.
CONSENT_VERSION: Final = "1"
WORDINGS: Final = {
    "1": "Lumen is free. In return, you get emails from Lumen (news and offers). "
    "You can stop them any time, but then Lumen stops working for you.",
}
HOWS: Final = ("signup", "retick", "stop", "link", "owner")
MAX_EVENTS = 20
PK = "CONSENTS"

_write, _read = TypeSerializer(), TypeDeserializer()


def exempt(claims: Mapping[str, Any]) -> bool:
    """The owner and the household use Lumen with no tick."""
    return bool(groups_of(claims) & {OWNER_GROUP, HOUSEHOLD_GROUP})


class Consents:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock) -> None:
        self._db = client
        self._table = table
        self._clock = clock

    def _key(self, sub: str) -> dict[str, Any]:
        return {"pk": {"S": PK}, "sk": {"S": f"SUB#{sub}"}}

    def get(self, sub: str) -> dict[str, Any] | None:
        item = self._db.get_item(TableName=self._table, Key=self._key(sub), ConsistentRead=True).get("Item")
        return _plain(item) if item else None

    def allowed(self, sub: str) -> bool:
        """Ticked, with the wording that is current."""
        record = self.get(sub)
        return bool(record and record["subscribed"] and record["version"] == CONSENT_VERSION)

    def record(self, sub: str, subscribed: bool, how: str, version: str) -> dict[str, Any]:
        if how not in HOWS or version not in WORDINGS:
            raise ApiError(400, "invalid_request", "That is not a way to give or take back consent.")
        now = iso(self._clock.now())
        before = self.get(sub)
        event = {"subscribed": subscribed, "at": now, "version": version, "how": how}
        events = [*(before["events"] if before else []), event][-MAX_EVENTS:]
        record = {**event, "wording": WORDINGS[version], "events": events}
        self._db.put_item(
            TableName=self._table,
            Item={**self._key(sub), **{k: _write.serialize(v) for k, v in record.items()}},
        )
        return record

    def delete(self, sub: str) -> None:
        self._db.delete_item(TableName=self._table, Key=self._key(sub))

    def all(self) -> dict[str, dict[str, Any]]:
        """Every record by `sub`."""
        pages = self._db.get_paginator("query").paginate(
            TableName=self._table,
            KeyConditionExpression="pk = :pk",
            ExpressionAttributeValues={":pk": {"S": PK}},
            ConsistentRead=True,
        )
        return {item["sk"]["S"].removeprefix("SUB#"): _plain(item) for page in pages for item in page.get("Items", [])}

    def view(self, sub: str, claims: Mapping[str, Any] | None = None) -> Consent:
        """What `GET /api/me` and `/api/consent` say about one account."""
        if claims is not None and exempt(claims):
            return {"subscribed": True, "exempt": True, "version": None, "at": None, "how": None}
        record = self.get(sub)
        if not record:
            return {"subscribed": False, "exempt": False, "version": None, "at": None, "how": None}
        return {
            "subscribed": bool(record["subscribed"]) and record["version"] == CONSENT_VERSION,
            "exempt": False,
            "version": record["version"],
            "at": record["at"],
            "how": record["how"],
        }

    # ---- the unsubscribe token ------------------------------------------------------------------------
    def _key_secret(self) -> bytes:
        key = {"pk": {"S": "SECRET"}, "sk": {"S": "UNSUBSCRIBE"}}
        item = self._db.get_item(TableName=self._table, Key=key, ConsistentRead=True).get("Item")
        if item is None:
            try:
                self._db.put_item(
                    TableName=self._table,
                    Item={**key, "key": {"B": secrets.token_bytes(32)}},
                    ConditionExpression="attribute_not_exists(pk)",
                )
            except ClientError as exc:
                if not failed_condition(exc):
                    raise
            item = self._db.get_item(TableName=self._table, Key=key, ConsistentRead=True)["Item"]
        return bytes(item["key"]["B"])

    def _sign(self, sub: str) -> str:
        mac = hmac.new(self._key_secret(), f"v1.{sub}".encode(), hashlib.sha256).digest()
        return base64.urlsafe_b64encode(mac).decode().rstrip("=")

    def token(self, sub: str) -> str:
        """The token for an email's one-click unsubscribe link."""
        return f"v1.{sub}.{self._sign(sub)}"

    def sub_of(self, token: str) -> str | None:
        """The account a token is for, or None for anything that is not a token this table made."""
        parts = token.split(".")
        if len(parts) != 3 or parts[0] != "v1" or not parts[1]:
            return None
        return parts[1] if hmac.compare_digest(parts[2], self._sign(parts[1])) else None


def unsubscribe_url(origin: str, token: str) -> str:
    """The page an email links to (and `List-Unsubscribe` may point at): the token is after `#`, so no log has it."""
    return f"{origin.rstrip('/')}/unsubscribe#t={token}"


def _plain(item: dict[str, Any]) -> dict[str, Any]:
    out = {k: _read.deserialize(v) for k, v in item.items() if k not in ("pk", "sk")}
    out["events"] = [dict(e) for e in out.get("events", [])]
    return out
