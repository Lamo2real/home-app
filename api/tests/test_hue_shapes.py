"""CLIP bodies and shapes of CONTRACT.md v1.29 (docs/HUE.md): commands and their pacing, gradients and effects,
zones, scenes, rooms and devices. Pure: nothing here talks to Hue, mocked or not."""

from __future__ import annotations

from itertools import pairwise
from typing import Any

import httpx
import pytest
from pydantic import ValidationError

from home_api.hue import devices, groups, scene_changes
from home_api.hue.cache import HueCache
from home_api.hue.client import HueApiError
from home_api.hue.commands import CommandSender, command_body
from home_api.hue.lamps import said_no
from home_api.hue.normalise import normalise
from home_api.models import GroupChange, HueSceneChange, LightCommand, LightTarget, PowerUp, SearchRequest

from .conftest import TABLE, FakeClock


def command(target_type: str = "light", target_id: str = "l1", **values: Any) -> LightCommand:
    return LightCommand.model_validate({"target": {"type": target_type, "id": target_id}, **values})


POINTS = [{"x": 0.6, "y": 0.3}, {"x": 0.2, "y": 0.2}]


# ---- commands ---------------------------------------------------------------------------------------------------
def test_plain_command_is_as_before() -> None:
    assert command_body(command(on=True, brightness=40)) == {
        "on": {"on": True},
        "dimming": {"brightness": 40},
        "dynamics": {"duration": 400},
    }


def test_gradient_effect_timed_effect_and_alert() -> None:
    gradient = command_body(command(gradient={"points": POINTS, "mode": "segmented_palette"}))
    assert gradient["gradient"] == {
        "points": [{"color": {"xy": POINTS[0]}}, {"color": {"xy": POINTS[1]}}],
        "mode": "segmented_palette",
    }
    effect = command(effect={"name": "candle", "speed": 0.5, "mirek": 400})
    assert command_body(effect, effects_v2=True)["effects_v2"] == {
        "action": {"effect": "candle", "parameters": {"color_temperature": {"mirek": 400}, "speed": 0.5}}
    }
    assert command_body(effect)["effects"] == {"effect": "candle"}
    stop = command_body(command(effect={"name": "no_effect", "speed": 1}), effects_v2=True)
    assert stop["effects_v2"] == {"action": {"effect": "no_effect"}}
    sunrise = command_body(command(on=True, timedEffect={"name": "sunrise", "durationMs": 60_000}))
    assert sunrise["timed_effects"] == {"effect": "sunrise", "duration": 60_000}
    assert command_body(command(alert="breathe")) == {"alert": {"action": "breathe"}}


@pytest.mark.parametrize(
    "values",
    [
        {},
        {"transitionMs": 100},
        {"gradient": {"points": POINTS[:1]}},
        {"gradient": {"points": POINTS * 3}},
        {"timedEffect": {"name": "sunrise"}},
        {"timedEffect": {"name": "sunset", "durationMs": 999}},
        {"effect": {"name": "No Such"}},
        {"alert": "blink"},
    ],
)
def test_commands_that_are_refused(values: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        command(**values)


@pytest.mark.parametrize("field", ["gradient", "effect", "timedEffect"])
def test_lamp_only_fields_are_not_for_groups(field: str) -> None:
    value = {
        "gradient": {"points": POINTS},
        "effect": {"name": "candle"},
        "timedEffect": {"name": "no_effect"},
    }[field]
    with pytest.raises(ValidationError):
        command("grouped_light", **{field: value})


# ---- pacing -----------------------------------------------------------------------------------------------------
class FakeClient:
    """Stands where HueClient stands in CommandSender: records when each command went."""

    def __init__(self, clock: FakeClock) -> None:
        self.clock = clock
        self.sent: list[tuple[float, str]] = []

    def request(self, method: str, path: str, body: Any, deadline: float | None = None) -> httpx.Response:
        self.sent.append((round(self.clock.monotonic() - 1000.0, 3), path))
        return httpx.Response(200, json={"data": [], "errors": []})


def send(commands: list[LightCommand]) -> tuple[list[tuple[float, str]], list[bool]]:
    clock = FakeClock()
    client = FakeClient(clock)
    results = CommandSender(client, clock).send(commands)  # type: ignore[arg-type]
    return client.sent, [r["ok"] for r in results]


def test_a_second_between_group_commands_and_100_ms_between_lamps() -> None:
    sent, oks = send(
        [command("grouped_light", "g1", on=True), command(on=True), command("grouped_light", "g2", on=True)]
    )
    assert [at for at, _ in sent] == [0.0, 0.1, 1.0]
    assert all(oks)


def test_many_groups_give_up_the_second_so_that_the_last_command_is_still_sent() -> None:
    sent, oks = send([command("grouped_light", f"g{i}", on=True) for i in range(30)])
    assert len(sent) == 30
    assert all(oks)
    assert sent[-1][1] == "grouped_light/g29"
    assert sent[-1][0] < 9.0  # inside the batch's 10 s
    gaps = [round(b[0] - a[0], 3) for a, b in pairwise(sent)]
    assert min(gaps) >= 0.1


# ---- what the bridge says ---------------------------------------------------------------------------------------
def light_resource(**extra: Any) -> dict[str, Any]:
    return {
        "id": "l1",
        "owner": {"rid": "d1", "rtype": "device"},
        "metadata": {"name": "Strip", "archetype": "hue_lightstrip"},
        "on": {"on": True},
        "dimming": {"brightness": 50},
        **extra,
    }


def test_normalise_gives_the_new_fields_only_where_the_lamp_has_them() -> None:
    plain = normalise({"light": [light_resource()]}, "t")["lights"][0]
    assert not {"gradient", "effects", "effectColour", "timedEffects", "powerUp", "connectivity"} & set(plain)
    full = light_resource(
        gradient={"points": [{"color": {"xy": POINTS[0]}}], "mode": "random_pixelated", "points_capable": 9},
        effects_v2={
            "action": {"effect_values": ["no_effect", "candle", "fire"]},
            "status": {"effect": "fire", "parameters": {"speed": 0.25}},
        },
        timed_effects={"effect_values": ["no_effect", "sunrise", "sunset"]},
        powerup={"preset": "custom", "on": {"mode": "on", "on": {"on": False}}},
    )
    resources = {"light": [full], "zigbee_connectivity": [{"owner": {"rid": "d1"}, "status": "connectivity_issue"}]}
    lamp = normalise(resources, "t")["lights"][0]
    assert lamp["gradient"]["maxPoints"] == 5
    assert lamp["gradient"]["mode"] == "random_pixelated"
    assert lamp["effects"] == ["candle", "fire"]
    assert lamp["effect"] == {"name": "fire", "speed": 0.25}
    assert lamp["effectColour"] is True
    old = normalise({"light": [light_resource(effects={"effect_values": ["candle"], "status": "no_effect"})]}, "t")
    assert old["lights"][0]["effects"] == ["candle"] and "effectColour" not in old["lights"][0]
    assert lamp["timedEffects"] == ["sunrise", "sunset"]
    assert lamp["powerUp"] == {"preset": "custom", "on": "off"}
    assert lamp["connectivity"] == "connectivity_issue"
    assert lamp["reachable"] is False


def test_zones_the_whole_home_and_timed_scenes() -> None:
    state = normalise(
        {
            "light": [light_resource()],
            "zone": [
                {
                    "id": "z1",
                    "metadata": {"name": "Downstairs", "archetype": "other"},
                    "children": [{"rid": "l1", "rtype": "light"}, {"rid": "gone", "rtype": "light"}],
                    "services": [{"rid": "gz", "rtype": "grouped_light"}],
                }
            ],
            "bridge_home": [{"services": [{"rid": "all", "rtype": "grouped_light"}]}],
            "smart_scene": [
                {
                    "id": "ss",
                    "metadata": {"name": "Natural"},
                    "group": {"rid": "z1", "rtype": "zone"},
                    "state": "active",
                }
            ],
            "scene": [
                {
                    "id": "s1",
                    "metadata": {"name": "Sea"},
                    "group": {"rid": "z1", "rtype": "zone"},
                    "palette": {"color": [{"color": {"xy": POINTS[0]}}]},
                    "speed": 0.6,
                    "status": {"active": "dynamic_palette"},
                }
            ],
        },
        "t",
    )
    assert state["hueZones"][0]["lightIds"] == ["l1"]
    assert state["hueZones"][0]["groupedLightId"] == "gz"
    assert state["allGroupedLightId"] == "all"
    assert state["smartScenes"] == [{"id": "ss", "name": "Natural", "roomId": None, "zoneId": "z1", "active": True}]
    scene = state["hueScenes"][0]
    assert scene["zoneId"] == "z1" and scene["roomId"] is None
    assert scene["dynamic"] is True and scene["status"] == "dynamic" and scene["speed"] == 0.6


def test_what_a_sensor_saw_is_never_kept(aws: dict[str, Any], clock: FakeClock) -> None:
    cache = HueCache(aws["ddb"], TABLE, clock, "default")
    cache.save("motion", [{"id": "m1", "enabled": True, "motion": {"motion": True}}], clock.now())
    assert cache.mem.entries["motion"].data == [{"id": "m1", "enabled": True}]
    other = HueCache(aws["ddb"], TABLE, clock, "default")
    other.sync()
    assert other.mem.entries["motion"].data == [{"id": "m1", "enabled": True}]


def test_a_change_to_the_bridge_makes_everything_due(aws: dict[str, Any], clock: FakeClock) -> None:
    cache = HueCache(aws["ddb"], TABLE, clock, "default")
    cache.save("scene", [], clock.now())
    assert cache.due(("scene",)) == []
    clock.advance(1)
    cache.mark_changed()
    assert cache.due(("scene",)) == ["scene"]


# ---- scenes -------------------------------------------------------------------------------------------------------
def test_scene_actions_and_back() -> None:
    lights = {
        "l1": LightTarget(on=True, brightness=40, xy={"x": 0.5, "y": 0.4}, mirek=300),
        "l2": LightTarget(on=True, gradient={"points": POINTS, "mode": "segmented_palette"}),
        "l3": LightTarget(on=True, mirek=400, effect={"name": "candle", "speed": 0.5}),
    }
    actions = scene_changes.actions(lights, {"l3"})
    assert "color_temperature" not in actions[0]["action"]  # a colour wins over a white
    back = scene_changes.targets({"actions": actions})
    assert back["l1"] == {"on": True, "brightness": 40.0, "xy": {"x": 0.5, "y": 0.4}}
    assert back["l2"]["gradient"] == {"points": POINTS, "mode": "segmented_palette"}
    assert back["l3"] == {"on": True, "mirek": 400, "effect": {"name": "candle", "speed": 0.5}}
    palette = {"palette": {"color": [{"color": {"xy": POINTS[0]}, "dimming": {"brightness": 5}}]}}
    assert scene_changes.palette(palette) == [POINTS[0]]
    for bad in ({}, {"speed": 2}):
        with pytest.raises(ValidationError):
            HueSceneChange.model_validate(bad)


# ---- rooms and zones ----------------------------------------------------------------------------------------------
def bridge() -> list[dict[str, Any]]:
    def room(room_id: str, *children: str) -> dict[str, Any]:
        return {"type": "room", "id": room_id, "children": [{"rid": c, "rtype": "device"} for c in children]}

    return [
        room("kitchen", "d1", "sensor"),
        room("hall", "d2"),
        *[{"type": "light", "id": f"l{i}", "owner": {"rid": f"d{i}", "rtype": "device"}} for i in (1, 2, 3)],
    ]


def test_moving_lamps_keeps_the_sensor_and_leaves_one_room_a_lamp() -> None:
    everything = bridge()
    wanted = groups.devices_of(everything, ["l2", "l3"])
    assert wanted == ["d2", "d3"]
    assert groups.devices_of(everything, ["nope"]) is None
    assert groups.roomless(everything, wanted) == ["d3"]
    assert groups.leave_rooms(everything, wanted, "kitchen") == [("hall", {"children": []})]
    assert [c["rid"] for c in groups.room_children(everything, everything[0], wanted)] == ["sensor", "d2", "d3"]


def test_a_list_that_was_not_read_is_never_written() -> None:
    with pytest.raises(HueApiError):
        groups.leave_rooms([{"type": "room", "id": "r"}], ["d1"], "other")


def test_group_change_needs_something() -> None:
    with pytest.raises(ValidationError):
        GroupChange.model_validate({})
    assert GroupChange.model_validate({"lightIds": []}).light_ids == []
    assert SearchRequest.model_validate({"for": "accessory"}).for_ == "accessory"


# ---- devices ------------------------------------------------------------------------------------------------------
def test_devices_from_the_bridge() -> None:
    resources = {
        "device": [
            {
                "id": "d1",
                "metadata": {"name": "Hall sensor", "archetype": "unknown_archetype"},
                "product_data": {"model_id": "M", "software_version": "1.2"},
                "services": [
                    {"rid": "m1", "rtype": "motion"},
                    {"rid": "p1", "rtype": "device_power"},
                    {"rid": "u1", "rtype": "device_software_update"},
                ],
            },
            {
                "id": "d2",
                "metadata": {"name": "Plug", "archetype": "plug"},
                "services": [{"rid": "l2", "rtype": "light"}],
            },
            {"id": "d3", "services": [{"rid": "b1", "rtype": "button"}, {"rid": "b2", "rtype": "button"}]},
        ],
        "light": [{"id": "l2", "owner": {"rid": "d2"}}],
        "room": [{"id": "r1", "children": [{"rid": "d1", "rtype": "device"}]}],
        "zigbee_connectivity": [{"owner": {"rid": "d1"}, "status": "connected", "mac_address": "00:17:88:01"}],
        "device_power": [{"owner": {"rid": "d1"}, "power_state": {"battery_level": 12, "battery_state": "low"}}],
        "motion": [
            {
                "owner": {"rid": "d1"},
                "enabled": True,
                "motion": {"motion": True},
                "sensitivity": {"sensitivity": 2, "sensitivity_max": 4},
            }
        ],
        "device_software_update": [{"owner": {"rid": "d1"}, "state": "something_new"}],
    }
    sensor, plug, switch = devices.devices(resources)
    assert sensor["category"] == "sensor" and sensor["roomId"] == "r1"
    assert sensor["battery"] == {"level": 12, "state": "low"}
    assert sensor["motion"] == {"enabled": True, "sensitivity": 2, "maxSensitivity": 4}
    assert sensor["update"] == "unknown" and sensor["zigbeeAddress"] == "00:17:88:01"
    assert plug["category"] == "plug" and plug["lightIds"] == ["l2"]
    assert switch["category"] == "switch" and switch["buttons"] == 2
    motion = resources["motion"][0]
    assert devices.motion_body(motion, False, 4) == {"enabled": False, "sensitivity": {"sensitivity": 4}}
    assert devices.motion_body(motion, None, 5) is None


def test_power_up_bodies() -> None:
    assert devices.power_up_body(PowerUp(preset="safety")) == {"powerup": {"preset": "safety"}}
    custom = PowerUp(preset="custom", on="previous", brightness=30, mirek=300)
    assert devices.power_up_body(custom)["powerup"] == {
        "preset": "custom",
        "on": {"mode": "previous"},
        "dimming": {"mode": "dimming", "dimming": {"brightness": 30}},
        "color": {"mode": "color_temperature", "color_temperature": {"mirek": 300}},
    }
    for bad in ({"preset": "safety", "on": "on"}, {"preset": "custom", "mirek": 300, "xy": {"x": 0, "y": 0}}):
        with pytest.raises(ValidationError):
            PowerUp.model_validate(bad)


@pytest.mark.parametrize(
    ("status", "body", "refused"),
    [
        (403, {}, True),
        (404, {}, True),
        (405, {}, True),
        (400, {}, True),
        (401, {}, False),
        (429, {}, False),
        (503, {}, False),
        (200, {"errors": [{"description": "no"}], "data": []}, True),
        (207, {"errors": [{"description": "partly"}], "data": [{"rid": "a"}]}, False),
        (200, {"errors": [], "data": []}, False),
    ],
)
def test_what_counts_as_hue_saying_no(status: int, body: dict[str, Any], refused: bool) -> None:
    assert said_no(httpx.Response(status, json=body)) is refused
