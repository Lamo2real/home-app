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
  fetchedAt: string;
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

export type FixtureKind = 'ceiling' | 'pendant' | 'floor_lamp' | 'table_lamp' | 'strip' | 'spot' | 'bulb';
export type Fixture = {
  id: string;
  kind: FixtureKind;
  roomId: string;
  position: [number, number, number];
  hueLightId?: string;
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
