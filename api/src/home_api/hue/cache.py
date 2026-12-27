"""Fewer calls to the Hue cloud: a shared cache of CLIP resources and a shared back-off after a 429.

Every open app polls GET /api/home, and each answer needs seven CLIP resource types. Asking Hue for all seven
on every poll is what got the home rate limited (Hue answered 429 and the app showed a dead end). So:

- light and grouped_light (what changes when someone flips a switch) are fetched at most every `FAST_SECONDS`;
- room, device, scene, bridge and zigbee_connectivity at most every `SLOW_SECONDS`;
- after a light command or scene recall the fast types are marked dirty, so the next poll fetches them again,
  whichever container answers it: `freshen` reads the shared mark first (one small read, at most once a second);
- after a write to the bridge's own things (a room, zone, scene, device or Hue automation) everything is marked, so
  the next read fetches it again, still in one call;
- what a motion sensor or a button last saw is taken out before anything is kept (Hue's terms bar security use);
- while the bridge searches for new lamps, and after a lamp changes rooms (CONTRACT.md v1.27), the lamps, devices and
  rooms are marked too (`ARRIVAL_TYPES`), so what arrived shows on the next poll and not a minute later;
- when Hue answers 429, nobody calls Hue until the back-off ends: Retry-After when Hue sends it, else 30 s,
  doubling on each 429 in a row up to 5 minutes. A successful fetch ends the back-off.

The cache lives in this container (so a warm container answers most polls without any I/O) and in DynamoDB
(so every container shares the snapshot, the dirty mark and the back-off). DynamoDB items, all under
the home's `HOME#<home>` (one Query reads them together):

- `HUE#RES#<type>`  raw CLIP list as zlib-compressed JSON in `docz`, `fetched` (epoch seconds)
- `HUE#BACKOFF`     `until`, `delay` (seconds), `since` (epoch seconds of the first 429 in a row)
- `HUE#DIRTY`       `at` (epoch seconds of the last light command), `arrived` (of the last lamp search or room
                    move), `changed` (of the last write to the bridge's things)
- `HUE#RESET`       `at` (epoch seconds of the last link, unlink or revoked link): anything fetched before it
                    belonged to another link and is dropped by every container on its next sync

The shared cache is an optimisation: when DynamoDB fails, the container's own copy and Hue still work.
"""

from __future__ import annotations

import json
import zlib
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from botocore.exceptions import BotoCoreError, ClientError

from home_api.clock import Clock
from home_api.homes import Scope
from home_api.log import logger
from home_api.store import failed_condition

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

FAST_TYPES = ("light", "grouped_light")
# What a new lamp, or a lamp in another room, changes.
ARRIVAL_TYPES = ("light", "grouped_light", "device", "room", "zigbee_connectivity", "zone", "bridge_home")
# The field of a resource that says what a sensor saw or which button was pressed: never kept.
READINGS = {"motion": "motion", "button": "button"}
# Hue allows 50 000 cloud calls per app per 24 h. The lights are read in ONE call at most every 6 s: at most
# 14 400 calls a day even with a window open all day, plus one call a minute for the rest.
FAST_SECONDS = 6.0
SLOW_SECONDS = 60.0
# A container that looked at the shared dirty mark this recently does not look again.
DIRTY_LOOK_SECONDS = 1.0
BACKOFF_FIRST = 30.0
BACKOFF_MAX = 300.0
RETRY_AFTER_MAX = 86_400.0  # a used-up daily allowance resets within 24 h
# Per-type items stay far below the 400 KB item cap; anything bigger is kept in this container only.
MAX_STORED_BYTES = 350_000
SK_PREFIX = "HUE#"
SK_RES = "HUE#RES#"
SK_BACKOFF = "HUE#BACKOFF"
SK_DIRTY = "HUE#DIRTY"
SK_RESET = "HUE#RESET"


def _max_age(rtype: str) -> float:
    return FAST_SECONDS if rtype in FAST_TYPES else SLOW_SECONDS


@dataclass
class Entry:
    fetched: float
    data: list[dict[str, Any]]


@dataclass
class Backoff:
    until: float
    delay: float
    since: float


@dataclass
class Snapshot:
    """What this container knows. `looked` is when it last read the shared dirty mark."""

    entries: dict[str, Entry] = field(default_factory=dict)
    backoff: Backoff | None = None
    dirty_at: float = 0.0
    arrived_at: float = 0.0
    changed_at: float = 0.0
    reset_at: float = 0.0
    looked: float = 0.0


class HueCache:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock, home: str | None = None) -> None:
        self._db = client
        self._table = table
        self._clock = clock
        self._scope = Scope(home)
        self.mem = Snapshot()

    # ---- what is due ---------------------------------------------------------------------------------
    def due(self, types: tuple[str, ...]) -> list[str]:
        """Types that must be fetched from Hue now (ignoring any back-off)."""
        now = self._clock.now()
        out: list[str] = []
        for rtype in types:
            entry = self.mem.entries.get(rtype)
            old = entry is None or now - entry.fetched >= _max_age(rtype)
            dirty = entry is not None and (
                (rtype in FAST_TYPES and entry.fetched < self.mem.dirty_at)
                or (rtype in ARRIVAL_TYPES and entry.fetched < self.mem.arrived_at)
                or entry.fetched < self.mem.changed_at
            )
            if old or dirty:
                out.append(rtype)
        return out

    def backing_off(self) -> Backoff | None:
        b = self.mem.backoff
        return b if b is not None and b.until > self._clock.now() else None

    def freshen(self, types: tuple[str, ...]) -> None:
        """Before answering a poll: hear what the other containers did, so `due` is right for all of them.

        A lamp may have been changed through another container a moment ago. This one still holds a young copy from
        before that, so its own `due` would say there is nothing to fetch and the poll would show the old lamp.
        """
        if self.backing_off() is not None:
            return  # nobody asks Hue now, and the answer says it is stale
        if self._clock.now() - self.mem.looked >= DIRTY_LOOK_SECONDS and not self.due(types):
            self._look_for_dirty()
        if self.due(types):
            self.sync()  # another container may have fetched it already, or started a back-off

    def _look_for_dirty(self) -> None:
        """Only the dirty mark: a full `sync` would read every snapshot on every poll. Errors are logged and ignored."""
        self.mem.looked = self._clock.now()
        try:
            item = self._db.get_item(
                TableName=self._table,
                Key={"pk": {"S": self._scope.pk}, "sk": {"S": SK_DIRTY}},
                ConsistentRead=True,
            ).get("Item")
            if item:
                self._hear(item)
        except (ClientError, BotoCoreError, ValueError, KeyError) as exc:
            logger.warning("hue cache read failed", extra={"errorType": type(exc).__name__})

    def _hear(self, item: dict[str, Any]) -> None:
        """The marks of the `HUE#DIRTY` item. Any one may be the only one there."""
        if "at" in item:
            self.mem.dirty_at = max(self.mem.dirty_at, float(item["at"]["N"]))
        if "arrived" in item:
            self.mem.arrived_at = max(self.mem.arrived_at, float(item["arrived"]["N"]))
        if "changed" in item:
            self.mem.changed_at = max(self.mem.changed_at, float(item["changed"]["N"]))

    def sync(self) -> None:
        """Merge DynamoDB into this container's copy (newer wins). Errors are logged and ignored."""
        try:
            items = self._query()
        except (ClientError, BotoCoreError, ValueError, KeyError, zlib.error) as exc:
            logger.warning("hue cache read failed", extra={"errorType": type(exc).__name__})
            return
        backoff: Backoff | None = None
        for item in items:
            if item["sk"]["S"] == SK_RESET:
                self.mem.reset_at = max(self.mem.reset_at, float(item["at"]["N"]))
        for item in items:
            sk = item["sk"]["S"]
            if sk.startswith(SK_RES):
                rtype = sk[len(SK_RES) :]
                fetched = float(item["fetched"]["N"])
                mine = self.mem.entries.get(rtype)
                if fetched > self.mem.reset_at and (mine is None or fetched > mine.fetched):
                    data = json.loads(zlib.decompress(item["docz"]["B"]))
                    if isinstance(data, list):
                        self.mem.entries[rtype] = Entry(fetched, [d for d in data if isinstance(d, dict)])
            elif sk == SK_BACKOFF:
                backoff = Backoff(float(item["until"]["N"]), float(item["delay"]["N"]), float(item["since"]["N"]))
            elif sk == SK_DIRTY:
                self._hear(item)
        # A link change elsewhere: what this container still holds belongs to the old link.
        self.mem.entries = {k: e for k, e in self.mem.entries.items() if e.fetched > self.mem.reset_at}
        # DynamoDB is the shared truth for the back-off: another container may have ended it.
        self.mem.backoff = backoff
        self.mem.looked = self._clock.now()

    def _query(self) -> list[dict[str, Any]]:
        pages = self._db.get_paginator("query").paginate(
            TableName=self._table,
            KeyConditionExpression="pk = :pk AND begins_with(sk, :prefix)",
            ExpressionAttributeValues={":pk": {"S": self._scope.pk}, ":prefix": {"S": SK_PREFIX}},
        )
        return [item for page in pages for item in page.get("Items", [])]

    # ---- updates -------------------------------------------------------------------------------------
    def save(self, rtype: str, data: list[dict[str, Any]], fetched: float) -> None:
        if fetched <= self.mem.reset_at:
            return  # asked before the link changed: it belongs to the old link
        if reading := READINGS.get(rtype):
            data = [{k: v for k, v in item.items() if k != reading} for item in data]
        self.mem.entries[rtype] = Entry(fetched, data)
        docz = zlib.compress(json.dumps(data, separators=(",", ":")).encode(), 6)
        if len(docz) > MAX_STORED_BYTES:
            logger.warning("hue cache item too large to share", extra={"resource": rtype, "bytes": len(docz)})
            return
        self._put(
            {
                "sk": {"S": SK_RES + rtype},
                "docz": {"B": docz},
                "fetched": {"N": repr(float(fetched))},
            }
        )

    def rate_limited(self, retry_after: float | None) -> Backoff:
        """Hue answered 429: start (or lengthen) the back-off and share it."""
        now = self._clock.now()
        prev = self.mem.backoff
        if retry_after is not None and retry_after > 0:
            delay = min(retry_after, RETRY_AFTER_MAX)
        elif prev is not None and prev.until > now - 2 * BACKOFF_MAX:
            delay = min(max(prev.delay, BACKOFF_FIRST / 2) * 2, BACKOFF_MAX)
        else:
            delay = BACKOFF_FIRST
        since = prev.since if prev is not None and prev.until > now - 2 * BACKOFF_MAX else now
        backoff = Backoff(now + delay, delay, since)
        self.mem.backoff = backoff
        logger.warning("hue rate limited, backing off", extra={"delay": delay})
        self._put(
            {
                "sk": {"S": SK_BACKOFF},
                "until": {"N": repr(backoff.until)},
                "delay": {"N": repr(backoff.delay)},
                "since": {"N": repr(backoff.since)},
            }
        )
        return backoff

    def recovered(self) -> None:
        """A fetch worked: end any back-off (here and for every container)."""
        ended = self.mem.backoff
        if ended is None:
            return
        self.mem.backoff = None
        try:
            # Only the back-off this container read: a newer 429 from another container stays in force.
            self._db.delete_item(
                TableName=self._table,
                Key={"pk": {"S": self._scope.pk}, "sk": {"S": SK_BACKOFF}},
                ConditionExpression="#u = :u",
                ExpressionAttributeNames={"#u": "until"},
                ExpressionAttributeValues={":u": {"N": repr(ended.until)}},
            )
        except ClientError as exc:
            if not failed_condition(exc):
                logger.warning("hue cache write failed", extra={"errorType": type(exc).__name__})
        except BotoCoreError as exc:
            logger.warning("hue cache write failed", extra={"errorType": type(exc).__name__})

    def forget(self) -> None:
        """Hue was linked, unlinked or refused the link: nothing cached belongs to the current link.

        The back-off stays: Hue's limit is not reset by linking again.
        """
        at = self._clock.now()
        self.mem.entries = {}
        self.mem.reset_at = at
        self._put({"sk": {"S": SK_RESET}, "at": {"N": repr(at)}})

    def mark_lights_dirty(self) -> None:
        """A light command or scene recall went out: the next poll fetches lights again."""
        self.mem.dirty_at = self._mark("at")

    def mark_arrived(self) -> None:
        """A lamp search is running, or a lamp changed rooms: the next poll fetches lamps, devices and rooms."""
        self.mem.arrived_at = self._mark("arrived")

    def mark_changed(self) -> None:
        """A room, zone, scene, device or Hue automation was written: the next read fetches it again."""
        self.mem.changed_at = self._mark("changed")

    def _mark(self, name: str) -> float:
        """Write one mark of the `HUE#DIRTY` item and leave the other as it is."""
        at = self._clock.now()
        try:
            self._db.update_item(
                TableName=self._table,
                Key={"pk": {"S": self._scope.pk}, "sk": {"S": SK_DIRTY}},
                UpdateExpression="SET #m = :at",
                ExpressionAttributeNames={"#m": name},
                ExpressionAttributeValues={":at": {"N": repr(at)}},
            )
        except (ClientError, BotoCoreError) as exc:
            logger.warning("hue cache write failed", extra={"errorType": type(exc).__name__})
        return at

    def _put(self, attrs: dict[str, Any]) -> None:
        try:
            self._db.put_item(TableName=self._table, Item={"pk": {"S": self._scope.pk}, **attrs})
        except (ClientError, BotoCoreError) as exc:
            logger.warning("hue cache write failed", extra={"errorType": type(exc).__name__})
