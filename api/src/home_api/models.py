"""Contract types (shared/contract.ts, CONTRACT.md v1).

Inputs are validated with pydantic and serialised with `by_alias=True, exclude_unset=True` so the JSON
matches the contract exactly and unknown fields the web app adds later are kept (`extra="allow"`).
Outputs built by the backend (HomeState) are TypedDicts so `null` and missing stay distinct.
"""

from __future__ import annotations

import math
import re
from typing import Annotated, Any, Literal, NotRequired, TypedDict
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, TypeAdapter, model_validator
from pydantic.alias_generators import to_camel
from pydantic_core import PydanticCustomError

RoomArchetype = Literal[
    "living_room", "kitchen", "dining", "bedroom", "kids_bedroom", "bathroom",
    "office", "hallway", "toilet", "balcony", "closet", "storage", "other",
]  # fmt: skip
TimeOfDay = Literal["sunrise", "afternoon", "sunset", "blue_hour", "night"]

Brightness = Annotated[float, Field(ge=0, le=100)]
Mirek = Annotated[int, Field(ge=153, le=500)]
Unit = Annotated[float, Field(ge=0, le=1)]


# Ids that become part of a Hue URL, a DynamoDB key or an S3 key (a scene, a Hue light or room, a room that keeps
# photos: docs/ROOM-PHOTOS.md): 1 to 64 letters, digits, `_` and `-`.
ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"
ID_RE = re.compile(ID_PATTERN)
Id = Annotated[str, Field(pattern=ID_PATTERN)]


class _In(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="allow")


class XY(_In):
    x: Unit
    y: Unit


# ---- section 3: commands ----------------------------------------------------------------------------
class Target(_In):
    model_config = ConfigDict(extra="ignore")
    type: Literal["light", "grouped_light"]
    id: Id


# CONTRACT v1.29 (docs/HUE.md "Colour points and effects"). Names a lamp does not know are answered by the bridge.
GradientMode = Literal[
    "interpolated_palette", "interpolated_palette_mirrored", "random_pixelated", "segmented_palette",
]  # fmt: skip
GRADIENT_MODES: tuple[GradientMode, ...] = (
    "interpolated_palette", "interpolated_palette_mirrored", "random_pixelated", "segmented_palette",
)  # fmt: skip
GRADIENT_POINTS_MAX = 5
TIMED_EFFECT_MS = (1000, 3_600_000)
EffectName = Annotated[str, Field(pattern=r"^[a-z_]{1,32}$")]


class Gradient(_In):
    points: Annotated[list[XY], Field(min_length=2, max_length=GRADIENT_POINTS_MAX)]
    mode: GradientMode | None = None


class LightEffect(_In):
    """`speed` 0..1; the strength of an effect is the lamp's brightness. `no_effect` stops it."""

    name: EffectName
    xy: XY | None = None
    mirek: Mirek | None = None
    speed: Unit | None = None


class TimedEffect(_In):
    name: Literal["sunrise", "sunset", "no_effect"]
    duration_ms: Annotated[int, Field(ge=TIMED_EFFECT_MS[0], le=TIMED_EFFECT_MS[1])] | None = None

    @model_validator(mode="after")
    def _needs_time(self) -> TimedEffect:
        if self.name != "no_effect" and self.duration_ms is None:
            raise ValueError("durationMs is needed for a timed effect")
        return self


# What a command can change (`transitionMs` alone changes nothing), and what only a single lamp takes.
COMMAND_FIELDS = ("on", "brightness", "mirek", "xy", "gradient", "effect", "timed_effect", "alert")
LAMP_ONLY_FIELDS = ("gradient", "effect", "timed_effect")


class LightCommand(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    target: Target
    on: bool | None = None
    brightness: Brightness | None = None
    mirek: Mirek | None = None
    xy: XY | None = None
    transition_ms: Annotated[int, Field(ge=0, le=60_000)] | None = None
    gradient: Gradient | None = None
    effect: LightEffect | None = None
    timed_effect: TimedEffect | None = None
    alert: Literal["breathe"] | None = None  # one breath; nothing Lumen sends repeats it
    follow: bool | None = None  # v1.35: a plain switch on; a lamp Automatic has gets the light for now

    @model_validator(mode="after")
    def _has_change(self) -> LightCommand:
        if all(getattr(self, name) is None for name in COMMAND_FIELDS):
            raise ValueError("a command needs at least one of on, brightness, mirek, xy, gradient, effect, "
                             "timedEffect, alert")  # fmt: skip
        if self.target.type != "light" and any(getattr(self, name) is not None for name in LAMP_ONLY_FIELDS):
            raise ValueError("gradient, effect and timedEffect are for one light, not a group")
        return self


class CommandsRequest(_In):
    model_config = ConfigDict(extra="ignore")
    commands: list[LightCommand]


# ---- CONTRACT.md v1.27: find new lamps (docs/HUE.md "Finding new lamps") -----------------------------
def _lamp_code(code: str) -> str:
    """The 6 characters printed on a lamp, 0-9 and A-F, however they were typed. A letter O is a zero."""
    code = code.strip().upper().replace("O", "0")
    if not re.fullmatch(r"[0-9A-F]{6}", code):
        raise PydanticCustomError("lamp_code", "the code is 6 characters, 0-9 and A-F")
    return code


# ---- CONTRACT.md v1.28: scan a lamp (docs/HUE.md "Finding new lamps") ----------------------------------
# The install code is the lamp's secret. These messages never repeat what was sent, and `hide_input_in_errors` keeps
# it out of a ValidationError's text too.
def _mac(mac: str) -> str:
    """A lamp's Zigbee address, 8 bytes with colons, in lower case as Hue writes it."""
    if not re.fullmatch(r"[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){7}", mac):
        raise PydanticCustomError("lamp_mac", "the address is 8 bytes with colons")
    return mac.lower()


def _install_code(code: str) -> str:
    if not re.fullmatch(r"[0-9A-Fa-f]{36}", code):
        raise PydanticCustomError("install_code", "the install code is 36 characters, 0-9 and A-F")
    return code.upper()


Mac = Annotated[str, AfterValidator(_mac)]


class IdentifyRequest(_In):
    model_config = ConfigDict(extra="ignore", hide_input_in_errors=True)
    mac: Mac


class InstallCode(_In):
    model_config = ConfigDict(extra="ignore", hide_input_in_errors=True)
    mac: Mac
    code: Annotated[str, AfterValidator(_install_code), Field(repr=False)]


class SearchRequest(_In):
    model_config = ConfigDict(extra="ignore", hide_input_in_errors=True)
    code: Annotated[str, Field(max_length=16), AfterValidator(_lamp_code)] | None = None
    install_code: InstallCode | None = None
    for_: Annotated[Literal["accessory"] | None, Field(alias="for")] = None  # v1.29: a switch, sensor or module

    @model_validator(mode="after")
    def _one_way(self) -> SearchRequest:
        if self.code is not None and self.install_code is not None:
            raise PydanticCustomError("one_code", "send a code or an installCode, not both")
        return self


class LampRoomRequest(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    room_id: Id | None  # v1.29: null takes the lamp out of its room


# ---- section 4: app scenes --------------------------------------------------------------------------
class LightTarget(_In):
    on: bool
    brightness: Brightness | None = None
    mirek: Mirek | None = None
    xy: XY | None = None
    gradient: Gradient | None = None  # v1.29
    effect: LightEffect | None = None


# CONTRACT v1.8 (docs/MODES.md): a saved scene is an owner's light mode.
MAX_SCENES = 100
MODE_NAME_MAX = 40
MAX_SCENE_TARGETS = 500
TargetKey = Annotated[str, Field(min_length=1, max_length=64)]


def _mode_name(name: str) -> str:
    name = name.strip()
    if not 1 <= len(name) <= MODE_NAME_MAX:
        raise ValueError(f"the name must be 1 to {MODE_NAME_MAX} characters")
    return name


def _never_built_in(built_in: bool) -> bool:
    if built_in:
        raise ValueError("only your own modes can be saved, so builtIn must be false")
    return built_in


class AppScene(_In):
    id: Id
    name: Annotated[str, AfterValidator(_mode_name)]
    built_in: Annotated[bool, AfterValidator(_never_built_in)]
    swatch: Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{3,8}$")]
    time_of_day: TimeOfDay | None = None
    default: LightTarget | None = None
    archetypes: dict[RoomArchetype, LightTarget] | None = None
    rooms: Annotated[dict[TargetKey, LightTarget], Field(max_length=MAX_SCENE_TARGETS)] | None = None
    lights: Annotated[dict[TargetKey, LightTarget], Field(max_length=MAX_SCENE_TARGETS)] | None = None
    group_id: Id | None = None  # v1.29: the zone or room it was made for


# ---- section 5: layout ------------------------------------------------------------------------------
# docs/LAYOUT-EDITOR.md "Validation": reject only what cannot be drawn. Lengths are metres.
MAX_COORD = 200.0  # any x / y / z
# An opening's offset along its wall: the longest wall two in-range ends allow (corner to corner).
MAX_ALONG_WALL = 2 * MAX_COORD * math.sqrt(2)
MAX_SIZE = 50.0  # widths, depths, heights, thicknesses
MAX_WALLS = 500
MAX_ROOMS = 200
MAX_FURNITURE = 1000
MAX_FIXTURES = 500
MAX_OPENINGS_PER_WALL = 40
MAX_ROOM_CORNERS = 100

Coord = Annotated[float, Field(ge=-MAX_COORD, le=MAX_COORD, allow_inf_nan=False)]
AlongWall = Annotated[float, Field(ge=-MAX_COORD, le=MAX_ALONG_WALL, allow_inf_nan=False)]
Size = Annotated[float, Field(gt=0, le=MAX_SIZE, allow_inf_nan=False)]
Elevation = Annotated[float, Field(ge=0, le=MAX_SIZE, allow_inf_nan=False)]
Angle = Annotated[float, Field(allow_inf_nan=False)]
LayoutId = Annotated[str, Field(min_length=1, max_length=64)]
LayoutName = Annotated[str, Field(max_length=80)]
Point2 = tuple[Coord, Coord]
Point3 = tuple[Coord, Coord, Coord]

RoomShotKind = Literal["doorway", "corner", "closeup", "wall", "ceiling", "extra"]
RoomPhotoSource = Literal["tour", "added", "missing"]
RoomMissingKind = Literal["wall", "corner", "closeup", "ceiling", "floor", "window", "door", "object"]
CheckStatus = Literal["matches", "different", "not_seen"]

# v1.12 (docs/WINDOW-VIEWS.md): a window's id is part of an S3 key, like a room's.
WindowId = Id
WindowViewTime = Literal["day", "night"]
WindowViewAngle = Literal["left", "front", "right"]


class LayoutRoom(_In):
    id: LayoutId
    name: LayoutName
    archetype: RoomArchetype
    polygon: Annotated[list[Point2], Field(min_length=3, max_length=MAX_ROOM_CORNERS)]
    hue_room_id: LayoutId | None = None
    floor: Literal["wood", "tile", "carpet", "stone"] | None = None
    locked: bool | None = None  # v1.19


class Opening(_In):
    id: WindowId | None = None  # v1.12: every window has one (its views are kept under it)
    at: AlongWall
    width: Size
    kind: Literal["door", "window"]
    sill: Elevation | None = None
    head: Size | None = None


class Wall(_In):
    a: Point2
    b: Point2
    height: Size | None = None
    thickness: Size | None = None
    openings: Annotated[list[Opening], Field(max_length=MAX_OPENINGS_PER_WALL)] | None = None
    locked: bool | None = None  # v1.19


# docs/LIGHT-TYPES.md "Fields" (CONTRACT v1.5): which optional fields each kind of light uses, and their ranges.
FixtureKind = Literal[
    "ceiling", "pendant", "wall", "chandelier", "floor_lamp", "table_lamp",
    "spot", "track", "recessed", "strip", "bulb",
]  # fmt: skip
FIXTURE_FIELDS: dict[str, frozenset[str]] = {
    "rotation": frozenset({"wall", "spot", "track", "strip"}),
    "tilt": frozenset({"spot", "track"}),
    "length": frozenset({"track", "strip"}),
    "arms": frozenset({"chandelier"}),
    "heads": frozenset({"track"}),
    "shade": frozenset({"pendant", "wall", "chandelier", "floor_lamp", "table_lamp"}),
}
LENGTH_RANGE: dict[str, tuple[float, float]] = {"track": (0.3, 8.0), "strip": (0.1, 20.0)}
FIELD_NOT_FOR_KIND = "field_not_for_kind"

ShadeStyle = Literal["drum", "cone", "empire", "dome", "globe", "bell", "cylinder"]


class Shade(_In):
    style: ShadeStyle
    color: Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{6}$")]
    diameter: Annotated[float, Field(ge=0.05, le=1.5, allow_inf_nan=False)]
    height: Annotated[float, Field(ge=0.03, le=1.0, allow_inf_nan=False)]


class Fixture(_In):
    id: LayoutId
    kind: FixtureKind
    room_id: LayoutId
    position: Point3
    hue_light_id: LayoutId | None = None
    # v1.34: the other Hue lights in this same lamp, beside hue_light_id.
    bulbs: Annotated[list[LayoutId], Field(min_length=1, max_length=11)] | None = None
    name: Annotated[str, Field(min_length=1, max_length=60)] | None = None  # v1.36
    rotation: Annotated[float, Field(ge=-360, le=360, allow_inf_nan=False)] | None = None
    tilt: Annotated[float, Field(ge=0, le=90, allow_inf_nan=False)] | None = None
    length: Annotated[float, Field(ge=0.1, le=20, allow_inf_nan=False)] | None = None
    arms: Annotated[int, Field(ge=3, le=16, strict=True)] | None = None
    heads: Annotated[int, Field(ge=1, le=8, strict=True)] | None = None
    shade: Shade | None = None  # absent: the kind's built-in shade; null: no shade
    locked: bool | None = None  # v1.19
    group: LayoutId | None = None  # v1.19: picked and moved together
    # v1.28: the furniture a table lamp stands on. Only the id's shape: a link to nothing is no error, the web drops it.
    stands_on: LayoutId | None = None

    @model_validator(mode="after")
    def _fields_fit_kind(self) -> Fixture:
        for field, kinds in FIXTURE_FIELDS.items():
            if field in self.model_fields_set and self.kind not in kinds:
                raise PydanticCustomError(
                    FIELD_NOT_FOR_KIND,
                    "{field} does not apply to a {kind} light",
                    {"field": field, "kind": self.kind},
                )
        for field in ("rotation", "tilt", "length", "arms", "heads", "bulbs"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        if self.bulbs is not None:
            if self.hue_light_id is None:
                raise ValueError("bulbs need a hueLightId")
            if len({self.hue_light_id, *self.bulbs}) != len(self.bulbs) + 1:
                raise ValueError("bulbs must name each light once, and not the hueLightId")
        if self.length is not None:
            lo, hi = LENGTH_RANGE[self.kind]
            if not lo <= self.length <= hi:
                raise ValueError(f"length must be {lo:g} to {hi:g} m for a {self.kind} light")
        return self


class Furniture(_In):
    id: LayoutId
    kind: Annotated[str, Field(pattern=r"^[a-z_]{1,32}$")]
    room_id: LayoutId
    position: Point3
    rotation: Angle | None = None
    size: tuple[Size, Size, Size] | None = None
    locked: bool | None = None  # v1.19
    group: LayoutId | None = None  # v1.19: picked and moved together


# docs/LIVE-SUN.md "Where the home is": the home's location, kept to 4 decimals (~10 m). Strict floats so a
# boolean or a numeric string is refused rather than read as a coordinate.
SITE_DECIMALS = 4


def _site_round(value: float) -> float:
    return round(value, SITE_DECIMALS) + 0.0  # + 0.0 turns -0.0 into 0.0


Latitude = Annotated[float, Field(ge=-90, le=90, strict=True, allow_inf_nan=False), AfterValidator(_site_round)]
Longitude = Annotated[float, Field(ge=-180, le=180, strict=True, allow_inf_nan=False), AfterValidator(_site_round)]


def _north_normalise(value: float) -> float:
    """North as the web keeps it (layout-edit normalizeNorth): [0, 360), one decimal, half up like Math.round."""
    deg = math.floor((value % 360.0) * 10 + 0.5) / 10
    return 0.0 if deg >= 360 else deg + 0.0


NorthDeg = Annotated[float, Field(ge=-360, le=360, strict=True, allow_inf_nan=False), AfterValidator(_north_normalise)]


class Site(BaseModel):
    """Only these three numbers: any other key (an address, say) is dropped, never stored."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")

    lat: Latitude
    lon: Longitude
    north_deg: NorthDeg = 0.0  # absent = 0: plan "up" is north

    @model_validator(mode="after")
    def _north_always_present(self) -> Site:
        # The contract makes northDeg required; dump() drops unset defaults, so mark it set.
        self.__pydantic_fields_set__.add("north_deg")
        return self


# docs/BUILDING.md "The data" (CONTRACT v1.13): the building the home is in, in plan metres. Like Site, only
# the contract's keys are kept: a name or an address from the map must never be stored.
BUILDING_COORD = 1000.0
BUILDING_MAX_POINTS = 500
BUILDING_MAX_HOLES = 20
BuildingCoord = Annotated[float, Field(ge=-BUILDING_COORD, le=BUILDING_COORD, allow_inf_nan=False)]
BuildingPoint = tuple[BuildingCoord, BuildingCoord]
Ring = Annotated[list[BuildingPoint], Field(min_length=3, max_length=BUILDING_MAX_POINTS)]


class Building(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")

    footprint: Ring
    holes: Annotated[list[Ring], Field(max_length=BUILDING_MAX_HOLES)] | None = None
    levels: Annotated[int, Field(ge=1, le=200, strict=True)]
    level_height: Annotated[float, Field(ge=2, le=10, allow_inf_nan=False)]
    floor: Annotated[int, Field(ge=0, le=199, strict=True)]
    roof: Literal["flat", "pitched"]
    roof_height: Annotated[float, Field(ge=0.5, le=30, allow_inf_nan=False)] | None = None
    origin: BuildingPoint
    osm_id: Annotated[str, Field(pattern=r"^(way|relation)/\d{1,15}$")] | None = None
    # v1.26: the walls' colour as the owner said it.
    colour: Annotated[str, Field(pattern=r"^#[0-9a-f]{6}$")] | None = None
    # v1.32: the owner's answer to asking the map for the street round this building.
    street_ok: Annotated[bool, Field(strict=True)] | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Building:
        if self.floor >= self.levels:
            raise ValueError("floor must be below levels")
        if self.roof == "flat" and self.roof_height is not None:
            raise ValueError("roofHeight is only for a pitched roof")
        return self


class HomeLayout(_In):
    version: Annotated[int, Field(ge=0)]
    name: LayoutName
    placeholder: bool
    rooms: Annotated[list[LayoutRoom], Field(max_length=MAX_ROOMS)]
    walls: Annotated[list[Wall], Field(max_length=MAX_WALLS)]
    fixtures: Annotated[list[Fixture], Field(max_length=MAX_FIXTURES)]
    furniture: Annotated[list[Furniture], Field(max_length=MAX_FURNITURE)]
    site: Site | None = None
    building: Building | None = None

    @model_validator(mode="after")
    def _unique_ids(self) -> HomeLayout:
        groups: tuple[tuple[str, list[LayoutRoom] | list[Fixture] | list[Furniture]], ...] = (
            ("rooms", self.rooms),
            ("fixtures", self.fixtures),
            ("furniture", self.furniture),
        )
        for field, items in groups:
            seen: set[str] = set()
            for item in items:
                if item.id in seen:
                    raise ValueError(f"duplicate id {item.id!r} in {field}")
                seen.add(item.id)
        opening_ids = [o.id for w in self.walls for o in w.openings or [] if o.id]
        if len(set(opening_ids)) != len(opening_ids):
            raise ValueError("duplicate id in walls.openings")
        return self

    @model_validator(mode="after")
    def _a_bulb_is_in_one_lamp(self) -> HomeLayout:
        for lamp in self.fixtures:
            for bulb in lamp.bulbs or []:
                if any(o is not lamp and (bulb == o.hue_light_id or bulb in (o.bulbs or [])) for o in self.fixtures):
                    raise ValueError(f"light {bulb!r} is in two lamps")
        return self

    def window_ids(self) -> set[str]:
        """The ids of every window (v1.12): the windows whose views are kept."""
        return {o.id for w in self.walls for o in w.openings or [] if o.kind == "window" and o.id}


def dump(model: BaseModel) -> dict[str, Any]:
    return model.model_dump(by_alias=True, exclude_unset=True, mode="json")


# ---- v1.12: window views (docs/WINDOW-VIEWS.md "HTTP API"), output -----------------------------------
class WindowViewOut(TypedDict):
    time: WindowViewTime
    angle: WindowViewAngle
    url: str  # presigned GETs (15 minutes): the photo and its 384 px thumbnail
    thumbUrl: str
    widthPx: int
    heightPx: int
    bytes: int
    takenAt: str


class WindowViewsOut(TypedDict):
    windowId: str
    views: list[WindowViewOut]  # day before night; left, front, right


class AllWindowViewsOut(TypedDict):
    windows: list[WindowViewsOut]  # every window with at least one view
    expiresAt: str


# ---- /api/place (CONTRACT.md v1.22, docs/PLACE.md), output ----------------------------------------------
class PlaceFileOut(TypedDict):
    name: str
    url: str  # presigned GET, 15 minutes
    bytes: int
    widthPx: int
    heightPx: int


class PlaceOut(TypedDict):
    id: str
    savedAt: str
    bytes: int  # the JSON and every picture
    dataUrl: str  # presigned GET, 15 minutes: `PlaceData`
    dataBytes: int
    files: list[PlaceFileOut]


class PlaceResponse(TypedDict):
    place: PlaceOut | None
    expiresAt: str  # when the links stop working


class PlaceUploadFileOut(TypedDict):
    name: str
    url: str


class PlaceUploadOut(TypedDict):
    id: str
    dataUrl: str  # presigned PUT for the JSON
    files: list[PlaceUploadFileOut]  # one presigned PUT per picture, in the order asked
    expiresAt: str


# ---- section 2: HomeState (output) ------------------------------------------------------------------
class XYOut(TypedDict):
    x: float
    y: float


class Supports(TypedDict):
    dimming: bool
    ct: bool
    color: bool


Connectivity = Literal["connected", "disconnected", "connectivity_issue", "unidirectional_incoming"]
CONNECTIVITY: tuple[Connectivity, ...] = (
    "connected", "disconnected", "connectivity_issue", "unidirectional_incoming",
)  # fmt: skip


class GradientOut(TypedDict):
    points: list[XYOut]
    mode: GradientMode
    modes: list[GradientMode]
    maxPoints: int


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
    # v1.29: absent when the lamp has nothing of the kind.
    deviceId: NotRequired[str]
    connectivity: NotRequired[Connectivity]
    gradient: NotRequired[GradientOut]
    effects: NotRequired[list[str]]
    effect: NotRequired[dict[str, Any] | None]  # LightEffect
    effectColour: NotRequired[bool]  # its effects take a colour, a white and a speed (effects_v2)
    timedEffects: NotRequired[list[str]]
    powerUp: NotRequired[dict[str, Any]]  # PowerUp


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
    zoneId: NotRequired[str | None]  # v1.29
    dynamic: NotRequired[bool]
    speed: NotRequired[float]
    autoDynamic: NotRequired[bool]
    status: NotRequired[Literal["inactive", "static", "dynamic"]]


class SmartSceneOut(TypedDict):
    id: str
    name: str
    roomId: str | None
    zoneId: str | None
    active: bool


class BridgeOut(TypedDict):
    id: str
    name: str


class HomeState(TypedDict):
    source: Literal["hue", "demo"]
    bridge: NotRequired[BridgeOut]
    rooms: list[RoomOut]
    lights: list[LightOut]
    hueScenes: list[HueSceneOut]
    fetchedAt: str  # when Hue last told the backend the lights' state (CONTRACT.md section 2)
    stale: bool  # true when Hue is busy or down and this is the last good snapshot
    staleSince: NotRequired[str]  # with stale: since when Hue has been refusing (ISO 8601 UTC)
    retryInSeconds: NotRequired[int]  # with stale and a back-off: when the backend will ask Hue again
    hueZones: NotRequired[list[RoomOut]]  # v1.29: the zones made in the Hue app
    allGroupedLightId: NotRequired[str]  # v1.29: the grouped_light of bridge_home
    smartScenes: NotRequired[list[SmartSceneOut]]  # v1.29


# ---- GET /api/sky (docs/LIVE-SUN.md "Weather") --------------------------------------------------------
SkyCondition = Literal["clear", "partly_cloudy", "overcast", "fog", "rain", "snow", "thunder"]


class SkyResponse(TypedDict):
    cloudCover: float  # percent, 0..100
    directRadiation: float  # W/m2 on a horizontal surface, >= 0
    diffuseRadiation: float  # W/m2, >= 0
    isDay: bool
    condition: SkyCondition
    fetchedAt: str  # when the backend got this answer from Open-Meteo (ISO 8601 UTC)
    stale: bool  # true when Open-Meteo could not be reached and this is the last good answer


class CommandResult(TypedDict):
    target: dict[str, str]
    ok: bool
    error: NotRequired[str]
    lights: NotRequired[dict[str, dict[str, float]]]  # v1.35: what `follow` gave the lamps Automatic has


def _time_zone(name: str) -> str:
    """An IANA name `zoneinfo` knows. The pattern comes first: the name is used to open a file."""
    if len(name) > 64 or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_+\-]*(/[A-Za-z0-9_+\-]+)*", name):
        raise ValueError("not a time zone")
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, OSError) as exc:
        raise ValueError("not a time zone") from exc
    return name


TimeZone = Annotated[str, AfterValidator(_time_zone)]


# ---- /api/daylight (CONTRACT.md v1.7, docs/DAYLIGHT.md) -----------------------------------------------
DaylightPhase = Literal["off", "no_site", "no_hue", "waiting", "following", "done", "too_light"]


DayPart = Literal["morning", "day", "evening", "night"]
DAY_PARTS: tuple[DayPart, ...] = ("morning", "day", "evening", "night")
HourMinute = Annotated[str, Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")]


def hours_from(a: float, b: float) -> float:
    """Hours forward round the clock from `a` to `b`."""
    return (b - a) % 24


class PartLight(BaseModel):
    model_config = ConfigDict(extra="forbid")
    brightness: Annotated[int, Field(ge=1, le=100, strict=True)]
    mirek: Annotated[int, Field(ge=153, le=500, strict=True)]


class DayCycle(BaseModel):
    """v1.35: the owner's own day (docs/DAYLIGHT.md "My day")."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")
    parts: dict[DayPart, PartLight]
    lamps: Annotated[dict[Id, dict[DayPart, PartLight]], Field(max_length=200)] | None = None
    morning_at: HourMinute
    night_at: HourMinute
    off_at: HourMinute | None = None
    sun_dims: Annotated[bool, Field(strict=True)]

    @model_validator(mode="after")
    def _whole(self) -> DayCycle:
        if set(self.parts) != set(DAY_PARTS):
            raise ValueError("parts needs morning, day, evening and night")
        morning, night = (int(t[:2]) * 60 + int(t[3:]) for t in (self.morning_at, self.night_at))
        awake = (night - morning) % 1440  # whole minutes: exactly 4 hours is enough
        if awake < 240 or 1440 - awake < 120:
            raise ValueError("morning and night are too close to each other")
        return self


class DaylightSettings(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    enabled: Annotated[bool, Field(strict=True)] = False
    room_ids: Annotated[list[Id], Field(max_length=100)] | None = None
    brightness: Annotated[int, Field(ge=20, le=100, strict=True)] = 70
    auto: Annotated[bool, Field(strict=True)] = False  # v1.33: lamps that are on follow the day
    time_zone: TimeZone | None = None  # v1.33
    # v1.34: the lamps picked for Automatic. None: every lamp of room_ids.
    light_ids: Annotated[list[Id], Field(max_length=200)] | None = None
    cycle: DayCycle | None = None  # v1.35

    @property
    def active(self) -> bool:
        """The worker has something to do for this home."""
        return self.enabled or self.auto

    def out(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "enabled": self.enabled,
            "roomIds": self.room_ids,
            "brightness": self.brightness,
            "auto": self.auto,
        }
        if self.time_zone is not None:
            out["timeZone"] = self.time_zone
        if self.light_ids is not None:
            out["lightIds"] = self.light_ids
        if self.cycle is not None:
            out["cycle"] = self.cycle.model_dump(by_alias=True, exclude_none=True)
        return out


class DaylightAuto(TypedDict):
    brightness: int | None
    mirek: int | None
    sky: SkyCondition | None
    following: int


class DaylightStatus(TypedDict):
    phase: DaylightPhase
    level: float
    startsAt: str | None
    darkAt: str | None
    weather: Literal["live", "clear_sky"]
    handsOff: list[str]
    lastRunAt: str | None
    auto: NotRequired[DaylightAuto | None]  # v1.33


class DaylightResponse(TypedDict):
    settings: dict[str, Any]
    status: DaylightStatus


# ---- consent (CONTRACT.md v1.17, docs/SIGNUP.md) ------------------------------------------------------
ConsentHow = Literal["signup", "retick", "stop", "link", "owner"]


class Consent(TypedDict):
    subscribed: bool
    exempt: bool
    version: str | None
    at: str | None
    how: ConsentHow | None


# ---- /api/users (CONTRACT.md v1.16, docs/PEOPLE.md), output --------------------------------------------
class Person(TypedDict):
    id: str
    name: str
    email: str
    status: Literal["invited", "active", "off"]
    role: Literal["owner", "household", "member"]
    you: bool
    createdAt: str | None
    consent: Consent | None


# ================================================================================================================
# CONTRACT v1.29: everything the Hue app does (shared/contract.ts, the v1.29 block)
# ================================================================================================================

RoomSection = Literal["scenes", "lamps", "switches", "automations"]
PREFS_SHORTCUTS = 50
PREFS_ZONES = 40
PREFS_ZONE_LIGHTS = 200
PREFS_FOLDERS = 40
PREFS_FOLDER_SCENES = 200
PREFS_ENTRIES = 500


def _named(maximum: int) -> AfterValidator:
    def check(name: str) -> str:
        name = name.strip()
        if not 1 <= len(name) <= maximum:
            raise ValueError(f"the name must be 1 to {maximum} characters")
        return name

    return AfterValidator(check)


Name = Annotated[str, _named(MODE_NAME_MAX)]  # Lumen's own names
HueName = Annotated[str, _named(32)]  # what the bridge takes
Flag = Annotated[bool, Field(strict=True)]


# ---- HomePrefs (docs/HUE.md "Lumen's own settings") ------------------------------------------------------------
class SetAction(_In):
    type: Literal["set"]
    group_id: Id
    on: Flag
    brightness: Brightness | None = None
    kelvin: Annotated[int, Field(ge=2000, le=6500, strict=True)] | None = None
    xy: XY | None = None


class SceneRunAction(_In):
    type: Literal["scene"]
    scene_id: Id
    group_id: Id | None = None


class HueSceneRunAction(_In):
    type: Literal["hueScene"]
    scene_id: Id


ShortcutAction = Annotated[SetAction | SceneRunAction | HueSceneRunAction, Field(discriminator="type")]


class Shortcut(_In):
    id: Id
    name: Name
    pinned: Flag
    action: ShortcutAction


class LumenZone(_In):
    id: Annotated[str, Field(pattern=r"^z_[0-9a-f]{16}$")]
    name: Name
    archetype: RoomArchetype
    light_ids: Annotated[list[Id], Field(max_length=PREFS_ZONE_LIGHTS)]


class SceneFolder(_In):
    id: Id
    name: Name
    scene_ids: Annotated[list[Id], Field(max_length=PREFS_FOLDER_SCENES)]


class ReadyScene(_In):
    swatch: Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{3,8}$")] | None = None
    default: LightTarget | None = None
    rooms: Annotated[dict[TargetKey, LightTarget], Field(max_length=MAX_SCENE_TARGETS)] | None = None
    lights: Annotated[dict[TargetKey, LightTarget], Field(max_length=MAX_SCENE_TARGETS)] | None = None


IdList = Annotated[list[Id], Field(max_length=PREFS_ENTRIES)]
OrderBy = Annotated[dict[Id, IdList], Field(max_length=PREFS_ENTRIES)]


class HomePrefs(_In):
    version: Annotated[int, Field(ge=0)]
    shortcuts: Annotated[list[Shortcut], Field(max_length=PREFS_SHORTCUTS)] = []
    group_order: IdList = []
    hidden_groups: IdList = []
    all_switch_hidden: Flag = False
    zones: Annotated[list[LumenZone], Field(max_length=PREFS_ZONES)] = []
    section_order: Annotated[list[RoomSection], Field(max_length=8)] = []
    light_order: OrderBy = {}
    scene_order: OrderBy = {}
    scene_folders: Annotated[list[SceneFolder], Field(max_length=PREFS_FOLDERS)] = []
    ready_scenes: Annotated[dict[Id, ReadyScene], Field(max_length=PREFS_ENTRIES)] = {}

    @model_validator(mode="after")
    def _unique_ids(self) -> HomePrefs:
        for field, ids in (
            ("shortcuts", [s.id for s in self.shortcuts]),
            ("zones", [z.id for z in self.zones]),
            ("sceneFolders", [f.id for f in self.scene_folders]),
        ):
            if len(set(ids)) != len(ids):
                raise ValueError(f"duplicate id in {field}")
        return self


# ---- automations (docs/HUE.md "Automations on the server") -----------------------------------------------------
Weekday = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
WEEKDAYS: tuple[Weekday, ...] = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
AUTOMATIONS_MAX = 40
FADE_MAX_MIN = 60
AUTO_GROUPS_MAX = 50
AUTO_LIGHTS_MAX = 200


class ClockTime(_In):
    at: Literal["clock"]
    time: Annotated[str, Field(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")]


class SunTime(_In):
    at: Literal["sunrise", "sunset"]
    offset_min: Annotated[int, Field(ge=-180, le=180, strict=True)]


TimeSpec = Annotated[ClockTime | SunTime, Field(discriminator="at")]


class AutoTargets(_In):
    group_ids: Annotated[list[Id], Field(max_length=AUTO_GROUPS_MAX)]
    light_ids: Annotated[list[Id], Field(max_length=AUTO_LIGHTS_MAX)]
    off_light_ids: Annotated[list[Id], Field(max_length=AUTO_LIGHTS_MAX)] | None = None  # v1.36: these go off

    @model_validator(mode="after")
    def _something(self) -> AutoTargets:
        if not self.group_ids and not self.light_ids and not self.off_light_ids:
            raise ValueError("choose a room or a lamp")
        return self


class StateLook(_In):
    kind: Literal["state"]
    state: LightTarget


class LightsLook(_In):
    kind: Literal["lights"]
    name: Name
    scene_id: Id | None = None
    lights: Annotated[dict[Id, LightTarget], Field(min_length=1, max_length=MAX_SCENE_TARGETS)]


class HueSceneLook(_In):
    kind: Literal["hueScene"]
    scene_id: Id


AutoLook = Annotated[StateLook | LightsLook | HueSceneLook, Field(discriminator="kind")]


class DaySlot(_In):
    time: TimeSpec
    look: AutoLook
    fade_min: Annotated[int, Field(ge=0, le=FADE_MAX_MIN, strict=True)]


Days = Annotated[list[Weekday], Field(max_length=7)]
FadeMin = Annotated[int, Field(ge=1, le=FADE_MAX_MIN, strict=True)]


class _Automation(_In):
    id: Id
    name: Name
    enabled: Flag
    time_zone: TimeZone
    targets: AutoTargets


class WakeAutomation(_Automation):
    kind: Literal["wake"]
    time: TimeSpec  # when the lamps are fully on: the fade ends here
    days: Days
    fade_min: FadeMin
    brightness: Annotated[float, Field(ge=1, le=100)]
    mirek: Mirek | None = None
    off_after_min: Annotated[int, Field(ge=1, le=720, strict=True)] | None = None


class SleepAutomation(_Automation):
    kind: Literal["sleep"]
    time: TimeSpec  # when the fade starts
    days: Days
    fade_min: FadeMin
    end: Literal["off", "nightlight"]


class ScheduleAutomation(_Automation):
    kind: Literal["schedule"]
    time: TimeSpec
    days: Days
    look: AutoLook
    fade_min: Annotated[int, Field(ge=0, le=FADE_MAX_MIN, strict=True)]
    end: TimeSpec | None = None


class DayAutomation(_Automation):
    kind: Literal["day"]
    days: Annotated[list[Weekday], Field(min_length=1, max_length=7)]
    slots: Annotated[list[DaySlot], Field(min_length=2, max_length=10)]


class TimerAutomation(_Automation):
    kind: Literal["timer"]
    minutes: Annotated[int, Field(ge=1, le=720, strict=True)]
    flash: Flag
    look: AutoLook


Automation = WakeAutomation | SleepAutomation | ScheduleAutomation | DayAutomation | TimerAutomation
AUTOMATION: TypeAdapter[Automation] = TypeAdapter(Annotated[Automation, Field(discriminator="kind")])


class EnabledRequest(_In):
    model_config = ConfigDict(extra="ignore")
    enabled: Flag


class AutomationStateOut(TypedDict):
    id: str
    running: bool
    nextAt: str | None
    endsAt: str | None
    lastRunAt: str | None
    lastError: str | None


class BridgeAutomationOut(TypedDict):
    id: str
    name: str
    enabled: bool
    status: str | None


# ---- devices, rooms, zones and the Hue app's scenes (docs/HUE.md "Writes to the bridge") -----------------------
class DeviceChange(_In):
    model_config = ConfigDict(extra="ignore")
    name: HueName | None = None
    archetype: Annotated[str, Field(pattern=r"^[a-z0-9_]{1,40}$")] | None = None

    @model_validator(mode="after")
    def _something(self) -> DeviceChange:
        if self.name is None and self.archetype is None:
            raise ValueError("send a name or an archetype")
        return self


class MotionChange(_In):
    model_config = ConfigDict(extra="ignore")
    enabled: Flag | None = None
    sensitivity: Annotated[int, Field(ge=0, le=100, strict=True)] | None = None

    @model_validator(mode="after")
    def _something(self) -> MotionChange:
        if self.enabled is None and self.sensitivity is None:
            raise ValueError("send enabled or sensitivity")
        return self


class PowerUp(_In):
    preset: Literal["safety", "powerfail", "last_on_state", "custom"]
    on: Literal["on", "off", "toggle", "previous"] | None = None
    brightness: Brightness | None = None
    mirek: Mirek | None = None
    xy: XY | None = None

    @model_validator(mode="after")
    def _custom_only(self) -> PowerUp:
        if self.preset != "custom" and any(v is not None for v in (self.on, self.brightness, self.mirek, self.xy)):
            raise ValueError("on, brightness, mirek and xy go with the custom preset only")
        if self.mirek is not None and self.xy is not None:
            raise ValueError("send mirek or xy, not both")
        return self


class PowerUpRequest(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    light_ids: Annotated[list[Id], Field(min_length=1, max_length=50)]
    power_up: PowerUp


GroupLights = Annotated[list[Id], Field(max_length=AUTO_LIGHTS_MAX)]


class RoomCreate(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    name: HueName
    archetype: RoomArchetype
    light_ids: GroupLights | None = None


class GroupChange(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    name: HueName | None = None
    archetype: RoomArchetype | None = None
    light_ids: GroupLights | None = None  # the group's whole list

    @model_validator(mode="after")
    def _something(self) -> GroupChange:
        if self.name is None and self.archetype is None and self.light_ids is None:
            raise ValueError("send a name, an archetype or lightIds")
        return self


class HueSceneChange(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    name: HueName | None = None
    speed: Unit | None = None
    auto_dynamic: Flag | None = None
    lights: Annotated[dict[Id, LightTarget], Field(min_length=1, max_length=AUTO_LIGHTS_MAX)] | None = None

    @model_validator(mode="after")
    def _something(self) -> HueSceneChange:
        if self.name is None and self.speed is None and self.auto_dynamic is None and self.lights is None:
            raise ValueError("send a name, speed, autoDynamic or lights")
        return self


class SceneRecall(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    action: Literal["active", "dynamic_palette", "static"] | None = None
    speed: Unit | None = None
    brightness: Brightness | None = None
    transition_ms: Annotated[int, Field(ge=0, le=TIMED_EFFECT_MS[1])] | None = None


class SmartSceneRequest(_In):
    model_config = ConfigDict(extra="ignore")
    on: Flag


class DeviceOut(TypedDict):
    id: str
    name: str
    category: Literal["light", "plug", "switch", "sensor", "bridge", "other"]
    archetype: str
    roomId: str | None
    lightIds: list[str]
    productName: str
    modelId: str
    manufacturer: str
    firmware: str
    zigbeeAddress: NotRequired[str]
    connectivity: NotRequired[Connectivity]
    battery: NotRequired[dict[str, Any]]
    motion: NotRequired[dict[str, Any]]  # enabled, sensitivity, maxSensitivity: never whether it sees motion
    buttons: NotRequired[int]
    update: NotRequired[str]


class DevicesResponse(TypedDict):
    devices: list[DeviceOut]
    fetchedAt: str
    stale: bool


# ---- describe a mood (docs/HUE.md "Describe a mood") -----------------------------------------------------------
MOOD_TEXT_MAX = 300
MOOD_SAY_MAX = 200


class MoodRequest(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    text: Annotated[str, AfterValidator(str.strip), Field(min_length=1, max_length=MOOD_TEXT_MAX)]
    group_id: Id | None = None
    time_zone: TimeZone


class MoodJobOut(TypedDict):
    id: str
    status: Literal["queued", "running", "done", "failed"]
    createdAt: str
    text: str
    groupId: str | None
    result: dict[str, Any] | None  # MoodResult: say, scene, automation
    error: dict[str, str] | None
