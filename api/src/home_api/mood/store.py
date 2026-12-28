"""Mood jobs and their daily limit in DynamoDB (CONTRACT.md v1.29 "Stored").

- `HOME#<home>` / `MOODJOB#<id>`    `status`, the job as JSON in `doc`, what goes to the model in `input`, `ttl` a day
- `HOME#<home>` / `MOODUSER#<day>`  `asked`: this home's ideas that UTC day, `ttl` two days
- `MOODDAY#<day>` / `MOODDAY`       `asked`: the ideas of every home but the first, `ttl` two days

The import worker's role has GetItem and UpdateItem only, and that is all it needs here.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.clock import DAY_SECONDS, Clock, utc_day
from home_api.homes import DEFAULT_HOME, Scope
from home_api.store import failed_condition

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

# Ideas a UTC day: the first home, any other home, and everybody together. The first home's are set aside: the other
# homes share what is left, so no number of sign-ups can use them up.
OWNER_PER_DAY = 20
PERSON_PER_DAY = 5
ALL_PER_DAY = 100
OTHERS_PER_DAY = ALL_PER_DAY - OWNER_PER_DAY


class MoodStore:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock, home: str | None = None) -> None:
        self._db = client
        self._table = table
        self._clock = clock
        self._scope = Scope(home)

    # ---- the daily limit ----------------------------------------------------------------------------------
    def _home_key(self, day: str) -> dict[str, Any]:
        return {"pk": {"S": self._scope.pk}, "sk": {"S": f"MOODUSER#{day}"}}

    def _day_key(self, day: str) -> dict[str, Any]:
        return {"pk": {"S": f"MOODDAY#{day}"}, "sk": {"S": "MOODDAY"}}

    def take(self) -> str | None:
        """Hold one of today's ideas. The day it counts on (to give it back), or None when none are left."""
        day = utc_day(self._clock.now())
        first = self._scope.home == DEFAULT_HOME
        if not self._count(self._home_key(day), OWNER_PER_DAY if first else PERSON_PER_DAY):
            return None
        if not first and not self._count(self._day_key(day), OTHERS_PER_DAY):
            self._uncount(self._home_key(day))
            return None
        return day

    def give_back(self, day: str) -> None:
        self._uncount(self._home_key(day))
        if self._scope.home != DEFAULT_HOME:
            self._uncount(self._day_key(day))

    def _count(self, key: dict[str, Any], maximum: int) -> bool:
        try:
            self._db.update_item(
                TableName=self._table,
                Key=key,
                UpdateExpression="ADD asked :one SET #t = :ttl",
                ConditionExpression="attribute_not_exists(asked) OR asked < :max",
                ExpressionAttributeNames={"#t": "ttl"},
                ExpressionAttributeValues={
                    ":one": {"N": "1"},
                    ":max": {"N": str(maximum)},
                    ":ttl": {"N": str(int(self._clock.now()) + 2 * DAY_SECONDS)},
                },
            )
        except ClientError as exc:
            if failed_condition(exc):
                return False
            raise
        return True

    def _uncount(self, key: dict[str, Any]) -> None:
        try:
            self._db.update_item(
                TableName=self._table,
                Key=key,
                UpdateExpression="ADD asked :minus",
                ConditionExpression="asked > :zero",
                ExpressionAttributeValues={":minus": {"N": "-1"}, ":zero": {"N": "0"}},
            )
        except ClientError as exc:
            if not failed_condition(exc):
                raise

    # ---- jobs -------------------------------------------------------------------------------------------
    def _job_key(self, job_id: str) -> dict[str, Any]:
        return {"pk": {"S": self._scope.pk}, "sk": {"S": f"MOODJOB#{job_id}"}}

    def create(self, job: dict[str, Any], job_input: dict[str, Any]) -> None:
        self._db.put_item(
            TableName=self._table,
            Item={
                **self._job_key(job["id"]),
                "status": {"S": job["status"]},
                "doc": {"S": json.dumps(job, separators=(",", ":"))},
                "input": {"S": json.dumps(job_input, separators=(",", ":"))},
                "ttl": {"N": str(int(self._clock.now()) + DAY_SECONDS)},
            },
            ConditionExpression="attribute_not_exists(pk)",
        )

    def get(self, job_id: str) -> tuple[dict[str, Any], dict[str, Any]] | None:
        """The job and its input."""
        item = self._db.get_item(TableName=self._table, Key=self._job_key(job_id), ConsistentRead=True).get("Item")
        if not item or int(item["ttl"]["N"]) < self._clock.now():
            return None
        return json.loads(item["doc"]["S"]), json.loads(item["input"]["S"])

    def save(self, job: dict[str, Any], expect: str) -> bool:
        """Write the job, only while its stored status is `expect`."""
        try:
            self._db.update_item(
                TableName=self._table,
                Key=self._job_key(job["id"]),
                UpdateExpression="SET #s = :s, #d = :d",
                ConditionExpression="#s = :e",
                ExpressionAttributeNames={"#s": "status", "#d": "doc"},
                ExpressionAttributeValues={
                    ":s": {"S": job["status"]},
                    ":d": {"S": json.dumps(job, separators=(",", ":"))},
                    ":e": {"S": expect},
                },
            )
        except ClientError as exc:
            if failed_condition(exc):
                return False
            raise
        return True
