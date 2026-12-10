"""Contract types (shared/contract.ts, CONTRACT.md v1).

Inputs are validated with pydantic and serialised with `by_alias=True, exclude_unset=True` so the JSON
matches the contract exactly and unknown fields the web app adds later are kept (`extra="allow"`).
Outputs built by the backend (HomeState) are TypedDicts so `null` and missing stay distinct.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal, NotRequired, TypedDict

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

RoomArchetype = Literal[
    "living_room", "kitchen", "dining", "bedroom", "kids_bedroom", "bathroom",
    "office", "hallway", "toilet", "balcony", "closet", "storage", "other",
]  # fmt: skip
TimeOfDay = Literal["sunrise", "afternoon", "sunset", "blue_hour", "night"]

Brightness = Annotated[float, Field(ge=0, le=100)]
Mirek = Annotated[int, Field(ge=153, le=500)]
Unit = Annotated[float, Field(ge=0, le=1)]


class _In(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="allow")


class XY(_In):
    x: Unit
    y: Unit


# ---- section 3: commands ----------------------------------------------------------------------------
class Target(_In):
    model_config = ConfigDict(extra="ignore")
    type: Literal["light", "grouped_light"]
    id: Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")]


class LightCommand(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    target: Target
    on: bool | None = None
    brightness: Brightness | None = None
    mirek: Mirek | None = None
    xy: XY | None = None
    transition_ms: Annotated[int, Field(ge=0, le=60_000)] | None = None

    @model_validator(mode="after")
    def _has_change(self) -> LightCommand:
        if self.on is None and self.brightness is None and self.mirek is None and self.xy is None:
            raise ValueError("a command needs at least one of on, brightness, mirek, xy")
        return self


class CommandsRequest(_In):
    model_config = ConfigDict(extra="ignore")
    commands: list[LightCommand]


# ---- section 4: app scenes --------------------------------------------------------------------------
class LightTarget(_In):
    on: bool
    brightness: Brightness | None = None
    mirek: Mirek | None = None
    xy: XY | None = None


class AppScene(_In):
    id: Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")]
    name: Annotated[str, Field(min_length=1, max_length=80)]
    built_in: bool
    swatch: Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{3,8}$")]
    time_of_day: TimeOfDay | None = None
    default: LightTarget | None = None
    archetypes: dict[RoomArchetype, LightTarget] | None = None
    rooms: dict[str, LightTarget] | None = None
    lights: dict[str, LightTarget] | None = None


# ---- section 5: layout ------------------------------------------------------------------------------
Point2 = tuple[float, float]
Point3 = tuple[float, float, float]


class LayoutRoom(_In):
    id: str
    name: str
    archetype: RoomArchetype
    polygon: list[Point2]
    hue_room_id: str | None = None
    floor: Literal["wood", "tile", "carpet", "stone"] | None = None


class Opening(_In):
    at: float
    width: float
    kind: Literal["door", "window"]
    sill: float | None = None
    head: float | None = None


class Wall(_In):
    a: Point2
    b: Point2
    height: float | None = None
    thickness: float | None = None
    openings: list[Opening] | None = None


class Fixture(_In):
    id: str
    kind: Literal["ceiling", "pendant", "floor_lamp", "table_lamp", "strip", "spot", "bulb"]
    room_id: str
    position: Point3
    hue_light_id: str | None = None


class Furniture(_In):
    id: str
    kind: str
    room_id: str
    position: Point3
    rotation: float | None = None
    size: Point3 | None = None


class HomeLayout(_In):
    version: Annotated[int, Field(ge=0)]
    name: str
    placeholder: bool
    rooms: list[LayoutRoom]
    walls: list[Wall]
    fixtures: list[Fixture]
    furniture: list[Furniture]


def dump(model: BaseModel) -> dict[str, Any]:
    return model.model_dump(by_alias=True, exclude_unset=True, mode="json")


# ---- section 2: HomeState (output) ------------------------------------------------------------------
class XYOut(TypedDict):
    x: float
    y: float


class Supports(TypedDict):
    dimming: bool
    ct: bool
    color: bool


class LightOut(TypedDict):
    id: str
    name: str
    archetype: str
    roomId: str | None
    on: bool
    brightness: float
    mirek: int | None
    xy: XYOut | None
    colorMode: Literal["ct", "xy", "none"]
    supports: Supports
    mirekRange: list[int]
    reachable: bool


class RoomOut(TypedDict):
    id: str
    name: str
    archetype: RoomArchetype
    lightIds: list[str]
    groupedLightId: NotRequired[str]


class HueSceneOut(TypedDict):
    id: str
    name: str
    roomId: str | None


class BridgeOut(TypedDict):
    id: str
    name: str


class HomeState(TypedDict):
    source: Literal["hue", "demo"]
    bridge: NotRequired[BridgeOut]
    rooms: list[RoomOut]
    lights: list[LightOut]
    hueScenes: list[HueSceneOut]
    fetchedAt: str


class CommandResult(TypedDict):
    target: dict[str, str]
    ok: bool
    error: NotRequired[str]
