"""Automations and the worker's memory of them in DynamoDB (CONTRACT.md v1.29 "Stored").

Under the home's `HOME#<home>`:
- `AUTOMATIONS`       the list, zlib JSON in `doc`, with `version`
- `AUTOMATION#STATE`  one memory an automation and the day's Hue calls, zlib JSON in `doc`, with `rev`, and `lease`
                      (epoch seconds): a worker run holds it while it acts
Besides: `AUTOHOMES`/`INDEX`, the homes besides the first with an automation on.

Both documents are changed by read, change, write-if-unchanged: the app and the worker may write at the same time.
"""

from __future__ import annotations

import json
import zlib
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.clock import Clock
from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME, Scope
from home_api.models import AUTOMATION, Automation, dump
from home_api.store import failed_condition

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

SK_LIST = "AUTOMATIONS"
SK_STATE = "AUTOMATION#STATE"
HOMES_KEY = {"pk": {"S": "AUTOHOMES"}, "sk": {"S": "INDEX"}}
LEASE_SECONDS = 310.0  # longer than a run may take (the Lambda's timeout is 300 s)
MAX_STORED_BYTES = 390_000
TRIES = 4


def _tidy(auto: Automation) -> Automation:
    """An empty `offLightIds` means nothing: neither stored nor sent back."""
    if not auto.targets.off_light_ids:
        auto.targets.model_fields_set.discard("off_light_ids")
    return auto


class AutomationStore:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock, home: str | None = None) -> None:
        self._db = client
        self._table = table
        self._clock = clock
        self._scope = Scope(home)

    def _key(self, sk: str) -> dict[str, Any]:
        return {"pk": {"S": self._scope.pk}, "sk": {"S": sk}}

    def _read(self, sk: str, counter: str) -> tuple[Any, int]:
        item = self._db.get_item(TableName=self._table, Key=self._key(sk), ConsistentRead=True).get("Item")
        if not item:
            return None, 0
        doc = json.loads(zlib.decompress(item["doc"]["B"])) if "doc" in item else None
        return doc, int(item.get(counter, {}).get("N", "0"))

    def _write(self, sk: str, counter: str, doc: Any, expected: int) -> bool:
        """False: somebody else wrote it first. The other attributes (the lease) stay."""
        packed = zlib.compress(json.dumps(doc, separators=(",", ":")).encode(), 9)
        if len(packed) > MAX_STORED_BYTES:
            raise ApiError(400, "invalid_request", "Your Clock has too much in it. Choose fewer lamps.")
        condition = "attribute_not_exists(#c)" if expected == 0 else "#c = :old"
        values: dict[str, Any] = {":doc": {"B": packed}, ":new": {"N": str(expected + 1)}}
        if expected:
            values[":old"] = {"N": str(expected)}
        try:
            self._db.update_item(
                TableName=self._table,
                Key=self._key(sk),
                UpdateExpression="SET #d = :doc, #c = :new",
                ConditionExpression=condition,
                ExpressionAttributeNames={"#d": "doc", "#c": counter},
                ExpressionAttributeValues=values,
            )
        except ClientError as exc:
            if failed_condition(exc):
                return False
            raise
        return True

    # ---- the list ---------------------------------------------------------------------------------------
    def load(self) -> list[Automation]:
        doc, _ = self._read(SK_LIST, "version")
        return [AUTOMATION.validate_python(item) for item in doc or []]

    def change(self, edit: Callable[[list[Automation]], list[Automation]]) -> list[Automation]:
        """Apply `edit` to the list and save it. `edit` may run again when somebody else saved first; what it raises
        is raised here. The home joins or leaves the worker's round."""
        for _ in range(TRIES):
            doc, version = self._read(SK_LIST, "version")
            after = edit([AUTOMATION.validate_python(item) for item in doc or []])
            if self._write(SK_LIST, "version", [dump(_tidy(a)) for a in after], version):
                self.register(any(a.enabled for a in after))
                return after
        raise ApiError(409, "version_conflict", "Your Clock was changed somewhere else. Try again.")

    # ---- which homes the worker visits ------------------------------------------------------------------
    def homes(self) -> list[str]:
        item = self._db.get_item(TableName=self._table, Key=HOMES_KEY, ConsistentRead=True).get("Item")
        others = item.get("homes", {}).get("SS", []) if item else []
        return [DEFAULT_HOME, *sorted(others)]

    def register(self, enabled: bool) -> None:
        if self._scope.home == DEFAULT_HOME:
            return
        self._db.update_item(
            TableName=self._table,
            Key=HOMES_KEY,
            UpdateExpression=f"{'ADD' if enabled else 'DELETE'} homes :h",
            ExpressionAttributeValues={":h": {"SS": [self._scope.home]}},
        )

    # ---- the worker's memory ----------------------------------------------------------------------------
    def state(self) -> dict[str, Any]:
        """`{"entries": {id: …}, "calls": {"day": …, "n": …}}`."""
        doc, _ = self._read(SK_STATE, "rev")
        return doc if isinstance(doc, dict) else {}

    def update_state(self, edit: Callable[[dict[str, Any]], None]) -> None:
        for _ in range(TRIES):
            doc, rev = self._read(SK_STATE, "rev")
            doc = doc if isinstance(doc, dict) else {}
            edit(doc)
            if self._write(SK_STATE, "rev", doc, rev):
                return
        raise ApiError(409, "version_conflict", "Your Clock was changed somewhere else. Try again.")

    def take_lease(self) -> bool:
        """Hold the home for one run. False: another run holds it right now."""
        now = self._clock.now()
        try:
            self._db.update_item(
                TableName=self._table,
                Key=self._key(SK_STATE),
                UpdateExpression="SET lease = :until",
                ConditionExpression="attribute_not_exists(lease) OR lease < :now",
                ExpressionAttributeValues={":until": {"N": repr(now + LEASE_SECONDS)}, ":now": {"N": repr(now)}},
            )
        except ClientError as exc:
            if failed_condition(exc):
                return False
            raise
        return True

    def release_lease(self) -> None:
        self._db.update_item(
            TableName=self._table,
            Key=self._key(SK_STATE),
            UpdateExpression="SET lease = :zero",
            ExpressionAttributeValues={":zero": {"N": "0"}},
        )
