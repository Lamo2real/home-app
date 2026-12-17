"""Phone pairing for the photo tour (docs/LAYOUT-IMPORT.md "Phone camera").

The computer asks for a pairing code for one scan and shows it as a QR code (`/snap#<code>`). The phone sends
the code with every call; it opens that one scan's photo tour and nothing else.

Items in the single table:
- `PAIR#<sha256(code)>` / `PAIR`   `scanId`, `home`, `createdAt`, `expiresAt` (epoch seconds), `ttl` a day later,
                                   `tourz` (the shot list and the small plan, zlib JSON), `photos` (map
                                   `"<room>_<shot>"` → `{photoId, room, shot}`), `room`/`shot` (where the
                                   phone is), `done`, `connectedAt`, `calls` (every phone call counted),
                                   `stoppedAt` once the owner pressed "Stop" (the item stays, with its photos)
- `SCAN#<id>` / `PAIRING` (a person's: in their `HOME#<home>`)  `hash` of the scan's current pairing, to see and stop it

Only the SHA-256 of the code is stored: the code itself (128 random bits) exists in the QR code, on the phone,
and in the one response that issued it. A new code for the same scan replaces the old one (the old one stops
working at once) and carries the photos taken so far over to it. "Stop" does not delete anything: it marks the
code stopped (and ends it now), so the photos and the place in the tour carry over to the next code too.
"""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import zlib
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.clock import DAY_SECONDS, Clock, iso
from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME, Scope
from home_api.store import failed_condition

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient

# How long a code works, from when it was made. The computer shows a new one (photos kept) after that.
PAIRING_SECONDS = 30 * 60
# New codes one scan may ask for (each "show a new code", and each refresh after 30 minutes).
PAIRINGS_PER_SCAN = 20
# Calls one code may make in all. A full scan (PHOTOS_PER_SCAN, 1000 photos, 3 calls each, plus moving on) needs
# about 3,200.
CALLS_PER_PAIRING = 3500
# The stored shot list and small plan, compressed.
MAX_TOUR_STORED_BYTES = 300_000
CODE_PATTERN = re.compile(r"^[A-Za-z0-9_-]{22}$")  # token_urlsafe(16): 16 random bytes, 22 characters


def new_code() -> str:
    return secrets.token_urlsafe(16)


def hash_code(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def _photos(item: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for value in item.get("photos", {}).get("M", {}).values():
        m = value["M"]
        out.append({"photoId": m["photoId"]["S"], "room": int(m["room"]["N"]), "shot": int(m["shot"]["N"])})
    return sorted(out, key=lambda p: (p["room"], p["shot"]))


def _num(item: dict[str, Any], name: str) -> int:
    return int(item[name]["N"]) if name in item else 0


class Pairing:
    """One pairing as read from the table."""

    def __init__(self, item: dict[str, Any]) -> None:
        self.hash = item["pk"]["S"].removeprefix("PAIR#")
        self.scan_id: str = item["scanId"]["S"]
        self.home: str = item["home"]["S"] if "home" in item else DEFAULT_HOME
        self.expires_at = float(item["expiresAt"]["N"])
        self.connected = "connectedAt" in item
        self.stopped = "stoppedAt" in item
        self.done = bool(item.get("done", {}).get("BOOL", False))
        self.room = _num(item, "room")
        self.shot = _num(item, "shot")
        self.photos = _photos(item)
        self._tourz: bytes = item["tourz"]["B"]

    def tour(self) -> dict[str, Any]:
        data: dict[str, Any] = json.loads(zlib.decompress(self._tourz))
        return data

    def status(self, now: float) -> str:
        if self.stopped:
            return "stopped"
        if now >= self.expires_at:
            return "expired"
        if self.done:
            return "done"
        return "connected" if self.connected else "waiting"

    def view(self, now: float) -> dict[str, Any]:
        """What the owner's computer sees (no code: that is only in the create response)."""
        return {
            "status": self.status(now),
            "expiresAt": iso(self.expires_at),
            "at": {"room": self.room, "shot": self.shot},
            "done": self.done,
            "photos": self.photos,
        }


class PairingStore:
    def __init__(self, client: DynamoDBClient, table: str, clock: Clock, home: str | None = None) -> None:
        self._db = client
        self._table = table
        self._clock = clock
        # The owner's side (create, for_scan, revoke) needs a home; the phone's side finds it on the code's item.
        self._scope = Scope(home)

    def _key(self, code_hash: str) -> dict[str, Any]:
        return {"pk": {"S": f"PAIR#{code_hash}"}, "sk": {"S": "PAIR"}}

    def _pointer(self, scan_id: str) -> dict[str, Any]:
        return self._scope.key(f"SCAN#{scan_id}", "PAIRING")

    def _item(self, code_hash: str) -> dict[str, Any] | None:
        item = self._db.get_item(TableName=self._table, Key=self._key(code_hash), ConsistentRead=True).get("Item")
        return item or None

    def _current_hash(self, scan_id: str) -> str | None:
        item = self._db.get_item(TableName=self._table, Key=self._pointer(scan_id), ConsistentRead=True).get("Item")
        return item["hash"]["S"] if item else None

    # ---- the owner's side -------------------------------------------------------------------------------
    def create(self, scan_id: str, tour: dict[str, Any]) -> tuple[str, Pairing]:
        """A new code for the scan. The scan's old code stops working; its photos and place carry over."""
        tourz = zlib.compress(json.dumps(tour, separators=(",", ":")).encode(), 9)
        if len(tourz) > MAX_TOUR_STORED_BYTES:
            raise ApiError(400, "invalid_request", "The photo tour is too big to send to a phone.")
        now = self._clock.now()
        old_hash = self._current_hash(scan_id)
        old = self._item(old_hash) if old_hash else None
        code = new_code()
        code_hash = hash_code(code)
        item: dict[str, Any] = {
            **self._key(code_hash),
            "scanId": {"S": scan_id},
            "home": {"S": self._scope.home},
            "createdAt": {"S": iso(now)},
            "expiresAt": {"N": str(int(now) + PAIRING_SECONDS)},
            "ttl": {"N": str(int(now) + PAIRING_SECONDS + DAY_SECONDS)},
            "tourz": {"B": tourz},
            "photos": old["photos"] if old and "photos" in old else {"M": {}},
            "room": old["room"] if old and "room" in old else {"N": "0"},
            "shot": old["shot"] if old and "shot" in old else {"N": "0"},
            "calls": {"N": "0"},
        }
        self._db.put_item(TableName=self._table, Item=item, ConditionExpression="attribute_not_exists(pk)")
        self._db.put_item(
            TableName=self._table,
            Item={**self._pointer(scan_id), "hash": {"S": code_hash}, "ttl": item["ttl"]},
        )
        if old_hash:
            self._db.delete_item(TableName=self._table, Key=self._key(old_hash))
        return code, Pairing(item)

    def for_scan(self, scan_id: str) -> Pairing | None:
        code_hash = self._current_hash(scan_id)
        item = self._item(code_hash) if code_hash else None
        return Pairing(item) if item and item["scanId"]["S"] == scan_id else None

    def revoke(self, scan_id: str) -> bool:
        """Stop: the code stops working at once. The photos and the place in the tour stay for the next code."""
        code_hash = self._current_hash(scan_id)
        item = self._item(code_hash) if code_hash else None
        if not code_hash or item is None or "stoppedAt" in item:
            return False
        now = int(self._clock.now())
        ends = min(int(float(item["expiresAt"]["N"])), now)
        try:
            self._db.update_item(
                TableName=self._table,
                Key=self._key(code_hash),
                UpdateExpression="SET #st = :at, #e = :ends",
                ConditionExpression="attribute_exists(pk) AND attribute_not_exists(#st)",
                ExpressionAttributeNames={"#st": "stoppedAt", "#e": "expiresAt"},
                ExpressionAttributeValues={":at": {"S": iso(now)}, ":ends": {"N": str(ends)}},
            )
        except ClientError as exc:
            if failed_condition(exc):
                return False
            raise
        return True

    # ---- the phone's side -------------------------------------------------------------------------------
    def use(self, code: object) -> Pairing:
        """Counts one phone call against the code and returns its pairing. Refuses unknown, stopped and old codes."""
        if not isinstance(code, str) or not CODE_PATTERN.match(code):
            raise _no_pairing()
        code_hash = hash_code(code)
        now = int(self._clock.now())
        try:
            item = self._db.update_item(
                TableName=self._table,
                Key=self._key(code_hash),
                UpdateExpression="ADD #c :one SET #ca = if_not_exists(#ca, :now)",
                ConditionExpression="attribute_exists(pk) AND #e > :now AND #c < :max",
                ExpressionAttributeNames={"#c": "calls", "#ca": "connectedAt", "#e": "expiresAt"},
                ExpressionAttributeValues={
                    ":one": {"N": "1"},
                    ":now": {"N": str(now)},
                    ":max": {"N": str(CALLS_PER_PAIRING)},
                },
                ReturnValues="ALL_NEW",
            )["Attributes"]
        except ClientError as exc:
            if not failed_condition(exc):
                raise
            old = self._item(code_hash)
            if old is None or "stoppedAt" in old:
                raise _no_pairing() from None
            if float(old["expiresAt"]["N"]) <= now:
                raise _expired() from None
            raise ApiError(429, "pairing_busy", "That is a lot of tries. Scan the new code on your computer.") from None
        return Pairing(item)

    def add_photo(self, pairing: Pairing, room: int, shot: int, photo_id: str) -> None:
        """Records a finished photo for one place in the tour (a retake replaces the one before)."""
        self._update(
            pairing,
            "SET #p.#slot = :photo",
            {"#p": "photos", "#slot": f"{room}_{shot}"},
            {":photo": {"M": {"photoId": {"S": photo_id}, "room": {"N": str(room)}, "shot": {"N": str(shot)}}}},
        )

    def move(self, pairing: Pairing, room: int, shot: int, done: bool) -> None:
        """Where the phone is in the tour, and whether the owner said they are done."""
        self._update(
            pairing,
            "SET #r = :r, #s = :s, #d = :d",
            {"#r": "room", "#s": "shot", "#d": "done"},
            {":r": {"N": str(room)}, ":s": {"N": str(shot)}, ":d": {"BOOL": done}},
        )

    def _update(self, pairing: Pairing, update: str, names: dict[str, str], values: dict[str, Any]) -> None:
        try:
            self._db.update_item(
                TableName=self._table,
                Key=self._key(pairing.hash),
                UpdateExpression=update,
                ConditionExpression="attribute_exists(pk) AND #e > :now",
                ExpressionAttributeNames={**names, "#e": "expiresAt"},
                ExpressionAttributeValues={**values, ":now": {"N": str(int(self._clock.now()))}},
            )
        except ClientError as exc:
            if failed_condition(exc):
                raise _no_pairing() from None
            raise


def _no_pairing() -> ApiError:
    return ApiError(404, "no_pairing", "This code does not work any more. Scan the new code on your computer.")


def _expired() -> ApiError:
    return ApiError(410, "pairing_expired", "This code is too old. Scan the new code on your computer.")
