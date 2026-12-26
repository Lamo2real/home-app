/**
 * The numbers every surface's shader reads (docs/LIVE-SUN.md "One light for everything"), in one place.
 *
 * Each is a plain Float32Array. three copies a material's uniforms when it builds its shader, but hands such an array on
 * as it is: one write here reaches every material at once, whoever made it, with nothing to register. All zeros always
 * means "as three.js draws it": that is how the light steps aside for the tour's blueprint look (docs/TOUR.md).
 */
import * as THREE from 'three';

export const MAX_ROOMS = 12;
/** Lamps that light by themselves (engine/index.ts maxLights), and street lamps. */
export const MAX_POINTS = 16;
export const MAX_STREET_LAMPS = 12;
/** Windows that light the rooms you see while you walk. */
export const MAX_WINDOWS = 8;
/** Doorways that let one space's light into the next. */
export const MAX_DOORS = 14;

/** The light that bounces, followed with rays (bounce.ts). False: every room has its one soft colour again, and no shader has a word of it. */
export const BOUNCE = false;

const vec = () => ({ value: new Float32Array(4) });
/** Patches of sun on the floor of the room you stand in. */
export const MAX_PATCHES = 3;
const vecs = (n: number) => ({ value: new Float32Array(4 * n) });

/**
 * GLSL: how many metres the eye stands further off than it ever does from the sample home (docs/STREET.md "Light"). The
 * air is thinner by so much: a big building seen whole on a phone, from 350 m, was behind a veil.
 */
export const PAST = 'max(0.0, length(cameraPosition) - 200.0)';
/** How far the house is cut open over the home, 0 .. 1 (surfaces.ts): the street beside it is then held back (engine/street/light.ts). */
export const homeOpen = { value: 0 };
/** What each room of the home gets from its own lamps alone, three numbers a room (rooms.ts): for its windows, seen from outside. */
export const roomLamps = { value: new Float32Array(MAX_ROOMS * 3) };
export const lt = {
  /**
   * The still view: x: the sky's light comes from one shadowed direction after another, not from its map; y: this is one;
   * z: the light that comes round in a room does too (you stand in it); w: how much one direction counts for.
   */
  ltMode: vec(),
  /** x: the still view's picture number + 1 (0: the moving view); y: smooth edges for the sun's shadow. */
  ltShade: vec(),
  /** x: how thick the haze is, per metre; y z: the sun's side of the sky by day, plan axes; w: 0 at night .. 1 by day. */
  ltHaze: vec(),
  /** Everything outside the home is seen with its own exposure and white balance: rgb over the picture's own; w: on. */
  ltOut: vec(),
  /** Standing in a room under a fixed mood: toward the sun that shines on what is outside, when it is another than the one that comes in by the windows; w: it is. */
  ltSunOut: vec(),
  /** The picture's white balance, rgb. */
  ltWb: vec(),
  /** On a sunny day: how much more of the sky's light, rgb, the shade outside gets than the sky alone gives (0: none); w: the warm light the pavement throws up a wall. */
  ltFill: vec(),
  /** The sky's strength and tint inside the open home, rgb; w: how high the ground outside is. */
  ltSkyIn: vec(),
  /** Only while the still view is made: what its curve multiplies light by (rgb), and that it is on (w). For finished pictures. */
  ltBack: vec(),
  /** The home: its lowest and highest point, 1 when its rooms have their light, and how shut it is (0 seen from above, 1 inside). */
  ltHome: vec(),
  /** Standing in a room: x: how much of the sun's own light its patches show; y: daylight behind the curtains, 0 .. 1. */
  ltInside: vec(),
  /** What is left of the sun in the home: all of it by day; at night a little of the moon, in its own colour whatever the eye is used to. w: how much the floor mirrors of the windows. */
  ltMoonIn: vec(),
  /** Standing in a room the sun comes into: what its patches on the floor send back up, rgb, and the room's space, counted from 1; each patch's middle on the floor (x, z) and its size, m². */
  ltPatchIn: vec(),
  ltPatch: vecs(MAX_PATCHES),
  /** The camera behind you stands in the next room, its wall open: x: your room's space, counted from 1; y: how far its light goes on along the ceiling over the camera, 0 .. 1. */
  ltOver: vec(),
  /** While you walk: the light of a square metre of window, rgb, and how many there are; each one's middle and size, m²; the way it looks into the room (x, z) and its space, counted from 1. */
  ltDay: vec(),
  ltWindow: vecs(MAX_WINDOWS),
  ltWindowTo: vecs(MAX_WINDOWS),
  /** The home on the plan: min x, min z, max x, max z. */
  ltPlan: vec(),
  /** Per space: its box (min x, min z, max x, max z), the light that comes round and how large it is, the middle of its light and how one-sided it is. */
  ltRoomBox: vecs(MAX_ROOMS),
  ltRoomAmb: vecs(MAX_ROOMS),
  ltRoomFrom: vecs(MAX_ROOMS),
  /** Per lamp, in three's own order: x: the space it lights, counted from 1 (0: everywhere). */
  ltLampRoom: vecs(MAX_POINTS),
  /** Each doorway between two spaces: its middle on the plan (x, z), the way it runs (radians), and half its width in whole cm + a tenth of its height in metres. */
  ltDoor: vecs(MAX_DOORS),
  /** What the picture of the spaces covers: min x, min z, and one over its width and depth. */
  ltMapBox: vec(),
  /** The light that bounces in the rooms (bounce.ts): the height of its lowest points, one over how far apart they are, how many there are; w: it is there. */
  ltBake: vec(),
  /** Street lamps: where, and how strong; their colour, w: any lit. */
  ltStreet: vecs(MAX_STREET_LAMPS),
  ltStreetTint: vec(),
};
export type LightUniform = keyof typeof lt;

/**
 * Pictures the shaders look up. three.js would copy a texture for every material: not taking it for one (`isTexture`), it hands on
 * the very same picture, as it does the numbers above.
 */
export const shared = <T extends THREE.Texture>(t: T): T => { Object.defineProperty(t, 'isTexture', { value: false }); return t; };
const map = shared(new THREE.DataTexture(new Uint8Array(4 * 128 * 128).fill(255), 128, 128));
map.minFilter = map.magFilter = THREE.LinearFilter;
export const maps = {
  /** Which space every spot of the home is in (plan-map.ts). */
  ltPlanMap: { value: map as THREE.Texture },
  /** How much the furniture keeps the light off the floor, 0 none (contact.ts). */
  ltFloorMap: { value: shared(new THREE.Texture()) as THREE.Texture },
  /** The light that bounces in each space (bounce-rays.ts `pack`). */
  ltBakeMap: { value: null as unknown as THREE.Texture },
};
const bake = shared(new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType));
bake.minFilter = bake.magFilter = THREE.LinearFilter;
maps.ltBakeMap.value = bake;
/** Another plan: its picture, and what it covers. */
export function setPlanMap(box: readonly [number, number, number, number], data: Uint8Array) {
  map.image.data.set(data);
  map.needsUpdate = true;
  put('ltMapBox', box[0], box[1], 1 / (box[2] - box[0]), 1 / (box[3] - box[1]));
}

/** Writes one vector (of an array: the `i`th). */
export function put(k: LightUniform, x: number, y: number, z: number, w = 0, i = 0) {
  const a = lt[k].value, o = i * 4;
  a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = w;
}

/** An empty room's box is inside out, so nothing is ever in it. */
export function clearRooms(from = 0) {
  for (let i = from; i < MAX_ROOMS; i++) put('ltRoomBox', 1, 1, -1, -1, i);
}
clearRooms();

/** The sky as it stands now, for whatever stands outside (light/index.ts `skyState`). */
export type SkyState = {
  /** Toward the sun (or the moon), plan axes: x right, y up, z plan down. */
  direction: THREE.Vector3;
  /** The sun's light on a surface that faces it (linear rgb times strength), and the sky's on flat ground. */
  sun: THREE.Color;
  sky: THREE.Color;
  /** The sun's colour and strength apart. */
  sunColor: THREE.Color;
  sunStrength: number;
  /** 0 by day .. 1 at night: how far street lamps and windows are lit. */
  night: number;
  /** Fog's colour just over the horizon, linear. */
  haze: THREE.Color;
  /** The exposure and white balance the outside is seen with: a material three.js does not light multiplies by it. */
  outside: THREE.Color;
};
export const sky: SkyState = {
  direction: new THREE.Vector3(0, 1, 0), sun: new THREE.Color(), sky: new THREE.Color(), sunColor: new THREE.Color(), sunStrength: 0,
  night: 0, haze: new THREE.Color(), outside: new THREE.Color(1, 1, 1),
};
const listeners = new Set<(s: SkyState) => void>();
export function onSkyChange(fn: (s: SkyState) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function skyChanged() { for (const fn of [...listeners]) fn(sky); }

/** Where street lamps' heads are, metres, plan axes. Null: none said, eight stand round the block. */
export type StreetLamps = readonly (readonly [number, number, number])[] | null;
/** What a running engine offers the other parts (light/index.ts): the newest one is asked for a frame, all of them get the lamps. */
export type LightEngine = { requestRender(): void; streetLamps(at: StreetLamps): void };
const engines: LightEngine[] = [];
let lamps: StreetLamps = null;
export function joinEngine(e: LightEngine): () => void {
  engines.push(e);
  e.streetLamps(lamps);
  return () => { const i = engines.indexOf(e); if (i >= 0) engines.splice(i, 1); };
}
export function askForRender() { engines[engines.length - 1]?.requestRender(); }
export function placeStreetLamps(at: StreetLamps) {
  lamps = at;
  for (const e of engines) e.streetLamps(at);
}

/** What the fly-in cuts away: everything of the building above this height (light/cut.ts). */
export const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
