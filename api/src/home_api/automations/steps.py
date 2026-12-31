"""What an automation sends: fade values, what of them a lamp can take, which lamps are meant, and whether somebody
else changed one (docs/HUE.md "Automations on the server"). Pure."""

from __future__ import annotations

import json
import math
from collections.abc import Collection
from typing import Any

from home_api.models import AutoTargets, HomeState, LightCommand, LightOut, RoomOut

WAKE_FROM_MIREK = 454  # warm, at the start of a wake up
WAKE_TO_MIREK = 370  # ~2700 K, when the owner chose no white
NIGHTLIGHT: dict[str, Any] = {"brightness": 5.0, "mirek": 454}
HOME_GROUP = "home"
OFF_MS = 400  # how long a lamp of `off_light_ids` takes to go off

Values = dict[str, Any]  # a LightTarget as plain data: on, brightness, mirek, xy, gradient, effect


def progress(start: float, end: float, now: float) -> float:
    if end <= start:
        return 1.0
    return min(1.0, max(0.0, (now - start) / (end - start)))


def _between(a: float, b: float, p: float) -> float:
    return a + (b - a) * p


def wake_values(p: float, brightness: float, mirek: int | None) -> Values:
    to = mirek if mirek is not None else WAKE_TO_MIREK
    return {
        "on": True,
        "brightness": round(max(1.0, _between(1.0, brightness, p)), 1),
        "mirek": round(_between(WAKE_FROM_MIREK, to, p)),
    }


def sleep_values(p: float, start_brightness: float, start_mirek: int | None, nightlight: bool) -> Values:
    floor = float(NIGHTLIGHT["brightness"]) if nightlight else 1.0
    start = start_mirek if start_mirek is not None else WAKE_TO_MIREK
    return {
        "brightness": round(max(1.0, _between(start_brightness, min(floor, start_brightness), p)), 1),
        "mirek": round(_between(start, WAKE_FROM_MIREK, p)),
    }


def fit(lamp: LightOut, values: Values) -> Values | None:
    """What of `values` this lamp can take, its white kept inside its range. None: nothing."""
    out: Values = {}
    if values.get("on") is not None:
        out["on"] = values["on"]
    if values.get("brightness") is not None and lamp["supports"]["dimming"]:
        out["brightness"] = values["brightness"]
    if values.get("gradient") is not None and "gradient" in lamp:
        out["gradient"] = values["gradient"]
    elif values.get("xy") is not None and lamp["supports"]["color"]:
        out["xy"] = values["xy"]
    elif values.get("mirek") is not None and lamp["supports"]["ct"]:
        low, high = lamp["mirekRange"]
        out["mirek"] = min(high, max(low, int(values["mirek"])))
    effect = values.get("effect")
    if effect is not None and effect.get("name") in lamp.get("effects", []):
        out["effect"] = effect
    return out or None


def command(target_id: str, values: Values, transition_ms: int | None, group: bool = False) -> LightCommand:
    """A command with any fade length: the 60 s ceiling is for the app's requests, the bridge takes longer ones."""
    cmd = LightCommand.model_validate(
        {"target": {"type": "grouped_light" if group else "light", "id": target_id}, **values}
    )
    return cmd if transition_ms is None else cmd.model_copy(update={"transition_ms": max(0, int(transition_ms))})


def _groups(home: HomeState) -> dict[str, RoomOut]:
    return {g["id"]: g for g in [*home.get("hueZones", []), *home["rooms"]]}


def resolve(home: HomeState, zones: dict[str, list[str]], targets: AutoTargets) -> list[LightOut]:
    """The lamps meant, once each: Hue rooms and zones, Lumen zones, 'home', and lamps by id, without those that go
    off (`off_light_ids`). What is not there any more is skipped."""
    lamps = {lamp["id"]: lamp for lamp in home["lights"]}
    groups = _groups(home)
    wanted: list[str] = []
    for group_id in targets.group_ids:
        if group_id == HOME_GROUP:
            wanted.extend(lamps)
        elif group_id in groups:
            wanted.extend(groups[group_id]["lightIds"])
        else:
            wanted.extend(zones.get(group_id, []))
    wanted.extend(targets.light_ids)
    away = set(targets.off_light_ids or [])
    return [lamps[i] for i in dict.fromkeys(wanted) if i in lamps and i not in away]


def offs(home: HomeState, targets: AutoTargets, done: Collection[str] = ()) -> list[tuple[list[str], LightCommand]]:
    """The commands that switch off the lamps of `off_light_ids` that are on, without those `done` already. One group
    command where a whole Hue room, zone or home is among them, the largest first."""
    away = {light_id for light_id in targets.off_light_ids or [] if light_id not in done}
    # (One without power is still told as on, and would refuse: nothing waits for it.)
    left = [lamp["id"] for lamp in home["lights"] if lamp["on"] and lamp["reachable"] and lamp["id"] in away]
    if not left:
        return []
    groups = [(home.get("allGroupedLightId"), [lamp["id"] for lamp in home["lights"]])]
    groups += [(group.get("groupedLightId"), group["lightIds"]) for group in _groups(home).values()]
    out: list[tuple[list[str], LightCommand]] = []
    for grouped_id, members in sorted(groups, key=lambda group: -len(group[1])):
        lit = [light_id for light_id in left if light_id in members]
        if grouped_id and len(lit) > 1 and away.issuperset(members):
            out.append((lit, command(grouped_id, {"on": False}, OFF_MS, group=True)))
            left = [light_id for light_id in left if light_id not in lit]
    return out + [([light_id], command(light_id, {"on": False}, OFF_MS)) for light_id in left]


def commands(
    home: HomeState, targets: AutoTargets | None, values: dict[str, Values], transition_ms: int | None
) -> list[tuple[list[str], LightCommand]]:
    """The commands for `values` (light id -> what it gets), each with the lamps it covers. A whole Hue room, zone or
    home that gets one plain state is one group command; the rest go lamp by lamp."""
    left = dict(values)
    out: list[tuple[list[str], LightCommand]] = []
    if targets is not None:
        groups = _groups(home)
        for group_id in targets.group_ids:
            if group_id == HOME_GROUP:
                grouped_id = home.get("allGroupedLightId")
                members = [lamp["id"] for lamp in home["lights"]]
            elif group_id in groups:
                grouped_id = groups[group_id].get("groupedLightId")
                members = groups[group_id]["lightIds"]
            else:
                continue
            if not grouped_id or len(members) < 2 or any(m not in left for m in members):
                continue
            first = left[members[0]]
            if "gradient" in first or "effect" in first:
                continue
            if len({json.dumps(left[m], sort_keys=True) for m in members}) != 1:
                continue
            out.append((list(members), command(grouped_id, first, transition_ms, group=True)))
            for member in members:
                del left[member]
    out.extend(([light_id], command(light_id, v, transition_ms)) for light_id, v in left.items())
    return out


def differs(lamp: LightOut, sent: Values) -> bool:
    """Somebody else changed it: what it shows is not what was last sent."""
    if "brightness" in sent and abs(lamp["brightness"] - float(sent["brightness"])) > 3:
        return True
    if "mirek" in sent and (lamp["mirek"] is None or abs(lamp["mirek"] - int(sent["mirek"])) > 15):
        return True
    if "xy" in sent:
        xy = lamp["xy"]
        if xy is None or math.dist((xy["x"], xy["y"]), (sent["xy"]["x"], sent["xy"]["y"])) > 0.03:
            return True
    return False
