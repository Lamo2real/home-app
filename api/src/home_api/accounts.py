"""Who is turned off (docs/PEOPLE.md "Turning off and deleting").

`ACCOUNT#<sub>` / `BLOCK`: every signed-in request checks it, so turning someone off or deleting them takes
effect at once and not when their token runs out. A deleted person's mark expires after a day.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from home_api.clock import DAY_SECONDS, Clock

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient


class Accounts:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock) -> None:
        self._db = client
        self._table = table
        self._clock = clock

    def _key(self, sub: str) -> dict[str, Any]:
        return {"pk": {"S": f"ACCOUNT#{sub}"}, "sk": {"S": "BLOCK"}}

    def block(self, sub: str, *, deleted: bool = False) -> None:
        item: dict[str, Any] = self._key(sub)
        if deleted:
            item["ttl"] = {"N": str(int(self._clock.now()) + DAY_SECONDS)}
        self._db.put_item(TableName=self._table, Item=item)

    def unblock(self, sub: str) -> None:
        self._db.delete_item(TableName=self._table, Key=self._key(sub))

    def blocked(self, sub: str) -> bool:
        item = self._db.get_item(TableName=self._table, Key=self._key(sub), ConsistentRead=True).get("Item")
        return item is not None and ("ttl" not in item or int(item["ttl"]["N"]) > self._clock.now())
