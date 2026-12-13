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
};

export type Opening = { at: number; width: number; kind: 'door' | 'window'; sill?: number; head?: number };
export type Wall = { a: [number, number]; b: [number, number]; height?: number; thickness?: number; openings?: Opening[] };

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
};

export type Furniture = {
  id: string;
  kind: string;
  roomId: string;
  position: [number, number, number];
  rotation?: number;
  size?: [number, number, number];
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

export type MeResponse = {
  user: { sub: string; email?: string };
  hue: { linked: boolean; bridgeId?: string; linkedAt?: string; clientConfigured: boolean };
};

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
