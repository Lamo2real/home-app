"""Contract types (shared/contract.ts, CONTRACT.md v1).

Inputs are validated with pydantic and serialised with `by_alias=True, exclude_unset=True` so the JSON
matches the contract exactly and unknown fields the web app adds later are kept (`extra="allow"`).
Outputs built by the backend (HomeState) are TypedDicts so `null` and missing stay distinct.
"""

from __future__ import annotations

import math
import re
from typing import Annotated, Any, Literal, NotRequired, TypedDict

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator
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

    @model_validator(mode="after")
    def _one_way(self) -> SearchRequest:
        if self.code is not None and self.install_code is not None:
            raise PydanticCustomError("one_code", "send a code or an installCode, not both")
        return self


class LampRoomRequest(_In):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="ignore")
    room_id: Id


# ---- section 4: app scenes --------------------------------------------------------------------------
class LightTarget(_In):
    on: bool
    brightness: Brightness | None = None
    mirek: Mirek | None = None
    xy: XY | None = None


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
        for field in ("rotation", "tilt", "length", "arms", "heads"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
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
    fetchedAt: str  # when Hue last told the backend the lights' state (CONTRACT.md section 2)
    stale: bool  # true when Hue is busy or down and this is the last good snapshot
    staleSince: NotRequired[str]  # with stale: since when Hue has been refusing (ISO 8601 UTC)
    retryInSeconds: NotRequired[int]  # with stale and a back-off: when the backend will ask Hue again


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


# ---- /api/daylight (CONTRACT.md v1.7, docs/DAYLIGHT.md) -----------------------------------------------
DaylightPhase = Literal["off", "no_site", "no_hue", "waiting", "following", "done", "too_light"]


class DaylightSettings(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

    enabled: Annotated[bool, Field(strict=True)] = False
    room_ids: Annotated[list[Id], Field(max_length=100)] | None = None
    brightness: Annotated[int, Field(ge=20, le=100, strict=True)] = 70

    def out(self) -> dict[str, Any]:
        return {"enabled": self.enabled, "roomIds": self.room_ids, "brightness": self.brightness}


class DaylightStatus(TypedDict):
    phase: DaylightPhase
    level: float
    startsAt: str | None
    darkAt: str | None
    weather: Literal["live", "clear_sky"]
    handsOff: list[str]
    lastRunAt: str | None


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
