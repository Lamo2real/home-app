"""Daylight settings and the evening's memory in DynamoDB (docs/DAYLIGHT.md "How it runs").

Items under the home's `HOME#<home>`:
- `DAYLIGHT`        DaylightSettings as JSON in `doc`, `pressedAt` (epoch seconds: the last press of Automatic)
                    `offAtSaved` and `cycleSaved` (epoch seconds: when the off time, and My day, last changed)
- `DAYLIGHT#STATE`  the worker's memory as JSON in `doc`, and `lease` (epoch seconds): a run holds it while it acts
- `DAYLIGHT#AUTO`   Automatic's memory as JSON in `doc` (CONTRACT v1.33); written under the same lease
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError
from pydantic import ValidationError

from home_api.clock import Clock
from home_api.daylight.follow import LampState
from home_api.daylight.plan import Memory
from home_api.homes import DEFAULT_HOME, Scope
from home_api.models import DaylightSettings
from home_api.store import failed_condition

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

SK_SETTINGS = "DAYLIGHT"
SK_STATE = "DAYLIGHT#STATE"
SK_AUTO = "DAYLIGHT#AUTO"
# The homes besides the default one with "follow the daylight" or Automatic on: what the worker visits.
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


def _num(doc: dict[str, Any], key: str) -> float | None:
    v = doc.get(key)
    return float(v) if isinstance(v, int | float) and not isinstance(v, bool) else None


@dataclass
class AutoState:
    """What Automatic remembers from look to look."""

    day: int | None = None  # the local day, which begins at 04:00
    taken_press: float | None = None  # the last press that reached every lamp
    factor_log: float | None = None  # smoothed log10 weather factor
    share: float | None = None  # smoothed sunshine share
    weather_at: float | None = None
    armed_at: float | None = None  # first look that found it dark enough for dusk
    dusk_day: int | None = None  # the day dusk was confirmed
    lamps: dict[str, LampState] = field(default_factory=dict)
    calls_day: str = ""
    calls: int = 0
    last_command_at: float | None = None
    last_full_read: float | None = None
    shown_brightness: int | None = None
    shown_mirek: int | None = None
    shown_at: float | None = None
    off_done: int | None = None  # the last off time that reached every lamp (v1.35)
    taken_cycle: float | None = None  # the last change of My day that reached every lamp

    def held(self) -> list[str]:
        return sorted(k for k, m in self.lamps.items() if m.held)

    def following(self) -> int:
        return sum(
            1
            for m in self.lamps.values()
            if not m.held and not m.gone and m.last is not None and (m.last.brightness, m.last.mirek) != (None, None)
        )

    def to_json(self) -> dict[str, Any]:
        return {
            "day": self.day,
            "takenPress": self.taken_press,
            "factorLog": self.factor_log,
            "share": self.share,
            "weatherAt": self.weather_at,
            "armedAt": self.armed_at,
            "duskDay": self.dusk_day,
            "lamps": {k: m.to_json() for k, m in self.lamps.items()},
            "callsDay": self.calls_day,
            "calls": self.calls,
            "lastCommandAt": self.last_command_at,
            "lastFullRead": self.last_full_read,
            "shownBrightness": self.shown_brightness,
            "shownMirek": self.shown_mirek,
            "shownAt": self.shown_at,
            "offDone": self.off_done,
            "takenCycle": self.taken_cycle,
        }

    @staticmethod
    def from_json(doc: Any) -> AutoState:
        if not isinstance(doc, dict):
            return AutoState()

        def whole(key: str) -> int | None:
            v = _num(doc, key)
            return None if v is None else int(v)

        lamps = doc.get("lamps")
        return AutoState(
            day=whole("day"),
            taken_press=_num(doc, "takenPress"),
            factor_log=_num(doc, "factorLog"),
            share=_num(doc, "share"),
            weather_at=_num(doc, "weatherAt"),
            armed_at=_num(doc, "armedAt"),
            dusk_day=whole("duskDay"),
            lamps={str(k): LampState.from_json(v) for k, v in lamps.items()} if isinstance(lamps, dict) else {},
            calls_day=str(doc.get("callsDay") or ""),
            calls=whole("calls") or 0,
            last_command_at=_num(doc, "lastCommandAt"),
            last_full_read=_num(doc, "lastFullRead"),
            shown_brightness=whole("shownBrightness"),
            shown_mirek=whole("shownMirek"),
            shown_at=_num(doc, "shownAt"),
            off_done=whole("offDone"),
            taken_cycle=_num(doc, "takenCycle"),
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

    def put_settings(
        self,
        settings: DaylightSettings,
        pressed_at: float | None = None,
        off_saved: float | None = None,
        cycle_saved: float | None = None,
    ) -> None:
        """Save. `pressed_at` marks a press of Automatic, `off_saved` a new off time, `cycle_saved` a changed My
        day; else the stored ones stay."""
        update = "SET #d = :doc"
        values: dict[str, Any] = {":doc": {"S": json.dumps(settings.out(), separators=(",", ":"))}}
        if pressed_at is not None:
            update += ", pressedAt = :at"
            values[":at"] = {"N": repr(float(pressed_at))}
        if off_saved is not None:
            update += ", offAtSaved = :off"
            values[":off"] = {"N": repr(float(off_saved))}
        if cycle_saved is not None:
            update += ", cycleSaved = :cycle"
            values[":cycle"] = {"N": repr(float(cycle_saved))}
        self._db.update_item(
            TableName=self._table,
            Key=self._key(SK_SETTINGS),
            UpdateExpression=update,
            ExpressionAttributeNames={"#d": "doc"},
            ExpressionAttributeValues=values,
        )
        self.register(settings.active)

    def get_pressed_at(self) -> float | None:
        return self.get_marks()[0]

    def get_marks(self) -> tuple[float | None, float | None, float | None]:
        """When Automatic was last pressed, and when the off time and My day last changed."""
        item = self._db.get_item(TableName=self._table, Key=self._key(SK_SETTINGS), ConsistentRead=True).get("Item")

        def at(name: str) -> float | None:
            return float(item[name]["N"]) if item and name in item else None

        return at("pressedAt"), at("offAtSaved"), at("cycleSaved")

    # ---- Automatic's memory ---------------------------------------------------------------------------
    def get_auto(self) -> AutoState:
        item = self._db.get_item(TableName=self._table, Key=self._key(SK_AUTO), ConsistentRead=True).get("Item")
        if not item or "doc" not in item:
            return AutoState()
        try:
            return AutoState.from_json(json.loads(item["doc"]["S"]))
        except (ValueError, TypeError):
            return AutoState()

    def save_auto(self, state: AutoState) -> None:
        self._db.put_item(
            TableName=self._table,
            Item={**self._key(SK_AUTO), "doc": {"S": json.dumps(state.to_json(), separators=(",", ":"))}},
        )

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

    def release_lease(self) -> None:
        """Give the lease back with the memory as it was."""
        self._db.update_item(
            TableName=self._table,
            Key=self._key(SK_STATE),
            UpdateExpression="SET lease = :zero",
            ExpressionAttributeValues={":zero": {"N": "0"}},
        )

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
