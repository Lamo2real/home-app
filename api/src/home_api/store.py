"""DynamoDB single table (pk/sk, TTL attribute `ttl`).

Items (`HOME#<home>`: one partition per home, home_api/homes.py; the first home is `HOME#default`):
- `HOME#<home>` / `LAYOUT`        HomeLayout as zlib-compressed JSON in `docz` (older items: plain JSON in
                                   `doc`), optimistic `version`
- `HOME#<home>` / `SCENE#<id>`    custom AppScene as JSON in `doc`
- `OAUTH#<state>` / `OAUTH`        one-time OAuth state, `sub`, `home`, `ttl` 10 minutes ahead
- `SKY#<lat>,<lon>` / `SKY`        last good Open-Meteo answer for coordinates rounded to 2 decimals (~1 km) as
                                   JSON in `doc`, `fetched` (epoch seconds), `ttl` a day ahead (docs/LIVE-SUN.md)
- `HOME#<home>` / `HUE#RES#<type>`, `HUE#BACKOFF`, `HUE#DIRTY`, `HUE#RESET`   the shared Hue cache and back-off
                                   (home_api/hue/cache.py, CONTRACT.md v1.6)
- `HOME#<home>` / `HUELINK`        a person's Hue tokens (the default home's are in Secrets Manager)
- `HOME#<home>` / `LOCK#<name>`    a short lock: the holder's `token`, free again after `until` (epoch seconds)
- `ACCOUNT#<sub>` / `BLOCK`, `DAYLIGHTHOMES` / `INDEX`   home_api/accounts.py, daylight/store.py

Documents are stored as JSON strings so floats (xy, positions) never need Decimal conversion.
"""

from __future__ import annotations

import json
import secrets
import zlib
from typing import TYPE_CHECKING, Any

from botocore.exceptions import BotoCoreError, ClientError

from home_api.clock import Clock
from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME, Scope
from home_api.log import logger

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

OAUTH_STATE_TTL = 600
# DynamoDB items are capped at 400 KB (409,600 bytes, names and values together). The compressed layout
# gets 400,000 bytes; pk, sk, version and the attribute names stay well under the remaining 9,600. The
# list caps in models.py alone cannot keep a layout under this (1000 furniture with UUID ids is ~440 KB of
# JSON), so the layout is compressed (a full-caps layout with UUID ids and centimetre values is ~130 KB) and anything
# still over the limit is refused with a 400 instead of failing in DynamoDB.
MAX_LAYOUT_STORED_BYTES = 400_000


def failed_condition(exc: ClientError) -> bool:
    """The write was refused because its ConditionExpression did not hold (someone else changed the item)."""
    return exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException"


class Store:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock, home: str | None = None) -> None:
        self._db = client
        self._table = table
        self._clock = clock
        self._scope = Scope(home)

    # ---- layout -------------------------------------------------------------------------------------
    def get_layout(self) -> dict[str, Any] | None:
        item = self._db.get_item(
            TableName=self._table, Key={"pk": {"S": self._scope.pk}, "sk": {"S": "LAYOUT"}}, ConsistentRead=True
        ).get("Item")
        if not item:
            return None
        raw = zlib.decompress(item["docz"]["B"]) if "docz" in item else item["doc"]["S"].encode()
        doc: dict[str, Any] = json.loads(raw)
        doc["version"] = int(item["version"]["N"])
        return doc

    def put_layout(self, layout: dict[str, Any]) -> dict[str, Any]:
        """Save when the stored version equals `layout.version` (or nothing is stored yet). Returns version + 1."""
        expected = int(layout["version"])
        saved = {**layout, "version": expected + 1}
        docz = zlib.compress(json.dumps(saved, separators=(",", ":")).encode(), 9)
        if len(docz) > MAX_LAYOUT_STORED_BYTES:
            raise ApiError(
                400, "layout_too_large", "The layout is too large to save. Remove some walls, rooms or furniture."
            )
        try:
            self._db.put_item(
                TableName=self._table,
                Item={
                    "pk": {"S": self._scope.pk},
                    "sk": {"S": "LAYOUT"},
                    "version": {"N": str(expected + 1)},
                    "docz": {"B": docz},
                },
                ConditionExpression="attribute_not_exists(pk) OR #v = :v",
                ExpressionAttributeNames={"#v": "version"},
                ExpressionAttributeValues={":v": {"N": str(expected)}},
            )
        except ClientError as exc:
            if failed_condition(exc):
                raise ApiError(
                    409, "version_conflict", "The layout was changed elsewhere. Reload it and try again."
                ) from exc
            raise
        return saved

    # ---- locks --------------------------------------------------------------------------------------
    def lock(self, name: str, seconds: int) -> str | None:
        """Take this home's lock `name` for at most `seconds`: the token to `unlock` it with, or None while another
        request holds it. For a change that reads a list and writes it back whole."""
        token, now = secrets.token_hex(8), self._clock.now()
        try:
            self._db.put_item(
                TableName=self._table,
                Item={
                    "pk": {"S": self._scope.pk},
                    "sk": {"S": f"LOCK#{name}"},
                    "token": {"S": token},
                    "until": {"N": repr(float(now + seconds))},
                },
                ConditionExpression="attribute_not_exists(pk) OR #u < :now",
                ExpressionAttributeNames={"#u": "until"},
                ExpressionAttributeValues={":now": {"N": repr(float(now))}},
            )
        except ClientError as exc:
            if failed_condition(exc):
                return None
            raise
        return token

    def unlock(self, name: str, token: str) -> None:
        """Give the lock back, unless it ran out and somebody else has it now. A failure leaves it to run out."""
        try:
            self._db.delete_item(
                TableName=self._table,
                Key={"pk": {"S": self._scope.pk}, "sk": {"S": f"LOCK#{name}"}},
                ConditionExpression="#t = :t",
                ExpressionAttributeNames={"#t": "token"},
                ExpressionAttributeValues={":t": {"S": token}},
            )
        except (ClientError, BotoCoreError) as exc:
            logger.warning("unlock failed", extra={"errorType": type(exc).__name__})

    # ---- custom scenes ------------------------------------------------------------------------------
    def list_scenes(self) -> list[dict[str, Any]]:
        pages = self._db.get_paginator("query").paginate(
            TableName=self._table,
            KeyConditionExpression="pk = :pk AND begins_with(sk, :prefix)",
            ExpressionAttributeValues={":pk": {"S": self._scope.pk}, ":prefix": {"S": "SCENE#"}},
        )
        return [json.loads(item["doc"]["S"]) for page in pages for item in page.get("Items", [])]

    def put_scene(self, scene: dict[str, Any]) -> dict[str, Any]:
        self._db.put_item(
            TableName=self._table,
            Item={
                "pk": {"S": self._scope.pk},
                "sk": {"S": f"SCENE#{scene['id']}"},
                "doc": {"S": json.dumps(scene, separators=(",", ":"))},
            },
        )
        return scene

    def delete_scene(self, scene_id: str) -> None:
        self._db.delete_item(TableName=self._table, Key={"pk": {"S": self._scope.pk}, "sk": {"S": f"SCENE#{scene_id}"}})

    # ---- sky cache -----------------------------------------------------------------------------------
    def get_sky(self, key: str) -> tuple[float, dict[str, Any]] | None:
        """(fetched epoch seconds, document) of the last good answer for `key`, or None.

        Expired items are ignored too: DynamoDB TTL deletes lazily."""
        item = self._db.get_item(TableName=self._table, Key={"pk": {"S": f"SKY#{key}"}, "sk": {"S": "SKY"}}).get("Item")
        if not item or int(item["ttl"]["N"]) < self._clock.now():
            return None
        doc: dict[str, Any] = json.loads(item["doc"]["S"])
        return float(item["fetched"]["N"]), doc

    def put_sky(self, key: str, fetched: float, doc: dict[str, Any], keep_seconds: int) -> None:
        self._db.put_item(
            TableName=self._table,
            Item={
                "pk": {"S": f"SKY#{key}"},
                "sk": {"S": "SKY"},
                "doc": {"S": json.dumps(doc, separators=(",", ":"))},
                "fetched": {"N": repr(float(fetched))},
                "ttl": {"N": str(int(fetched) + keep_seconds)},
            },
        )

    # ---- OAuth state --------------------------------------------------------------------------------
    def put_oauth_state(self, state: str, sub: str, home: str) -> None:
        self._db.put_item(
            TableName=self._table,
            Item={
                "pk": {"S": f"OAUTH#{state}"},
                "sk": {"S": "OAUTH"},
                "sub": {"S": sub},
                "home": {"S": home},
                "ttl": {"N": str(int(self._clock.now()) + OAUTH_STATE_TTL)},
            },
        )

    def consume_oauth_state(self, state: str) -> tuple[str, str] | None:
        """Delete the state and return its `(sub, home)`; None when unknown, already used, or expired.

        DynamoDB TTL deletes lazily, so the expiry is checked here as well."""
        try:
            old = self._db.delete_item(
                TableName=self._table,
                Key={"pk": {"S": f"OAUTH#{state}"}, "sk": {"S": "OAUTH"}},
                ConditionExpression="attribute_exists(pk)",
                ReturnValues="ALL_OLD",
            ).get("Attributes")
        except ClientError as exc:
            if failed_condition(exc):
                return None
            raise
        if not old or int(old["ttl"]["N"]) < self._clock.now():
            return None
        return old["sub"]["S"], old["home"]["S"] if "home" in old else DEFAULT_HOME
