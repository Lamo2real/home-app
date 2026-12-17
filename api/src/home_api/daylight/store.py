"""Daylight settings and the evening's memory in DynamoDB (docs/DAYLIGHT.md "How it runs").

Items under the home's `HOME#<home>`:
- `DAYLIGHT`        DaylightSettings as JSON in `doc`
- `DAYLIGHT#STATE`  the worker's memory as JSON in `doc`, and `lease` (epoch seconds): a run holds it while it acts
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError
from pydantic import ValidationError

from home_api.clock import Clock
from home_api.daylight.plan import Memory
from home_api.homes import DEFAULT_HOME, Scope
from home_api.models import DaylightSettings
from home_api.store import failed_condition

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

SK_SETTINGS = "DAYLIGHT"
SK_STATE = "DAYLIGHT#STATE"
# The homes besides the default one with "follow the daylight" on: what the worker visits.
HOMES_KEY = {"pk": {"S": "DAYLIGHTHOMES"}, "sk": {"S": "INDEX"}}
LEASE_SECONDS = 90.0  # longer than a run (Lambda timeout 60 s)


@dataclass
class State:
    """The worker's memory for one evening (plus the day's Hue call count, which outlives evenings)."""

    evening: int | None = None
    armed_at: float | None = None  # first run that found it dark enough (hysteresis)
    factor_log: float | None = None  # smoothed log10 weather factor
    factor_at: float | None = None
    weather_live: bool = False
    level: float = 0.0  # the ratchet: never goes down within an evening
    acted_level: float | None = None  # the level of the last run that sent what it had to
    rooms_read: bool = False  # the rooms were read from Hue this evening
    last_command_at: float | None = None
    lamps: dict[str, Memory] = field(default_factory=dict)
    calls_day: str = ""
    calls: int = 0
    last_run_at: float | None = None

    def new_evening(self, key: int) -> State:
        return State(evening=key, calls_day=self.calls_day, calls=self.calls, last_run_at=self.last_run_at)

    def hands_off(self) -> list[str]:
        return sorted(k for k, m in self.lamps.items() if m.owner)

    def to_json(self) -> dict[str, Any]:
        return {
            "evening": self.evening,
            "armedAt": self.armed_at,
            "factorLog": self.factor_log,
            "factorAt": self.factor_at,
            "weatherLive": self.weather_live,
            "level": self.level,
            "actedLevel": self.acted_level,
            "roomsRead": self.rooms_read,
            "lastCommandAt": self.last_command_at,
            "lamps": {k: m.to_json() for k, m in self.lamps.items()},
            "callsDay": self.calls_day,
            "calls": self.calls,
            "lastRunAt": self.last_run_at,
        }

    @staticmethod
    def from_json(doc: Any) -> State:
        if not isinstance(doc, dict):
            return State()

        def num(key: str) -> float | None:
            v = doc.get(key)
            return float(v) if isinstance(v, int | float) and not isinstance(v, bool) else None

        evening = doc.get("evening")
        lamps = doc.get("lamps")
        return State(
            evening=int(evening) if isinstance(evening, int) else None,
            armed_at=num("armedAt"),
            factor_log=num("factorLog"),
            factor_at=num("factorAt"),
            weather_live=bool(doc.get("weatherLive")),
            level=min(1.0, max(0.0, num("level") or 0.0)),
            acted_level=num("actedLevel"),
            rooms_read=bool(doc.get("roomsRead")),
            last_command_at=num("lastCommandAt"),
            lamps={str(k): Memory.from_json(v) for k, v in lamps.items()} if isinstance(lamps, dict) else {},
            calls_day=str(doc.get("callsDay") or ""),
            calls=int(num("calls") or 0),
            last_run_at=num("lastRunAt"),
        )


class DaylightStore:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock, home: str | None = None) -> None:
        self._db = client
        self._table = table
        self._clock = clock
        self._scope = Scope(home)

    def _key(self, sk: str) -> dict[str, Any]:
        return {"pk": {"S": self._scope.pk}, "sk": {"S": sk}}

    # ---- settings -------------------------------------------------------------------------------------
    def get_settings(self) -> DaylightSettings:
        item = self._db.get_item(TableName=self._table, Key=self._key(SK_SETTINGS), ConsistentRead=True).get("Item")
        if not item:
            return DaylightSettings()
        try:
            return DaylightSettings.model_validate(json.loads(item["doc"]["S"]))
        except (ValidationError, ValueError, KeyError):
            return DaylightSettings()  # a damaged item turns the feature off rather than failing

    def put_settings(self, settings: DaylightSettings) -> None:
        self._db.put_item(
            TableName=self._table,
            Item={**self._key(SK_SETTINGS), "doc": {"S": json.dumps(settings.out(), separators=(",", ":"))}},
        )
        self.register(settings.enabled)

    # ---- which homes the worker visits ------------------------------------------------------------------
    def homes(self) -> list[str]:
        item = self._db.get_item(TableName=self._table, Key=HOMES_KEY, ConsistentRead=True).get("Item")
        others = item.get("homes", {}).get("SS", []) if item else []
        return [DEFAULT_HOME, *sorted(others)]

    def register(self, enabled: bool) -> None:
        """Add or remove this home from the worker's round (the default home is always on it)."""
        if self._scope.home == DEFAULT_HOME:
            return
        self._db.update_item(
            TableName=self._table,
            Key=HOMES_KEY,
            UpdateExpression=f"{'ADD' if enabled else 'DELETE'} homes :h",
            ExpressionAttributeValues={":h": {"SS": [self._scope.home]}},
        )

    # ---- the evening's memory -------------------------------------------------------------------------
    def get_state(self) -> State:
        item = self._db.get_item(TableName=self._table, Key=self._key(SK_STATE), ConsistentRead=True).get("Item")
        if not item or "doc" not in item:
            return State()
        try:
            return State.from_json(json.loads(item["doc"]["S"]))
        except ValueError:
            return State()

    def take_lease(self) -> bool:
        """Hold the state for one run. False: another run holds it right now."""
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

    def save_state(self, state: State) -> None:
        """Write the memory and give the lease back."""
        self._db.update_item(
            TableName=self._table,
            Key=self._key(SK_STATE),
            UpdateExpression="SET #d = :doc, lease = :zero",
            ExpressionAttributeNames={"#d": "doc"},
            ExpressionAttributeValues={
                ":doc": {"S": json.dumps(state.to_json(), separators=(",", ":"))},
                ":zero": {"N": "0"},
            },
        )
