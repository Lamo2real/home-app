/**
 * How a house looks (docs/BUILDING.md "Materials" and "Windows"): two materials for the whole of it.
 *
 * - The walls: one picture of each material's tone and one of its relief (house/pictures.ts), the house's own colours
 *   on top, soot and rain over metres so no wall is one flat colour, brick with its own joints.
 * - The openings: frames, sashes and bars drawn sharp at any distance, a room behind every pane (one ray against a box:
 *   walls, floor, furniture, curtains, a lamp), and what glass really mirrors: the sky above, the houses across, the
 *   road below. The sun and lamps are never mirrored, so nothing glints.
 *
 * Both take their light from whatever lights the scene (the sun, the sky's light map or the hemisphere light) and leave
 * out the home's own lamps, which are inside. Street lamps are added up in the shader: no real lights. Both are cut off
 * at `hsCut`, the home's floor line, once the fly-in has opened the house; what lifts off has a material of its own that fades
 * (docs/BUILDING.md "The fly-in"). With `hsOut`, for the view out of the home, the wall right before its rooms is not there, nor is any wall you are behind.
 */
import * as THREE from 'three';
import { capNight, capTint } from '../materials/palette';
import type { HouseKind, HouseMaterial, HouseWindow } from '../../lib/house-spec';
import { drawsPlain } from '../light/no-card';
import { quickLight } from '../light/quick';
import { AJAR, CRACK, CRACKS, OPEN, TEAR, TEARS } from './mesh';
import { TOPS } from './front';
import { SHOP_GLSL, SHOPS } from './shops';
import { registerMaterial } from '../light/materials';
import { SUN_LEAST } from '../light/moods';
import { CELLS } from '../light/plan-map';
import { POOLS } from '../light/pools';
import { lt, maps, MAX_ROOMS, roomLamps } from '../light/shared';
import { GLOW, streetGlow } from '../light/street-glow';
import type { HousePictures } from './pictures';

export const LAMPS = 8;
/** How strong the lamp over a door is (light/street-glow.ts stDoorLight), the street's own too. */
export const DOOR_LAMP = 8;
/** The windows' and the town's light on a wall at night, from the lamps' own measure of the picture's exposure (stGlowAt.w) to 1 at the Night mood. */
export const TOWN_LIGHT = 5.5;
/** A picture's size on the wall, metres, and how rough the material is, unless the house says otherwise; how strong its relief, its weather and its tone's own light and dark are. */
const KINDS: Record<HouseKind, { tile: [number, number]; rough: number; relief: number; stain: number; grain?: number }> = {
  plain: { tile: [2, 2], rough: 0.62, relief: 0, stain: 0.25 },
  plaster: { tile: [2, 2], rough: 0.92, relief: 0.9, stain: 1 },
  render: { tile: [2, 2], rough: 0.94, relief: 1, stain: 0.7 },
  brick: { tile: [2.5, 1.8], rough: 0.88, relief: 1, stain: 0.6 },
  blocks: { tile: [2.4, 1.8], rough: 0.9, relief: 1, stain: 0.9 },
  ashlar: { tile: [3.2, 3.2], rough: 0.82, relief: 1, stain: 0.7 },
  rustic: { tile: [2.6, 2.6], rough: 0.93, relief: 1, stain: 0.5 },
  granite: { tile: [1.1, 1.1], rough: 0.5, relief: 0.5, stain: 0.3, grain: 0.45 },
  tiles: { tile: [1.3, 1.92], rough: 0.72, relief: 1, stain: 0.7 },
  seam: { tile: [2.4, 2.4], rough: 0.46, relief: 1, stain: 0.6 },
  felt: { tile: [2.2, 2.2], rough: 0.92, relief: 0.8, stain: 0.8 },
};
/** Kinds the shader lays itself: sheet metal with upright seams, felt in welded lengths. */
const ROOFS: Partial<Record<HouseKind, number>> = { seam: 1, felt: 2 };
const OPENINGS: Record<HouseWindow['kind'], number> = { window: 0, shop: 1, door: 2, gate: 3, garage: 4, louvre: 5 };

/** What the sunny side of the street and of the yard sends back onto the walls in the shade: irradiance, the same for every house. */
const bounce = { value: new THREE.Color(0, 0, 0) }, bounceSun = { value: new THREE.Vector3(0, 1, 0) }, noMoon = { value: 1 };
export function setHouseBounce(s: { direction: { x: number; y: number; z: number }; side?: { x: number; y: number; z: number }; sunColor: string; sunIntensity: number; hemiSky: string; hemiIntensity: number }): void {
  const sun = new THREE.Color(s.sunColor).multiplyScalar(0.42 * s.sunIntensity * Math.max(0, s.direction.y)), sky = new THREE.Color(s.hemiSky).multiplyScalar(0.55 * s.hemiIntensity);
  const to = s.side ?? s.direction; bounceSun.value.set(to.x, to.y, to.z);
  noMoon.value = s.sunIntensity > SUN_LEAST ? 0 : 1;
  // Pale plaster and paving: warmer than what falls on them.
  bounce.value.copy(sun.add(sky)).multiply(new THREE.Color(0.112, 0.106, 0.096));
}
/** No sun map yet: one point of the right kind. With nothing at all in its place the shader has a picture that is no depth, and a browser may then not draw the house (three.js fills in none by itself). */
export const NO_SUN = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
NO_SUN.compareFunction = THREE.LessEqualCompare; NO_SUN.needsUpdate = true;
export type HouseUniforms = ReturnType<typeof houseUniforms>;
/** How many chimneys leave soot on the roof below them. */
export const STACKS = 8;
const v4 = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());

/** Everything the shaders read: shared by the house's two materials and its shadow, so one change moves them all. */
export function houseUniforms(materials: HouseMaterial[], windows: HouseWindow[], pictures: HousePictures, ground: number, up: boolean[] = [], floors: readonly [number, number] = [4, 3], glows: number[] = []) {
  const a = v4(materials.length), b = v4(materials.length), c = v4(materials.length), d = v4(materials.length), k = new THREE.Color();
  materials.forEach((m, i) => {
    const o = KINDS[m.kind], tile = m.tile ?? o.tile;
    k.set(m.colour);
    const layer = pictures.layer(m.kind);
    // w: its picture, -1 for none; how softly it is lit at night (the file's own, or a shop's: shops.ts) is so much under -1, or 0.4 of it over the picture's number.
    const lit = m.glow ?? glows[i] ?? 0;
    a[i]!.set(k.r, k.g, k.b, layer < 0 ? layer - lit : layer + 0.4 * lit);
    k.set(m.joint ?? m.colour);
    b[i]!.set(k.r, k.g, k.b, m.kind === 'brick' ? 1 : 0);
    c[i]!.set(1 / tile[0], 1 / tile[1], m.rough ?? o.rough, m.metal ?? 0);
    d[i]!.set(o.relief, o.stain, 0, o.grain ?? 1);
  });
  const w = v4(windows.length), x = v4(windows.length), y = v4(windows.length), z = v4(windows.length);
  windows.forEach((t, i) => {
    k.set(t.colour ?? '#e8e5dc');
    const round = t.head === 'round' ? t.width / 2 : t.rise ?? t.width / 8, low = t.kind === 'window' ? (t.height > 2.05 ? 0.12 : 0.85) : t.kind === 'shop' ? 0.5 : 0;
    w[i]!.set(OPENINGS[t.kind], t.parts ?? (t.width > 0.95 ? 2 : 1), t.transom ?? 0, t.frame ?? (t.kind === 'shop' ? 0.06 : 0.065));
    x[i]!.set(k.r, k.g, k.b, t.head === 'round' ? 2 : t.head === 'segment' ? 1 : 0);
    y[i]!.set(t.bars?.[0] ?? 1, t.bars?.[1] ?? 1, round, low);
    if (t.sash) k.set(t.sash.colour);
    z[i]!.set(k.r, k.g, k.b, t.sash?.width ?? (t.kind === 'window' ? 0.042 : t.kind === 'shop' ? 0 : 0.05));
  });
  return {
    /** Which roof the shader lays, for every material: 0 none, else ROOFS; 0.4 for what only stands on one (build.ts onRoofs), -1 a wall's coat of plaster. */
    hsRoof: { value: materials.map((m, i) => ROOFS[m.kind] ?? (up[i] ? 0.4 : m.kind === 'plaster' || m.kind === 'render' ? -1 : 0)) },
    hsMatA: { value: a }, hsMatB: { value: b }, hsMatC: { value: c }, hsMatD: { value: d },
    hwA: { value: w }, hwB: { value: x }, hwC: { value: y }, hwD: { value: z },
    hsTone: { value: pictures.tone }, hsRelief: { value: pictures.relief }, hsReady: { value: pictures.ready },
    /** All above this height is pressed flat onto it. */
    hsCut: { value: 1e6 }, hsShadowCut: { value: 1e6 }, hsTop: { value: 0 },
    /** 1 while you look out of the home: the piece of wall right before its rooms, with its windows, is left out. */
    hsOut: { value: 0 },
    /** The sun on the house while you look out (sun-map.ts): the picture, from the world into it, and the sun it was made for; w: how wide one of its points is, metres, 0 for none. */
    hsSunMap: { value: NO_SUN }, hsSunAt: { value: new THREE.Matrix4() }, hsSunTo: { value: new THREE.Vector4(0, 1, 0, 0) },
    /** The cut lies open over the home's rooms: 0 shut .. 1 open (engine/light/surfaces.ts). */
    hsCutOpen: { value: 0 }, capNight, capTint,
    /** The walls you are behind then, a bit each by their number (house/build.ts): of those only odd edges would show. */
    hsBehind: { value: new Uint32Array(8) },
    /** How much of the house shows, 0..1. */
    hsFade: { value: 1 }, hsShadowFade: { value: 1 },
    /** 1: the house is open: what lies pressed on the cut is plain and dark. */
    hsLid: { value: 0 },
    /** The home's own front (house/front.ts), 0 for anything else: how high each of its walls stands. */
    hsFront: { value: 0 }, hsTops: { value: new Float32Array(TOPS) },
    hsGround: { value: ground },
    /** Where the first floor over the ground lies, over the ground, and how high a floor is, metres: a front was plastered floor by floor. */
    hsFloors: { value: new THREE.Vector2(floors[0], floors[1]) },
    /** What each of the home's rooms gets from its own lamps: its low windows at the front show it. */
    hsRoomLamps: roomLamps,
    /** The open house (section.ts): the home's middle on the plan and how far its rooms reach; the tone it is closed in. */
    hsHomeAt: { value: new THREE.Vector3(0, 0, 8) }, hsFarTone: { value: new THREE.Color('#77787a') },
    /** The way its walls run on the plan, and across: the felt's lengths lie so. */
    hsHomeWay: { value: new THREE.Vector4(1, 0, 0, 1) },
    /** 0 by day .. 1 at night: how many lamps are on indoors; and how bright they look next to the daylight. */
    hsBounce: bounce, hsBounceSun: bounceSun, hsNoMoon: noMoon, hsLit: { value: 0 }, hsGain: { value: 1 },
    /** 0 until it is really night .. 1: the moon and the sky over a town, on the roofs. */
    hsMoon: { value: 0 },
    /** 1: the roof let down round the open home (house/low-roof.ts): beside lit rooms it is grey at night, never blue. */
    hsLow: { value: 0 },
    /** Street lamps: where (y in the engine) and how strong; their colour. */
    hsLamps: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4(0, -1e4, 0, 0)) }, hsLampTint: { value: new THREE.Color('#ffdab2') }, ...streetGlow,
    /** Metres to the houses across the street, and how high they stand. */
    hsAcross: { value: new THREE.Vector2(20, 17) },
    /** The chimneys, on the plan: x and z, half their width; w is 1 for one that is there. Soot runs down the roof below them. */
    hsStacks: { value: v4(STACKS) },
    /** The photo from above on a flat roof: plan x and z to the picture's u and v; w of `hsPhotoU` is 1 while there is one. */
    hsPhoto: { value: null as THREE.Texture | null }, hsPhotoU: { value: new THREE.Vector4(0, 0, 0, 0) }, hsPhotoV: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
}

const COMMON = /* glsl */ `
#define HS_MATS HS_MAT_COUNT
#define HS_WINS HS_WIN_COUNT
uniform float capNight; uniform vec3 capTint; uniform vec3 hsBounce; uniform vec3 hsBounceSun; uniform float hsNoMoon; uniform float hsOut; uniform float hsCut; uniform float hsLit; uniform float hsGain; uniform float hsMoon; uniform float hsLow; uniform float hsGround; uniform float hsFade; uniform float hsCutOpen;
uniform vec4 hsLamps[${LAMPS}]; uniform vec3 hsLampTint;
varying vec3 vHsP; varying vec3 vHsN;
// What the ground and the sunny walls opposite send back: less of it lower down between the houses, and little to a wall that faces the sun, for that one looks at walls in the shade.
// What lies flat out there (a sill, a cornice, a step) sees the walls over it, sunny ones across the street too: without them a pale sill in the shade is dark blue.
vec3 hsOntoLedge(vec3 n) { return hsBounce * vec3(1.35, 1.2, 0.95) * (1.0 - hsLit) * smoothstep(0.6, 0.95, n.y); }
vec3 hsFromYard(vec3 p, vec3 n) { return hsBounce * (1.0 - hsLit) * (1.0 - abs(n.y)) * mix(0.68, 1.0, smoothstep(0.0, 9.0, p.y - hsGround)) * mix(1.0, 0.3, smoothstep(0.0, 0.35, dot(n, hsBounceSun))); }
float hsHash(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
float hsHash2(vec2 v) { return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
float hsNoise(vec2 v) { vec2 i = floor(v), f = fract(v); f = f * f * (3.0 - 2.0 * f); return mix(mix(hsHash2(i), hsHash2(i + vec2(1.0, 0.0)), f.x), mix(hsHash2(i + vec2(0.0, 1.0)), hsHash2(i + 1.0), f.x), f.y); }
// Street lamps as light that falls on a surface at p facing n: straight from the lamps, and back up from the lit street;
// above it all a town's night sky, which is never black.
${GLOW}
#define DOOR_LAMP ${DOOR_LAMP.toFixed(1)}
#define TOWN_LIGHT ${TOWN_LIGHT.toFixed(1)}
vec3 hsStreet(vec3 p, vec3 n) {
  float e = 0.0, all = 0.0, foot = 0.0;
  for (int i = 0; i < ${LAMPS}; i++) {
    vec4 l = hsLamps[i];
    if (l.w <= 0.0) continue;
    vec3 v = l.xyz - p; float inv = inversesqrt(dot(v, v) + 3.0); vec3 d = v * inv;
    e += l.w * max(0.0, dot(n, d)) * smoothstep(0.0, 0.7, d.y) * inv * inv; all += l.w; foot += l.w / (dot(v.xz, v.xz) + 26.0);
  }
  all /= ${LAMPS}.0;
  float up = max(p.y - hsGround, 0.0), high = up / 9.0;
  // The lit pavement under each lamp sends warm light back up the lowest two floors, less and less with every metre; over them a wall has only the night.
  // In a street of its own that light is read off the street's ground, two metres before the wall (light/street-glow.ts).
  vec3 back = vec3(0.0);
  if (stGlowAt.w > 0.0) { vec2 q = p.xz + 2.0 * n.xz - stGlowTurn.zw; q = vec2(q.x * stGlowTurn.x + q.y * stGlowTurn.y, q.x * stGlowTurn.y - q.y * stGlowTurn.x); back = stGlowOf(texture2D(stGlowMap, (q - stGlowAt.xy) * stGlowAt.z), n, up); foot = 0.0; }
  // The lamps over the house's own doors (light/street-glow.ts); without a street they come on with the night all the same.
  vec3 doors_ = stDoorLight(p, n, DOOR_LAMP * (stGlowAt.w > 0.0 ? stGlowAt.w : hsMoon * hsGain * 0.63));
  return back + doors_ + hsLampTint * (1.7 * e + (all * 0.0003 / (1.0 + high * high) + foot * 0.95 * exp(-up / 3.6)) * (0.75 - 0.6 * n.y)) + all * vec3(0.0008, 0.001, 0.0014) * (0.75 + 0.5 * n.y);
}
// What the sky over a town leaves on a roof (n: its face): most of it on what faces up, so a roof keeps its own colour, its seams and its
// shape in the dark. The moon itself is a real light with shadows; where there is none (Live does not know its place) one side is a little paler (StreetSky.side).
vec3 hsMoonlit(vec3 n) { return hsMoon * mix(vec3(0.92, 1.0, 1.12), vec3(0.9, 1.0, 1.18), hsOut) * (0.03 + 0.01 * (1.0 - abs(n.y)) + (0.08 + 0.05 * hsNoMoon) * max(n.y, 0.0) + 0.5 * hsNoMoon * max(dot(n, hsBounceSun), 0.0)); }
// What is still bluer than the paint has any right to be: zinc, slate and iron are grey in the dark. Old copper keeps its green.
vec3 hsPlain(vec3 e, vec3 grey, float k) { vec3 w = vec3(0.2126, 0.7152, 0.0722); float l = dot(e, w); return mix(e, l * grey, 0.9 * k * smoothstep(-0.3, 0.0, (e.b - e.r) / max(l, 1e-5)) * (1.0 - smoothstep(0.02, 0.1, (e.g - max(e.r, e.b)) / max(l, 1e-5)))); }
vec3 hsGrey(vec3 e, float k) { return mix(e, vec3(dot(e, vec3(0.2126, 0.7152, 0.0722))) * mix(vec3(1.0, 1.0, 1.02), vec3(0.95, 1.0, 1.1), hsOut * hsLit), k); }
// What is blue only because the night is, as the eye has it: the town's grey-brown and most of the thing's own paint (own). What a lamp makes warm keeps its colour.
vec3 hsTown(vec3 e, vec3 own, float k) { vec3 w = vec3(0.2126, 0.7152, 0.0722); float l = dot(e, w); return mix(e, l * mix(vec3(0.96, 1.0, 1.07), own / max(dot(own, w), 1e-3), 0.6), k * (0.2 + 0.65 * smoothstep(-0.35, 0.1, (e.b - e.r) / max(l, 1e-5)))); }
// A pale sill or cornice under a dark sky: nothing there to call it white by, so it stays near the wall it sits on (street/light.ts stHeld).
// The night's blue is taken out of it too, and old copper keeps little of its green.
vec3 hsHeld(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722)), green = smoothstep(0.0, 0.06, c.g - max(c.r, c.b));
  return mix(vec3(1.0), mix(vec3(1.0), 0.6 * mix(vec3(1.0), l / max(c, vec3(0.02)), 0.35) * vec3(1.05, 1.0, 0.8), green) * mix(vec3(1.0), vec3(1.13, 0.97, 0.88), smoothstep(0.2, 0.5, l)) * 1.35 / (1.0 + 4.2 * max(l - 0.12, 0.0)), hsMoon);
}
// After dark the eye sees hardly any colour where no lamp reaches: walls and roofs under the night sky are grey, a little of their own left in them.
vec3 hsDim(vec3 light, vec3 c, vec3 n) {
  float moon = 0.0; for (int i = 0; i < ${LAMPS}; i++) moon += hsLamps[i].w;
  // The sky over a town, cool: it is what lights the sides no moon and no lamp reaches, or they would be a brown murk.
  vec3 e = light + c * RECIPROCAL_PI * moon * vec3(0.00022, 0.00028, 0.0004) * (0.5 + 0.7 * max(n.y, 0.0)) * (1.0 + 1.1 * hsNoMoon);
  return hsGrey(e, 0.72 * hsMoon) * hsHeld(c);
}
// Seen out of a room at night: what a yard full of lit windows gives its walls, each a warm pool of its own (light/pools.ts), more of it
// lower down; and a cooler rest of the town's light over all of it. Without it the wall across is one flat dark blue.
${POOLS}
vec3 hsYard(vec3 p, vec3 n) {
  #ifdef LT_LIT
  if (ltHome.w < 0.02 || hsLit < 0.02) return vec3(0.0);
  float up = max(p.y - hsGround, 0.0), side = 1.0 - 0.75 * max(n.y, 0.0), pool_ = ltPools(p, n);
  // The lamps down in the yard and its lit ground send light up the walls: strongest low down, still seen under the eaves.
  vec3 lamps_ = vec3(0.17, 0.108, 0.058) * exp(-up / 6.0) * (0.4 + 0.9 * pool_);
  return ltHome.w * hsLit * side * (lamps_ + vec3(0.05, 0.034, 0.02) * (0.14 + 3.4 * pool_) * mix(0.6, 1.0, exp(-up * up / 160.0)) + vec3(0.008, 0.0085, 0.01));
  #else
  return vec3(0.0);
  #endif
}
// The sky's light on a surface facing n (in the world), whatever makes it here: the light map, the hemisphere light, or both.
vec3 hsSky(vec3 n) {
  vec3 e = ambientLightColor;
  #if ( NUM_HEMI_LIGHTS > 0 )
    e += mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, 0.5 + 0.5 * n.y);
  #endif
  #ifdef USE_ENVMAP
    e += getIBLIrradiance(normalize((viewMatrix * vec4(n, 0.0)).xyz));
  #endif
  return e;
}
// What a surface throws back of the sky's light (albedo c), less blue than the sky: half of it has been on a wall or the street before.
vec3 hsMild(vec3 light, vec3 c) { vec3 a = max(c, vec3(0.004)), e = light / a; return mix(e, vec3(dot(e, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.0, 1.0, 0.99), 0.3) * a; }
// What a mirror shows looking up along r.
vec3 hsSkyAt(vec3 r) {
  vec3 c = vec3(0.0);
  #if ( NUM_HEMI_LIGHTS > 0 )
    c += hemisphereLights[0].skyColor * RECIPROCAL_PI * mix(1.25, 0.8, clamp(r.y, 0.0, 1.0));
  #endif
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
    c += textureCubeUV(envMap, envMapRotation * r, 0.08).rgb * envMapIntensity;
  #endif
  return c;
}
#ifdef LT_LIT
#define HS_SUN_WAY ltSunWay(directionalLights[0].direction)
#else
#define HS_SUN_WAY directionalLights[0].direction
#endif
// The sun: toward it in the world, and its strength. The first light that throws a shadow.
void hsSun(out vec3 to, out vec3 e) {
  to = vec3(0.0, 1.0, 0.0); e = vec3(0.0);
  #if ( NUM_DIR_LIGHTS > 0 )
    to = inverseTransformDirection(HS_SUN_WAY, viewMatrix); e = directionalLights[0].color;
    #ifdef LT_LIT
      e *= 1.0 - ltMode.y; // in the still view this light stands in for a piece of the sky, one after another
    #endif
  #endif
}
`;

/** How much of the sun gets to a spot of the house while you look out: 1 where nothing is in its way, or where there is no picture of it. */
const SUNLIT = /* glsl */ `
uniform highp sampler2DShadow hsSunMap; uniform mat4 hsSunAt; uniform vec4 hsSunTo;
float hsSunlit(vec3 p, vec3 n) {
  if (hsOut < 0.5 || hsSunTo.w <= 0.0) return 1.0;
  #if ( NUM_DIR_LIGHTS > 0 )
    if (dot(inverseTransformDirection(HS_SUN_WAY, viewMatrix), hsSunTo.xyz) < 0.9995) return 1.0;
  #endif
  // Taken a little before the wall, further the more the light skims it: so a wall never shades itself.
  float c = max(dot(n, hsSunTo.xyz), 0.0), t = hsSunTo.w;
  vec3 q = (hsSunAt * vec4(p + n * (0.012 + 1.4 * t * sqrt(1.0 - c * c)), 1.0)).xyz; q.z -= 0.0002;
  // Four looks, each already the mean of four points: the soft edge a sun half a degree wide leaves some metres on.
  vec2 o = 0.75 / vec2(textureSize(hsSunMap, 0));
  return 0.25 * (texture(hsSunMap, q + vec3(-o.x, -o.y, 0.0)) + texture(hsSunMap, q + vec3(o.x, -o.y, 0.0)) + texture(hsSunMap, q + vec3(-o.x, o.y, 0.0)) + texture(hsSunMap, q + vec3(o.x, o.y, 0.0)));
}
`;

const WALLS = /* glsl */ `
uniform vec4 hsMatA[HS_MATS]; uniform vec4 hsMatB[HS_MATS]; uniform vec4 hsMatC[HS_MATS]; uniform vec4 hsMatD[HS_MATS]; uniform float hsRoof[HS_MATS];
uniform highp sampler2DArray hsTone; uniform highp sampler2DArray hsRelief; uniform float hsReady[HS_LAYERS]; uniform float hsLid;
uniform vec3 hsHomeAt; uniform vec2 hsFloors; uniform sampler2D hsPhoto; uniform vec4 hsPhotoU; uniform vec4 hsPhotoV; uniform vec4 hsStacks[${STACKS}];
flat varying float vHsMat; varying vec2 vHsUv; varying float vHsShade; varying float vHsTear; varying float vHsY; varying float vHsOver; flat varying float vHsRim;
float hwBand(float p, float a, float b, float w) { return smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); }
vec3 hsColour; vec3 hsBump; float hsRough; float hsMetal; float hsOpen; float hsFlat; float hsSheet; float hsPale;
#define HS_COPING (vHsRim > 5e3 && vHsRim < 1.5e4)
#define HS_SAWN (vHsRim > 1.5e4 && vHsRim < 2.5e4)
#define HS_LAYER (vHsRim > 2.5e4 && vHsRim < 1e5)
void hsSurface() {
  int i = int(vHsMat + 0.5);
  vec4 A = hsMatA[i], B = hsMatB[i], C = hsMatC[i], D = hsMatD[i];
  int layer = int(max(A.w, 0.0) + 0.5);
  float on = A.w < -0.5 ? 0.0 : hsReady[layer];
  vec3 at = vec3(vHsUv.x * C.x, -vHsUv.y * C.y, float(layer));
  vec2 span = max(abs(dFdx(vHsUv)), abs(dFdy(vHsUv))); float wide = max(span.x, span.y);
  // Far off, where a course of bricks is a pixel or two, the joints melt into the wall a little early: they would only flicker.
  float melt = 0.4 * B.w * smoothstep(0.012, 0.03, wide);
  vec3 tone = mix(vec3(1.0), texture(hsTone, at, melt).rgb * 2.5, on * D.w);
  vec3 rel = mix(vec3(0.5, 0.5, 1.0 - B.w), texture(hsRelief, at, melt).rgb, on);
  // Plaster on a wall is one coat: what its pictures have wider than a hand would show as blotches metre after metre, so only their grain is kept.
  float even = (1.0 - abs(vHsN.y)) * step(hsRoof[i], -0.5) * on;
  if (even > 0.0) {
    // (Out of a room it stands still in front of you for long: there not even patches as wide as three fingers are kept, they look like a blurred picture.)
    float keep_ = mix(4.0, 5.6, hsOut), broad_ = log2(float(textureSize(hsTone, 0).x)) - keep_, bumps_ = log2(float(textureSize(hsRelief, 0).x)) - keep_;
    tone = mix(tone, tone * textureLod(hsTone, at, 12.0).rgb / max(textureLod(hsTone, at, broad_).rgb, vec3(0.08)), 0.85 * even);
    rel.rg = mix(rel.rg, rel.rg - textureLod(hsRelief, at, bumps_).rg + 0.5, 0.85 * even);
  }
  vec3 c = A.rgb * tone;
  // Brick: blue is the joint. Everything else: blue is how open a hollow is to the sky.
  c = mix(c, B.rgb * tone, B.w * rel.b);
  c *= mix(mix(0.62, 1.0, rel.b), 1.0, B.w);
  // Weather: slow patches over metres, faint runs down the wall, splashed dirt over the pavement.
  float up = abs(vHsN.y), high = vHsP.y - hsGround;
  float patches = hsNoise(vHsUv * vec2(0.21, 0.27) + 3.7) * 0.6 + hsNoise(vHsUv * vec2(0.83, 0.61) + 11.0) * 0.4;
  float runs = hsNoise(vec2(vHsUv.x * 3.1, vHsUv.y * 0.16)) * (1.0 - up);
  c *= 1.0 + D.y * (mix(0.24, 0.09, step(0.65, D.y) * (1.0 - up)) * (patches - 0.5) + 0.05 * (runs - 0.5) * step(0.45, hsRoof[i]));
  // Rain leaves its dirt only where it really runs: from the end of a sill, a joint of the cornice, a leaking pipe. Each of those is a strip of its own
  // (house/build.ts, tear), as wide, long and strong as it happens to be; here it only gets the threads and the ragged edge of a real one.
  if (vHsTear > ${(CRACK / TEARS - 0.05).toFixed(3)}) {
    // A crack from a window's corner: across is where in its strip a point lies, -1..1. It wanders, is broken here and there, now a hair and now a finger's edge wide, and is gone at both ends.
    float across = (vHsTear * ${TEARS.toFixed(1)} - ${((CRACK + CRACKS) / 2).toFixed(1)}) / ${((CRACKS - CRACK) / 2).toFixed(1)}, y = vHsUv.y, id = floor(vHsUv.x * 0.7) * 7.0, w = max(wide, 0.0015);
    float bend = 1.1 * (hsNoise(vec2(y * 2.3, id)) - 0.5) + 0.5 * (hsNoise(vec2(y * 9.0, id + 3.0)) - 0.5) + 0.2 * (hsNoise(vec2(y * 31.0, id + 5.0)) - 0.5);
    float thick = 0.0015 + 0.005 * hsNoise(vec2(y * 5.0, id + 9.0)), off_ = abs(across - bend) * 0.13, there = smoothstep(0.34, 0.55, hsNoise(vec2(y * 6.1, id + 13.0)));
    c *= 1.0 - 0.34 * there * (1.0 - smoothstep(thick, thick + w, off_)) * min(1.0, 1.6 * thick / w) * (1.0 - smoothstep(0.75, 1.0, abs(across)));
  } else if (vHsTear > 0.002) {
    float threads = hsNoise(vec2(vHsUv.x * 23.0, vHsUv.y * 0.55)) * 0.6 + hsNoise(vec2(vHsUv.x * 61.0, vHsUv.y * 1.1 + 7.0)) * 0.4, blot = hsNoise(vHsUv * vec2(7.0, 3.1) + 19.0);
    c *= mix(vec3(1.0), vec3(0.5, 0.475, 0.43), min(1.0, 0.4 + 0.6 * D.y) * smoothstep(0.0, 0.62, vHsTear * (0.4 + 1.0 * threads + 0.5 * (blot - 0.5))));
  }
  float mend = smoothstep(0.71, 0.73, hsNoise(vHsUv * vec2(0.37, 0.52) + 31.0) + 0.05 * hsNoise(vHsUv * 5.0)) * step(0.9, D.y) * (1.0 - up);
  c *= mix(vec3(1.0), vec3(1.075, 1.07, 1.05), mend * hsOut);
  // Plaster by the metre: one coat, so its colour hardly changes; what you see is its grain. Two sizes of it, each gone before it is smaller than a pixel.
  float coat = (1.0 - up) * step(0.65, D.y) * step(hsRoof[i], 0.45);
  float grain = 0.0;
  if (coat > 0.0) {
    float fine = 1.0 - smoothstep(0.004, 0.012, wide), mid_ = 1.0 - smoothstep(0.012, 0.034, wide);
    grain = (hsNoise(vHsUv * 118.0) + hsNoise(vHsUv * vec2(231.0, 217.0) + 9.0) - 1.0) * fine + (hsNoise(vHsUv * vec2(43.0, 47.0) + 5.0) + 0.7 * hsNoise(vHsUv * vec2(71.0, 67.0)) - 0.85) * mid_ * (1.0 - 0.8 * hsOut);
    // Out of a room: the grit of the render itself, always about as fine as the picture can show, so it is crisp from any window.
    if (hsOut > 0.5) {
      float size_ = log2(max(wide, 0.002) * 1.5), step_ = floor(size_);
      grain += 0.28 * (mix(hsNoise(vHsUv * exp2(-step_) + step_ * 13.7), hsNoise(vHsUv * exp2(-step_ - 1.0) + (step_ + 1.0) * 13.7), size_ - step_) - 0.5) * (1.0 - smoothstep(0.02, 0.07, wide));
      c *= vec3(0.985, 1.0, 0.95);
      // From across the yard you see how it was put on and what the years did: each day's work a shade of its own, with a joint where two meet, and
      // grey where the damp sits. All of it soft and wide: the grain alone is only noise.
      float lift0 = (high - hsFloors.x) / hsFloors.y, floor1 = floor(lift0), len_ = 3.3 + 1.7 * hsHash(floor1 + 5.0), day_ = vHsUv.x / len_ + 0.37 * floor1 + 0.03 * (hsNoise(vHsUv * vec2(0.7, 1.9)) - 0.5), one1 = floor(day_);
      float to_ = min((0.5 - abs(fract(day_) - 0.5)) * len_, 9.0), rowed = (0.5 - abs(fract(lift0 + 0.012 * (hsNoise(vHsUv * vec2(0.8, 0.3) + 7.0) - 0.5)) - 0.5)) * hsFloors.y, w1 = max(wide, 0.002);
      float line_ = max(1.0 - smoothstep(0.003, 0.007 + w1, to_), 1.0 - smoothstep(0.003, 0.007 + w1, rowed)) * min(1.0, 0.008 / w1 + 0.3);
      c *= (1.0 + 0.1 * (hsHash2(vec2(one1, floor1 + 3.0)) - 0.5)) * (1.0 - 0.2 * line_);
      float damp = smoothstep(0.5, 0.78, hsNoise(vHsUv * vec2(0.9, 0.23) + 13.0) * 0.65 + hsNoise(vHsUv * vec2(2.9, 0.8) + 37.0) * 0.35);
      c *= mix(vec3(1.0), vec3(0.8, 0.79, 0.77), 0.6 * damp);
    }
    float field = hsNoise(vHsUv * vec2(0.085, 0.13) + 61.0) * 0.65 + hsNoise(vHsUv * vec2(0.31, 0.24) + 87.0) * 0.35;
    c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.1, 1.03, 0.9), 0.16 * smoothstep(0.35, 0.75, field));
    c *= (0.98 + 0.1 * field) * (1.0 + (0.13 + 0.07 * hsLit) * grain * D.y) * (1.0 + 0.3 * hsLit * (field - 0.5));
    // A front was plastered from its scaffold, floor by floor and bay by bay: hardly another tone, but never one sheet of paint. Broad and soft, so no edge of it reads as a stain.
    float lift_ = (high - hsFloors.x) / hsFloors.y + 0.1 + 0.16 * (patches - 0.5), floor0 = floor(lift_), way_ = floor(4.0 * atan(vHsN.z, vHsN.x) + 0.5);
    float storey = mix(hsHash2(vec2(floor0 - 1.0, way_)), hsHash2(vec2(floor0, way_)), smoothstep(0.0, 0.14, fract(lift_)));
    float bay_ = hsNoise(vec2(vHsUv.x * 0.37 + floor0 * 17.3, floor0 * 3.0 + way_ + 0.5));
    float own_ = (1.0 - hsOut) * step(hsRoof[i], 0.1);
    c *= 1.0 + own_ * (0.17 * (storey - 0.5) + 0.34 * (bay_ - 0.5));
    c = mix(c, c * mix(vec3(1.05, 1.0, 0.9), vec3(0.95, 1.0, 1.08), bay_), 0.85 * own_);
    // Under a sill and under the eaves rain takes the dust down in thin threads, each ending where it happens to: there the wall has less of the sky too, so its own shade says where that is.
    float drip_ = smoothstep(0.03, 0.34, 1.0 - vHsShade) * smoothstep(0.42, 0.74, hsNoise(vec2(vHsUv.x * 7.3, vHsUv.y * 0.35 + 3.0)) * 0.6 + hsNoise(vec2(vHsUv.x * 19.0, vHsUv.y * 0.6 + 41.0)) * 0.4);
    c *= mix(vec3(1.0), vec3(0.6, 0.575, 0.53), mix(0.42, 0.26, hsOut) * drip_);
    // Right under a ledge, and in the corner beside a surround, the sun and the wall opposite do not reach either, and the dust stays there.
    c *= mix(vec3(1.0), vec3(0.5, 0.48, 0.46), smoothstep(mix(0.82, 0.98, max(own_, 0.5 * hsOut)), 0.3, vHsShade));
    // The street's dirt: strongest at the foot, its upper edge uneven.
    c *= mix(vec3(1.0), vec3(0.74, 0.71, 0.67), mix(0.6, 0.85, own_) * D.y * smoothstep(3.4, 0.2, high + 2.2 * (patches - 0.4)) * (1.0 - hsOut));
  }
  // The granite foot is laid in slabs, each its own tone, with a joint between; what splashes up from the pavement darkens its lower edge.
  if (abs(D.y - ${KINDS.granite.stain.toFixed(2)}) < 0.02 && up < 0.3 && high < 1.6 && hsOut < 0.5) {
    float slab = vHsUv.x / 1.15 + 0.31, joint_ = (0.5 - abs(fract(slab) - 0.5)) * 1.15, clear_ = 1.0 - smoothstep(0.012, 0.05, wide);
    c *= 0.86 + 0.24 * hsHash2(vec2(floor(slab), 7.0));
    c *= 1.0 - 0.5 * clear_ * (1.0 - smoothstep(0.006, 0.012 + wide, joint_));
    c *= mix(0.6, 1.0, smoothstep(-0.02, 0.34, high + 0.12 * (patches - 0.5)));
  }
  // The narrow slope along its top sees more wall than sky: without this it is a blue line along the house.
  if (abs(D.y - ${KINDS.granite.stain.toFixed(2)}) < 0.02 && up > 0.3 && high < 1.6 && hsOut < 0.5) c *= vec3(0.86, 0.78, 0.66);
  // A roof: rain has washed it in long runs down the slope, and it has been mended, sheet by sheet.
  float roof = smoothstep(0.25, 0.5, up) * smoothstep(6.0, 8.0, high);
  c *= mix(vec3(1.0), (0.8 + 0.4 * hsNoise(vec2(vHsUv.x * 1.7, vHsUv.y * 0.3) + 5.0)) * mix(vec3(1.0), vec3(0.97, 0.99, 1.02), hsNoise(vHsP.xz * 0.23 + 9.0)) , roof * D.y);
  vec2 seam = vec2(0.0); float worn = 0.0;
  float laid = hsRoof[i];
  hsSheet = max(step(0.2, laid), 0.4 * smoothstep(6.0, 9.0, high) * smoothstep(0.1, 0.5, vHsN.y));
  hsPale = dot(A.rgb, vec3(0.2126, 0.7152, 0.0722));
  if (laid > 0.5 && laid < 1.5) {
    // Sheet metal: lengths as wide as the picture's, a standing seam between every two that catches the light on one side and throws a shade on the other; each length its own age, folded across here and there.
    float W = 0.25 / C.x, l = vHsUv.x / W, lane = floor(l), to = (fract(l + 0.5) - 0.5) * W, w = fwidth(vHsUv.x) * 0.6, w2 = fwidth(vHsUv.y) * 0.6, near = 1.0 - smoothstep(0.1, 0.3, w);
    float own = hsHash(lane * 1.7), fold = (fract(vHsUv.y / 1.9 + own * 7.0) - 0.5) * 1.9, cell = hsHash2(vec2(lane, floor(vHsUv.y / 1.9 + own * 7.0)));
    float rib = 1.0 - smoothstep(0.014, 0.016 + w, abs(to)), shade_ = hwBand(to, 0.012, 0.075, w), lap = 1.0 - smoothstep(0.008, 0.012 + w2, abs(fold));
    float dirt = hsNoise(vec2(vHsUv.x * 1.1, vHsUv.y * 0.22) + 53.0), newer = step(0.9, hsHash2(vec2(lane + 9.0, floor(vHsUv.y / 1.9 + own * 7.0))));
    // One roof, one paint: a sheet is only a shade off its neighbour, and from further off not even that.
    float apart = 1.0 - 0.8 * smoothstep(0.02, 0.07, wide), down_ = mod(-fold, 1.9);
    c *= (0.96 + apart * (0.07 * (own - 0.5) + 0.1 * (cell - 0.5))) * mix(1.0, 0.93, newer * apart) * mix(vec3(1.0), mix(vec3(0.98, 1.0, 1.015), vec3(1.015, 1.0, 0.98), hsHash(lane + 31.0)), apart) * (1.0 + near * (0.4 * rib - 0.5 * shade_ * (1.0 - rib) - 0.26 * lap));
    // What does show is the weather, in broad soft patches that run on over seams and hips: bleached here, darker and damper there.
    float broad = hsNoise(vHsP.xz * 0.13 + 71.0) * 0.6 + hsNoise(vHsP.xz * 0.37 + vHsP.y * 0.2 + 13.0) * 0.4;
    c *= 0.75 + 0.5 * broad; c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))) * vec3(1.08, 1.0, 0.93), 0.34 * smoothstep(0.42, 0.75, broad));
    // Rain takes the dirt down with it: thin runs from the laps, some short, some long, a dark line along the seams, and wide faint veils.
    float thin = hsNoise(vec2(vHsUv.x * 9.0, cell * 40.0)), long_ = 0.25 + 1.5 * hsHash2(vec2(floor(vHsUv.x * 4.5), cell * 91.0));
    c *= 1.0 - near * (0.2 * smoothstep(0.5, 0.8, thin) * (1.0 - smoothstep(0.0, long_, down_)) + 0.12 * (1.0 - smoothstep(0.0, 0.14, abs(to))) * hsNoise(vec2(lane * 5.0, vHsUv.y * 0.6)));
    c *= 1.0 - 0.16 * smoothstep(0.45, 0.85, dirt);
    // Soot below a chimney, down the slope.
    vec2 fall = vHsN.xz; float steep = length(fall);
    if (steep > 0.15) for (int k = 0; k < ${STACKS}; k++) {
      vec4 st = hsStacks[k]; if (st.w < 0.5) break;
      vec2 far_ = vHsP.xz - st.xy; float along = dot(far_, fall) / steep, across = abs(dot(far_, vec2(-fall.y, fall.x))) / steep;
      if (along > 0.0 && along < 9.0) c *= 1.0 - 0.3 * exp(-0.28 * along) * (1.0 - smoothstep(0.35 * st.z, st.z + 0.12 * along, across)) * (0.55 + 0.9 * hsNoise(vec2(vHsUv.x * 4.0, vHsUv.y * 0.3)) * near);
    }
    c = mix(c, c * vec3(1.12, 1.02, 0.9), 0.35 * smoothstep(0.62, 0.86, hsNoise(vec2(vHsUv.x * 2.3, vHsUv.y * 0.5) + 17.0)) * roof);
    worn = 0.34 * (0.5 - broad) + 0.12 * apart * (cell - 0.5) + 0.16 * smoothstep(0.45, 0.85, dirt); // washed sheets shine, sooty ones are dull
    seam.x = near * (hwBand(to, 0.004, 0.02, w) - hwBand(to, -0.02, -0.004, w)) * 0.7 + 0.016 * apart * (own - 0.5);
    seam.y = 0.02 * apart * (cell - 0.5);
  } else if (laid > 1.5) {
    // Felt in lengths a metre wide, welded over each other, patched, with the rims of dried puddles.
    float w = max(fwidth(vHsUv.x), fwidth(vHsUv.y)) * 0.6, near = 1.0 - smoothstep(0.1, 0.4, w), lane = floor(vHsUv.x), own = hsHash(lane + 3.0), end_ = vHsUv.y / 6.5 + own * 5.0;
    float weld = 1.0 - smoothstep(0.02, 0.03 + w, 0.5 - abs(fract(vHsUv.x) - 0.5));
    weld = max(weld, 1.0 - smoothstep(0.02, 0.03 + w, (0.5 - abs(fract(end_) - 0.5)) * 6.5));
    float pool = hsNoise(vHsP.xz * 0.36 + 21.0), rim = abs(pool - 0.58), piece = step(0.9, hsHash2(floor(vHsUv / vec2(2.7, 1.9)) + 5.0));
    c *= (0.86 + 0.16 * own + 0.1 * hsHash2(vec2(lane, floor(end_)))) * (1.0 - 0.36 * weld * near) * (1.0 - 0.3 * piece) * (1.0 - 0.2 * (1.0 - smoothstep(0.0, 0.035, rim)) - 0.13 * smoothstep(0.58, 0.72, pool));
    c = mix(c, c * vec3(0.95, 1.06, 0.8), 0.5 * smoothstep(0.62, 0.82, hsNoise(vHsP.xz * 0.21 + 40.0)));
  }
  float splash = (1.0 - up) * smoothstep(1.1, 0.0, high + 0.35 * patches);
  c = mix(c, c * vec3(0.66, 0.62, 0.57), 0.55 * splash * D.y);
  // Stone round the windows, on the corners and in the cornice stands out into the rain: every length of it has a shade of its own, and soot lies in broad soft runs on it.
  float cut_ = step(0.95, D.y) * step(hsRoof[i], 0.1) * step(1.7, high), trim_ = cut_ * step(C.z, 0.895) * (1.0 - up) * (1.0 - hsOut);
  if (trim_ > 0.0) {
    float soot = smoothstep(0.32, 0.78, hsNoise(vec2(dot(vHsP.xz, vec2(1.7, 1.3)), vHsP.y * 0.62) + 23.0) * 0.6 + hsNoise(vec2(dot(vHsP.xz, vec2(7.1, 6.3)), vHsP.y * 1.9) + 5.0) * 0.4);
    c *= (0.9 + 0.12 * hsHash2(floor(vec2(dot(vHsP.xz, vec2(0.71, 0.63)), vHsP.y / 1.6)) + 3.0)) * mix(vec3(1.0), vec3(0.66, 0.625, 0.565), 0.75 * soot * trim_);
  }
  // What lies open to the rain, the top of a cornice, a hood or a sill, is covered with sheet: weathered zinc, folded where two lengths meet. Bare plaster there was a white band round the house.
  float sheet_ = cut_ * smoothstep(0.3, 0.5, vHsN.y);
  if (sheet_ > 0.0) {
    float l = dot(vHsP.xz, abs(vHsN.x) + abs(vHsN.z) > 0.05 ? normalize(vec2(-vHsN.z, vHsN.x)) : vec2(0.62, 0.78)) / 1.3, w = fwidth(l) * 0.7;
    float fold = (1.0 - smoothstep(0.012, 0.02 + w, 0.5 - abs(fract(l) - 0.5))) * min(1.0, 0.03 / max(w, 0.03) + 0.2);
    vec3 zinc = vec3(0.2, 0.2, 0.195) * (0.84 + 0.2 * hsHash(floor(l) + 7.0)) * (0.8 + 0.45 * hsNoise(vHsP.xz * 1.9 + vHsP.y)) * (1.0 - 0.35 * fold);
    c = mix(c, zinc, sheet_);
  }
  hsRough = clamp(mix(C.z, 0.7, sheet_) + worn + 0.12 * (0.45 - tone.g * 0.45) * D.y, 0.08, 1.0);
  hsMetal = C.w;
  hsBump = vec3((rel.rg * 2.0 - 1.0) * D.x * on * (1.0 - smoothstep(0.012, 0.06, wide)) + seam, 1.0);
  hsOpen = vHsShade * mix(1.0, mix(0.78, 1.0, smoothstep(0.0, 8.0, high)), (1.0 - up) * (1.0 - hsOut) * (1.0 - 0.7 * hsLit)); // low between the houses a wall sees less of the sky
  #ifdef LT_LIT
  // The low roof round the open home: where it meets the home's walls it lies in their corner.
  if (hsLow > 0.5 && up > 0.15 && length(vHsP.xz - hsHomeAt.xy) < hsHomeAt.z + 1.6) {
    float close_ = 0.0;
    for (int k = 0; k < 24; k++) {
      float turn = float(k) * 0.7854 + float(k / 8) * 0.26; vec2 q = (vHsP.xz + vec2(cos(turn), sin(turn)) * (0.42 + 0.34 * float(k / 8)) - ltMapBox.xy) * ltMapBox.zw;
      if (all(greaterThan(q, vec2(0.0))) && all(lessThan(q, vec2(1.0))) && texelFetch(ltPlanMap, ivec2(q * ${CELLS}.0), 0).r < 0.99) close_ += 1.0 / 24.0;
    }
    float corner = smoothstep(0.0, 0.4, close_); hsOpen *= 1.0 - 0.6 * corner; c *= 1.0 - 0.45 * corner;
  }
  #endif
  // The photo from above gives a flat roof (a material whose joint colour says so) its real colour, and no more: read
  // very coarsely, so no blurred picture lies in the roof like in a box, and the roof's own felt stays on it.
  if (D.z > 0.5 && hsPhotoU.w > 0.5) c = mix(c, textureGrad(hsPhoto, vec2(dot(hsPhotoU.xyz, vec3(vHsP.xz, 1.0)), dot(hsPhotoV.xyz, vec3(vHsP.xz, 1.0))), vec2(0.06, 0.0), vec2(0.0, 0.06)).rgb * mix(vec3(1.0), tone, 0.35), 0.45);
  // Pressed flat onto the cut: what little of the floors below stands over it.
  // An upright face has no top to press: it keeps its own colour, or its last millimetre is a dark hairline round the house.
  hsFlat = step(hsCut + 1e-3, vHsY) * hsLid * step(0.5, abs(vHsN.y));
  float grit = 0.9 + 0.12 * hsNoise(vHsP.xz * 0.7) + 0.1 * (hsNoise(vHsP.xz * 9.0) - 0.5);
  c = mix(c, vec3(0.20, 0.172, 0.150) * grit, hsFlat);
  hsRough = mix(hsRough, 0.95, hsFlat); hsBump.xy *= 1.0 - hsFlat; hsOpen = mix(hsOpen, 1.0, hsFlat); hsMetal *= 1.0 - hsFlat;
  // Out of a room by day the wall across stands in its own shade, and paint there is deep and full: dark stays dark, a pale trim stays pale.
  float seen = hsOut * (1.0 - hsLit); c = mix(c, 1.3 * pow(max(c, 0.0), vec3(1.36)), seen);
  hsBump.xy *= mix(1.0 + 0.9 * seen, 1.5, coat); // plaster: its relief is what the sun picks out
  hsColour = c;
  if (HS_COPING) {
    // The coping round the open home: lengths of weathered stone, each its own tone, mortar between them, dirt where the rain lies.
    float l = vHsUv.x / 1.15, stone = hsHash(floor(l) + 17.0), to = (0.5 - abs(fract(l) - 0.5)) * 1.15, w = fwidth(vHsUv.x) * 0.7;
    float joint = (1.0 - smoothstep(0.005, 0.009 + w, to)) * min(1.0, 0.02 / max(w, 0.02) + 0.35);
    float spots = hsNoise(vHsP.xz * 7.0) * 0.6 + hsNoise(vHsP.xz * 23.0 + 5.0) * 0.4, fine = (hsNoise(vHsP.xz * 90.0 + vHsP.y * 90.0) - 0.5) * (1.0 - smoothstep(0.004, 0.014, wide));
    hsColour = vec3(0.36, 0.325, 0.27) * (0.9 + 0.2 * stone) * (0.86 + 0.28 * spots) * (1.0 + 0.22 * fine);
    hsColour *= mix(vec3(1.0), vec3(0.42, 0.4, 0.38), joint);
    hsRough = 0.9; hsMetal = 0.0; hsBump = vec3(0.0, 0.0, 1.0); hsOpen = vHsShade; hsSheet = 0.0;
  } else if (HS_SAWN) {
    // The side of a wall's end that looks into the room: the house's own plaster, one finish round the whole end (build.ts paints the last of the home's wall beside it like stone too).
    hsRough = 0.95; hsMetal = 0.0; hsBump = vec3(0.0, 0.0, 1.0); hsOpen = 1.0; hsSheet = 0.0;
  } else if (HS_LAYER) {
    // The roof beside the home, open layer by layer (low-roof.ts LAYERS): boards, wool, concrete.
    float fine = 1.0 - smoothstep(0.004, 0.02, wide), grain = hsNoise(vHsUv * vec2(9.0, 60.0));
    if (vHsRim < 4.4e4) { float b = vHsUv.x / 0.16, gap = (0.5 - abs(fract(b) - 0.5)) * 0.16; hsColour = vec3(0.25, 0.175, 0.115) * (0.8 + 0.4 * hsHash(floor(b) + 3.0)) * (1.0 + 0.3 * fine * (grain - 0.5)) * mix(1.0, 0.35, (1.0 - smoothstep(0.004, 0.008 + 0.7 * fwidth(vHsUv.x), gap)) * min(1.0, 0.012 / max(fwidth(vHsUv.x), 0.012) + 0.3)); }
    else if (vHsRim < 4.8e4) hsColour = vec3(0.4, 0.34, 0.23) * (0.8 + 0.25 * hsNoise(vHsUv * 14.0) + 0.2 * fine * hsNoise(vHsUv * 70.0));
    else hsColour = vec3(0.3, 0.29, 0.275) * (0.86 + 0.2 * hsNoise(vHsUv * 5.0) + 0.16 * fine * hsNoise(vHsUv * 90.0));
    hsRough = 0.95; hsMetal = 0.0; hsBump = vec3(0.0, 0.0, 1.0); hsOpen = vHsShade; hsSheet = 0.0;
  }
}
// The relief's normal in the surface's own directions, from how its picture lies on the screen.
vec3 hsBumped(vec3 n) {
  vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition); vec2 s0 = dFdx(vHsUv), s1 = dFdy(vHsUv);
  vec3 a = cross(q1, n), b = cross(n, q0), T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y;
  float d = max(dot(T, T), dot(B, B)), k = d == 0.0 ? 0.0 : inversesqrt(d);
  return normalize((T * hsBump.x + B * hsBump.y) * k + n * hsBump.z);
}
`;

/** How bright a room is at its windows for the lamps it has on: one dim lamp a little, a whole room of them all. */
const MUCH = 'float hsMuch(float l) { return 0.25 + 0.75 * (1.0 - exp(-1.2 * l)); }';
const OPENINGS_GLSL = /* glsl */ `
uniform vec4 hwA[HS_WINS]; uniform vec4 hwB[HS_WINS]; uniform vec4 hwC[HS_WINS]; uniform vec4 hwD[HS_WINS]; uniform vec2 hsAcross; uniform float hsFront; uniform vec3 hsRoomLamps[${MAX_ROOMS}];
varying vec4 vHwAt; flat varying vec4 vHwInfo;
struct Hw { vec3 colour; vec3 glow; float glass; float rough; float open; };
// How far below the opening's top edge q is.
float hwTop(vec2 q, vec2 S, float head, float rise) {
  if (head < 0.5) return S.y - q.y;
  float r = (S.x * S.x * 0.25 + rise * rise) / (2.0 * rise);
  vec2 c = vec2(S.x * 0.5, S.y - r);
  return q.y < c.y ? S.y - q.y : r - length(q - c);
}
float hwIn(float d, float a) { return smoothstep(-a, a, d); }
float hwSpan(float p, float a, float b, float w) { return smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); }
// Inside a pane: how far from its frame (x; below 0 on the frame), and where in the pane (yz, 0..1).
vec3 hwPane(vec2 q, vec2 S, vec4 A, vec4 B, vec4 C) {
  float f = A.w, n = A.y, cw = S.x / n, i = clamp(floor(q.x / cw), 0.0, n - 1.0), x0 = i * cw + (i < 0.5 ? f : f * 0.62), x1 = (i + 1.0) * cw - (i > n - 1.5 ? f : f * 0.62);
  float y0 = f, y1 = S.y - f, top = hwTop(q, S, B.w, C.z) - f;
  if (A.z > 0.0) { if (q.y < A.z) { y1 = A.z - f * 0.55; top = min(top, y1 - q.y); } else y0 = A.z + f * 0.55; }
  return vec3(min(min(q.x - x0, x1 - q.x), min(q.y - y0, top)), (q.x - x0) / (x1 - x0), (q.y - y0) / (y1 - y0));
}
// How much of a point the woodwork covers: the frame, the sash in it, the thin bars. yz: the gap between them, the bars.
vec3 hwWood(vec2 q, vec2 S, vec4 A, vec4 B, vec4 C, float sash, float a) {
  vec3 p = hwPane(q, S, A, B, C);
  float wood = 1.0 - hwIn(p.x - sash, a), bars = 0.0;
  if (C.x > 1.5) { float cw = S.x / A.y / C.x, d = abs(fract(p.y * C.x + 0.5) - 0.5) * cw; bars = max(bars, (1.0 - hwIn(d - 0.011, a)) * step(0.02, p.y) * step(p.y, 0.98)); }
  if (C.y > 1.5) { float ch = (A.z > 0.0 ? A.z : S.y) / C.y, d = abs(fract(p.z * C.y + 0.5) - 0.5) * ch; bars = max(bars, (1.0 - hwIn(d - 0.011, a)) * step(0.02, p.z) * step(p.z, 0.98)); }
  float gap = hwSpan(p.x, -0.002, 0.005, a) * step(0.001, sash);
  return vec3(max(wood, bars), gap, bars);
}
struct Room { vec3 colour; };
${MUCH}
// The room behind: a ray from o on the glass along d (x right, y up, z in) against the room's box. 'day' is the light that falls on the window, 'lamp' its lamp.
vec3 hwRoom(vec2 o, vec3 d, vec2 S, vec4 r, float low, float deep, vec3 day, vec3 lamp, vec3 sunTo, vec3 sunE) {
  vec3 lo = vec3(-(0.4 + 1.5 * r.x), -low, 0.0), hi = vec3(S.x + 0.4 + 1.5 * r.y, max(S.y + 0.28, 2.5 - low), deep);
  vec3 ro = vec3(o, 0.0), inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6), t3 = max((lo - ro) * inv, (hi - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z)); vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y)), side = step(t3.x, min(t3.y, t3.z)), level = 1.0 - max(back, side), floor_ = level * step(d.y, 0.0);
  vec3 paint = mix(vec3(0.74, 0.71, 0.65), mix(vec3(0.42, 0.5, 0.5), vec3(0.62, 0.46, 0.36), r.z), 0.75 * step(0.6, r.y));
  vec3 alb = mix(mix(paint, vec3(0.82), level), mix(vec3(0.32, 0.2, 0.115), vec3(0.45, 0.33, 0.21), r.x), floor_);
  // Furniture: a cupboard or shelf against the wall, a sofa's back, a picture. A room is never empty.
  vec2 b = back > 0.5 ? vec2(q.x - lo.x, q.y + low) : vec2(q.z + 2.0 * r.z, q.y + low);
  float id = floor(b.x * 0.62 + r.x * 3.0), h1 = hsHash(id + r.y * 91.0), h2 = hsHash(id + 7.0 + r.z * 57.0), fx = fract(b.x * 0.62 + r.x * 3.0), wall_ = 1.0 - level;
  float tall = h1 < 0.3 ? 1.9 : h1 < 0.75 ? 0.8 : 0.0;
  float thing = wall_ * hwSpan(fx, 0.08, 0.86, 0.025) * (1.0 - smoothstep(tall - 0.04, tall + 0.04, b.y));
  vec3 wood = mix(vec3(0.16, 0.1, 0.065), mix(vec3(0.42, 0.4, 0.37), vec3(0.17, 0.21, 0.25), step(0.5, h2)), step(0.35, h2));
  float shelf = tall > 1.5 ? step(0.5, fract(b.y * 2.6)) * 0.35 * step(0.3, hsHash(floor(b.x * 9.0) + floor(b.y * 2.6) * 7.0)) : 0.0;
  wood *= 1.0 + 2.0 * shelf;
  alb = mix(alb, wood, thing * 0.92);
  float pic = wall_ * step(0.25, fx) * step(fx, 0.62) * step(1.35, b.y) * step(b.y, 1.85) * step(tall, 1.0) * step(0.45, h2);
  alb = mix(alb, mix(vec3(0.1, 0.16, 0.22), vec3(0.55, 0.34, 0.14), h1), 0.85 * pic);
  vec3 e = min(q - lo, hi - q); float corner = min(min(e.x + 1e3 * side, e.y + 1e3 * level), e.z + 1e3 * back), ao = 0.5 + 0.5 * smoothstep(0.0, 0.6, corner);
  // By day the window is the lamp: it falls off into the room; the sun itself lands where it comes through.
  vec3 c = day * (0.045 + 0.42 / (1.0 + q.z * q.z * 1.0)) * ao;
  if (sunTo.z < -0.03) { vec2 w = q.xy - sunTo.xy / sunTo.z * q.z; float in_ = hwSpan(w.x, 0.06, S.x - 0.06, 0.03) * hwSpan(w.y, 0.06, S.y - 0.06, 0.03); float f = back > 0.5 ? -sunTo.z : side > 0.5 ? abs(sunTo.x) : floor_ > 0.5 ? sunTo.y : 0.0; c += sunE * 0.62 * in_ * f; }
  // At night a lamp hangs in the room, or stands low in a corner.
  float hang = step(0.42, r.z); vec3 L = mix(vec3(lo.x + 0.6, 0.75, deep * 0.55), vec3(S.x * (0.35 + 0.3 * r.x), hi.y - 0.75, deep * (0.4 + 0.15 * r.y)), hang);
  vec3 v = L - q; float l2 = dot(v, v);
  c += lamp * (0.07 + 1.15 / (0.42 + l2)) * mix(1.0, 0.75, level * (1.0 - floor_)) * ao;
  c *= alb * RECIPROCAL_PI;
  float near = clamp(dot(L - ro, d) / dot(d, d), 0.0, t), off = length(ro + d * near - L);
  // Its shade is a soft light with a glow round it, never a white disc.
  return c + lamp * (0.75 * exp(-off * off * 42.0) + 0.018 / (0.05 + off * off));
}
${SHOP_GLSL}
// The passage behind a gate: pale walls with a tiled foot, paving, and the yard at its far end in the daylight.
vec3 hwPassage(vec2 o, vec3 d, vec2 S, float deep, vec3 street, vec3 yard, vec3 lamp) {
  vec3 ro = vec3(o, 0.0), inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6), t3 = max(-ro * inv, (vec3(S, deep) - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z)); vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y)), side = (1.0 - back) * step(t3.x, t3.y), floor_ = (1.0 - back) * (1.0 - side) * step(d.y, 0.0);
  vec3 alb = mix(vec3(0.6, 0.57, 0.5), vec3(0.2, 0.195, 0.185) * (0.85 + 0.3 * hsHash2(floor(q.xz * 5.0))), floor_);
  alb = mix(alb, vec3(0.27, 0.24, 0.2), side * step(q.y, 1.35));
  vec3 e = min(q, vec3(S, deep) - q); float ao = 0.55 + 0.45 * smoothstep(0.0, 0.7, min(max(e.x, side * 9.0), max(e.y, (1.0 - side) * 9.0)));
  float far = deep - q.z, bulb = q.z - deep * 0.5;
  vec3 c = alb * RECIPROCAL_PI * ao * (street * 0.5 / (1.0 + 0.55 * q.z + 0.12 * q.z * q.z) + yard * 0.5 / (1.0 + 0.55 * far + 0.12 * far * far) + lamp * (0.25 + 1.6 / (1.2 + bulb * bulb)));
  // Past its far end the ray goes on: over the yard's paving to the house across it, with its windows, some of them lit at night.
  vec3 g = ro + d * ((deep + 10.0) / max(d.z, 1e-3)); vec2 cell = vec2(g.x / 2.6 + 0.35, (g.y - 0.5) / 3.0), f = fract(cell);
  float up = step(0.0, g.y), pane = hwSpan(f.x, 0.3, 0.7, 0.03) * hwSpan(f.y, 0.12, 0.62, 0.03), some = step(0.6, hsHash2(floor(cell) + 3.0)) * step(0.02, hsLit);
  vec3 wall = mix(vec3(0.44, 0.38, 0.3) * (0.92 + 0.16 * hsNoise(g.xy * 0.9)), vec3(0.07, 0.08, 0.09), 0.88 * pane) * mix(0.62, 1.0, smoothstep(0.0, 2.4, g.y));
  vec3 out_ = yard * RECIPROCAL_PI * mix(vec3(0.19, 0.18, 0.165), wall, up) + vec3(1.0, 0.66, 0.36) * hsGain * 0.3 * some * pane * up;
  return mix(c, out_, back);
}
// The stair hall behind a glazed way in: a stone floor, a painted dado, post boxes on one wall, the stairs going up at the far end and a lamp
// overhead. Seen by the ray d from o on the glass (x right, y up, z in).
vec3 hwHall(vec2 o, vec3 d, vec2 S, vec3 day, vec3 lamp) {
  vec3 lo = vec3(-0.35, 0.0, 0.0), hi = vec3(S.x + 0.35, max(S.y + 0.35, 2.8), 3.6);
  vec3 ro = vec3(o.x, o.y, 0.0), inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6), t3 = max((lo - ro) * inv, (hi - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z)); vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y)), side = (1.0 - back) * step(t3.x, t3.y), floor_ = (1.0 - back) * (1.0 - side) * step(d.y, 0.0), ceil_ = (1.0 - back) * (1.0 - side) * step(0.0, d.y);
  vec3 alb = vec3(0.66, 0.62, 0.53);
  alb = mix(alb, vec3(0.24, 0.3, 0.3), (1.0 - floor_) * (1.0 - ceil_) * step(q.y, 1.1));
  alb *= 1.0 - 0.45 * (1.0 - floor_) * (1.0 - ceil_) * hwSpan(q.y, 1.1, 1.14, 0.012);
  alb = mix(alb, mix(vec3(0.24, 0.23, 0.22), vec3(0.46, 0.44, 0.4), mod(floor(q.x / 0.3) + floor(q.z / 0.3), 2.0)), floor_);
  alb = mix(alb, vec3(0.72), ceil_);
  // Post boxes: a steel block of small doors, each with its slot.
  float box_ = side * step(d.x, 0.0) * hwSpan(q.y, 0.95, 1.65, 0.01) * hwSpan(q.z, 0.7, 2.3, 0.01);
  vec2 cell = fract(vec2(q.z / 0.32, q.y / 0.23));
  alb = mix(alb, vec3(0.42, 0.44, 0.45) * (1.0 - 0.5 * (1.0 - hwSpan(cell.x, 0.05, 0.95, 0.03) * hwSpan(cell.y, 0.07, 0.93, 0.03))) * (1.0 - 0.7 * hwSpan(cell.x, 0.2, 0.8, 0.02) * hwSpan(cell.y, 0.72, 0.8, 0.02)), box_);
  // The stairs: each step a pale tread over a darker face, a rail above them.
  float from = q.x - (lo.x + 0.35 * (hi.x - lo.x)), rise = floor(max(from, 0.0) / 0.28) * 0.17 + 0.17, stair = back * step(0.0, from) * step(q.y, rise), tread = smoothstep(rise - 0.05, rise - 0.035, q.y);
  alb = mix(alb, mix(vec3(0.2, 0.19, 0.18), vec3(0.6, 0.57, 0.52), tread), stair);
  alb = mix(alb, vec3(0.05), back * step(0.0, from) * hwSpan(q.y - from * 0.607 - 1.0, -0.025, 0.025, 0.012));
  float ao = 0.6 + 0.4 * smoothstep(0.0, 0.6, min(max(min(q.x - lo.x, hi.x - q.x), side * 9.0), max(min(q.y, hi.y - q.y), (floor_ + ceil_) * 9.0)));
  float bulb = length(q - vec3(S.x * 0.5, hi.y, 1.7));
  float disc = ceil_ * (1.0 - smoothstep(0.17, 0.2, length(q.xz - vec2(S.x * 0.5, 1.7))));
  vec3 light_ = day * (0.5 + 1.1 / (1.0 + 0.35 * q.z * q.z)) + lamp * (0.35 + 1.4 / (0.8 + bulb * bulb));
  return alb * RECIPROCAL_PI * ao * light_ + disc * (lamp * 0.9 + day * 0.35);
}
#ifdef LT_LIT
// What the home's room behind a window has from its own lamps.
vec3 hsOwnRoom(vec3 p, vec3 n) {
  vec2 at = (p.xz - n.xz * 0.9 - ltMapBox.xy) * ltMapBox.zw; if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return vec3(0.0);
  float room = floor(texelFetch(ltPlanMap, ivec2(min(at, 0.999) * ${CELLS}.0), 0).r * 255.0 + 0.5);
  return room < 250.0 ? hsRoomLamps[int(room)] : vec3(0.0);
}
#endif
Hw hwLook() {
  int k = int(vHwInfo.x + 0.5); vec4 A = hwA[k], B = hwB[k], C = hwC[k], D = hwD[k];
  float kind = A.x, s = vHwInfo.y + vHwInfo.x * 31.0, rank = vHwInfo.z / 255.0;
  vec2 p = vHwAt.xy, S = vHwAt.zw, fw = max(fwidth(p), vec2(1e-4)); float px = max(fw.x, fw.y), a = 0.62 * px + 0.0006;
  vec4 r = vec4(hsHash(s), hsHash(s + 17.0), hsHash(s + 43.0), hsHash(s + 71.0));
  // The home's own always have side curtains and a lamp that hangs from the ceiling: a room you can look into.
  float mine = step(vHwInfo.z, 0.5) * step(kind, 0.5); r = mix(r, vec4(0.15 + 0.6 * r.x, 0.36 * r.y, 0.45 + 0.5 * r.z, 0.6 * r.w), mine);
  vec3 N = normalize(vHsN), T = vec3(N.z, 0.0, -N.x), V = normalize(vHsP - cameraPosition);
  float vz = max(-dot(V, N), 0.05); vec2 par = vec2(dot(V, T), V.y) / vz;
  float fine = 1.0 - smoothstep(0.012, 0.05, px), clear_ = 1.0 - smoothstep(0.08, 0.4, px);
  vec3 sunW, sunE; hsSun(sunW, sunE);
  vec3 sunTo = vec3(dot(sunW, T), sunW.y, -dot(sunW, N));
  Hw o; o.colour = B.rgb; o.glow = vec3(0.0); o.glass = 0.0; o.rough = 0.5; o.open = 1.0;
  float glass = 1.0;
  if (kind > 3.5) {
    // A garage door in broad sections, or a vent's slats.
    float each = kind > 4.5 ? 0.075 : 0.52, y = fract(p.y / each) * each, line = hwSpan(y, 0.0, kind > 4.5 ? 0.03 : 0.014, a);
    float rim = 1.0 - hwIn(min(min(p.x, S.x - p.x), hwTop(p, S, B.w, C.z)) - 0.06, a);
    o.colour *= mix(1.0, kind > 4.5 ? 0.35 : 0.5, line * (1.0 - rim) * mix(0.3, 1.0, fine)) * (0.94 + 0.08 * hsHash(floor(p.y / each) + s)); o.rough = 0.6;
    if (kind < 4.5) {
      // The top edge of each section catches the light, a rubber seal closes it at the foot, and there is a handle to lift it by.
      o.colour *= 1.0 + 0.25 * hwSpan(y, 0.016, 0.036, a) * (1.0 - rim) * fine;
      o.colour = mix(o.colour, vec3(0.015), 1.0 - hwIn(p.y - 0.045, a));
      float x = p.x - S.x * 0.5, grip = hwSpan(x, -0.09, 0.09, a) * hwSpan(p.y, 0.88, 0.915, a);
      o.colour = mix(o.colour, vec3(0.025), grip);
      o.colour = mix(o.colour, vec3(0.45), hwSpan(x, -0.08, 0.08, a) * hwSpan(p.y, 0.915, 0.928, a) * fine);
      o.rough = mix(o.rough, 0.35, grip);
    }
    return o;
  }
  float sash = D.w;
  vec3 w0 = hwWood(p, S, A, B, C, sash, a), w1 = hwWood(p + par * 0.035 * fine, S, A, B, C, sash, a);
  float ajar = step(OPEN_SEED, vHwInfo.y) * step(p.x, S.x * 0.5) * step(p.y, A.z), swung = step(AJAR_SEED, vHwInfo.y) * step(vHwInfo.y, OPEN_SEED - 0.9);
  // An open sash leaves its frame and a dark room behind it.
  if (ajar > 0.5) { w0 = hwWood(p, S, A, B, C, 0.0, a); w1 = w0; }
  float wood = w0.x, edge = max(w1.x - w0.x, 0.0) * fine;
  vec3 pane = hwPane(p, S, A, B, C);
  // The woodwork: a dark gap where sash meets frame, a soft bevel, a little darker low down where rain sits.
  vec3 paint = mix(B.rgb, D.rgb, hwIn(pane.x, a)) * (0.93 + 0.1 * hsNoise(p * 7.0 + s)) * (1.0 - 0.62 * w0.y * fine) * (1.0 - 0.18 * smoothstep(sash - 0.016, sash, pane.x) * fine) * (1.0 - 0.12 * smoothstep(0.3, 0.0, p.y)) * (1.0 - 0.42 * hsOut * (1.0 - hsLit) * smoothstep(S.y - 0.32, S.y - 0.02, p.y));
  // No two were painted in the same year: some are white, most have gone cream or grey.
  paint *= mix(vec3(1.0), mix(vec3(0.8, 0.755, 0.65), vec3(0.72, 0.72, 0.7), step(0.6, r.x)), hsHash(s + 201.0) * step(kind, 0.5) * (1.0 - hsOut));
  if (kind > 1.5 && kind < 2.5 && (A.z <= 0.0 || p.y < A.z)) {
    // A door: leaves with sunk panels; the top panel is glass when there are three or more.
    float n = max(1.0, C.y), cy = pane.z * n, row = floor(cy), H = (A.z > 0.0 ? A.z : S.y) - A.w * 1.5, fy = fract(cy) * H / n, W = S.x / A.y - A.w * 1.6, fx = pane.y * W;
    float d = min(min(fx, W - fx), min(fy, H / n - fy)) - 0.10;
    float lit_ = step(2.5, n) * step(n - 1.5, row) * hwIn(d, a);
    float groove = hwSpan(d, -0.004, 0.018, a) + 0.5 * hwSpan(d, 0.05, 0.062, a);
    paint = B.rgb * (0.9 + 0.12 * hsNoise(vec2(p.x * 9.0, p.y * 1.3) + s)) * (1.0 - 0.55 * groove * mix(0.35, 1.0, fine)) * (1.0 - 0.7 * hwSpan(pane.x, -0.006, 0.004, a) * fine);
    float knob = 1.0 - hwIn(length((p - vec2(S.x * (A.y > 1.5 ? 0.5 + 0.07 / S.x : 0.88), 1.02)) * vec2(1.0, 0.35)) - 0.022, a);
    paint = mix(paint, vec3(0.5, 0.36, 0.14), knob * fine); o.rough = mix(0.42, 0.3, knob);
    wood = 1.0 - lit_; edge = 0.0;
  }
  // A glazed way in (a door with a low bar across): a rail across at the lock, a steel pull to open it by, and the stair hall behind.
  float hall = step(1.5, kind) * step(kind, 2.5) * step(0.001, A.z) * step(A.z, 1.2);
  if (hall > 0.5) {
    float cw = S.x / A.y, hx = S.x * 0.5 + (mod(A.y, 2.0) > 0.5 ? cw * 0.5 - 0.17 : 0.11), x = p.x - hx;
    float rail_ = hwSpan(p.y, 0.95, 1.04, a) * (1.0 - hwSpan(x, -0.1, 0.1, a));
    float plate = hwSpan(x, -0.06, 0.06, a) * hwSpan(p.y, 0.72, 1.5, a);
    float pull = hwSpan(x, -0.019, 0.019, a) * hwSpan(p.y, 0.8, 1.42, a), shade = hwSpan(x, 0.019, 0.045, a) * hwSpan(p.y, 0.77, 1.39, a) * fine;
    float held = hwSpan(x, -0.03, 0.03, a) * (hwSpan(p.y, 0.84, 0.88, a) + hwSpan(p.y, 1.34, 1.38, a)), lock = 1.0 - hwIn(length(vec2(x, p.y - 0.76)) - 0.017, a);
    paint = mix(paint, B.rgb * 0.75, plate);
    paint = mix(paint, vec3(0.015), shade);
    paint = mix(paint, vec3(0.42, 0.43, 0.44) * (0.55 + 0.75 * smoothstep(-0.019, 0.012, -x)), max(pull, held));
    paint = mix(paint, vec3(0.5, 0.36, 0.14), lock);
    wood = max(wood, max(rail_, max(plate, max(shade, pull)))); edge *= 1.0 - max(plate, pull); o.rough = mix(o.rough, 0.3, pull);
  }
  float deep = kind > 0.5 ? mix(3.5, 6.0, r.x) : mix(3.2, 5.4, r.x), shop = step(0.5, kind) * step(kind, 1.5);
  if (kind > 2.5) {
    // A gate: iron bars in front of the passage to the yard.
    float x = abs(fract(p.x / 0.125) - 0.5) * 0.125, rail_ = min(abs(p.y - 0.18), min(abs(p.y - 1.15), abs(p.y - S.y * 0.72)));
    float iron = 1.0 - hwIn(min(0.0625 - x, min(rail_ - 0.022, 1.0)) - 0.0, a) ; iron = max(1.0 - hwIn(x - 0.011, a), 1.0 - hwIn(rail_ - 0.022, a));
    iron = mix(0.24, iron, clear_); iron = max(iron, 1.0 - hwIn(pane.x + A.w * 0.4, a));
    wood = iron; edge = 0.0; paint = B.rgb;
  }
  glass = 1.0 - wood;
  // ---- the light in there
  // From a lit room at night the eye is set far wider than in the street: a lit window over there stands well out of the dark, and stays warm (home-light.ts NIGHT_OUT).
  vec3 look_ = vec3(1.0);
  #ifdef LT_LIT
  look_ = mix(look_, vec3(5.6, 4.0, 2.5), ltHome.w);
  #endif
  float on = kind > 2.5 ? step(0.02, hsLit) : step(rank, hsLit * (shop > 0.5 ? 1.01 : kind > 1.5 ? 0.9 : mix(0.42, 0.6, hsOut))) * step(0.02, hsLit);
  vec3 warm = mix(vec3(1.0, 0.58, 0.27), vec3(1.0, 0.78, 0.55), r.w); if (shop > 0.5) warm = mix(vec3(1.0, 0.86, 0.68), vec3(1.0, 0.72, 0.44), hsLit);
  vec3 lamp = warm * on * hsGain * look_ * mix(vec3(1.0), (shop > 0.5 ? vec3(9.0) : vec3(2.1) * mix(vec3(1.0, 0.9, 0.78), vec3(0.95, 1.0, 1.1), r.z * r.z)), hsLit * (1.0 - hsOut)) * mix(0.28 + 0.8 * r.y * r.y + 0.25 * r.x, 0.4 + 0.6 * r.z * r.z + 0.25 * r.x, hsLit * (1.0 - hsOut)) * (shop > 0.5 ? mix(2.0, 1.0, hsLit * (1.0 - hsOut)) : 1.0);
  // The home's own windows, seen from outside: a warm room in every one, brighter than any neighbour's, by day a little too.
  float own_on = 1.0;
  warm = mix(warm, vec3(1.0, 0.64, 0.33), mine); 
  #ifdef LT_LIT
  // At night each shows its own room's lamps, their colour and whether they are on; a dark home keeps the faintest light, so it is still found.
  if (mine > 0.5 && hsLit > 0.02) { vec3 c = hsOwnRoom(vHsP, N); float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); own_on = smoothstep(0.0005, 0.02, l / max(hsGain, 1e-3)); warm = mix(warm, c / max(l, 1e-5) * 0.7, 0.45 * own_on); own_on *= hsMuch(l / max(hsGain, 1e-3)); }
  #endif
  lamp = mix(lamp, warm * hsGain * look_ * on * mix(0.05, 7.4, own_on), mine);
  vec3 wallE = hsSky(N), upE = hsSky(vec3(0.0, 1.0, 0.0)), day = wallE * 0.75 + sunE * max(0.0, -sunTo.z) * 0.1;
  lamp += mine * warm * dot(wallE + upE, vec3(0.16)) * 1.8 * (1.0 - on);
  #ifdef LT_LIT
  // The home's own cut front (house/front.ts): the room behind it is the home's, and as bright as its own lamps make it.
  if (hsFront > 0.5) {
    vec2 at_ = (vHsP.xz - N.xz * 0.75 - ltMapBox.xy) * ltMapBox.zw;
    float room_ = floor(texelFetch(ltPlanMap, ivec2(clamp(at_, 0.001, 0.999) * ${CELLS}.0), 0).r * 255.0 + 0.5);
    if (room_ < 250.0) {
      lamp = max(ltRoomAmb[int(room_)].rgb, vec3(0.0)) * 1.5 / mix(vec3(1.0), max(ltOut.rgb, vec3(0.05)), step(0.5, ltOut.w)); // as bright as the room itself looks
      // At night a window is what the eye picks out: with a lamp of its own room on, it stands out like any lit window of the house. What only comes in by a doorway leaves it dark.
      vec3 own_ = hsRoomLamps[int(room_)]; float much = dot(own_, vec3(0.2126, 0.7152, 0.0722)) * lamp.g / max(ltRoomAmb[int(room_)].g, 1e-4);
      lamp += own_ / max(dot(own_, vec3(0.2126, 0.7152, 0.0722)), 1e-4) * hsGain * 1.1 * hsLit * smoothstep(0.005, 0.1, much / max(hsGain, 1e-3));
    }
  }
  #endif
  // A shop's lamps are on by day too, bright enough to be seen from the street; under an awning (a cafe, flowers) the sun only comes in low down.
  if (shop > 0.5) { float sells = mod(vHwInfo.y, ${SHOPS.length}.0); lamp += warm * dot(upE, vec3(0.3)) * 1.5 * (1.0 - hsLit); sunE *= 1.0 - step(0.5, sells) * step(sells, 2.5) * hwIn(p.y - (S.y - 0.85 - 1.05 * sunTo.y / max(-sunTo.z, 0.05)), 0.04); }
  vec3 ray = vec3(dot(V, T), V.y, vz);
  vec3 inside = kind > 2.5 ? hwPassage(p, ray, S, 11.0, wallE, upE * 0.95 + sunE * max(0.0, sunW.y) * 0.3 + hsStreet(vHsP, vec3(0.0, 1.0, 0.0)) * 0.6, lamp) : hall > 0.5 ? hwHall(p, ray, S, day, lamp) : shop > 0.5 ? hwShop(p, ray, S, r, mod(vHwInfo.y, ${SHOPS.length}.0), C.w, day, lamp, sunTo, sunE * 0.3, px) : hwRoom(p, ray, S, r, C.w, deep, day * mix(mix(0.72, 0.55, hsOut), 1.0, hsLit), lamp, sunTo, sunE * 0.3);
  // By lamplight a shop's goods and paint are warm, whatever their colour is by day.
  if (shop > 0.5) inside = mix(inside, dot(inside, vec3(0.2126, 0.7152, 0.0722)) * vec3(1.6, 1.12, 0.66), 0.25 * hsLit);
  // ---- cloth behind the glass: side curtains, a net over it all, or a blind pulled half down
  vec2 cp = p + par * 0.12 * fine; float cloth = 0.0, shut_ = 0.0; vec3 dye = vec3(0.0);
  if (kind < 0.5) {
    if (S.y > 2.05) r.y *= 0.6; // a balcony door always has its curtains
    // Looked at from across the yard no window is a bare hole: many have a thin net over the lower half, a few over all of it.
    float lace = hsOut * step(mix(0.42, 0.35, hsLit), hsHash(s + 91.0)), over = step(0.8, hsHash(s + 57.0));
    float drawn = r.y < 0.38 ? mix(0.1, 0.24, r.z) : r.y < 0.5 ? 0.0 : r.y < 0.6 ? mix(0.3, 0.44, r.z) : r.y < 0.7 ? 0.14 : 0.0, cw = max(drawn, 0.13 * hsOut * (1.0 - hsLit) * step(0.38, r.y) * step(r.y, 0.5)) * S.x, wave = sin(cp.x * 58.0 + r.x * 9.0 + 0.8 * sin(cp.x * 17.0 + r.z * 6.0)), fold = 0.8 + 0.2 * wave * fine;
    cw *= 1.0 + 0.12 * sin(p.y * 2.1 + r.w * 6.0); fold *= mix(0.72, 1.0, smoothstep(S.y - 0.02, S.y - 0.16, p.y)); // gathered under its rail
    float one_ = step(0.5, r.y) * step(r.y, 0.6) * step(0.45, r.w) * (1.0 - hsOut), left_ = step(0.72, r.w); // now and then only one of the two is drawn
    float cur = (1.0 - hwSpan(cp.x, mix(cw, mix(-1.0, cw * 1.5, left_), one_), S.x - mix(cw, mix(cw * 1.5, -1.0, left_), one_), a)) * step(0.001, cw);
    float net = step(0.9, r.y), half_ = step(0.6, r.y) * step(r.y, 0.7);
    float slat = step(0.8, r.y), blind = step(0.7, r.y) * step(r.y, 0.9) * hwIn(cp.y - mix(S.y * 0.02, S.y * 0.8, r.z * r.z), a) * (1.0 - ajar), low = half_ * hwIn(S.y * 0.45 - cp.y, a);
    cloth = clamp(max(max(cur * 0.96, blind * 0.98), max(net * 0.66, low * 0.7)), 0.0, 1.0);
    float netted = lace * hwIn(mix(S.y * (A.z > 0.0 ? 0.62 : 0.55), S.y, over) - cp.y, a); cloth = max(cloth, netted * (0.6 + 0.14 * sin(cp.x * 74.0 + r.z * 9.0) * fine));
    dye = mix(vec3(0.8, 0.78, 0.73), mix(vec3(0.62, 0.42, 0.3), vec3(0.32, 0.42, 0.5), step(0.5, r.x)), step(mix(0.42, 0.62, hsOut), r.w) * (1.0 - max(net, netted))) * fold;
    // A blind: plain cloth, white, sand, grey or an old green, or slats with a shade under each.
    vec3 roll = r.w < 0.35 ? vec3(0.9, 0.87, 0.78) : r.w < 0.6 ? vec3(0.7, 0.58, 0.4) : r.w < 0.8 ? vec3(0.5, 0.52, 0.52) : vec3(0.36, 0.44, 0.38);
    dye = mix(dye, mix(roll, vec3(0.74, 0.73, 0.7) * (0.72 + 0.28 * smoothstep(0.1, 0.5, fract(cp.y / 0.05)) * fine), slat), blind); shut_ = blind;
    // Things on the sill: plants, now and then a small lamp.
    float bx = (p.x + par.x * 0.05 * fine) / S.x, n = floor(bx * 3.0), h = hsHash(n + s * 3.0), cx = (n + 0.5) / 3.0, top = (0.12 + 0.3 * hsHash(n + s)) * step(0.52, h);
    float leaf = step(0.001, top) * hwIn(top * (1.0 - 9.0 * (bx - cx) * (bx - cx) * (1.4 + sin(bx * 90.0 + h * 20.0) * 0.5)) + 0.0 - p.y, a + 0.01);
    inside = mix(inside, mix(vec3(0.17, 0.085, 0.05), vec3(0.05, 0.09, 0.03) * (0.6 + 0.8 * hsNoise(p * 37.0)), hwIn(p.y - 0.1, a + 0.004)) * (day * 0.75 + lamp * 0.35), leaf * 0.95 * clear_ * (1.0 - cloth));
    float bulb = step(0.8, r.x) * on; vec2 lp = vec2((bx - 0.5) * S.x, p.y - 0.3); inside += warm * hsGain * look_ * bulb * (0.8 * hwIn(0.1 - length(lp * vec2(1.0, 1.15)), a + 0.006) + 0.10 / (0.12 + dot(lp, lp) * 5.0));
  }
  // Cloth is brightest where the lamp hangs behind it.
  vec2 by_ = cp - vec2(S.x * (0.35 + 0.3 * r.x), S.y * 0.7); float through = 0.3 + 1.1 / (1.0 + 1.9 * dot(by_, by_));
  vec3 behind = dye * (lamp * through * mix(0.24, 0.46, shut_) + day * mix(mix(0.24, 0.33, shut_) * mix(1.5, 1.0, hsOut), 0.035, hsLit));
  inside = mix(inside, day * vec3(0.05, 0.05, 0.047) + lamp * 0.02, swung); cloth *= 1.0 - swung;
  // By day a room over there is deep, and greyer than it is, but its back wall, its shelf and the curtains' edge can be told apart.
  inside = mix(inside, vec3(dot(inside, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.94, 1.0, 1.07), 0.6 * hsOut * (1.0 - hsLit)) * (1.0 + 0.5 * hsOut * (1.0 - hsLit));
  cloth *= 1.0 - hall; // nobody hangs curtains in a stair hall
  inside = mix(inside, behind * (1.0 + 0.25 * hsOut * (1.0 - hsLit)), cloth);
  // ---- what it mirrors: the sky, the houses across, the road. Two panes: more than one, and each hangs a hair its own way.
  float f = 0.04 + 0.96 * pow(1.0 - clamp(vz, 0.0, 1.0), 5.0), F = clamp(mix(0.13 + 0.87 * pow(1.0 - clamp(vz, 0.0, 1.0), 3.6), 4.0 * f / (1.0 + 3.0 * f), hsLit), 0.0, 0.94) * (kind > 2.5 ? 0.0 : 1.0);
  float side_ = floor(p.x / S.x * A.y) + (A.z > 0.0 && p.y > A.z ? 5.0 : 0.0);
  vec3 lean = T * (hsHash(s + side_ * 3.1) - 0.5) + vec3(0.0, hsHash(s + side_ * 5.7 + 2.0) - 0.5, 0.0);
  vec3 R = reflect(V, normalize(N + lean * mix(0.055, 0.018, hsLit)));
  float run = hsAcross.x / max(dot(R, N), 0.05), hit = vHsP.y - hsGround + R.y * run, along = dot(vHsP, T) + dot(R, T) * run, block = floor(along / 19.0);
  float eaves = hsAcross.y * (0.84 + 0.3 * hsHash(block + 3.0));
  vec2 oc = vec2(along / 3.1, hit / 3.2), of = fract(oc); float soft = 0.015 + 0.5 * max(fwidth(oc.x), fwidth(oc.y)), owin = hwSpan(of.x, 0.3, 0.7, soft) * hwSpan(of.y, 0.28, 0.8, soft), olit = step(0.7, hsHash2(floor(oc) + 9.0)) * step(0.02, hsLit);
  vec3 face = mix(vec3(0.42, 0.36, 0.28), mix(vec3(0.3, 0.2, 0.15), vec3(0.4, 0.4, 0.38), hsHash(block + 8.0)), hsHash(block + 1.0));
  vec3 across = face * RECIPROCAL_PI * (hsSky(-N) + sunE * max(0.0, dot(sunW, -N)) + hsStreet(vHsP - N * 0.0, N) * 0.8) * (1.0 - 0.75 * owin) + vec3(1.0, 0.66, 0.36) * hsGain * owin * olit * 0.2;
  vec3 road = vec3(0.13, 0.13, 0.125) * RECIPROCAL_PI * (upE + sunE * max(0.0, sunW.y) * 0.6) + hsLampTint * hsLit * 0.012 * hsGain;
  vec3 mirror = mix(road, mix(across, hsSkyAt(vec3(R.x, max(R.y, 0.02), R.z)), smoothstep(eaves - 0.6, eaves + 0.6, hit)), smoothstep(-0.4, 0.4, hit));
  // By day an old pane is never quite flat: some of the sky over the roofs lies in every one, more near its top and higher up the house, each a little otherwise.
  float sheen = smoothstep(0.1, 1.15, p.y / S.y + 0.9 * (hsHash(s + side_ * 9.3) - 0.5) + 0.35 * clamp((vHsP.y - hsGround) / 18.0, 0.0, 1.0)) * (1.0 - hsLit);
  // It changes over the front: here a bright cloud lies in the panes, there the deep blue between two, and some look straight into the room.
  float lies = dot(vHsP, T), drift = hsNoise(vec2(lies * 0.13 + N.x * 7.0, vHsP.y * 0.17 + N.z * 5.0) + lean.xy * 0.9), cloud = smoothstep(0.38, 0.72, hsNoise(vec2(lies * 0.31 + p.x * 0.35, vHsP.y * 0.42) + drift * 2.0 + lean.xy * 2.4));
  float yard = hsOut * (1.0 - hsLit); vec3 up_ = hsSkyAt(normalize(vec3(R.x, 0.3 + 0.5 * abs(R.y), R.z))); up_ = mix(up_ * mix(vec3(0.5, 0.56, 0.64), vec3(0.72, 0.8, 0.9), yard), up_ * vec3(1.42, 1.34, 1.22), cloud);
  // Looked down on, a pane shows the street and the walls across, not the sky; only a sash that hangs a little open still catches some.
  float down = smoothstep(0.08, -0.35, R.y), tilt = hsHash(s + side_ * 4.7 + 11.0); sheen *= mix(1.0, 0.3 + 0.75 * smoothstep(0.45, 0.9, tilt), down);
  sheen *= 1.0 - 0.45 * shop;
  // Never one flat blue: the sky ends at the roofs across the street, a step and a chimney in their line, bent by the old glass.
  float roofs_ = p.y / S.y - 0.2 - 0.5 * hsHash(s + side_ * 2.3 + 5.0) + 0.09 * (hsNoise(vec2(p.x * 3.1, p.y * 1.3) + s * 3.0 + side_ * 5.0) - 0.5) - 0.07 * step(0.5, fract(p.x * 0.9 + r.z * 3.0)) - 0.06 * step(0.86, fract(p.x * 1.7 + r.x * 5.0));
  up_ = mix(hsGrey(across, 0.25) * 0.9, hsGrey(up_, 0.3 * (1.0 - yard)), smoothstep(-0.02, 0.02, roofs_));
  mirror = mix(mirror, up_, clamp(sheen * mix(0.25, 1.15, drift), 0.0, 0.92) * (1.0 - yard)); F = mix(F, max(F, mix(0.06, 0.62, smoothstep(0.25, 0.75, drift + 0.35 * (tilt - 0.5))) * mix(1.0, 0.65 + 0.35 * step(0.55, tilt), down)), (1.0 - hsLit) * step(kind, 1.5) * (1.0 - 0.7 * mine) * (1.0 - 0.6 * shop) * (1.0 - yard));
  // Under the roofs' line a pane mirrors a wall in the shade: dark, so there you look into the room; over it lies the sky.
  { float into_ = (1.0 - hsLit) * step(kind, 0.5) * (1.0 - yard) * (1.0 - smoothstep(-0.02, 0.02, roofs_)); F *= 1.0 - 0.62 * into_; inside *= 1.0 + 0.25 * into_ * cloth - 0.2 * into_ * (1.0 - cloth); }
  // A shop's pane is one large flat sheet: straight on you look in, at a slant the sky and the houses across lie over the goods.
  F = mix(F, max(F, 0.07 + 0.85 * (1.0 - vz) * (1.0 - vz)), 0.75 * shop * (1.0 - hsLit));
  // Looked down on, it is the road and the dark foot of the houses over there that lie in it, and the goods stand out: no milky sheet.
  mirror *= mix(1.0, 0.42, shop * down * (1.0 - hsLit));
  // Across a yard the glass is two panes: it mirrors about an eighth straight on, more at a slant, and only one sash in four hangs so that it catches more. In it the sky ends at the roofs, with a chimney, bent by the old glass; under it stands the yard's own wall.
  float some_ = step(0.75, hsHash(s + side_ * 6.1 + 13.0)), bend = 0.07 * (hsNoise(vec2(p.x * 3.1, p.y * 1.3) + s * 3.0 + side_ * 5.0) - 0.5), edge_ = smoothstep(-0.014 - px, 0.014 + px, p.y / S.y - 0.5 + 0.5 * (hsHash(s + side_ * 2.3) - 0.5) + bend + 0.05 * step(0.5, fract(p.x * 0.8 + r.x * 3.0)) - 0.09 * hwSpan(fract(p.x * 0.7 + r.z * 5.0), 0.3, 0.45, 0.01));
  mirror = mix(mirror, hsGrey(0.85 * across, 0.2), yard); F = mix(F, max(F, mix(0.13, 0.2, edge_) + some_ * mix(0.12, 0.26, edge_)), yard * step(kind, 1.5));
  vec3 over_ = hsSkyAt(normalize(vec3(R.x, 0.3 + 0.5 * abs(R.y), R.z))); mirror = mix(mirror, hsGrey(over_, 0.35) * mix(0.62, 1.15, cloud), 0.95 * edge_ * yard);
  // From outside at night a dark pane is dark, with a breath of the sky in its upper half.
  { float dark = hsLit * (1.0 - hsOut) * step(kind, 1.5); mirror = mix(mirror, hsGrey(over_, 0.6) * mix(0.15, 1.0, smoothstep(0.1, 1.05, p.y / S.y + 0.5 * (hsHash(s + side_ * 2.3) - 0.5))), 0.85 * dark); F = mix(F, max(F, 0.1), dark); }
  F *= 1.0 - ajar; inside = mix(inside, inside * 1.6 + day * vec3(0.022, 0.02, 0.018), ajar * (1.0 - cloth)); // more daylight comes in by an open one
  float under = 1.0 - mix(0.45, 0.7, yard) * (hwSpan(pane.x - sash, -0.01, 0.035, a) + 0.5 * smoothstep(S.y - 0.3, S.y - 0.05, p.y)) * fine;
  under *= 1.0 - 0.7 * yard * hwSpan(pane.x - sash, -0.01, 0.012, a) * fine; // the dark line of putty round each pane
  o.glow = glass * ((1.0 - F) * inside * under + F * mirror);
  // No window at night is a hole cut in black paper: a dark one still shows the street's lamps low down and the sky above, on its curtains or its blind.
  if (kind < 1.5 && hsLit > 0.02) {
    vec2 at_ = p / S; float cur = step(r.y, 0.45) * step(0.28, abs(at_.x - 0.5)) * (0.8 + 0.2 * sin(p.x * 55.0) * fine), blind = step(0.7, r.y) * step(1.0 - 0.25 - 0.45 * r.w, at_.y);
    vec3 dim = mix(vec3(0.0085, 0.0052, 0.0028), vec3(0.0032, 0.0042, 0.0072), smoothstep(0.0, 0.85, at_.y));
    o.glow += glass * hsLit * (1.0 - on) * (1.0 - mine) * hsGain * dim * (0.65 + 0.7 * r.z) * (1.0 + 1.1 * max(cur, blind));
  }
  o.colour = mix(mix(paint, paint * 0.5, edge), dye * cloth * 0.5 * (1.0 - F) * (1.0 - 0.86 * hsLit * (1.0 - hsOut)), glass);
  o.glass = glass; o.rough = mix(o.rough, 0.9, glass);
  // Set back in the wall: the lintel and the sides keep daylight off the frame and the glass.
  float set_ = (1.0 - hsOut) * (1.0 - swung) * (1.0 - step(2.5, kind)), hood = mix(1.0, mix(0.45, 1.0, smoothstep(0.0, 0.42, hwTop(p, S, B.w, C.z))) * mix(0.68, 1.0, smoothstep(0.0, 0.2, min(p.x, S.x - p.x))), set_);
  o.open = mix(1.0, 0.8, glass) * hood; o.glow *= mix(1.0, mix(hood, 1.0, 0.35), 1.0 - hsLit);
  return o;
}
Hw hw;
`;

/** A face that is left out while you look out: all its corners go to one point, so nothing of it is drawn. */
const leftOut = (when: string) => `if (hsOut > 0.5 && ${when}) transformed = vec3(0.0, -1e4, 0.0);`;
/** Right before the home's rooms: those let the sun in too. */
const BEFORE = { walls: 'hsMat.z > 1.5', panes: 'hsInfo.w > 1.5' };
const BEHIND = /* glsl */ `
uniform uint hsBehind[8];
bool hsHidden(float wall) { uint w = uint(wall + 0.5); return ((hsBehind[w >> 5] >> (w & 31u)) & 1u) == 1u; }
`;

const VERTEX_HEAD = /* glsl */ `
uniform float hsCut; uniform float hsTop; uniform float hsOut; uniform float hsFront; uniform vec4 hsTops[${TOPS / 4}];
float hsTopOf(float wall) { int i = int(wall + 0.5); return hsTops[i >> 2][i & 3]; }
varying vec3 vHsP; varying vec3 vHsN;
// What stands over the cut lies just under it, the highest on top.
float hsSink(float y) { return y <= hsCut ? y : hsCut - 0.002 - max(hsTop - y, 0.0) * 0.008; }
`;
const VERTEX_BODY = /* glsl */ `
if (hsFront > 0.5) transformed.y = min(transformed.y, HS_TOP);
vHsP = transformed; vHsN = normal;
transformed.y = hsSink(transformed.y);
`;

/** The home's lamps are inside: three's own loops over them are left out for the house. */
const outside = (): string => THREE.ShaderChunk.lights_fragment_begin
  .replace('#if ( NUM_POINT_LIGHTS > 0 )', '#if 0 && ( NUM_POINT_LIGHTS > 0 )')
  .replace('#if ( NUM_SPOT_LIGHTS > 0 )', '#if 0 && ( NUM_SPOT_LIGHTS > 0 )');

/** The house and its ground add the street lamps up themselves (hsStreet): the scene's own sum of them is left out. */
const ownLamps = (): string => THREE.ShaderChunk.lights_fragment_maps.replace('ltStreetTint.w > 0.5', 'false');

const counts = (src: string, u: HouseUniforms) => src.replace(/HS_MAT_COUNT/g, String(u.hsMatA.value.length)).replace(/HS_WIN_COUNT/g, String(u.hwA.value.length)).replace(/HS_LAYERS/g, String(u.hsReady.value.length)).replace(/OPEN_SEED/g, (OPEN - 0.5).toFixed(1)).replace(/AJAR_SEED/g, (AJAR - 0.5).toFixed(1));

/** Said on every material here: it is outdoors, and it lights itself from the scene (engine/light reads this). */
const OUTSIDE = { LT_OUTSIDE: '' };
/**
 * See-through, or solid again. three.js builds a second shader for a solid material that is blended as usual, and these are the largest
 * there are: the first fly-in would wait for them. Not blended at all, it is one shader for both.
 */
export function seeThrough(m: THREE.Material, on: boolean) {
  m.transparent = on;
  m.blending = on ? THREE.NormalBlending : THREE.NoBlending;
}
function oneShader<T extends THREE.Material>(m: T): T { seeThrough(m, m.transparent); return m; }
/** Opaque unless the last moment of the fly-in fades it (HouseModel.setOpacity): one shader either way. */
const FADED = '#include <opaque_fragment>\ngl_FragColor.a = hsFade;';

/** What stood out of the walls or on the roof over the cut (cornices, sills, balconies, chimneys) goes as the bare cut comes: pressed flat it would lie round the house as a dark brim. */
const GONE = `
if (vHsOver > 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < hsLid) discard;
`;

/** Below the home's ceiling the cut, and all that is pressed onto it, is open over the home's rooms: you see into them (engine/light keeps their map). Under their floor it is whole: no gap round the home. */
const OPEN_CUT = `
#ifdef LT_LIT
if (hsCutOpen > 0.0 && hsCut > 0.0 && vHsY > hsCut - 0.1) {
  vec2 hsAt = (vHsP.xz - ltMapBox.xy) * ltMapBox.zw;
  if (all(greaterThan(hsAt, vec2(0.0))) && all(lessThan(hsAt, vec2(1.0))) && texelFetch(ltPlanMap, ivec2(hsAt * ${CELLS}.0), 0).r < 0.99
    && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < hsCutOpen) discard;
}
#endif
`;

/** Without a graphics card (docs/LIVE-SUN.md): the same cut, the same fades and what is left out, but flat colours and no street lamps. */
type PlainLook = { head: string; colour: string; normal?: string; glow?: string };
const PLAIN_WALLS: PlainLook = {
  head: `uniform vec4 hsMatA[HS_MAT_COUNT]; uniform vec4 hsMatB[HS_MAT_COUNT]; uniform float hsCut; uniform float hsLid; uniform float hsFade; uniform float hsCutOpen; uniform vec4 ltMapBox; uniform sampler2D ltPlanMap;
varying vec3 vHsP; flat varying float vHsMat; varying float vHsShade; varying float vHsY; varying float vHsOver;`,
  colour: `${GONE}${OPEN_CUT.replace('#ifdef LT_LIT', '').replace('#endif', '')}
bool hsBand = vHsMat > 254.5; int hsI = hsBand ? 0 : int(vHsMat + 0.5);
float hsFlat = hsBand ? 1.0 : step(hsCut + 1e-3, vHsY) * hsLid;
diffuseColor.rgb = mix(mix(hsMatA[hsI].rgb, hsMatB[hsI].rgb, 0.2 * hsMatB[hsI].w) * mix(0.6, 1.0, vHsShade), hsBand ? vec3(0.20, 0.172, 0.150) : vec3(0.36, 0.345, 0.32), hsFlat);`,
  normal: 'normal = normalize(mix(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, hsFlat));',
};
const PLAIN_PANES: PlainLook = {
  head: 'uniform vec4 hwA[HS_WIN_COUNT]; uniform vec4 hwB[HS_WIN_COUNT]; uniform float hsLit; uniform float hsFade; varying vec4 vHwAt; flat varying vec4 vHwInfo;',
  // A frame and a post between the parts round one dark pane, warm where a lamp is on; doors and shutters are all wood.
  colour: `int hwK = int(vHwInfo.x + 0.5); vec4 hwO = hwA[hwK]; vec2 hwP = vHwAt.xy, hwS = vHwAt.zw; float hwW = hwS.x / hwO.y;
float hwX = abs(fract(hwP.x / hwW) - 0.5) * hwW;
float hwPane = step(hwO.x, 1.5) * step(hwX, 0.5 * hwW - hwO.w) * step(hwO.w, hwP.y) * step(hwP.y, hwS.y - hwO.w);
float hwOn = hwPane * step(0.02, hsLit) * step(vHwInfo.z / 255.0, 0.42 * hsLit);
diffuseColor.rgb = mix(hwB[hwK].rgb, vec3(0.055, 0.065, 0.075), hwPane);`,
  glow: 'totalEmissiveRadiance += hwOn * vec3(0.62, 0.4, 0.2);',
};
/** The same panes for the simple first picture (light/quick.ts): a lit room as bright as the eye sees it then. */
const QUICK_PANES: PlainLook = { ...PLAIN_PANES, head: `${PLAIN_PANES.head} uniform float hsGain;`, glow: 'totalEmissiveRadiance += hwOn * vec3(0.62, 0.36, 0.16) * (0.25 + 0.5 * fract(vHwInfo.z * 0.137)) * hsGain;' };
/** `light`: puts another light in than three's own two (light/quick.ts). */
function plainly(m: THREE.MeshStandardMaterial, u: HouseUniforms, look: PlainLook, light?: typeof quickLight): THREE.MeshStandardMaterial {
  const p = new THREE.MeshLambertMaterial();
  p.name = m.name;
  p.shadowSide = m.shadowSide;
  p.userData = m.userData;
  p.onBeforeCompile = (s, renderer) => {
    const own = s.fragmentShader;
    m.onBeforeCompile(s, renderer); // the corners are the same: the cut, and what is left out
    Object.assign(s.uniforms, { ltMapBox: lt.ltMapBox, ltPlanMap: maps.ltPlanMap });
    s.fragmentShader = own
      .replace('#include <common>', `#include <common>\n${counts(look.head, u)}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${look.colour}`)
      .replace('#include <normal_fragment_maps>', look.normal ?? '')
      .replace('#include <emissivemap_fragment>', look.glow ?? '')
      .replace('#include <opaque_fragment>', FADED);
    if (light) light(s);
    else s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', outside());
  };
  if (light) p.defines = { ...p.defines, ...OUTSIDE };
  p.customProgramCacheKey = () => `${light ? 'quick' : 'plain'}-${m.customProgramCacheKey()}`;
  return p as unknown as THREE.MeshStandardMaterial;
}
/** Ground of one colour, or a picture of it. */
export function plainGround({ color, map, alphaMap, vertexColors, transparent = true, depthWrite = false }: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const p = new THREE.MeshLambertMaterial({ color: color ?? '#ffffff', map: map ?? null, alphaMap: alphaMap ?? null, vertexColors: !!vertexColors, transparent, depthWrite });
  p.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_begin>', outside()); };
  p.customProgramCacheKey = () => 'plain-ground';
  return p as unknown as THREE.MeshStandardMaterial;
}

/** The walls, mouldings and roofs. */
export function wallMaterial(u: HouseUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  m.name = 'house-walls';
  m.shadowSide = THREE.DoubleSide;
  m.userData = { lit: true };
  m.defines = { ...m.defines, ...OUTSIDE };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}${BEHIND}\nattribute vec4 hsMat; uniform float hsLid; flat varying float vHsMat; varying vec2 vHsUv; varying float vHsShade; varying float vHsTear; varying float vHsY; varying float vHsOver; flat varying float vHsRim;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvHsMat = hsMat.x; vHsShade = hsMat.y / 255.0; vHsUv = uv; vHsTear = abs(normal.y) < 0.1 && uv.x > ${(TEAR * 0.75).toFixed(1)} ? floor(uv.x / ${TEAR.toFixed(1)} + 0.25) : 0.0; vHsUv.x -= ${TEAR.toFixed(1)} * vHsTear; vHsTear /= ${TEARS.toFixed(1)}; vHsY = hsFront > 0.5 && position.y > 900.0 ? 0.0 : position.y;\n${VERTEX_BODY.replace('HS_TOP', '(position.y > 900.0 ? hsTopOf(hsMat.w) + position.y - 1000.0 : 1e6)')}\nvHsRim = hsFront > 0.5 ? hsTopOf(hsMat.w) : 1e6;\nif (hsMat.z > 3.5) vHsRim = hsMat.z > 11.5 ? 3e4 + 1e3 * hsMat.z : hsMat.z > 7.5 ? 2e4 : 1e4;\nvHsOver = position.y > hsCut && mod(hsMat.z, 2.0) < 0.5 ? 1.0 : 0.0;\nif (position.y > hsCut) transformed.y = mix(transformed.y, vHsOver > 0.5 ? hsCut : hsCut - 0.025, hsLid);\n${leftOut(`(${BEFORE.walls} || hsHidden(hsMat.w))`)}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${counts(COMMON + SUNLIT + WALLS, u)}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\nif (vHsY > vHsRim) discard;\n${GONE}${OPEN_CUT}hsSurface();\ndiffuseColor.rgb = hsColour;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = hsRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = hsMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(mix(hsBumped(normal), (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, hsFlat));')
      .replace('#include <lights_fragment_begin>', outside())
      .replace('#include <lights_fragment_maps>', ownLamps())
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{ float sun_ = hsSunlit(vHsP, vHsN); reflectedLight.directDiffuse *= sun_; reflectedLight.directSpecular *= sun_; }
reflectedLight.indirectDiffuse = hsMild(reflectedLight.indirectDiffuse, material.diffuseColor); reflectedLight.indirectSpecular = mix(hsMild(reflectedLight.indirectSpecular, vec3(1.0)), reflectedLight.indirectSpecular, metalnessFactor); // metal: light/shaders.ts did it
reflectedLight.indirectDiffuse = hsDim(reflectedLight.indirectDiffuse, material.diffuseColor, vHsN); reflectedLight.indirectSpecular *= mix(1.0, mix(0.5, 3.4, step(0.9, hsSheet) * smoothstep(0.1, 0.4, vHsN.y) * (1.0 - smoothstep(0.75, 0.95, hsRough))), hsMoon); // sheet metal catches the sky
{ float up = 0.4 * hsMoon * smoothstep(0.15, 0.5, vHsN.y); reflectedLight.indirectSpecular = hsGrey(reflectedLight.indirectSpecular, up); reflectedLight.directDiffuse = hsGrey(reflectedLight.directDiffuse, up); reflectedLight.directSpecular = hsGrey(reflectedLight.directSpecular, up); } // the roofs' moonlight, and the night sky they mirror
reflectedLight.directDiffuse = hsGrey(reflectedLight.directDiffuse, 0.45 * hsMoon) * mix(vec3(1.0), hsHeld(material.diffuseColor), 0.45); // the moon; and in the still view the sky, a piece at a time
{ // The sun's own shadows over there are drawn (SUNLIT above); what a ledge, a balcony or the depth of the yard keeps off is all in here.
  float day = hsOut * (1.0 - hsLit), side = 1.0 - abs(vHsN.y);
  hsOpen = pow(max(hsOpen, 0.02), 1.0 + 1.3 * day) * mix(1.0, mix(0.7, 1.15, smoothstep(3.0, 17.0, vHsP.y - hsGround)), day * side); }
reflectedLight.directDiffuse *= 1.0 - 0.65 * hsOut * hsLit * (1.0 - abs(vHsN.y)); // out of a room at night the moon is no wash over the wall across: its pools of window light are what you see
{ float dusk = hsMoon * (1.0 - hsOut); hsOpen = pow(max(hsOpen, 0.02), 1.0 + 0.9 * dusk); } // at night no wall across sends light in under a ledge
reflectedLight.indirectDiffuse *= hsOpen; reflectedLight.indirectSpecular *= hsOpen * hsOpen; reflectedLight.directDiffuse *= mix(1.0, hsOpen, 0.5);
// The sheen of so bright a sky would lie over that shade like milk.
{ float dull = 1.0 - 0.8 * hsOut * (1.0 - hsLit) * (1.0 - metalnessFactor); reflectedLight.indirectSpecular *= dull; reflectedLight.directSpecular *= dull; }
// Pale walls in the sun: a photographer holds them back, or their plaster burns out to white (more so beside the open home, whose rooms the picture is lit for); what the tone curve then takes from their stains and grain is given back.
{ float over = max(hsPale - 0.3, 0.0) * (1.0 - 0.6 * hsLit), own = dot(hsColour, vec3(0.2126, 0.7152, 0.0722)) / max(hsPale, 0.05); reflectedLight.directDiffuse *= pow(clamp(own, 0.4, 1.4), 3.0 * over) / (1.0 + mix(mix(2.4, 5.0 + 1.2 * hsCutOpen * (1.0 - hsLit), max(hsCutOpen, 0.4 * hsLit)), 3.2, hsOut) * over); }
reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * (hsStreet(vHsP, inverseTransformDirection(normal, viewMatrix)) + hsYard(vHsP, inverseTransformDirection(normal, viewMatrix)) + hsFromYard(vHsP, vHsN) * (1.0 + 0.4 * hsOut) + hsOntoLedge(vHsN) * (1.0 - step(0.3, hsRoof[int(vHsMat + 0.5)]))) * hsOpen;
{ reflectedLight.directDiffuse += RECIPROCAL_PI * hsColour * hsMoonlit(inverseTransformDirection(normal, viewMatrix)) * max(hsSheet, 0.85 * (1.0 - abs(vHsN.y))) * mix(1.0, hsOpen, 0.6) * hsHeld(hsColour) / (1.0 + 2.0 * hsPale); }
// At night a block has the light of its own windows and of its town on it: warm, in soft patches, a little more low down. A dark brick takes it as much as a pale render, or it is a black wall.
{ float k = hsMoon * (stGlowAt.w > 0.0 ? TOWN_LIGHT * stGlowAt.w : 1.0) * (1.0 - hsOut) * (1.0 - 0.7 * hsCutOpen) * (1.0 - step(0.2, hsRoof[int(vHsMat + 0.5)])) * (1.0 - abs(vHsN.y)) * (1.0 - metalnessFactor);
  if (k > 0.0) reflectedLight.indirectDiffuse += k * RECIPROCAL_PI * hsColour / (0.1 + 1.5 * dot(hsColour, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.05, 0.035, 0.023) * (0.5 + 0.9 * ltPools(vHsP, vHsN)) * mix(1.05, 0.55, smoothstep(2.0, 20.0, vHsP.y - hsGround)) * hsOpen; }
// A shop's board and letters under their small lamps, and its cloth with the window's light behind it.
{ float w_ = hsMatA[int(vHsMat + 0.5)].w, own_ = w_ < 0.0 ? max(-1.0 - w_, 0.0) : fract(w_) * 2.5; if (own_ > 0.0) reflectedLight.directDiffuse += hsColour * vec3(1.0, 0.76, 0.5) * own_ * hsLit * hsGain * (1.0 - hsOut) * (0.25 + 0.75 * vHsShade); }
#ifdef LT_LIT
{ float back_ = mix(1.0, ltHeldWall(), 0.75); reflectedLight.directDiffuse *= back_; reflectedLight.indirectDiffuse *= back_; reflectedLight.indirectSpecular *= back_; }
#endif
// A flat roof of grey felt between red ones looks navy under a blue night: the blue is taken out.
{ vec3 flat_ = mix(vec3(1.0), vec3(1.22, 0.97, 0.8), hsMoon * smoothstep(0.985, 0.998, vHsN.y)); reflectedLight.directDiffuse *= flat_; reflectedLight.indirectDiffuse *= flat_; reflectedLight.indirectSpecular *= flat_; reflectedLight.directSpecular *= flat_; }
// The side that looks at the sun is the brightest thing beside those rooms, and was nearly white: held back whole, its shadows with it, so its plaster keeps its cream.
#if NUM_DIR_LIGHTS > 0
{ float hold = 1.0 - 0.3 * hsCutOpen * (1.0 - hsLit) * (1.0 - hsOut) * (1.0 - abs(vHsN.y)) * smoothstep(0.3, 0.65, hsPale) * clamp(dot(normal, HS_SUN_WAY), 0.0, 0.5); reflectedLight.directDiffuse *= hold; reflectedLight.indirectDiffuse *= hold; }
#endif
// The cut round the open home lies in the shade of walls that are not drawn, with bits of sun through their windows, and would look torn: it has the sky's even light and a share of the sun, by the way it faces alone.
if (HS_COPING || HS_SAWN) {
  reflectedLight.directDiffuse = vec3(0.0); reflectedLight.directSpecular = vec3(0.0); reflectedLight.indirectSpecular *= 0.3;
  #if NUM_DIR_LIGHTS > 0
  reflectedLight.directDiffuse += 0.5 * BRDF_Lambert(material.diffuseColor) * directionalLights[0].color * (HS_SAWN ? 0.35 : max(dot(normal, HS_SUN_WAY), 0.0)) * hsOpen;
  #endif
  reflectedLight.indirectDiffuse = hsGrey(reflectedLight.indirectDiffuse, 0.4) * mix(1.7, 1.0, hsLit);
}
// Beside the open home at night the walls outside stay well under the lit rooms: those are what you see first.
{ float under = 1.0 - (0.52 - 0.2 * max(vHsN.y, 0.0)) * hsCutOpen * hsLit * (1.0 - hsOut); reflectedLight.directDiffuse *= under; reflectedLight.indirectDiffuse *= under; reflectedLight.indirectSpecular *= under; }
// Under a night sky plaster and stone have the town's grey-brown, whatever way they face, and a pale trim is no lighter than the wall it is on: nothing there would light it.
{ float k = hsMoon * (1.0 - hsOut) * (1.0 - step(0.2, hsRoof[int(vHsMat + 0.5)])) * (1.0 - metalnessFactor);
  float less = mix(1.0, 0.96 - 0.26 * smoothstep(0.62, 0.8, hsPale), k); reflectedLight.indirectSpecular *= 1.0 - 0.6 * k; reflectedLight.directSpecular *= 1.0 - 0.6 * k;
  reflectedLight.directDiffuse = hsTown(reflectedLight.directDiffuse, material.diffuseColor, k) * less; reflectedLight.indirectDiffuse = hsTown(reflectedLight.indirectDiffuse, material.diffuseColor, k) * less; }
// A roof under the moon is dark, but it is still its own copper, tile or zinc: only its brightness is the night's.
// (Out of a room too, where the eye is used to lamps.)
{ float k = mix(0.8 + 0.2 * smoothstep(0.985, 0.998, vHsN.y), 0.7, hsOut) * hsMoon * step(0.2, hsRoof[int(vHsMat + 0.5)]) * (1.0 - 0.7 * hsLow); vec3 w = vec3(0.2126, 0.7152, 0.0722), own = mix(vec3(0.96, 1.0, 1.07), hsColour / max(dot(hsColour, w), 1e-3), 0.8);
  own = mix(own, vec3(1.03, 1.0, 0.95), smoothstep(0.985, 0.998, vHsN.y)); own = mix(own, vec3(0.88, 1.0, 1.16), smoothstep(0.02, 0.2, own.b - own.r) * (1.0 - smoothstep(0.985, 0.998, vHsN.y))); // a flat roof is plain grey in the dark, zinc and slate on a slope a cool grey
  reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, dot(reflectedLight.directDiffuse, w) * own, k); reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, dot(reflectedLight.indirectDiffuse, w) * own, k);
  reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, dot(reflectedLight.indirectSpecular, w) * mix(vec3(1.0), own, 0.6), k); reflectedLight.directSpecular = mix(reflectedLight.directSpecular, dot(reflectedLight.directSpecular, w) * mix(vec3(1.0), own, 0.6), k); }
// Out of a lit room at night a cap, a gutter or a ledge that faces up is as dark as the roof round it, and grey: it was a bright blue line.
{ float up = hsOut * hsLit * smoothstep(0.6, 0.95, vHsN.y), dim = 1.0 - 0.6 * up; vec3 w = vec3(0.2126, 0.7152, 0.0722), grey = vec3(1.18, 1.0, 0.8); // (the picture itself makes a night outside bluer: home-light.ts NIGHT_OUT)
  reflectedLight.directDiffuse = dim * mix(reflectedLight.directDiffuse, dot(reflectedLight.directDiffuse, w) * grey, 0.95 * up); reflectedLight.indirectDiffuse = dim * mix(reflectedLight.indirectDiffuse, dot(reflectedLight.indirectDiffuse, w) * grey, 0.95 * up);
  reflectedLight.directSpecular = dim * mix(reflectedLight.directSpecular, dot(reflectedLight.directSpecular, w) * grey, 0.95 * up); reflectedLight.indirectSpecular = dim * mix(reflectedLight.indirectSpecular, dot(reflectedLight.indirectSpecular, w) * grey, 0.95 * up); }
{ float k = hsMoon * (1.0 - hsOut), roof_ = step(0.2, hsRoof[int(vHsMat + 0.5)]) * max(vHsN.y, 0.0);
  // The moon's own pale light along seams, caps and hips: what tells a dark roof from the dark.
  vec3 n_ = inverseTransformDirection(normal, viewMatrix); float rim_ = clamp(1.0 - dot(n_, normalize(vHsN)), 0.0, 0.2) * 5.0;
  reflectedLight.directDiffuse += k * hsMoon * step(0.5, hsSheet) * hsOpen * (1.0 - 0.7 * hsCutOpen) * (1.0 - 0.8 * smoothstep(0.985, 0.998, vHsN.y)) * vec3(1.06, 1.0, 0.94) * 0.0016 * 3.4 * rim_ * (0.3 + max(dot(n_, normalize(hsBounceSun)), 0.0));
  k *= 1.0 - 0.85 * roof_ * (1.0 - smoothstep(0.985, 0.998, vHsN.y)); // a pitched roof of zinc or slate keeps its cool grey
  if (k > 0.0) { vec3 grey = mix(vec3(1.1, 1.0, 0.88), vec3(1.07, 1.0, 0.92), roof_);
    reflectedLight.directDiffuse = hsPlain(reflectedLight.directDiffuse, grey, k); reflectedLight.indirectDiffuse = hsPlain(reflectedLight.indirectDiffuse, grey, k); reflectedLight.directSpecular = hsPlain(reflectedLight.directSpecular, grey, k); reflectedLight.indirectSpecular = hsPlain(reflectedLight.indirectSpecular, grey, k); } }
// Over the lamps the town's sky still gives roofs and upper walls a faint cool light, as it does the houses round it (street/light.ts TOWN).
reflectedLight.indirectDiffuse += hsMoon * (1.0 - hsOut) * (1.0 - hsCutOpen) * smoothstep(5.0, 13.0, vHsP.y - hsGround) * hsOpen * RECIPROCAL_PI * hsColour / (1.0 + 9.0 * dot(hsColour, vec3(0.2126, 0.7152, 0.0722))) * (1.0 - metalnessFactor) * (1.0 + 0.8 * max(vHsN.y, 0.0)) * vec3(0.068, 0.074, 0.084);
// Zinc is dark: without a light of its own it would be a black line round every floor. That sky lies on the ledges low down too, and on all of them where the open home holds the house back;
// there the walls keep a breath of the windows round them, warm and most of it low. Roofs have their own light.
{ float high_ = vHsP.y - hsGround, up_ = max(vHsN.y, 0.0), low_ = mix(1.0 - smoothstep(5.0, 13.0, high_), 1.0, hsCutOpen);
  reflectedLight.indirectDiffuse += hsMoon * (1.0 - hsOut) * (1.0 - step(0.1, hsRoof[int(vHsMat + 0.5)])) * smoothstep(2.0, 3.5, high_) * hsOpen * RECIPROCAL_PI * hsColour / (1.0 + 9.0 * dot(hsColour, vec3(0.2126, 0.7152, 0.0722))) * (1.0 - metalnessFactor)
    * (1.4 * up_ * low_ * vec3(0.075, 0.073, 0.07) + hsCutOpen * (1.0 - abs(vHsN.y)) * mix(1.2, 0.45, smoothstep(4.0, 15.0, high_)) * vec3(0.084, 0.07, 0.056)); }
#ifdef LT_LIT
// At night the cut is as quiet a warm grey as the inner walls' tops beside it (materials/palette.ts capNight): black, it was a gap round the rooms.
if (HS_COPING || HS_SAWN) { reflectedLight.directDiffuse *= 1.0 - hsLit; reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, dot(hsColour, vec3(0.3, 0.59, 0.11)) * capTint * 0.26 * capNight * mix(vec3(1.0), ltOut.g / max(ltOut.rgb, vec3(0.05)), step(0.5, ltOut.w)) * (0.6 + 0.4 * vHsN.y), hsLit); }
#endif
if (hsLow > 0.5) {
  float k = 0.15 * hsMoon; vec3 w = vec3(0.2126, 0.7152, 0.0722), warm = vec3(1.07, 1.0, 0.9);
  reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, dot(reflectedLight.directDiffuse, w) * warm, k); reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, dot(reflectedLight.indirectDiffuse, w) * warm, k);
  reflectedLight.directSpecular = mix(reflectedLight.directSpecular, dot(reflectedLight.directSpecular, w) * warm, k); reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, dot(reflectedLight.indirectSpecular, w) * warm, k);
}`)
      .replace('#include <opaque_fragment>', FADED);
  };
  m.customProgramCacheKey = () => counts('house-walls HS_MAT_COUNT HS_LAYERS', u);
  if (drawsPlain()) return plainly(m, u, PLAIN_WALLS);
  m.userData.quick = () => plainly(m, u, PLAIN_WALLS, quickLight);
  return oneShader(m);
}

/** What fills the openings. */
export function paneMaterial(u: HouseUniforms): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0 });
  m.name = 'house-panes';
  m.shadowSide = THREE.DoubleSide;
  m.userData = { lit: true };
  m.defines = { ...m.defines, ...OUTSIDE };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}\nattribute vec4 hsWin; attribute vec4 hsInfo; varying vec4 vHwAt; flat varying vec4 vHwInfo;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvHwAt = hsWin; vHwInfo = hsInfo;\n${VERTEX_BODY.replace('HS_TOP', 'hsTopOf(floor(hsInfo.w * 0.25 + 0.1))')}\nvHwAt.y -= position.y - vHsP.y;\n${leftOut(BEFORE.panes)}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${counts(COMMON + SUNLIT + OPENINGS_GLSL, u)}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nhw = hwLook();\ndiffuseColor.rgb = hw.colour;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = hw.rough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += hw.glow;')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= 1.0 - hw.glass; material.specularF90 *= 1.0 - hw.glass;')
      .replace('#include <lights_fragment_begin>', outside())
      .replace('#include <lights_fragment_maps>', ownLamps())
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{ float sun_ = hsSunlit(vHsP, vHsN); reflectedLight.directDiffuse *= sun_; reflectedLight.directSpecular *= sun_; }
reflectedLight.indirectDiffuse = hsMild(reflectedLight.indirectDiffuse, material.diffuseColor);
reflectedLight.indirectDiffuse *= 0.8 * hw.open * hsHeld(material.diffuseColor); reflectedLight.directDiffuse *= hsHeld(material.diffuseColor); reflectedLight.indirectSpecular *= 0.7;
reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * (hsStreet(vHsP, vHsN) + hsYard(vHsP, vHsN) + hsFromYard(vHsP, vHsN)) * 0.8 * hw.open;
{ float k = hsMoon * (1.0 - hsOut), less = 1.0 - 0.45 * k; // as the walls: no white woodwork in the dark
  reflectedLight.indirectSpecular *= 1.0 - 0.75 * k; reflectedLight.directSpecular *= 1.0 - 0.75 * k;
  reflectedLight.directDiffuse = hsTown(reflectedLight.directDiffuse, material.diffuseColor, k) * less; reflectedLight.indirectDiffuse = hsTown(reflectedLight.indirectDiffuse, material.diffuseColor, k) * less; }`)
      .replace('#include <opaque_fragment>', FADED);
  };
  m.customProgramCacheKey = () => counts('house-panes HS_WIN_COUNT', u);
  if (drawsPlain()) return plainly(m, u, PLAIN_PANES);
  m.userData.quick = () => plainly(m, u, QUICK_PANES, quickLight);
  return oneShader(m);
}

/**
 * The light the home's own windows let out at night (docs/BUILDING.md "At night"): on the reveal and the sill most of it, a little on the wall
 * right under the sill, and a small bloom round the pane, in the colour of the room's lamps. No line where it begins or ends.
 * `glowAt`: metres from the window's middle and half its size; `glowIn`: a point in its room, and the way it looks out. One draw call.
 */
export function windowGlowMaterial(u: HouseUniforms, on: { value: number }): THREE.ShaderMaterial {
  return registerMaterial(new THREE.ShaderMaterial({
    name: 'house-window-glow', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { hsLit: u.hsLit, hsGain: u.hsGain, hsRoomLamps: u.hsRoomLamps, glowOn: on, ltMapBox: lt.ltMapBox, ltPlanMap: maps.ltPlanMap },
    vertexShader: `attribute vec4 glowAt; attribute vec4 glowIn; uniform float hsLit; uniform float hsGain; uniform float glowOn; uniform vec3 hsRoomLamps[${MAX_ROOMS}]; uniform vec4 ltMapBox; uniform sampler2D ltPlanMap; varying vec4 vAt; varying vec3 vGlow; varying vec2 vPar;
${MUCH}
void main() {
  vec2 at = (glowIn.xy - ltMapBox.xy) * ltMapBox.zw; float room = all(greaterThan(at, vec2(0.0))) && all(lessThan(at, vec2(1.0))) ? floor(texelFetch(ltPlanMap, ivec2(at * ${CELLS}.0), 0).r * 255.0 + 0.5) : 255.0;
  vec3 c = room < 250.0 ? hsRoomLamps[int(room)] : vec3(0.0); float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Where the look through this corner meets the wall, ${(GLOW_OUT - DEEP).toFixed(2)} m behind the piece: the light lies on the wall from any side, and does not float before it.
  vec3 look = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition; vPar = vec2(dot(look.xz, vec2(glowIn.w, -glowIn.z)), look.y) / max(-dot(look.xz, glowIn.zw), 0.15 * length(look));
  vAt = vec4(glowAt.xy + vPar * ${(GLOW_OUT - DEEP).toFixed(2)}, glowAt.zw); vGlow = mix(vec3(1.0, 0.72, 0.42), c / max(l, 1e-5) * 0.7, 0.25) * hsGain * hsLit * glowOn * smoothstep(0.0005, 0.02, l / max(hsGain, 1e-3)) * hsMuch(l / max(hsGain, 1e-3));
  gl_Position = vGlow.r + vGlow.g + vGlow.b > 1e-4 ? projectionMatrix * modelViewMatrix * vec4(position, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`,
    fragmentShader: `varying vec4 vAt; varying vec3 vGlow; varying vec2 vPar;
void main() {
  vec2 p = vAt.xy, h = vAt.zw, off = max(abs(p) - h, 0.0); float down = step(p.y, 0.0);
  // The wall gets next to nothing: light leaves a window outward. The sill's own edge is lit, a little comes back up under it, and round the opening lies the
  // small bloom any eye or camera gives a bright pane: as wide as a few points on the screen, so far off the home is still found.
  float px = max(fwidth(p.x), fwidth(p.y)), wide = clamp(2.6 * px, 0.05, 0.3), under = down * (1.0 - smoothstep(-0.1, 0.12, abs(p.x) - h.x));
  float light = 0.028 * exp(-dot(off, off) / (wide * wide)) + under * (0.03 * exp(-off.y / 0.07) + 0.012 * exp(-off.y / 0.3) * (1.0 - smoothstep(0.6, 1.0, off.y / ${GLOW_REACH.down.toFixed(2)})));
  if (off.x + off.y <= 0.0) {
    // In the opening: the look goes on to the glass, ${DEEP} m in. Past its rim it meets the reveal or the sill first, brightest close to the glass; the glass itself only blooms.
    vec2 q = p + vPar * ${DEEP.toFixed(2)}, to = (h * sign(vPar) - p) / (vPar + 1e-4 * sign(vPar) + 1e-6);
    float t = clamp(min(to.x, to.y) / ${DEEP.toFixed(2)}, 0.0, 1.0), sill = step(to.y, to.x) * step(vPar.y, 0.0);
    light = any(greaterThan(abs(q), h)) ? mix(0.03, 0.075, t) * mix(0.8, 1.35, sill) : 0.012;
  }
  gl_FragColor = vec4(vGlow * light, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  }));
}
/** How far past a lit window its spill reaches, metres. */
const SPILL_REACH = { side: 0.45, up: 0.4, down: 1.0 } as const;
/** How far before the pane the spill is drawn, clear of the wall's face, and about how far in the pane is (house/build.ts `reveal`). */
const SPILL_OUT = 0.3, SPILL_DEEP = 0.2;

/**
 * What else of a house's own light shows from outside at night (docs/BUILDING.md "At night"): a soft warm spill on the wall round
 * each of the neighbours' lit windows, and the glass of the lamp over each door with its small bloom. One draw call.
 * `glowAt`: metres from the middle and half the size; `glowIn`: the way it faces (x, z), when its window is lit, and 0 a window, 1 a lamp's glass, 2 its bloom.
 */
export function nightLightMaterial(u: HouseUniforms, on: { value: number }, lift: { value: number }): THREE.ShaderMaterial {
  return registerMaterial(new THREE.ShaderMaterial({
    name: 'house-night-lights', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { hsLit: u.hsLit, hsGain: u.hsGain, hsFade: u.hsFade, glowOn: on, glowLift: lift },
    vertexShader: `attribute vec4 glowAt; attribute vec4 glowIn; attribute float glowUp; uniform float hsLit; uniform float hsGain; uniform float hsFade; uniform float glowOn; uniform float glowLift; varying vec4 vAt; varying vec3 vGlow; varying float vKind;
void main() {
  vKind = glowIn.w; vAt = glowAt;
  // As the panes decide it (hwLook): a window is lit when enough of the lamps are on for its turn. What belongs to a
  // window of the part that lifts off (glowUp) goes up and away with it, the whole quad.
  float lit = (vKind > 0.5 ? step(0.02, hsLit) : step(glowIn.z, hsLit * 0.42)) * mix(hsFade, glowOn, glowUp);
  vec3 spot = position + vec3(0.0, glowUp * glowLift, 0.0);
  vec3 warm = mix(vec3(1.0, 0.55, 0.24), vec3(1.0, 0.76, 0.52), fract(glowIn.z * 37.0));
  vGlow = (vKind > 0.5 ? vec3(1.0, 0.7, 0.4) : warm) * hsGain * hsLit * lit;
  // A window's spill is drawn clear of the wall and read where the look through it meets the wall, so it does not float before it.
  if (vKind < 0.5) { vec3 look = (modelMatrix * vec4(spot, 1.0)).xyz - cameraPosition; vAt.xy += vec2(dot(look.xz, vec2(glowIn.y, -glowIn.x)), look.y) / max(-dot(look.xz, glowIn.xy), 0.25 * length(look)) * ${(SPILL_OUT - SPILL_DEEP).toFixed(2)}; }
  gl_Position = lit > 0.0 ? projectionMatrix * modelViewMatrix * vec4(spot, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`,
    fragmentShader: `varying vec4 vAt; varying vec3 vGlow; varying float vKind;
void main() {
  vec2 p = vAt.xy, h = vAt.zw;
  float light;
  if (vKind > 1.5) { float r = length(p / h); light = 0.2 * pow(max(1.0 - r, 0.0), 2.5); }
  // A lamp's glass: a dark frame and a bar down its middle round a warm pane that is brightest where the bulb is.
  else if (vKind > 0.5) {
    float pane = (1.0 - smoothstep(0.74, 0.86, abs(p.x))) * (1.0 - smoothstep(0.62, 0.8, abs(p.y))) * smoothstep(0.03, 0.08, abs(p.x));
    light = 0.03 + pane * (0.16 + 0.75 * exp(-dot(p * vec2(1.5, 2.0), p * vec2(1.5, 2.0))));
  }
  else {
    vec2 off = max(abs(p) - h, 0.0);
    if (off.x + off.y <= 0.0) discard;
    float under = step(p.y, 0.0) * (1.0 - smoothstep(-0.2, 0.2, abs(p.x) - h.x));
    float edge = (1.0 - smoothstep(0.2, ${SPILL_REACH.side.toFixed(2)}, off.x)) * (1.0 - smoothstep(0.6, ${SPILL_REACH.down.toFixed(2)}, off.y));
    light = (0.028 * exp(-dot(off, off) / 0.045) + 0.028 * under * exp(-off.y / 0.4)) * edge;
  }
  gl_FragColor = vec4(vGlow * light, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  }));
}
/** The quads and lamp glasses of `nightLightMaterial`. `windows`: each neighbour's window that may light up, with its turn (0..1); `up`: it lifts off with the house. */
export function nightLights(windows: readonly { at: THREE.Vector3; n: readonly [number, number]; wide: number; tall: number; rank: number; up: boolean }[], doors: readonly { glass: readonly [number, number, number]; n: readonly [number, number, number] }[]): THREE.BufferGeometry {
  const pos: number[] = [], at: number[] = [], extra: number[] = [], ups: number[] = [], index: number[] = [];
  const quad = (corners: readonly (readonly [number, number, number])[], local: readonly (readonly [number, number])[], half: readonly [number, number], n: readonly [number, number], rank: number, kind: number, up = false) => {
    const k = pos.length / 3;
    corners.forEach((c, j) => { pos.push(...c); at.push(local[j]![0], local[j]![1], ...half); extra.push(n[0], n[1], rank, kind); ups.push(up ? 1 : 0); });
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  for (const w of windows) {
    const [nx, nz] = w.n, hw = w.wide / 2, hh = w.tall / 2;
    const local = CORNERS.map(([x, y]): [number, number] => [x * (hw + SPILL_REACH.side), y * (hh + (y > 0 ? SPILL_REACH.up : SPILL_REACH.down))]);
    quad(local.map(([u, v]) => [w.at.x + nz * u + nx * SPILL_OUT, w.at.y + v, w.at.z - nx * u + nz * SPILL_OUT]), local, [hw, hh], w.n, w.rank, 0, w.up);
  }
  for (const d of doors) {
    const n: [number, number] = [d.n[0], d.n[2]], [x, y, z] = d.glass;
    const at_ = (u: number, v: number, out: number): [number, number, number] => [x + n[1] * u + n[0] * out, y + v, z - n[0] * u + n[1] * out];
    // The glass: its face, and seen from below or above.
    quad(CORNERS.map(([a, b]) => at_(a * 0.13, b * 0.07, 0.09)), CORNERS, [1, 1], n, 0, 1);
    quad(CORNERS.map(([a, b]) => at_(a * 0.13, -0.07, b > 0 ? 0 : 0.09)), CORNERS, [1, 1], n, 0, 1);
    quad(CORNERS.map(([a, b]) => at_(a * 0.7, b * 0.55, 0.16)), CORNERS.map(([a, b]): [number, number] => [a * 0.7, b * 0.55]), [0.7, 0.55], n, 0, 2);
  }
  const g = new THREE.BufferGeometry().setIndex(index);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('glowAt', new THREE.Float32BufferAttribute(at, 4)); g.setAttribute('glowIn', new THREE.Float32BufferAttribute(extra, 4));
  g.setAttribute('glowUp', new THREE.Float32BufferAttribute(ups, 1));
  return g;
}

/** How far that light reaches past the window, metres. */
export const GLOW_REACH = { side: 0.6, up: 0.6, down: 1.1 } as const;
/** How far in the glass stands. */
const DEEP = 0.26;
/** How far before the pane it is drawn, metres. */
const GLOW_OUT = 0.4;
/** Its shape: a flat piece before each window, clear of the reveal and the sill (the pane is about 26 cm in). */
export function windowGlow(windows: readonly { at: THREE.Vector3; n: readonly [number, number]; wide: number; tall: number }[]): THREE.BufferGeometry {
  const pos: number[] = [], at: number[] = [], room: number[] = [], index: number[] = [];
  windows.forEach((w, i) => {
    const [nx, nz] = w.n, hw = w.wide / 2, hh = w.tall / 2;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const u = x * (hw + GLOW_REACH.side), v = y * (hh + (y > 0 ? GLOW_REACH.up : GLOW_REACH.down));
      pos.push(w.at.x + nz * u + nx * GLOW_OUT, w.at.y + v, w.at.z - nx * u + nz * GLOW_OUT);
      at.push(u, v, hw, hh); room.push(w.at.x - nx * 0.9, w.at.z - nz * 0.9, nx, nz);
    }
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  const g = new THREE.BufferGeometry().setIndex(index);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('glowAt', new THREE.Float32BufferAttribute(at, 4)); g.setAttribute('glowIn', new THREE.Float32BufferAttribute(room, 4));
  return g;
}

/**
 * The house in the sun's shadow map, with a cut of its own. Both sides of every wall are drawn into it (`shadowSide`):
 * with only the sides away from the sun, as three does it, light creeps along every sill and stone on the shady side,
 * where the wall it should be hidden by is only a few centimetres off. What faces the sun is put down a little deeper,
 * the more the light skims it, so it never shades itself. One for the walls and one for what fills the openings.
 */
export function shadowMaterial(u: HouseUniforms, of: 'walls' | 'panes'): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (s) => {
    s.uniforms.hsCut = u.hsShadowCut; s.uniforms.hsTop = u.hsTop; s.uniforms.hsOut = u.hsOut; s.uniforms.hsFade = u.hsShadowFade;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float hsCut; uniform float hsTop; uniform float hsOut; attribute vec4 ${of === 'walls' ? 'hsMat' : 'hsInfo'};${of === 'walls' ? ' varying float vHsOver;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${of === 'walls' ? 'vHsOver = transformed.y > hsCut && mod(hsMat.z, 2.0) < 0.5 ? 1.0 : 0.0;\n' : ''}if (transformed.y > hsCut) transformed.y = hsCut - 0.002 - max(hsTop - transformed.y, 0.0) * 0.008;\n${leftOut(BEFORE[of])}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
float hsToward = normalize((modelViewMatrix * vec4(normal, 0.0)).xyz).z;
if (hsToward > 0.0) { mvPosition.z -= 0.02 + 0.07 * min(sqrt(1.0 - hsToward * hsToward) / max(hsToward, 0.05), 5.0); gl_Position = projectionMatrix * mvPosition; }`);
    // Its shadow thins out with it.
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float hsFade;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= hsFade) discard;');
    if (of === 'walls') {
      s.uniforms.hsLid = u.hsLid;
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float hsLid; varying float vHsOver;')
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vHsOver > 0.999 && hsLid > 0.5) discard;');
    }
  };
  m.customProgramCacheKey = () => `house-shadow-${of}`;
  return m;
}

/** A yard's ground (engine/building.ts): slabs with joints, gravel, grass, each with a grain that melts away before it could flicker. */
const YARD = /* glsl */ `
{
  vec2 at = vHsP.xz; float px = max(fwidth(at.x), fwidth(at.y)), near = 1.0 - smoothstep(0.004, 0.03, px), mid = 1.0 - smoothstep(0.03, 0.2, px);
  float fine = hsNoise(at * 47.0) - 0.5, rough = hsNoise(at * 11.0 + 7.0) - 0.5, slow = hsNoise(at * 0.7 + 3.0) - 0.5;
  if (vHsKind < 0.5) {
    vec2 c = at / vec2(0.7, 0.5); c.x += 0.5 * mod(floor(c.y), 2.0); vec2 f = abs(fract(c) - 0.5) * vec2(0.7, 0.5); float joint = min(0.35 - f.x, 0.25 - f.y);
    diffuseColor.rgb *= (0.9 + 0.2 * hsHash2(floor(c)) * mid + 0.1) * (1.0 + 0.14 * rough * mid + 0.12 * slow) * (1.0 - 0.45 * (1.0 - smoothstep(0.004, 0.012 + px, joint)) * mid);
  } else if (vHsKind < 1.5) diffuseColor.rgb *= 1.0 + 0.55 * fine * near + 0.2 * rough * mid + 0.16 * slow;
  else diffuseColor.rgb *= mix(vec3(1.0), vec3(1.18, 1.08, 0.8), clamp(0.5 + 1.4 * slow, 0.0, 1.0)) * (1.0 + 0.7 * fine * near + 0.4 * rough * mid);
}`;

/** The open house (section.ts): a flat roof of felt in welded lengths behind a stone edge. Its lines melt away before they could flicker, and it goes quiet away from the home. */
const SECTION = /* glsl */ `
float hsAway = smoothstep(0.0, 24.0, length(vHsP.xz - hsHomeAt.xy) - hsHomeAt.z);
{
  vec2 at = vHsAlong; float px = max(fwidth(at.x), fwidth(at.y)), mid = (1.0 - smoothstep(0.03, 0.16, px)) * (1.0 - 0.6 * hsAway);
  if (vHsKind > 0.5 && vHsKind < 1.5) {
    float lane = floor(at.y), own = hsHash(lane + 3.0), end_ = at.x / 9.0 + own * 5.0, near = (0.5 - abs(fract(at.y) - 0.5)), across = (0.5 - abs(fract(end_) - 0.5)) * 9.0;
    float weld = 1.0 - smoothstep(0.01, 0.02 + px, min(near, across)), pool = hsNoise(vHsP.xz * 0.36 + 21.0);
    vec3 c = hsFarTone * (0.92 + 0.1 * own + 0.07 * hsHash2(vec2(lane, floor(end_)))) * (1.0 - 0.26 * weld * mid);
    c *= 1.0 - (0.1 * (1.0 - smoothstep(0.0, 0.04, abs(pool - 0.58))) + 0.08 * smoothstep(0.58, 0.72, pool)) * (1.0 - 0.5 * hsAway);
    diffuseColor.rgb = c * (0.9 + 0.2 * hsNoise(vec2(at.x * 0.35, at.y * 2.1)) * (1.0 - 0.5 * hsAway)) * (0.95 + 0.1 * hsNoise(vHsP.xz * 9.0) * mid);
  } else if (vHsKind > 2.5) diffuseColor.rgb = hsFarTone * 0.7;
  else diffuseColor.rgb *= 0.95 + 0.1 * hsNoise(vHsP.xz * 0.7);
  // In full sun it stays quieter than the home: the home is what you look at.
  diffuseColor.rgb *= mix(0.5, 1.0, hsLit) * (1.0 - 0.14 * hsAway);
  // Under the moon felt is grey, not navy: some of the night's blue is taken out again.
  diffuseColor.rgb *= mix(vec3(1.0), vec3(1.04, 0.9, 0.78), hsLit);
}`;
/** At night it stays a dim model you can read, strongest round the home, never a black hole. `hsGain` is in step with the eye. */
const SOFT = '\nreflectedLight.directDiffuse += (diffuseColor.rgb + 0.012) * vec3(1.0, 0.95, 0.88) * mix(0.055, 0.026, hsAway) * hsLit * hsGain;';

/**
 * What lies on the ground round the house, the photo from above, plain worn paving or a yard (`kind`), lit by the same sun, sky
 * and street lamps. It writes no depth, so its layers lie on each other in the order they are drawn.
 */
export function groundMaterial(u: HouseUniforms, o: THREE.MeshStandardMaterialParameters, kind: 'photo' | 'ground' | 'yard' | 'section' = 'photo'): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, transparent: true, depthWrite: false, ...o });
  m.name = `house-${kind}`;
  const yard = kind === 'yard' || kind === 'section';
  m.userData = { lit: true };
  m.defines = { ...m.defines, ...OUTSIDE };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vHsP; varying vec3 vHsN;${yard ? ' attribute float hsKind; flat varying float vHsKind;' : ''}${kind === 'section' ? ' uniform vec4 hsHomeWay; varying vec2 vHsAlong;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvHsP = (modelMatrix * vec4(position, 1.0)).xyz; vHsN = ${kind === 'section' ? 'normal' : 'vec3(0.0, 1.0, 0.0)'};${yard ? ' vHsKind = hsKind;' : ''}${kind === 'section' ? ' vHsAlong = vec2(dot(position.xz, hsHomeWay.xy), dot(position.xz, hsHomeWay.zw));' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${counts(COMMON, u)}${yard ? '\nflat varying float vHsKind;' : ''}${kind === 'section' ? ' uniform vec3 hsHomeAt; uniform vec3 hsFarTone; varying vec2 vHsAlong;' : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${kind === 'section' ? SECTION : yard ? YARD : kind === 'ground' ? 'diffuseColor.rgb *= 0.78 + 0.26 * hsNoise(vHsP.xz * 0.11) + 0.18 * hsNoise(vHsP.xz * 0.63 + 5.0);' : ''}`)
      .replace('#include <lights_fragment_begin>', outside())
      .replace('#include <lights_fragment_maps>', ownLamps())
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse = hsMild(reflectedLight.indirectDiffuse, material.diffuseColor);\nreflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * hsStreet(vHsP, vHsN);' + (kind === 'section' ? SOFT : ''));
  };
  m.customProgramCacheKey = () => m.name;
  return drawsPlain() ? plainGround(o) : oneShader(m);
}
