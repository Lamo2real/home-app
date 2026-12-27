"""What Lumen keeps about a home that is not the bridge's (docs/HUE.md "Lumen's own settings"; CONTRACT.md v1.29
`HomePrefs`): shortcuts, order, hiding, Lumen's own zones, scene folders and changed ready-made scenes.

One item, `HOME#<home>` / `PREFS`: the document as zlib-compressed JSON in `doc` and an optimistic `version`. It goes
with the home when a person is deleted (people.purge).
"""

from __future__ import annotations

import json
import zlib
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.errors import ApiError
from home_api.homes import Scope
from home_api.store import failed_condition

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

# A DynamoDB item is at most 400 KB (store.MAX_LAYOUT_STORED_BYTES says the same of the layout).
MAX_STORED_BYTES = 400_000


def empty() -> dict[str, Any]:
    """What a home that saved nothing has."""
    return {
        "version": 0,
        "shortcuts": [],
        "groupOrder": [],
        "hiddenGroups": [],
        "allSwitchHidden": False,
        "zones": [],
        "sectionOrder": [],
        "lightOrder": {},
        "sceneOrder": {},
        "sceneFolders": [],
        "readyScenes": {},
    }


def too_large() -> ApiError:
    return ApiError(400, "prefs_too_large", "That is more than Lumen can keep. Delete some buttons or groups of lamps.")


class PrefsStore:
    def __init__(self, client: DynamoDBClient, table: str, home: str | None = None) -> None:
        self._db = client
        self._table = table
        self._scope = Scope(home)

    def _key(self) -> dict[str, Any]:
        return {"pk": {"S": self._scope.pk}, "sk": {"S": "PREFS"}}

    def get(self) -> dict[str, Any]:
        item = self._db.get_item(TableName=self._table, Key=self._key(), ConsistentRead=True).get("Item")
        if not item:
            return empty()
        doc: dict[str, Any] = json.loads(zlib.decompress(item["doc"]["B"]))
        return {**empty(), **doc, "version": int(item["version"]["N"])}

    def zones(self) -> dict[str, list[str]]:
        """Lumen's own zones: their lamps by id."""
        return {str(z["id"]): list(z["lightIds"]) for z in self.get()["zones"]}

    def put(self, prefs: dict[str, Any]) -> dict[str, Any]:
        """Save when the stored version equals `prefs["version"]` (or nothing is stored yet). Returns version + 1."""
        expected = int(prefs["version"])
        saved = {**empty(), **prefs, "version": expected + 1}
        packed = zlib.compress(json.dumps(saved, separators=(",", ":")).encode(), 9)
        if len(packed) > MAX_STORED_BYTES:
            raise too_large()
        try:
            self._db.put_item(
                TableName=self._table,
                Item={**self._key(), "version": {"N": str(expected + 1)}, "doc": {"B": packed}},
                ConditionExpression="attribute_not_exists(pk) OR #v = :v",
                ExpressionAttributeNames={"#v": "version"},
                ExpressionAttributeValues={":v": {"N": str(expected)}},
            )
        except ClientError as exc:
            if failed_condition(exc):
                raise ApiError(
                    409, "version_conflict", "Your settings were changed elsewhere. Reload and try again."
                ) from exc
            raise
        return saved
