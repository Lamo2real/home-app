// Types from CONTRACT.md v1. Shared by web/ and api/. Change CONTRACT.md first.

export type RoomArchetype =
  | 'living_room' | 'kitchen' | 'dining' | 'bedroom' | 'kids_bedroom' | 'bathroom'
  | 'office' | 'hallway' | 'toilet' | 'balcony' | 'closet' | 'storage' | 'other';

export type XY = { x: number; y: number };

export type Room = {
  id: string;
  name: string;
  archetype: RoomArchetype;
  lightIds: string[];
  groupedLightId?: string;
};

export type Light = {
  id: string;
  name: string;
  archetype: string;
  roomId: string | null;
  on: boolean;
  brightness: number;
  mirek: number | null;
  xy: XY | null;
  colorMode: 'ct' | 'xy' | 'none';
  supports: { dimming: boolean; ct: boolean; color: boolean };
  mirekRange: [number, number];
  reachable: boolean;
};

export type HueScene = { id: string; name: string; roomId: string | null };

export type HomeState = {
  source: 'hue' | 'demo';
  bridge?: { id: string; name: string };
  rooms: Room[];
  lights: Light[];
  hueScenes: HueScene[];
  /** When Hue last told the backend the lights' state. */
  fetchedAt: string;
  /**
   * True when Hue is busy (rate limited) or down and this is the backend's last good snapshot
   * (CONTRACT.md §2). Optional: the demo and older backends leave it out.
   */
  stale?: boolean;
  /** With `stale`: since when Hue has been refusing (ISO 8601 UTC). */
  staleSince?: string;
  /** With `stale` and a back-off: seconds until the backend asks Hue again. */
  retryInSeconds?: number;
};

export type LightCommand = {
  target: { type: 'light' | 'grouped_light'; id: string };
  on?: boolean;
  brightness?: number;
  mirek?: number;
  xy?: XY;
  transitionMs?: number;
};

export type CommandResult = { target: LightCommand['target']; ok: boolean; error?: string };

export type TimeOfDay = 'sunrise' | 'afternoon' | 'sunset' | 'blue_hour' | 'night';

export type LightTarget = { on: boolean; brightness?: number; mirek?: number; xy?: XY };

/**
 * v1.8 (docs/MODES.md): the owner's light modes are custom scenes (`builtIn: false`). The editor writes
 * `default` (whole home, all the same), `rooms` (Hue room id) and `lights` (Hue light id).
 */
export const MODE_LIMITS = { maxModes: 100, nameMax: 40, maxTargets: 500, kelvinMin: 2000, kelvinMax: 6500 } as const;

export type AppScene = {
  id: string;
  name: string;
  builtIn: boolean;
  swatch: string;
  timeOfDay?: TimeOfDay;
  default?: LightTarget;
  archetypes?: Partial<Record<RoomArchetype, LightTarget>>;
  rooms?: Record<string, LightTarget>;
  lights?: Record<string, LightTarget>;
};

export type LayoutRoom = {
  id: string;
  name: string;
  archetype: RoomArchetype;
  polygon: [number, number][];
  hueRoomId?: string;
  floor?: 'wood' | 'tile' | 'carpet' | 'stone';
  /** v1.19: picked but not moved, resized or deleted until unlocked. */
  locked?: boolean;
};

/** `id` (v1.12): every window has one, unique in the layout; its views are kept under it (docs/WINDOW-VIEWS.md). */
export type Opening = { id?: string; at: number; width: number; kind: 'door' | 'window'; sill?: number; head?: number };
/** `locked` (v1.19): not moved, resized or deleted until unlocked. */
export type Wall = { a: [number, number]; b: [number, number]; height?: number; thickness?: number; openings?: Opening[]; locked?: boolean };

export type FixtureKind =
  | 'ceiling' | 'pendant' | 'wall' | 'chandelier' | 'floor_lamp' | 'table_lamp'
  | 'spot' | 'track' | 'recessed' | 'strip' | 'bulb';

/** v1.5. Lamp shade styles (docs/LIGHT-TYPES.md). */
export type ShadeStyle = 'drum' | 'cone' | 'empire' | 'dome' | 'globe' | 'bell' | 'cylinder';

/** v1.5. A lamp shade: colour `#rrggbb`, diameter 0.05..1.5 m, height 0.03..1.0 m. */
export type Shade = { style: ShadeStyle; color: string; diameter: number; height: number };

export type Fixture = {
  id: string;
  kind: FixtureKind;
  roomId: string;
  /** The mount point (docs/LIGHT-TYPES.md): ceiling point, wall-face point, floor/table-top point, strip start, track centre. */
  position: [number, number, number];
  hueLightId?: string;
  /** v1.28, table_lamp only: the id of the piece of furniture whose flat top it stands on. Absent: on nothing drawn. */
  standsOn?: string;
  // v1.5, all optional; absent means the kind's default. Only on the kinds named; the API refuses others.
  /** wall, spot, track, strip: degrees about the vertical axis, plan view, -360..360. Default 0. */
  rotation?: number;
  /** spot, track: degrees down from horizontal, 0..90 (90 = straight down). Default 90. */
  tilt?: number;
  /** track 0.3..8 m (default 1.5), strip 0.1..20 m (default 1.0). */
  length?: number;
  /** chandelier: 3..16 arms. Default 6. */
  arms?: number;
  /** track: 1..8 heads. Default 3. */
  heads?: number;
  /** pendant, wall, chandelier, floor_lamp, table_lamp. Absent: the kind's default shade; null: no shade. */
  shade?: Shade | null;
  /** v1.19: not moved, turned or deleted until unlocked. */
  locked?: boolean;
  /** v1.19: things with the same group (1..64 chars) are picked and moved together. */
  group?: string;
};

export type Furniture = {
  id: string;
  kind: string;
  roomId: string;
  position: [number, number, number];
  rotation?: number;
  size?: [number, number, number];
  /** v1.19: not moved, resized, turned or deleted until unlocked. */
  locked?: boolean;
  /** v1.19: things with the same group (1..64 chars) are picked and moved together. */
  group?: string;
};

export type HomeLayout = {
  version: number;
  name: string;
  placeholder: boolean;
  rooms: LayoutRoom[];
  walls: Wall[];
  fixtures: Fixture[];
  furniture: Furniture[];
  /** Where the home is and which way it faces (v1.4). Absent until the owner sets a location. */
  site?: Site;
  /** The building the home is in (v1.13, docs/BUILDING.md). Absent until the owner chooses one. */
  building?: Building;
};

/** v1.13. Building limits (docs/BUILDING.md); the API refuses anything outside them. */
export const BUILDING_LIMITS = {
  coord: 1000, maxPoints: 500, maxHoles: 20, maxLevels: 200,
  levelHeightMin: 2, levelHeightMax: 10, roofHeightMin: 0.5, roofHeightMax: 30,
} as const;

/** v1.13. Plan metres, the same frame as the rooms. */
export type Building = {
  footprint: [number, number][];   // the outline, 3..500 points
  holes?: [number, number][][];    // courtyards, at most 20
  levels: number;                  // whole floors above the ground, 1..200
  levelHeight: number;             // metres per floor, 2..10
  floor: number;                   // the home's floor, 0 = ground floor, below levels
  roof: 'flat' | 'pitched';
  roofHeight?: number;             // pitched only, 0.5..30 m (default 3)
  origin: [number, number];        // the plan point where site.lat/lon is (the ground photo's pin)
  osmId?: string;                  // 'way/<id>' | 'relation/<id>'
  colour?: string;                 // v1.26: the walls' colour as the owner said it, '#rrggbb'
};

/** v1.4. lat/lon in degrees, WGS84, kept to 4 decimals. northDeg: clockwise angle (degrees) from plan "up" (-z) to true north; 0 = plan up is north. */
export type Site = { lat: number; lon: number; northDeg: number };

/** v1.4. Short summary of the weather at the site, from Open-Meteo's weather code. */
export type SkyCondition = 'clear' | 'partly_cloudy' | 'overcast' | 'fog' | 'rain' | 'snow' | 'thunder';

/** v1.4. `GET /api/sky`. */
export type SkyResponse = {
  cloudCover: number;        // total cloud cover, % 0..100
  directRadiation: number;   // direct shortwave on a horizontal plane, W/m², instant value at fetchedAt
  diffuseRadiation: number;  // diffuse shortwave on a horizontal plane, W/m², instant value at fetchedAt
  isDay: boolean;
  condition: SkyCondition;
  fetchedAt: string;         // ISO 8601 UTC, when Open-Meteo answered
  stale: boolean;            // true: Open-Meteo is unreachable and this is the last good answer
};

export type ApiError = { error: { code: string; message: string } };

/** v1.27 `GET /api/hue/search`: whether the bridge is still looking for new lamps (docs/HUE.md "Finding new lamps"). */
export type LampSearch = { active: boolean };

/**
 * v1.28 what a lamp's Hue QR code holds (docs/HUE.md "Finding new lamps"): its Zigbee address (8 bytes with colons) and
 * its install code (36 hex). The code is the lamp's secret: never logged, stored or put in a URL.
 */
export type InstallCode = { mac: string; code: string };

/** v1.28 `POST /api/hue/identify`: the lamp with that address, or null when Hue knows none. */
export type LampIdentity = { lightId: string | null };

export type MeResponse = {
  user: { sub: string; email?: string; owner?: boolean }; // v1.16: owner = may open Settings → People
  hue: { linked: boolean; bridgeId?: string; linkedAt?: string; clientConfigured: boolean };
  consent?: Consent; // v1.17
};

/** v1.17. Whether this account may use Lumen (docs/SIGNUP.md). `exempt`: the owner and household, who are never gated. */
export type ConsentHow = 'signup' | 'retick' | 'stop' | 'link' | 'owner';
export type Consent = {
  subscribed: boolean;
  exempt: boolean;
  version: string | null; // the wording version they saw; null: never ticked
  at: string | null;
  how: ConsentHow | null;
};

/** v1.16. One account, as Settings → People shows it (docs/PEOPLE.md). `id` is the Cognito username. */
export type Person = {
  id: string;
  name: string; // '' for an account made before v1.16
  email: string;
  status: 'invited' | 'active' | 'off'; // invited: has not signed in yet
  role: 'owner' | 'household' | 'member'; // owner and household share the first home; a member has their own
  you: boolean;
  createdAt: string | null;
  consent?: Consent | null; // v1.17
};
export type PeopleResponse = { people: Person[]; subscribers: number }; // v1.17: subscribers = people who ticked
export type PersonResponse = { person: Person };

export type RuntimeConfig = {
  apiBase: string;
  region: string;
  auth: { clientId: string }; // Cognito app client; sign-in calls cognito-idp.<region>.amazonaws.com
};

// v1.7 — lights follow the daylight (docs/DAYLIGHT.md)
export type DaylightSettings = {
  enabled: boolean;          // default false
  roomIds: string[] | null;  // Hue room ids (HomeState rooms); null = every room
  brightness: number;        // whole number 20..100: how bright the lamps get when it is fully dark. Default 70
};

export type DaylightPhase = 'off' | 'no_site' | 'no_hue' | 'waiting' | 'following' | 'done' | 'too_light';

export type DaylightStatus = {
  phase: DaylightPhase;
  level: number;             // 0..1, how far into the evening the lamps are
  startsAt: string | null;   // ISO 8601 UTC, by the forecast
  darkAt: string | null;     // ISO 8601 UTC, by the forecast
  weather: 'live' | 'clear_sky';
  handsOff: string[];        // light ids left alone this evening because the owner changed them
  lastRunAt: string | null;
};

export type DaylightResponse = { settings: DaylightSettings; status: DaylightStatus };

// v1.9 — every room keeps its photos (docs/ROOM-PHOTOS.md). Walls and corners are 0-based: wall i runs from
// polygon[i] to polygon[i + 1]. Lengths in cm, plan points of shots in metres.
export type RoomShotKind = 'doorway' | 'corner' | 'closeup' | 'wall' | 'ceiling' | 'extra';
export type RoomShotInfo = {
  kind: RoomShotKind;
  stand: [number, number] | null;   // metres on the plan, where the owner stood
  look: [number, number] | null;    // metres on the plan, what the camera pointed at
  text: string;                     // 1..200 chars: the words the tour showed
};
export type RoomPhotoSource = 'tour' | 'added' | 'missing';
export type RoomPhoto = {
  id: string;                       // slot id k_<16 hex>, stable when the photo is replaced
  url: string;                      // presigned GET, the full photo
  thumbUrl: string;                 // presigned GET, 384 px thumbnail
  widthPx: number;
  heightPx: number;
  bytes: number;
  takenAt: string;                  // when this slot was first filled
  replacedAt: string | null;        // when the photo in this slot was last replaced
  source: RoomPhotoSource;
  shot: RoomShotInfo | null;
  ask: string | null;               // the "take this photo" text it answers (source 'missing')
};
export type RoomMissingKind = 'wall' | 'corner' | 'closeup' | 'ceiling' | 'floor' | 'window' | 'door' | 'object';
export type RoomMissingPhoto = {
  id: string;                       // m1, m2, … inside one read
  text: string;                     // 1..160 chars, plain words: where to stand, what to photograph, why
  kind: RoomMissingKind;
  wall: number | null;              // 0-based outline wall, or null
  corner: number | null;            // 0-based outline corner, or null
};
export type RoomLastRead = {
  jobId: string;
  at: string;
  status: 'done' | 'failed';        // a failed read never replaces a done one
  confidence: number | null;        // 0..1
  missing: RoomMissingPhoto[];
  photosRead: number;
};
export type RoomPhotos = {
  roomId: string;
  photos: RoomPhoto[];              // in order
  expiresAt: string;                // when the links stop working
  lastRead: RoomLastRead | null;
  reading: { jobId: string } | null;// a read queued or running now
  readsToday: number;               // reads of this room today (UTC)
  limits: { photosPerRoom: number; photosPerRead: number; readsPerRoomPerDay: number };
};
export type KeepPhoto = {
  photoId: string;                  // p_<16 hex>, uploaded to the scan as kind 'photo'
  shot: RoomShotInfo | null;
  source: RoomPhotoSource;
  ask: string | null;               // 1..160 chars, exactly when source is 'missing'
};
export type RoomOpeningIn = { wall: number; kind: 'door' | 'window'; centerCm: number; widthCm: number };
export type RoomReadBody = {
  room: { id: string; name: string; archetype: RoomArchetype; polygon: [number, number][] }; // cm
  ceilingCm?: number;               // 200..500, default 250
  openings: RoomOpeningIn[];        // the plan's doors and windows on this room's walls, at most 64
  scanId: string | null;            // the import flow's scan (counts on its roomReads), or null
  slotIds: string[] | null;         // a subset to read, in order; null = every kept photo
};
export type CheckStatus = 'matches' | 'different' | 'not_seen';
export type RoomWallCheck = {
  wall: number;
  planCm: number;
  status: CheckStatus;
  seenCm: number | null;
  suggestCm: number | null;         // only when the photos clearly show a different, plausible length
  confidence: number;
  reason: string;
};
export type RoomCornerCheck = {
  corner: number;
  planDeg: number;                  // the angle inside the room, 0..360
  status: CheckStatus;
  seenDeg: number | null;
  suggestDeg: number | null;
  confidence: number;
};
export type RoomFeature = {
  id: string;                       // x1, x2, …
  wall: number;
  kind: 'door' | 'window' | 'niche';
  centerCm: number;                 // from the wall's first corner along the wall to the middle
  widthCm: number;
  sillCm: number | null;
  headCm: number | null;
  planOpening: number | null;       // index into the read's openings it corrects, or null (the plan lacks it)
  confidence: number;
};
export type RoomCheck = {
  confidence: number | null;
  missing: RoomMissingPhoto[];
  walls: RoomWallCheck[];           // exactly one per outline wall, in order
  corners: RoomCornerCheck[];       // exactly one per outline corner, in order
  features: RoomFeature[];
};

// ---------- v1.12: views out of the windows (docs/WINDOW-VIEWS.md) ----------

export type WindowViewTime = 'day' | 'night';
export type WindowViewAngle = 'left' | 'front' | 'right';
export type WindowView = {
  time: WindowViewTime;
  angle: WindowViewAngle;
  url: string; thumbUrl: string;    // presigned GETs (15 minutes): the photo, its 384 px thumbnail
  widthPx: number; heightPx: number; bytes: number;
  takenAt: string;                  // ISO 8601 UTC
};
export type WindowViews = {
  windowId: string;                 // the window's Opening.id
  views: WindowView[];              // day before night; left, front, right; at most one per time and angle
};
export type AllWindowViews = {
  windows: WindowViews[];           // every window with at least one view
  expiresAt: string;                // when the links stop working
};

// ---------- v1.22: the place pack (docs/PLACE.md) ----------

/** The real building, or the street around it, as data. Opaque here: what is in it is checked by what draws it. */
export type PlaceSpec = { [name: string]: unknown };
/** A place pack's JSON: at least one of `house` and `street`. A spec points at a picture by its name in `files`. */
export type PlaceData = { v: 1; house?: PlaceSpec; street?: PlaceSpec; files: string[] };
/** One picture of a pack. `url`: a presigned GET, 15 minutes. */
export type PlaceFile = { name: string; url: string; bytes: number; widthPx: number; heightPx: number };
export type Place = {
  id: string;                       // changes whenever the pack does
  savedAt: string;                  // ISO 8601 UTC
  bytes: number;                    // the JSON and every picture
  dataUrl: string;                  // presigned GET, 15 minutes: `PlaceData`
  dataBytes: number;
  files: PlaceFile[];
};
/** `GET` and `PUT /api/place`. */
export type PlaceResponse = { place: Place | null; expiresAt: string };
/** `POST /api/place/uploads`: presigned PUTs, one for the JSON and one per picture, in the order asked. */
export type PlaceUploads = { id: string; dataUrl: string; files: { name: string; url: string }[]; expiresAt: string };

/** What one pack may hold. The API refuses more (api/src/home_api/importer/limits.py: keep the two in step). */
export const PLACE_LIMITS = {
  bytes: 40 * 1024 * 1024, dataBytes: 8 * 1024 * 1024,
  /** Inside the JSON: how many values, how deep, the largest number, the longest text and field name. */
  values: 1_000_000, depth: 24, number: Number.MAX_SAFE_INTEGER, text: 2000, field: 100,
  pictures: 60, pictureBytes: 10 * 1024 * 1024, pictureSide: 8192, picturePixels: 4096 * 4096,
} as const;
