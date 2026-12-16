"""Import items in the single DynamoDB table (see home_api/store.py for the others).

- `IMPORTDAY#<yyyy-mm-dd>` / `IMPORTDAY`  `reads`: AI reads (plan + room) holding a slot that UTC day (a read
                                          that fails before any model call gives it back), `ttl` two days ahead
- `SCAN#<id>` / `SCAN`                    `createdAt`, counters `planReads`, `roomReads`, `photos`, `plans`, token
                                          totals `inTok`, `outTok`, `calls`; `ttl` 30 days ahead
- `JOB#<id>` / `JOB`                      job document as JSON in `doc`, its input in `input`, the proposal
                                          zlib-compressed in `resz`; `ttl` 30 days ahead
- `HOME#default` / `UNDERLAY`             the kept floor-plan underlay: S3 key, size, scale
- `HOME#default` / `AIOFF`                `at`: when Bedrock last said the Claude models are not switched on for
                                          this AWS account (removed after the next call that reaches a model)
- `HOME#default` / `ROOMPHOTOS#<roomId>`  a room's kept photos (docs/ROOM-PHOTOS.md "Storage"): `doc` (JSON
                                          `{"photos": [...]}`, in order), `rev` (+1 on every change of `doc`),
                                          `state` (`kept` or `gone`), `moved` (gone: its files are under `gone/`),
                                          `goneAt` and `ttl` (only when gone: three days after), `lastRead`
                                          (JSON, written by the worker), `job` (the read queued or running),
                                          `readDay` / `reads` (reads of this room that UTC day), token totals
                                          `inTok`, `outTok`, `calls`
- `HOME#default` / `ROOMPHOTOINDEX`       `ids` (SS): every room id with a `ROOMPHOTOS#` item; `gone` (SS): those
                                          that are gone. An id is added before its item is written and removed
                                          after its item is deleted, so the index never misses an item.
- `HOME#default` / `WINDOWVIEWS#<windowId>` a window's views (docs/WINDOW-VIEWS.md "Storage"): `doc` (JSON
                                          `{"views": [...]}`), `rev` (+1 on every change), `state` (`kept` or
                                          `gone`), `ttl` (only when gone: three days after). Listed with a Query on
                                          the `WINDOWVIEWS#` prefix.

Counters only go up through conditional updates, so two requests at once can never pass a limit.
"""

from __future__ import annotations

import json
import zlib
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.clock import Clock, iso
from home_api.importer import limits
from home_api.store import HOME_PK

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient
    from mypy_boto3_dynamodb.type_defs import QueryInputTypeDef


def _failed_condition(exc: ClientError) -> bool:
    return exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException"


def _n(item: dict[str, Any], name: str) -> int:
    return int(item[name]["N"]) if name in item else 0


ROOM_INDEX_SK = "ROOMPHOTOINDEX"
GONE_ITEM_SECONDS = 3 * 86400


def _room_key(room_id: str) -> dict[str, Any]:
    return {"pk": {"S": HOME_PK}, "sk": {"S": f"ROOMPHOTOS#{room_id}"}}


WINDOW_SK = "WINDOWVIEWS#"


def _window_key(window_id: str) -> dict[str, Any]:
    return {"pk": {"S": HOME_PK}, "sk": {"S": f"{WINDOW_SK}{window_id}"}}


def _window(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": item["sk"]["S"].removeprefix(WINDOW_SK),
        "views": list(json.loads(item["doc"]["S"]).get("views", [])),
        "rev": _n(item, "rev"),
        "state": item["state"]["S"],
    }


class ImportStore:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock) -> None:
        self._db = client
        self._table = table
        self._clock = clock

    # ---- daily AI-read budget ------------------------------------------------------------------------
    def day(self) -> str:
        """Today's UTC day, the key of the daily AI-read counter."""
        return datetime.fromtimestamp(self._clock.now(), UTC).strftime("%Y-%m-%d")

    def reset_at(self) -> float:
        """When today's AI reads start again: the next UTC midnight."""
        now = datetime.fromtimestamp(self._clock.now(), UTC)
        return datetime(now.year, now.month, now.day, tzinfo=UTC).timestamp() + 86400

    def _day_key(self, day: str) -> dict[str, Any]:
        return {"pk": {"S": f"IMPORTDAY#{day}"}, "sk": {"S": "IMPORTDAY"}}

    def reads_today(self) -> int:
        item = self._db.get_item(TableName=self._table, Key=self._day_key(self.day()), ConsistentRead=True).get("Item")
        return max(0, _n(item, "reads")) if item else 0

    def take_daily_read(self, maximum: int) -> str | None:
        """Hold one of today's AI reads. The day it counts on (to give it back on), or None when none are left."""
        day = self.day()
        try:
            self._db.update_item(
                TableName=self._table,
                Key=self._day_key(day),
                UpdateExpression="ADD #r :one SET #t = :ttl",
                ConditionExpression="attribute_not_exists(#r) OR #r < :max",
                ExpressionAttributeNames={"#r": "reads", "#t": "ttl"},
                ExpressionAttributeValues={
                    ":one": {"N": "1"},
                    ":max": {"N": str(maximum)},
                    ":ttl": {"N": str(int(self._clock.now()) + 2 * 86400)},
                },
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return None
            raise
        return day

    def give_back_daily_read(self, day: str) -> None:
        """A read that failed before any model call gives its slot back (never below zero; an expired day is left)."""
        try:
            self._db.update_item(
                TableName=self._table,
                Key=self._day_key(day),
                UpdateExpression="ADD #r :minus",
                ConditionExpression="#r > :zero",
                ExpressionAttributeNames={"#r": "reads"},
                ExpressionAttributeValues={":minus": {"N": "-1"}, ":zero": {"N": "0"}},
            )
        except ClientError as exc:
            if not _failed_condition(exc):
                raise

    # ---- scans --------------------------------------------------------------------------------------
    def create_scan(self, scan_id: str) -> dict[str, Any]:
        now = self._clock.now()
        self._db.put_item(
            TableName=self._table,
            Item={
                "pk": {"S": f"SCAN#{scan_id}"},
                "sk": {"S": "SCAN"},
                "createdAt": {"S": iso(now)},
                "planReads": {"N": "0"},
                "roomReads": {"N": "0"},
                "photos": {"N": "0"},
                "plans": {"N": "0"},
                "inTok": {"N": "0"},
                "outTok": {"N": "0"},
                "calls": {"N": "0"},
                "ttl": {"N": str(int(now) + limits.SCAN_TTL_SECONDS)},
            },
            ConditionExpression="attribute_not_exists(pk)",
        )
        scan = self.get_scan(scan_id)
        assert scan is not None
        return scan

    def get_scan(self, scan_id: str) -> dict[str, Any] | None:
        item = self._db.get_item(
            TableName=self._table, Key={"pk": {"S": f"SCAN#{scan_id}"}, "sk": {"S": "SCAN"}}, ConsistentRead=True
        ).get("Item")
        if not item or _n(item, "ttl") < self._clock.now():
            return None
        return {
            "id": scan_id,
            "createdAt": item["createdAt"]["S"],
            "planReads": _n(item, "planReads"),
            "roomReads": _n(item, "roomReads"),
            "photos": _n(item, "photos"),
            "plans": _n(item, "plans"),
            "usage": {"inputTokens": _n(item, "inTok"), "outputTokens": _n(item, "outTok"), "calls": _n(item, "calls")},
        }

    def take(self, scan_id: str, counter: str, amount: int, maximum: int) -> bool:
        """Add `amount` to a scan counter unless that would pass `maximum`. False when it would (or no scan)."""
        if amount <= 0:
            return True
        try:
            self._db.update_item(
                TableName=self._table,
                Key={"pk": {"S": f"SCAN#{scan_id}"}, "sk": {"S": "SCAN"}},
                UpdateExpression="ADD #c :n",
                ConditionExpression="attribute_exists(pk) AND (attribute_not_exists(#c) OR #c <= :room)",
                ExpressionAttributeNames={"#c": counter},
                ExpressionAttributeValues={":n": {"N": str(amount)}, ":room": {"N": str(maximum - amount)}},
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return False
            raise
        return True

    def give_back(self, scan_id: str, counter: str, amount: int) -> None:
        """Undo a `take` when the job could not even be started."""
        self._db.update_item(
            TableName=self._table,
            Key={"pk": {"S": f"SCAN#{scan_id}"}, "sk": {"S": "SCAN"}},
            UpdateExpression="ADD #c :n",
            ConditionExpression="attribute_exists(pk)",
            ExpressionAttributeNames={"#c": counter},
            ExpressionAttributeValues={":n": {"N": str(-amount)}},
        )

    def add_usage(self, scan_id: str, usage: dict[str, int]) -> None:
        try:
            self._db.update_item(
                TableName=self._table,
                Key={"pk": {"S": f"SCAN#{scan_id}"}, "sk": {"S": "SCAN"}},
                UpdateExpression="ADD inTok :i, outTok :o, calls :c",
                ConditionExpression="attribute_exists(pk)",
                ExpressionAttributeValues={
                    ":i": {"N": str(usage["inputTokens"])},
                    ":o": {"N": str(usage["outputTokens"])},
                    ":c": {"N": str(usage["calls"])},
                },
            )
        except ClientError as exc:
            if not _failed_condition(exc):
                raise

    # ---- jobs ---------------------------------------------------------------------------------------
    def create_job(self, job: dict[str, Any], job_input: dict[str, Any]) -> None:
        self._db.put_item(
            TableName=self._table,
            Item={
                "pk": {"S": f"JOB#{job['id']}"},
                "sk": {"S": "JOB"},
                "status": {"S": job["status"]},
                "doc": {"S": json.dumps(job, separators=(",", ":"))},
                "input": {"S": json.dumps(job_input, separators=(",", ":"))},
                "ttl": {"N": str(int(self._clock.now()) + limits.SCAN_TTL_SECONDS)},
            },
            ConditionExpression="attribute_not_exists(pk)",
        )

    def _job_item(self, job_id: str) -> dict[str, Any] | None:
        item = self._db.get_item(
            TableName=self._table, Key={"pk": {"S": f"JOB#{job_id}"}, "sk": {"S": "JOB"}}, ConsistentRead=True
        ).get("Item")
        return item or None

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        item = self._job_item(job_id)
        if not item:
            return None
        job: dict[str, Any] = json.loads(item["doc"]["S"])
        job["result"] = json.loads(zlib.decompress(item["resz"]["B"])) if "resz" in item else None
        return job

    def get_job_input(self, job_id: str) -> dict[str, Any] | None:
        item = self._job_item(job_id)
        if not item:
            return None
        data: dict[str, Any] = json.loads(item["input"]["S"])
        return data

    def save_job(self, job: dict[str, Any], *, expect: str | None = None) -> bool:
        """Write the job document (and its result, if any). With `expect`, only when the stored status is that."""
        doc = {k: v for k, v in job.items() if k != "result"}
        names = {"#s": "status", "#d": "doc"}
        values: dict[str, Any] = {":s": {"S": job["status"]}, ":d": {"S": json.dumps(doc, separators=(",", ":"))}}
        update = "SET #s = :s, #d = :d"
        if job.get("result") is not None:
            names["#r"] = "resz"
            values[":r"] = {"B": zlib.compress(json.dumps(job["result"], separators=(",", ":")).encode(), 9)}
            update += ", #r = :r"
        kwargs: dict[str, Any] = {}
        if expect is not None:
            kwargs["ConditionExpression"] = "#s = :e"
            values[":e"] = {"S": expect}
        try:
            self._db.update_item(
                TableName=self._table,
                Key={"pk": {"S": f"JOB#{job['id']}"}, "sk": {"S": "JOB"}},
                UpdateExpression=update,
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                **kwargs,
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return False
            raise
        return True

    # ---- underlay -----------------------------------------------------------------------------------
    def get_underlay(self) -> dict[str, Any] | None:
        item = self._db.get_item(TableName=self._table, Key={"pk": {"S": HOME_PK}, "sk": {"S": "UNDERLAY"}}).get("Item")
        if not item:
            return None
        doc: dict[str, Any] = json.loads(item["doc"]["S"])
        return doc

    def put_underlay(self, doc: dict[str, Any]) -> None:
        self._db.put_item(
            TableName=self._table,
            Item={"pk": {"S": HOME_PK}, "sk": {"S": "UNDERLAY"}, "doc": {"S": json.dumps(doc, separators=(",", ":"))}},
        )

    def delete_underlay(self) -> None:
        self._db.delete_item(TableName=self._table, Key={"pk": {"S": HOME_PK}, "sk": {"S": "UNDERLAY"}})

    # ---- "the AI isn't switched on in AWS yet" -----------------------------------------------------------
    # Only GetItem and UpdateItem, which is all the worker role has on the table.
    def ai_off_at(self) -> float | None:
        item = self._db.get_item(TableName=self._table, Key={"pk": {"S": HOME_PK}, "sk": {"S": "AIOFF"}}).get("Item")
        return float(item["at"]["N"]) if item and "at" in item else None

    def set_ai_off(self) -> None:
        self._db.update_item(
            TableName=self._table,
            Key={"pk": {"S": HOME_PK}, "sk": {"S": "AIOFF"}},
            UpdateExpression="SET #a = :now",
            ExpressionAttributeNames={"#a": "at"},
            ExpressionAttributeValues={":now": {"N": str(int(self._clock.now()))}},
        )

    def clear_ai_off(self) -> None:
        try:
            self._db.update_item(
                TableName=self._table,
                Key={"pk": {"S": HOME_PK}, "sk": {"S": "AIOFF"}},
                UpdateExpression="REMOVE #a",
                ConditionExpression="attribute_exists(#a)",
                ExpressionAttributeNames={"#a": "at"},
            )
        except ClientError as exc:
            if not _failed_condition(exc):
                raise

    # ---- kept room photos (docs/ROOM-PHOTOS.md) ---------------------------------------------------------
    # The API writes `doc`, `rev` and `state`; the worker only updates `lastRead`, the usage and `job` (UpdateItem,
    # all its role has), so it can never race an edit of the photos.
    def get_room(self, room_id: str) -> dict[str, Any] | None:
        item = self._db.get_item(TableName=self._table, Key=_room_key(room_id), ConsistentRead=True).get("Item")
        if not item:
            return None
        doc = json.loads(item["doc"]["S"]) if "doc" in item else {"photos": []}
        return {
            "photos": list(doc.get("photos", [])),
            "rev": _n(item, "rev"),
            "state": item.get("state", {}).get("S", "kept"),
            "moved": bool(item.get("moved", {}).get("BOOL", False)),
            "goneAt": _n(item, "goneAt") or None,
            "lastRead": json.loads(item["lastRead"]["S"]) if "lastRead" in item else None,
            "job": item["job"]["S"] if "job" in item else None,
            "readDay": item["readDay"]["S"] if "readDay" in item else None,
            "reads": _n(item, "reads"),
            "usage": {"inputTokens": _n(item, "inTok"), "outputTokens": _n(item, "outTok"), "calls": _n(item, "calls")},
        }

    def put_room_photos(self, room_id: str, photos: list[dict[str, Any]], seen_rev: int | None) -> bool:
        """Write the kept set (state `kept`). `seen_rev` None: only when there is no item yet. False on a conflict."""
        values: dict[str, Any] = {
            ":d": {"S": json.dumps({"photos": photos}, separators=(",", ":"))},
            ":kept": {"S": "kept"},
            ":one": {"N": "1"},
        }
        if seen_rev is None:
            condition = "attribute_not_exists(pk)"
        else:
            condition = "attribute_exists(pk) AND #rev = :seen"
            values[":seen"] = {"N": str(seen_rev)}
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression="SET #doc = :d, #state = :kept ADD #rev :one REMOVE #gone, #ttl, #moved",
                ConditionExpression=condition,
                ExpressionAttributeNames={
                    "#doc": "doc",
                    "#state": "state",
                    "#rev": "rev",
                    "#gone": "goneAt",
                    "#ttl": "ttl",
                    "#moved": "moved",
                },
                ExpressionAttributeValues=values,
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return False
            raise
        return True

    def set_room_gone(self, room_id: str, seen_rev: int) -> bool:
        """Mark a room's photos gone (its room left the layout); its files move to `gone/` next."""
        now = int(self._clock.now())
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression="SET #state = :gone, #goneAt = :now, #ttl = :ttl, #moved = :no ADD #rev :one",
                ConditionExpression="attribute_exists(pk) AND #rev = :seen",
                ExpressionAttributeNames={
                    "#state": "state",
                    "#goneAt": "goneAt",
                    "#ttl": "ttl",
                    "#moved": "moved",
                    "#rev": "rev",
                },
                ExpressionAttributeValues={
                    ":gone": {"S": "gone"},
                    ":now": {"N": str(now)},
                    ":ttl": {"N": str(now + GONE_ITEM_SECONDS)},
                    ":no": {"BOOL": False},
                    ":one": {"N": "1"},
                    ":seen": {"N": str(seen_rev)},
                },
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return False
            raise
        return True

    def set_room_moved(self, room_id: str) -> None:
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression="SET #moved = :yes",
                ConditionExpression="attribute_exists(pk) AND #state = :gone",
                ExpressionAttributeNames={"#moved": "moved", "#state": "state"},
                ExpressionAttributeValues={":yes": {"BOOL": True}, ":gone": {"S": "gone"}},
            )
        except ClientError as exc:
            if not _failed_condition(exc):
                raise

    def delete_room(self, room_id: str) -> None:
        self._db.delete_item(TableName=self._table, Key=_room_key(room_id))

    # The index of rooms with photos: what a layout save checks (rooms.reconcile).
    def room_index(self) -> tuple[set[str], set[str]]:
        """(every room id with photos, the ones that are gone)."""
        item = self._db.get_item(
            TableName=self._table, Key={"pk": {"S": HOME_PK}, "sk": {"S": ROOM_INDEX_SK}}, ConsistentRead=True
        ).get("Item")
        if not item:
            return set(), set()
        return set(item.get("ids", {}).get("SS", [])), set(item.get("gone", {}).get("SS", []))

    def room_index_update(self, room_id: str, *, ids: bool | None = None, gone: bool | None = None) -> None:
        """Add (True) or remove (False) a room id in the index's `ids` and `gone` sets; None leaves a set alone."""
        adds = [name for name, on in (("ids", ids), ("gone", gone)) if on is True]
        dels = [name for name, on in (("ids", ids), ("gone", gone)) if on is False]
        parts = []
        if adds:
            parts.append("ADD " + ", ".join(f"#{n} :room" for n in adds))
        if dels:
            parts.append("DELETE " + ", ".join(f"#{n} :room" for n in dels))
        if not parts:
            return
        self._db.update_item(
            TableName=self._table,
            Key={"pk": {"S": HOME_PK}, "sk": {"S": ROOM_INDEX_SK}},
            UpdateExpression=" ".join(parts),
            ExpressionAttributeNames={f"#{n}": n for n in (*adds, *dels)},
            ExpressionAttributeValues={":room": {"SS": [room_id]}},
        )

    # One read of a room at a time: `job` names it while it is queued or running.
    def claim_room_job(self, room_id: str, job_id: str, seen: str | None) -> bool:
        values: dict[str, Any] = {":job": {"S": job_id}}
        condition = "attribute_exists(pk) AND attribute_not_exists(#job)"
        if seen is not None:
            condition = "attribute_exists(pk) AND (attribute_not_exists(#job) OR #job = :seen)"
            values[":seen"] = {"S": seen}
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression="SET #job = :job",
                ConditionExpression=condition,
                ExpressionAttributeNames={"#job": "job"},
                ExpressionAttributeValues=values,
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return False
            raise
        return True

    def clear_room_job(self, room_id: str, job_id: str) -> None:
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression="REMOVE #job",
                ConditionExpression="#job = :job",
                ExpressionAttributeNames={"#job": "job"},
                ExpressionAttributeValues={":job": {"S": job_id}},
            )
        except ClientError as exc:
            if not _failed_condition(exc):
                raise

    def take_room_read(self, room_id: str, maximum: int) -> str | None:
        """Count one read of this room today. The day it counts on, or None when the room had `maximum` today."""
        day = self.day()
        names = {"#day": "readDay", "#reads": "reads"}
        try:  # the first read of the day starts the count again
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression="SET #day = :today, #reads = :one",
                ConditionExpression="attribute_exists(pk) AND (attribute_not_exists(#day) OR #day <> :today)",
                ExpressionAttributeNames=names,
                ExpressionAttributeValues={":today": {"S": day}, ":one": {"N": "1"}},
            )
            return day
        except ClientError as exc:
            if not _failed_condition(exc):
                raise
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression="ADD #reads :one",
                ConditionExpression="attribute_exists(pk) AND #day = :today AND #reads < :max",
                ExpressionAttributeNames=names,
                ExpressionAttributeValues={":today": {"S": day}, ":one": {"N": "1"}, ":max": {"N": str(maximum)}},
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return None
            raise
        return day

    def give_back_room_read(self, room_id: str, day: str) -> None:
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression="ADD #reads :minus",
                ConditionExpression="#day = :day AND #reads > :zero",
                ExpressionAttributeNames={"#day": "readDay", "#reads": "reads"},
                ExpressionAttributeValues={":minus": {"N": "-1"}, ":day": {"S": day}, ":zero": {"N": "0"}},
            )
        except ClientError as exc:
            if not _failed_condition(exc):
                raise

    def finish_room_read(
        self, room_id: str, job_id: str, last_read: dict[str, Any] | None, usage: dict[str, int]
    ) -> None:
        """After a room read: its summary (None keeps the one there), its token usage, and `job` removed when it
        still names this job. Nothing when the room's photos were deleted meanwhile."""
        update = "ADD inTok :i, outTok :o, calls :c"
        values: dict[str, Any] = {
            ":i": {"N": str(usage.get("inputTokens", 0))},
            ":o": {"N": str(usage.get("outputTokens", 0))},
            ":c": {"N": str(usage.get("calls", 0))},
        }
        if last_read is not None:
            update += " SET lastRead = :lr"
            values[":lr"] = {"S": json.dumps(last_read, separators=(",", ":"))}
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_room_key(room_id),
                UpdateExpression=update,
                ConditionExpression="attribute_exists(pk)",
                ExpressionAttributeValues=values,
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return
            raise
        self.clear_room_job(room_id, job_id)

    # ---- window views (docs/WINDOW-VIEWS.md) -----------------------------------------------------------------
    def get_window(self, window_id: str) -> dict[str, Any] | None:
        """`{"id", "views", "rev", "state"}`, or None when the window never had a view."""
        item = self._db.get_item(TableName=self._table, Key=_window_key(window_id), ConsistentRead=True).get("Item")
        return _window(item) if item else None

    def windows(self) -> list[dict[str, Any]]:
        """Every window with an item, kept or gone, as `get_window` gives it."""
        out: list[dict[str, Any]] = []
        query: QueryInputTypeDef = {
            "TableName": self._table,
            "KeyConditionExpression": "pk = :pk AND begins_with(sk, :prefix)",
            "ExpressionAttributeValues": {":pk": {"S": HOME_PK}, ":prefix": {"S": WINDOW_SK}},
            "ConsistentRead": True,
        }
        while True:
            page = self._db.query(**query)
            out.extend(_window(item) for item in page.get("Items", []))
            if "LastEvaluatedKey" not in page:
                return out
            query["ExclusiveStartKey"] = page["LastEvaluatedKey"]

    def put_window_views(self, window_id: str, views: list[dict[str, Any]], seen_rev: int | None) -> bool:
        """Write the views (state `kept`). `seen_rev` None: only when there is no item yet. False on a conflict."""
        values: dict[str, Any] = {
            ":d": {"S": json.dumps({"views": views}, separators=(",", ":"))},
            ":kept": {"S": "kept"},
            ":one": {"N": "1"},
        }
        if seen_rev is None:
            condition = "attribute_not_exists(pk)"
        else:
            condition = "attribute_exists(pk) AND #rev = :seen"
            values[":seen"] = {"N": str(seen_rev)}
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_window_key(window_id),
                UpdateExpression="SET #doc = :d, #state = :kept ADD #rev :one REMOVE #ttl",
                ConditionExpression=condition,
                ExpressionAttributeNames={"#doc": "doc", "#state": "state", "#rev": "rev", "#ttl": "ttl"},
                ExpressionAttributeValues=values,
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return False
            raise
        return True

    def set_window_gone(self, window_id: str, seen_rev: int) -> bool:
        """Mark a window's views gone (the window left the layout); the item goes three days later."""
        try:
            self._db.update_item(
                TableName=self._table,
                Key=_window_key(window_id),
                UpdateExpression="SET #state = :gone, #ttl = :ttl ADD #rev :one",
                ConditionExpression="attribute_exists(pk) AND #rev = :seen",
                ExpressionAttributeNames={"#state": "state", "#ttl": "ttl", "#rev": "rev"},
                ExpressionAttributeValues={
                    ":gone": {"S": "gone"},
                    ":ttl": {"N": str(int(self._clock.now()) + GONE_ITEM_SECONDS)},
                    ":one": {"N": "1"},
                    ":seen": {"N": str(seen_rev)},
                },
            )
        except ClientError as exc:
            if _failed_condition(exc):
                return False
            raise
        return True

    def delete_window(self, window_id: str) -> None:
        self._db.delete_item(TableName=self._table, Key=_window_key(window_id))
