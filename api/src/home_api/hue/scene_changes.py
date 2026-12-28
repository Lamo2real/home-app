"""A bridge scene's per-lamp actions -> LightTargets and back (CONTRACT.md v1.29 `HueSceneDetail`, `HueSceneChange`;
docs/HUE.md "Writes to the bridge"). Pure."""

from __future__ import annotations

from typing import Any

from home_api.hue.commands import effect_body, gradient_body
from home_api.hue.normalise import xy_of
from home_api.models import GRADIENT_MODES, LightTarget


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def target_of(action: dict[str, Any]) -> dict[str, Any]:
    """One `actions[].action` of a scene as a LightTarget."""
    out: dict[str, Any] = {"on": bool(_dict(action.get("on")).get("on", True))}
    brightness = _dict(action.get("dimming")).get("brightness")
    if isinstance(brightness, int | float):
        out["brightness"] = float(brightness)
    mirek = _dict(action.get("color_temperature")).get("mirek")
    if isinstance(mirek, int):
        out["mirek"] = mirek
    if xy := xy_of(action.get("color")):
        out["xy"] = xy
    gradient = _dict(action.get("gradient"))
    points = [xy for p in gradient.get("points") or [] if (xy := xy_of(_dict(p).get("color")))]
    if len(points) >= 2:
        out["gradient"] = {"points": points}
        if gradient.get("mode") in GRADIENT_MODES:
            out["gradient"]["mode"] = gradient["mode"]
    newer = _dict(_dict(action.get("effects_v2")).get("action"))
    name = newer.get("effect") or _dict(action.get("effects")).get("effect")
    if name and name != "no_effect":
        effect: dict[str, Any] = {"name": str(name)}
        parameters = _dict(newer.get("parameters"))
        if xy := xy_of(parameters.get("color")):
            effect["xy"] = xy
        white = _dict(parameters.get("color_temperature")).get("mirek")
        if isinstance(white, int):
            effect["mirek"] = white
        if isinstance(speed := parameters.get("speed"), int | float):
            effect["speed"] = float(speed)
        out["effect"] = effect
    return out


def targets(scene: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Light id -> what the scene sets it to."""
    out: dict[str, dict[str, Any]] = {}
    for entry in scene.get("actions") or []:
        target = _dict(_dict(entry).get("target"))
        if target.get("rtype") == "light" and isinstance(target.get("rid"), str):
            out[target["rid"]] = target_of(_dict(_dict(entry).get("action")))
    return out


def palette(scene: dict[str, Any]) -> list[dict[str, float]]:
    """The colours it plays, in order (white entries of a palette are not colours)."""
    colors = _dict(scene.get("palette")).get("color") or []
    return [{"x": xy["x"], "y": xy["y"]} for c in colors if (xy := xy_of(_dict(c).get("color")))]


def action_of(target: LightTarget, effects_v2: bool) -> dict[str, Any]:
    """A LightTarget as a scene action. A colour wins over a white; only what is set is sent."""
    action: dict[str, Any] = {"on": {"on": target.on}}
    if target.brightness is not None:
        action["dimming"] = {"brightness": target.brightness}
    if target.gradient is not None:
        action["gradient"] = gradient_body(target.gradient)
    elif target.xy is not None:
        action["color"] = {"xy": {"x": target.xy.x, "y": target.xy.y}}
    elif target.mirek is not None:
        action["color_temperature"] = {"mirek": target.mirek}
    if target.effect is not None:
        action.update(effect_body(target.effect, effects_v2))
    return action


def actions(lights: dict[str, LightTarget], effects_v2: set[str]) -> list[dict[str, Any]]:
    return [
        {"target": {"rid": light_id, "rtype": "light"}, "action": action_of(target, light_id in effects_v2)}
        for light_id, target in lights.items()
    ]
