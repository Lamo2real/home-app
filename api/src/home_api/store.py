"""DynamoDB single table (pk/sk, TTL attribute `ttl`).

Items:
- `HOME#default` / `LAYOUT`        HomeLayout as zlib-compressed JSON in `docz` (older items: plain JSON in
                                   `doc`), optimistic `version`
- `HOME#default` / `SCENE#<id>`    custom AppScene as JSON in `doc`
- `OAUTH#<state>` / `OAUTH`        one-time OAuth state, `sub`, `ttl` 10 minutes ahead
- `SKY#<lat>,<lon>` / `SKY`        last good Open-Meteo answer for coordinates rounded to 2 decimals (~1 km) as
                                   JSON in `doc`, `fetched` (epoch seconds), `ttl` a day ahead (docs/LIVE-SUN.md)
- `HOME#default` / `HUE#RES#<type>`, `HUE#BACKOFF`, `HUE#DIRTY`, `HUE#RESET`   the shared Hue cache and back-off
                                   (home_api/hue/cache.py, CONTRACT.md v1.6)

Documents are stored as JSON strings so floats (xy, positions) never need Decimal conversion.
"""

from __future__ import annotations

import json
import zlib
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.clock import Clock
from home_api.errors import ApiError

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

HOME_PK = "HOME#default"
OAUTH_STATE_TTL = 600
# DynamoDB items are capped at 400 KB (409,600 bytes, names and values together). The compressed layout
# gets 400,000 bytes; pk, sk, version and the attribute names stay well under the remaining 9,600. The
# list caps in models.py alone cannot keep a layout under this (1000 furniture with UUID ids is ~440 KB of
# JSON), so the layout is compressed (a full-caps layout with UUID ids and centimetre values is ~130 KB) and anything
# still over the limit is refused with a 400 instead of failing in DynamoDB.
MAX_LAYOUT_STORED_BYTES = 400_000


def _code(exc: ClientError) -> str:
    return str(exc.response.get("Error", {}).get("Code", ""))


class Store:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock) -> None:
        self._db = client
        self._table = table
        self._clock = clock

    # ---- layout -------------------------------------------------------------------------------------
    def get_layout(self) -> dict[str, Any] | None:
        item = self._db.get_item(
            TableName=self._table, Key={"pk": {"S": HOME_PK}, "sk": {"S": "LAYOUT"}}, ConsistentRead=True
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
                    "pk": {"S": HOME_PK},
                    "sk": {"S": "LAYOUT"},
                    "version": {"N": str(expected + 1)},
                    "docz": {"B": docz},
                },
                ConditionExpression="attribute_not_exists(pk) OR #v = :v",
                ExpressionAttributeNames={"#v": "version"},
                ExpressionAttributeValues={":v": {"N": str(expected)}},
            )
        except ClientError as exc:
            if _code(exc) == "ConditionalCheckFailedException":
                raise ApiError(
                    409, "version_conflict", "The layout was changed elsewhere. Reload it and try again."
                ) from exc
            raise
        return saved

    # ---- custom scenes ------------------------------------------------------------------------------
    def list_scenes(self) -> list[dict[str, Any]]:
        scenes: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {
            "TableName": self._table,
            "KeyConditionExpression": "pk = :pk AND begins_with(sk, :prefix)",
            "ExpressionAttributeValues": {":pk": {"S": HOME_PK}, ":prefix": {"S": "SCENE#"}},
        }
        while True:
            page = self._db.query(**kwargs)
            scenes.extend(json.loads(item["doc"]["S"]) for item in page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                return scenes
            kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    def put_scene(self, scene: dict[str, Any]) -> dict[str, Any]:
        self._db.put_item(
            TableName=self._table,
            Item={
                "pk": {"S": HOME_PK},
                "sk": {"S": f"SCENE#{scene['id']}"},
                "doc": {"S": json.dumps(scene, separators=(",", ":"))},
            },
        )
        return scene

    def delete_scene(self, scene_id: str) -> None:
        self._db.delete_item(TableName=self._table, Key={"pk": {"S": HOME_PK}, "sk": {"S": f"SCENE#{scene_id}"}})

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
    def put_oauth_state(self, state: str, sub: str) -> None:
        self._db.put_item(
            TableName=self._table,
            Item={
                "pk": {"S": f"OAUTH#{state}"},
                "sk": {"S": "OAUTH"},
                "sub": {"S": sub},
                "ttl": {"N": str(int(self._clock.now()) + OAUTH_STATE_TTL)},
            },
        )

    def consume_oauth_state(self, state: str) -> str | None:
        """Delete the state and return its `sub`; None when unknown, already used, or expired.

        DynamoDB TTL deletes lazily, so the expiry is checked here as well."""
        try:
            old = self._db.delete_item(
                TableName=self._table,
                Key={"pk": {"S": f"OAUTH#{state}"}, "sk": {"S": "OAUTH"}},
                ConditionExpression="attribute_exists(pk)",
                ReturnValues="ALL_OLD",
            ).get("Attributes")
        except ClientError as exc:
            if _code(exc) == "ConditionalCheckFailedException":
                return None
            raise
        if not old or int(old["ttl"]["N"]) < self._clock.now():
            return None
        return old["sub"]["S"]
