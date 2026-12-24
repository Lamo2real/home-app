/**
 * Everything on the street that comes in numbers: trees, parked cars, lamps, bikes, benches, bins
 * (docs/STREET.md "Trees, cars and small things"). Each kind has a few models from fine to plain; before a frame is
 * drawn the crowd picks one for every thing by how far it is (levels.ts) and leaves out what the camera cannot see.
 * Nothing runs between frames.
 */
import * as THREE from 'three';
import { groundAt, ownHouses, seasonOf, type CarKind, type Season, type StreetSpec, type ThingKind } from '../../lib/street-spec';
import { STREET_FILES, geometryOf, pack, plain, tile } from './assets';
import { KERB_M } from './ground';
import { drawsPlain } from '../light/no-card';
import { registerMaterial } from '../light/materials';
import { outside, type Quality, type StreetLight } from './light';
import { hasKerb, readMap, toLine, type Area } from './maps';
import { HIDDEN, pickLevels, type Kind } from './levels';
import { bin, bollard, bush, cabinet, dome, farCar, hedge, lampStandIn, parkLamp, pine, post, shelter, sign, signal, table, treeStandIn } from './shapes';
import { Solid, chance } from './solid';
import { CROWN, leafSheet, leafyTree } from './trees';

type Look = { file?: string; mesh?: string; stand: () => THREE.BufferGeometry; upTo: number; most?: number; card?: boolean };
type Sort = { name: string; looks: Look[]; wood?: boolean };
type Item = { sort: number; m: THREE.Matrix4; at: THREE.Vector3; r: number; color: THREE.Color; body: [number, number, number, number] };

/** Metres of the models as they are made: the lime 14.9 m high with a crown 4.2 m wide each way, the cherry 5.4 and 2.8. */
const GROWN = { lime: [14.9, 4.2], cherry: [5.4, 2.8] } as const;
/** Other bodies out of the one car model: length, how much taller over the belt line, how much higher it stands. */
const BODY: Record<CarKind, [number, number, number]> = { estate: [1, 0, 0], hatch: [0.9, 0.06, 0], suv: [1.02, 0.16, 0.09], van: [1.04, 0.36, 0.06] };

const FARTHER: Record<Quality, number> = { high: 1, low: 0.62 };
const tree = (name: 'lime' | 'cherry', q: Quality): Sort => ({ name, wood: true, looks: [
  { file: 'trees', mesh: name, stand: treeStandIn, upTo: name === 'lime' ? 17 : 11, most: q === 'high' ? 3 : 1 },
  { file: 'trees', mesh: `${name}-far`, stand: treeStandIn, upTo: q === 'high' ? 95 : 34, most: q === 'high' ? 26 : 7 },
  { card: true, stand: () => cards(name), upTo: 900 },
] });
const sorts = (q: Quality): Sort[] => {
  const f = FARTHER[q];
  return [
    tree('lime', q), tree('cherry', q),
    { name: 'bush', wood: true, looks: [{ stand: () => bush(150), upTo: 22 * f, most: 14 }, { stand: () => bush(56), upTo: 60 * f, most: 60 }, { stand: () => bush(18), upTo: 260 * f }] },
    { name: 'pine', looks: [{ stand: () => pine(12), upTo: 70 * f }, { stand: () => pine(6), upTo: 500 * f }] },
    { name: 'car', looks: [{ file: 'car', mesh: 'near', stand: farCar, upTo: 12, most: q === 'high' ? 3 : 1 }, { file: 'car', mesh: 'mid', stand: farCar, upTo: q === 'high' ? 44 : 24, most: q === 'high' ? 18 : 6 }, { file: 'car', mesh: 'far', stand: farCar, upTo: q === 'high' ? 110 : 60, most: q === 'high' ? 90 : 26 }, { stand: farCar, upTo: 480 * f }] },
    { name: 'wire', looks: [{ file: 'things', mesh: 'lamp', stand: lampStandIn, upTo: 24 * f }, { file: 'things', mesh: 'lamp-far', stand: lampStandIn, upTo: 110 * f }, { stand: lampStandIn, upTo: 420 * f }] },
    { name: 'post', looks: [{ stand: () => post(1), upTo: 420 * f }] },
    { name: 'park', looks: [{ stand: () => parkLamp(3.6), upTo: 260 * f }] },
    { name: 'bike', looks: [{ file: 'things', mesh: 'bike', stand: none, upTo: 12 * f, most: q === 'high' ? 8 : 2 }, { file: 'things', mesh: 'bike-far', stand: none, upTo: 60 * f }] },
    { name: 'stand', looks: [{ file: 'things', mesh: 'stand', stand: none, upTo: 40 * f }] },
    { name: 'bench', looks: [{ file: 'things', mesh: 'bench', stand: none, upTo: 20 * f }, { file: 'things', mesh: 'bench-far', stand: none, upTo: 90 * f }] },
    { name: 'bin', looks: [{ stand: bin, upTo: 90 * f }] }, { name: 'box', looks: [{ stand: cabinet, upTo: 110 * f }] }, { name: 'bollard', looks: [{ stand: bollard, upTo: 70 * f }] },
    { name: 'sign', looks: [{ stand: sign, upTo: 120 * f }] }, { name: 'signal', looks: [{ stand: signal, upTo: 160 * f }] }, 
    { name: 'hedge', wood: true, looks: [{ stand: () => hedge(210), upTo: 18 * f, most: q === 'high' ? 14 : 5 }, { stand: () => hedge(120), upTo: 52 * f, most: q === 'high' ? 60 : 20 }, { stand: () => hedge(0), upTo: 220 * f }] },
    { name: 'table', looks: [{ stand: table, upTo: 90 * f }] }, { name: 'shelter', looks: [{ stand: shelter, upTo: 260 * f }] }, { name: 'dome', looks: [{ stand: dome, upTo: 160 * f }] },
  ];
};
function none(): THREE.BufferGeometry { const g = new Solid({ tone: 4, look: 4 }).geometry(); g.setIndex([]); return g; }

/**
 * A tree as three flat pictures: two that stand crosswise and one from above. Places in the picture sheet
 * (trees-bare-cards.webp and trees-leaf-cards.webp), in parts of its width and its upper half.
 */
export const SHEET = {
  lime: { side: [[0, 0, 296, 512], [296, 0, 296, 512]], top: [848, 0, 176, 176], size: [8.7, 15.05] },
  cherry: { side: [[592, 0, 256, 256], [592, 256, 256, 256]], top: [848, 176, 176, 176], size: [6, 6] },
} as const;
function cards(name: 'lime' | 'cherry'): THREE.BufferGeometry {
  const s = new Solid({ uv: 2, card: 2 }), S = SHEET[name], [w, h] = S.size, W = 1024, H = 512;
  const uv = (r: readonly number[], a: number, b: number): number[] => [(r[0]! + r[2]! * a) / W, 1 - (r[1]! + r[3]! * (1 - b)) / H];
  S.side.forEach((r, k) => { const v = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([a, b]) => { const x = (a - 0.5) * w, y = b * h - 0.06; return k ? s.corner(0, y, -x, 1, 0, 0, uv(r, a, b), [k, b]) : s.corner(x, y, 0, 0, 0, 1, uv(r, a, b), [k, b]); }); s.tri(v[0]!, v[1]!, v[2]!); s.tri(v[0]!, v[2]!, v[3]!); });
  const v = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([a, b]) => s.corner((a - 0.5) * w, h * 0.62, -(b - 0.5) * w, 0, 1, 0, uv(S.top, a, b), [2, 0.7])); s.tri(v[0]!, v[1]!, v[2]!); s.tri(v[0]!, v[2]!, v[3]!);
  return s.geometry();
}

/** What the season does to the colour of a leaf: lime, cherry, bush (times the leaf picture's own green). */
const LEAVES: Record<Season, readonly [Rgb, Rgb, Rgb]> = {
  winter: [[1, 1, 1], [1, 1, 1], [1.5, 0.8, 1.4]], spring: [[1.25, 1.25, 1.0], [1.35, 1.15, 1.1], [1.2, 1.2, 1.0]],
  summer: [[1, 1, 1], [1, 1, 1], [1, 1, 1]], autumn: [[3.0, 1.45, 0.7], [3.3, 0.8, 0.8], [1.8, 0.95, 0.8]],
};
type Rgb = readonly [number, number, number];

export type Crowd = THREE.LOD & { stats: () => number; still: number; load: (anisotropy: number) => Promise<void>; setSeason: (s: Season) => void; dispose: () => void; changed: () => void };

export function buildCrowd(spec: StreetSpec, light: StreetLight, quality: Quality, room: number, roads: { map: Float32Array; area: Area }, wake: () => void): Crowd {
  const list = sorts(quality), of = (n: string) => list.findIndex((s) => s.name === n), items: Item[] = [], shadows: { at: THREE.Vector3; w: number; h: number; name: 'lime' | 'cherry'; slope: [number, number] }[] = [];
  const dark = new Solid({ blob: 3 }), wires: number[] = [], onRoad = (e: number, n: number) => (Math.abs(e) < roads.area.size / 2 && Math.abs(n) < roads.area.size / 2 ? readMap(roads.map, roads.area, e, n) < 0 : spec.streets.some((s) => hasKerb(s) && toLine(s.line, e, n).d < s.width / 2));
  const y = (e: number, n: number) => groundAt(spec.ground, e, n) + (onRoad(e, n) ? 0 : KERB_M);
  const blob = (e: number, n: number, l: number, w: number, turn: number, k: number, round = 0) => { const c = Math.cos(turn), q = Math.sin(turn), Y = y(e, n) + 0.02, v = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => { const x = a * w, z = b * l, ex = e + c * x + q * z, no = n - (-q * x + c * z); return dark.corner(ex, Math.max(Y, groundAt(spec.ground, ex, no) + 0.02 + (Y - 0.02 - groundAt(spec.ground, e, n))), -no, 0, 1, 0, [a, b, round ? -k : k]); }); dark.tri(v[0]!, v[2]!, v[1]!); dark.tri(v[0]!, v[3]!, v[2]!); };
  const add = (name: string, e: number, h: number, n: number, turn: number, scale: [number, number, number], r: number, color = '#ffffff', body: Item['body'] = [1, 0, 0, 0]) => {
    const at = new THREE.Vector3(e, h, -n), m = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(...scale));
    items.push({ sort: of(name), m, at, r, color: new THREE.Color(color), body });
  };
  /** From a compass way to a turn about the upright axis, for a model whose front looks south (+z). */
  const facing = (deg: number) => Math.PI - (deg * Math.PI) / 180;
  spec.trees.forEach((t, i) => {
    const [e, n] = t.at, h = y(e, n), turn = chance(i, 3) * Math.PI * 2;
    if (t.kind === 'bush') { add('bush', e, h, n, turn, [t.crown * 1.1, t.height, t.crown * 1.1], t.crown + t.height); blob(e, n, t.crown * 0.95, t.crown * 0.95, 0, 0.75, 1); return; }
    if (t.kind === 'pine') { add('pine', e, h, n, turn, [t.crown * 4.6, t.height, t.crown * 4.6], t.height); blob(e, n, t.crown, t.crown, 0, 0.6, 1); return; }
    const [gh, gc] = GROWN[t.kind], up = t.height / gh, wide = THREE.MathUtils.clamp(t.crown / gc, up * 0.7, up * 1.45);
    add(t.kind, e, h - 0.02, n, turn, [wide, up, wide], t.height * 0.75);
    blob(e, n, 0.75 * up + 0.3, 0.75 * up + 0.3, 0, 0.6, 1);
    if (Math.hypot(e, n) < (quality === 'high' ? 150 : 70)) shadows.push({ at: new THREE.Vector3(e, h, -n), w: SHEET[t.kind].size[0] * wide, h: SHEET[t.kind].size[1] * up, name: t.kind, slope: [(groundAt(spec.ground, e + 4, n) - groundAt(spec.ground, e - 4, n)) / 8, (groundAt(spec.ground, e, n - 4) - groundAt(spec.ground, e, n + 4)) / 8] });
  });
  spec.cars.forEach((c, i) => {
    const [e, n] = c.at, w = facing(c.angle), b = BODY[c.kind], fx = Math.sin((c.angle * Math.PI) / 180), fy = Math.cos((c.angle * Math.PI) / 180), rise = Math.atan2(groundAt(spec.ground, e + fx * 1.3, n + fy * 1.3) - groundAt(spec.ground, e - fx * 1.3, n - fy * 1.3), 2.6), h = y(e, n);
    const at = new THREE.Vector3(e, h, -n), turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(-rise, w, 0, 'YXZ')), k = 0.97 + 0.06 * chance(i, 8);
    items.push({ sort: of('car'), m: new THREE.Matrix4().compose(at, turn, new THREE.Vector3(1, 1, 1)), at, r: 2.6, color: new THREE.Color(c.color), body: [b[0] * k, b[1], b[2], 0] });
    blob(e, n, 2.55 * b[0], 1.28, w, 1);
  });
  const heads: number[] = [];
  spec.lamps.forEach((l) => {
    const [e, n] = l.at, foot = groundAt(spec.ground, e, n);
    heads.push(e, foot + l.height, -n);
    if (l.kind === 'wire') {
      add('wire', e, foot + l.height + 0.38, n, facing(l.angle) + Math.PI / 2, [1, 1, 1], 0.6);
      // The wire goes to the houses on both sides.
      const ux = Math.sin((l.angle * Math.PI) / 180), uy = Math.cos((l.angle * Math.PI) / 180), Y = foot + l.height + 0.4;
      for (const s of [1, -1]) { const d = wireTo(spec, e, n, ux * s, uy * s); let px = e, py = Y, pn = n; for (let q = 1; q <= 4; q++) { const t = q / 4, x = e + ux * s * d * t, o = n + uy * s * d * t, h = Y + 1.1 * t * t; wires.push(px, py, -pn, x, h, -o); px = x; py = h; pn = o; } }
    } else if (l.kind === 'park') add('park', e, y(e, n), n, 0, [1, l.height / 3.6, 1], l.height);
    else { const w = (l.angle * Math.PI) / 180, pe = e - Math.sin(w) * 0.9, pn = n - Math.cos(w) * 0.9; add('post', e, y(pe, pn), n, facing(l.angle) - Math.PI / 2, [1, 1, 1], l.height, '#ffffff', [0, 0, 0, l.height]); blob(pe, pn, 0.3, 0.3, 0, 0.6); }
  });
  const THING: Record<ThingKind, [string, number, number]> = { bin: ['bin', 0.4, 0.4], bench: ['bench', 0.5, 1.15], bike: ['bike', 0.85, 0.3], stand: ['stand', 0.12, 0.5], sign: ['sign', 0.14, 0.14], box: ['box', 0.32, 0.6], bollard: ['bollard', 0.12, 0.12], signal: ['signal', 0.18, 0.18], hedge: ['hedge', 0.5, 1.2], table: ['table', 0.95, 1.0], shelter: ['shelter', 1.75, 1.75], dome: ['dome', 0.75, 0.75] };
  spec.things.forEach((t, i) => { const [e, n] = t.at, [name, l, w] = THING[t.kind], turn = facing(t.angle); add(name, e, y(e, n), n, turn, [1, 1, 1], t.kind === 'shelter' ? 3 : 1.6, t.kind === 'bike' ? ['#1c2b27', '#5a1d1a', '#22303f', '#8e9396', '#2a2a2c'][Math.floor(chance(i, 4) * 5)] : '#ffffff'); blob(e, n, l, w, turn, 0.75); });

  // ---------- materials
  const lod = new THREE.LOD() as Crowd, drop: { dispose: () => void }[] = [];
  const bodyShape = /* glsl */ `
  if (body.w > 0.5) { if (transformed.y > 0.5) transformed.y += body.w - 1.0; }
  else if (abs(look.z - 8.0) < 0.5) { float ax = transformed.z > 0.0 ? 1.33 : -1.33; transformed.z += ax * (body.x - 1.0); }
  else { transformed.z *= body.x; transformed.y += body.z + max(0.0, transformed.y - 0.93) * body.y; }`;
  const things = outside(new THREE.MeshStandardMaterial(), light, {
    key: 'things', rise: '1.2', off: 0.5, vertexHead: 'attribute vec4 tone; attribute vec4 look; attribute vec4 body; varying vec3 vTone; varying vec3 vLook; varying vec3 vPaint;', shape: bodyShape,
    vertex: 'vTone = tone.rgb; vLook = look.xyz; vPaint = instanceColor;', fragmentHead: 'varying vec3 vTone; varying vec3 vLook; varying vec3 vPaint; float stMirror; vec3 stGlow;',
    color: /* glsl */ `
  { float kind = floor(vLook.z + 0.5); vec3 c = vTone; stMirror = 0.0; stGlow = vec3(0.0);
    if (kind == 1.0) { c *= vPaint; stMirror = 0.95; }
    else if (kind == 2.0) { stMirror = 1.6; }
    else if (kind == 3.0) { stMirror = 0.8; }
    else if (kind == 4.0) { stMirror = 0.9; }
    else if (kind == 5.0) { stGlow = vec3(1.0, 0.63, 0.32) * stNight * 3.4 * stGlowK; }
    else if (kind == 7.0) { c *= 0.7 + 0.6 * stNoise(vStP.xz * 6.0 + vStP.y * 5.0); c = mix(c, c * vec3(1.3, 0.95, 0.75), stSnow * 0.5); }
    c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * smoothstep(0.55, 0.85, vStN.y) * (kind == 5.0 ? 0.0 : 0.93));
    stMirror *= 1.0 - 0.85 * stSnow * smoothstep(0.55, 0.85, vStN.y);
    diffuseColor.rgb = c; }`,
    rough: 'roughnessFactor = clamp(vLook.x / 255.0, 0.45, 1.0); metalnessFactor = vLook.y / 255.0 * 0.5;', glow: 'totalEmissiveRadiance += stGlow;', mirror: 'stMirror',
  });
  // Every instanced draw brings its own colour; three only declares it for `vColor`, which is not wanted here.
  const seen = things.onBeforeCompile;
  things.onBeforeCompile = (s, r) => { seen(s, r); s.vertexShader = s.vertexShader.replace('attribute vec4 body;', 'attribute vec4 body;\n#ifndef USE_INSTANCING_COLOR\n#define instanceColor vec3(1.0)\n#endif\n'); };
  const bark = { value: plain('#867a6f') }, leaf = { value: noLeaves() as THREE.Texture }, bushTint = { value: new THREE.Color(1, 1, 1) }, leafTint = { value: new THREE.Color(1, 1, 1) }, cherryTint = { value: new THREE.Color(1, 1, 1) }, sheet = { value: plain('#000000') as THREE.Texture };
  const wood = (name: string) => outside(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), light, {
    key: 'wood', rise: 'transformed.y', off: 0.3, uniforms: { stBark: bark, stLeaf: leaf, stLeafTint: name === 'cherry' ? cherryTint : name === 'bush' || name === 'hedge' ? bushTint : leafTint, stCrown: { value: new THREE.Vector3(...(name === 'lime' || name === 'cherry' ? CROWN[name] : [0, 0, 0])) } },
    vertexHead: 'uniform vec3 stSunTo; uniform vec3 stCrown; varying float vSelf; attribute vec4 tone; attribute vec4 look; attribute vec4 body; attribute vec2 uv1x; varying vec3 vTone; varying float vKind; varying vec2 vLeafUv; varying float vTree;', vertex: /* glsl */ `vTone = tone.rgb; vKind = look.z; vLeafUv = uv1x; vTree = body.w; vSelf = 1.0;
  #ifdef USE_INSTANCING
  // How much of its own crown the sun has to come through before it gets here: the far side and the inside are darker, with no edge anywhere.
  if (stCrown.y > 0.0) {
    mat3 im = mat3(instanceMatrix); vec3 k = vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])), rr = vec3(stCrown.y, stCrown.z, stCrown.y), d = normalize((transpose(im) * stSunTo) / k) / rr, q = (position - vec3(0.0, stCrown.x, 0.0)) / rr;
    float a = dot(d, d), b = dot(q, d), c = min(0.0, dot(q, q) - 1.0);
    vSelf = 0.1 + 0.9 * exp(-((-b + sqrt(b * b - a * c)) / a) / (stCrown.y * 0.62));
  }
  #endif`,
    fragmentHead: 'varying vec3 vTone; varying float vKind; varying vec2 vLeafUv; varying float vTree; varying float vSelf; uniform sampler2D stBark; uniform sampler2D stLeaf; uniform vec3 stLeafTint; float stThin;',
    color: /* glsl */ `
  { vec3 c = vTone; stThin = 0.0; vec2 dx = dFdx(vLeafUv), dy = dFdy(vLeafUv);
    if (vKind > 6.5) { vec4 l = textureGrad(stLeaf, vLeafUv, dx, dy); if (l.a < 0.42) discard; c = vTone * l.rgb * stLeafTint * (0.85 + 0.3 * vTree); stThin = 1.0; }
    else if (vKind > 5.5) { vec3 b = textureGrad(stBark, vLeafUv, dx, dy).rgb * vTone; c = mix(vec3(dot(b, vec3(0.3, 0.6, 0.1))) * vec3(1.06, 1.0, 0.93), b, 0.22) * 1.9; }
    c *= 1.0 - 0.3 * stWet;
    c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * smoothstep(0.35, 0.8, vStN.y * (gl_FrontFacing ? 1.0 : -1.0)) * 0.75);
    diffuseColor.rgb = c; }`,
    // A leaf is lit the same from both sides: it keeps the crown's own way of facing.
    normal: '#ifdef DOUBLE_SIDED\n  if (stThin > 0.5) normal *= faceDirection;\n#endif',
    // A leaf lets some light through, so the shady side of a crown is never black.
    light: /* glsl */ `if (stThin > 0.5) {
    stOpen = min(1.35, stOpen * 1.6 + 0.12) * (0.62 + 0.38 * vSelf);
    // A house's shadow creeps softly over a crown: read in five places, and each twig stands a little nearer or further.
    float wide = 1.5 * stMap.z, jit = (stNoise(vStP.xz * 2.7 + vStP.y * 2.1) - 0.5) * 1.6, w = max(stMap.w, 1.3), y = stAt.y + jit; vec2 o = vec2(jit * stMap.z, -jit * stMap.z);
    stLit = 0.2 * (smoothstep(-w, w, y - stDark) + smoothstep(-w, w, y - texture2D(stSunMap, stUv + o + vec2(wide, 0.0)).r) + smoothstep(-w, w, y - texture2D(stSunMap, stUv + o - vec2(wide, 0.0)).r) + smoothstep(-w, w, y - texture2D(stSunMap, stUv + o + vec2(0.0, wide)).r) + smoothstep(-w, w, y - texture2D(stSunMap, stUv + o - vec2(0.0, wide)).r));
    stLit *= vSelf;
    stLamps = stLamps * 0.3 + stLamp * 0.03 * stFlat; // a lamp's light falls on the few leaves next to it, not on a whole crown
    #if NUM_DIR_LIGHTS > 0
    { float one = 1.0;
      #ifdef LT_LIT
      one = ltMode.y > 0.5 ? 0.0 : 1.0; // the still view's pieces of the sky come through no leaf
      #endif
      vec3 to = directionalLights[0].direction; float away = max(0.0, -dot(normal, to)), through = pow(max(0.0, dot(normalize(vViewPosition), -to)), 3.0);
      stLamps += one * directionalLights[0].color * stLit * (0.1 + 0.34 * away + 0.5 * through) * vec3(1.25, 1.2, 0.5); }
    #endif
  }`, rough: 'roughnessFactor = 0.9;',
  });
  const card = (name: 'lime' | 'cherry') => outside(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false }), light, {
    key: 'card', rise: 'card.y * 14.0', off: 0.0, uniforms: { stSheet: sheet, stLeafTint: name === 'cherry' ? cherryTint : leafTint },
    vertexHead: 'attribute vec2 card; attribute vec4 body; varying vec2 vSheet; varying vec2 vCard; varying vec3 vEye; varying float vTree;',
    vertex: 'vSheet = uv; vCard = card; vTree = body.w; vEye = transpose(mat3(modelMatrix)) * ((modelMatrix * vec4(vStP, 1.0)).xyz - cameraPosition);',
    fragmentHead: 'varying vec2 vSheet; varying vec2 vCard; varying vec3 vEye; varying float vTree; uniform sampler2D stSheet; uniform vec3 stLeafTint;',
    color: /* glsl */ `
  { float a = texture2D(stSheet, vec2(vSheet.x, vSheet.y * 0.5 + 0.5)).r; a = 1.0 - pow(1.0 - a, 1.6 + 2.2 * stBare); vec3 t = texture2D(stSheet, vec2(vSheet.x, vSheet.y * 0.5)).rgb;
    float square = abs(dot(normalize(vEye), normalize(vStN))); a *= vCard.x > 1.5 ? smoothstep(0.35, 0.8, square) : smoothstep(0.1, 0.45, square);
    if (a < 0.02) discard;
    vec3 c = t * mix(vec3(1.0), stLeafTint * (0.85 + 0.3 * vTree), smoothstep(0.02, 0.2, (t.g - t.r) / (t.g + 0.001))); c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))) * vec3(0.6, 0.55, 0.5), 0.8 * stBare); c *= 1.0 - 0.3 * stWet; c = mix(c, vec3(0.72, 0.75, 0.8), stSnow * 0.28);
    diffuseColor = vec4(c, a); }`,
    // Light on a crown comes from all round: no side of the flat picture may turn dark.
    normal: 'normal = normalize((viewMatrix * vec4(0.0, 0.75, 0.0, 0.0)).xyz + 0.66 * normalize(vViewPosition));', rough: 'roughnessFactor = 1.0;',
  });

  // ---------- one draw for every kind and level
  const flats: Partial<Record<string, THREE.Material>> = {};
  type Set1 = { mesh: THREE.InstancedMesh; look: Look; tris: number };
  const kindOf = Uint8Array.from(items, (i) => i.sort), dist = new Float32Array(items.length), pick = new Uint8Array(items.length), sets: Set1[][] = [], byKind = list.map((_, k) => items.reduce((s, i) => s + (i.sort === k ? 1 : 0), 0));
  const levels: { levels: { tris: number; upTo: number; most?: number }[] }[] = [];
  const dress = (g: THREE.BufferGeometry, n: number, isWood: boolean) => { g.setAttribute('body', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 4), 4)); if (isWood) { g.setAttribute('uv1x', g.getAttribute('uv') ?? new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2)); } return g; };
  list.forEach((s, k) => {
    const n = byKind[k]!, row: Set1[] = [];
    levels.push({ levels: s.looks.map((l) => ({ tris: 0, upTo: l.upTo, ...(l.most ? { most: l.most } : {}) })) });
    s.looks.forEach((look, j) => {
      const g = dress(look.stand(), n, !!s.wood && !look.card), m = look.card ? card(s.name as 'lime') : s.wood ? wood(s.name) : things, mesh = new THREE.InstancedMesh(g, m, Math.max(1, n));
      if (m !== things) drop.push(m);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.count = 0; mesh.frustumCulled = false; mesh.name = `street-${s.name}-${j}`; mesh.visible = n > 0;
      if (s.name === 'car' || s.name === 'bike') mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      if (look.card) { mesh.renderOrder = 3; flats[s.name] = m; }
      const tris = (g.index?.count ?? 0) / 3;
      levels[k]!.levels[j]!.tris = tris; row.push({ mesh, look, tris });
      if (n) lod.add(mesh);
    });
    sets.push(row);
  });
  drop.push(things);

  // ---------- soft dark under everything that stands, the trees' shadows, the lamps' wires
  let still = 0;
  if (dark.triangles) {
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, vertexShader: 'attribute vec3 blob; varying vec3 vB; void main() { vB = blob; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'varying vec3 vB; void main() { vec2 q = abs(vB.xy); float a = vB.z < 0.0 ? 1.0 - smoothstep(0.1, 1.0, length(q)) : (1.0 - smoothstep(0.45, 1.0, q.x)) * (1.0 - smoothstep(0.62, 1.0, q.y)); gl_FragColor = vec4(0.0, 0.0, 0.0, 0.76 * abs(vB.z) * a * a); }' });
    const g = dark.geometry(), mesh = new THREE.Mesh(g, m); mesh.name = 'street-under'; mesh.renderOrder = 2; lod.add(mesh); drop.push(g, m); still += dark.triangles;
  }
  if (shadows.length) {
    const g = new THREE.InstancedBufferGeometry(), n = shadows.length, at = new Float32Array(n * 3), size = new Float32Array(n * 4), rect = new Float32Array(n * 4);
    shadows.forEach((s, i) => { at.set([s.at.x, s.at.y + 0.03, s.at.z], i * 3); size.set([s.w, s.h, ...s.slope], i * 4); const r = SHEET[s.name].side[i % 2]!; rect.set([r[0] / 1024, 1 - (r[1] + r[3]) / 512, r[2] / 1024, r[3] / 512], i * 4); });
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 3)); g.setAttribute('size', new THREE.InstancedBufferAttribute(size, 4)); g.setAttribute('rect', new THREE.InstancedBufferAttribute(rect, 4)); g.instanceCount = n;
    const u = light.uniforms, m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -5, side: THREE.DoubleSide, uniforms: { stSunTo: u.stSunTo, stSunPart: u.stSunPart, stSunMap: u.stSunMap, stMap: u.stMap, stSheet: sheet },
      vertexShader: 'attribute vec3 at; attribute vec4 size; attribute vec4 rect; uniform vec3 stSunTo; varying vec2 vUv2; varying vec3 vP; varying float vUp; void main() { vUp = position.y; vec2 to = -stSunTo.xz / max(stSunTo.y, 0.12), across = normalize(vec2(-stSunTo.z, stSunTo.x) + 1e-5); vec2 d = across * position.x * size.x + to * position.y * size.y; vP = vec3(at.x + d.x, at.y + d.x * size.z + d.y * size.w, at.z + d.y); vUv2 = rect.xy + vec2(position.x + 0.5, position.y) * rect.zw; gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0); }',
      fragmentShader: 'uniform sampler2D stSheet; uniform sampler2D stSunMap; uniform vec4 stMap; uniform float stSunPart; varying vec2 vUv2; varying vec3 vP; varying float vUp; void main() { float dark = texture2D(stSunMap, (vec2(vP.x, -vP.z) - stMap.xy) * stMap.z).g, a = smoothstep(0.08, 0.85, texture2D(stSheet, vec2(vUv2.x, vUv2.y * 0.5 + 0.5), 1.6 + 1.8 * vUp).r); gl_FragColor = vec4(0.0, 0.0, 0.0, a * mix(0.88, 0.74, vUp) * stSunPart * smoothstep(-stMap.w, stMap.w, vP.y + 0.1 - dark)); }',
    });
    const mesh = new THREE.Mesh(g, m); mesh.name = 'street-tree-shade'; mesh.frustumCulled = false; mesh.renderOrder = 2; lod.add(mesh); drop.push(g, m); still += n * 2;
    mesh.onBeforeRender = () => {};
  }
  if (wires.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)); // A wire is thin and a line always one pixel: the further off, the fainter. From the air it stays, or the lamp would hang on nothing.
    const px = { value: 1 }, m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { stPx: px, stBounce: light.uniforms.stBounce }, vertexShader: 'uniform float stPx; varying float vA; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); float up = cameraPosition.y - (modelMatrix * vec4(position, 1.0)).y; vA = clamp(0.03 * stPx / max(0.1, -p.z), 0.3, 0.9) * (1.0 - smoothstep(90.0, 170.0, -p.z)); gl_Position = projectionMatrix * p; }', fragmentShader: 'uniform vec3 stBounce; varying float vA; void main() { if (vA < 0.01) discard; gl_FragColor = vec4(stBounce * 0.02, vA); }' }), l = new THREE.LineSegments(g, m), view = new THREE.Vector2();
    l.onBeforeRender = (r, _s, c) => { px.value = r.getDrawingBufferSize(view).y * 0.5 * (c as THREE.PerspectiveCamera).projectionMatrix.elements[5]!; m.uniformsNeedUpdate = true; }; l.name = 'street-wires'; l.renderOrder = 4; lod.add(l); drop.push(g, m); }

  // The glow round each lamp's head at night: seen from the air too, where its hat hides the lamp itself. One draw call.
  // A machine without a graphics card does without it.
  if (heads.length && !drawsPlain()) {
    const g = new THREE.BufferGeometry(), px = { value: 1 }, view = new THREE.Vector2(); g.setAttribute('position', new THREE.Float32BufferAttribute(heads, 3));
    const m = registerMaterial(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { stPx: px, stNight: light.uniforms.stNight, stGlowK: light.uniforms.stGlowK },
      vertexShader: 'uniform float stPx; uniform float stNight; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); p.z += 0.4; gl_Position = stNight > 0.02 ? projectionMatrix * p : vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = clamp(2.7 * stPx / max(0.1, -p.z), 3.0, 260.0); }',
      fragmentShader: `uniform float stNight; uniform float stGlowK; void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0, soft = max(0.0, 1.0 - r);
        gl_FragColor = vec4(vec3(1.0, 0.6, 0.28) * stNight * stGlowK * (0.42 * soft * soft * soft + 0.7 * smoothstep(0.24, 0.0, r)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }));
    const p = new THREE.Points(g, m); p.name = 'street-lamp-glow'; p.renderOrder = 5; p.raycast = () => {};
    p.onBeforeRender = (r, _s, c) => { px.value = r.getDrawingBufferSize(view).y * 0.5 * (c as THREE.PerspectiveCamera).projectionMatrix.elements[5]!; m.uniformsNeedUpdate = true; };
    lod.add(p); drop.push(g, m); still += heads.length / 3;
  }

  // ---------- which model for which thing
  const eye = new THREE.Vector3(), last = new THREE.Vector3(Infinity, 0, 0), way = new THREE.Vector3(), lastWay = new THREE.Vector3(), inv = new THREE.Matrix4(), view = new THREE.Matrix4(), frustum = new THREE.Frustum(), ball = new THREE.Sphere();
  let drawn = 0, stale = true, fov = 0;
  lod.autoUpdate = true;
  lod.update = (camera: THREE.Camera) => {
    inv.copy(lod.matrixWorld).invert();
    eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv);
    way.set(0, 0, -1).transformDirection(camera.matrixWorld);
    const f = (camera as THREE.PerspectiveCamera).fov ?? 0;
    if (!stale && eye.distanceToSquared(last) < 0.16 && way.dot(lastWay) > 0.9994 && f === fov) return;
    const moved = stale || eye.distanceToSquared(last) >= 0.16;
    stale = false; fov = f; last.copy(eye); lastWay.copy(way);
    if (moved) { for (let i = 0; i < items.length; i++) dist[i] = Math.max(0, items[i]!.at.distanceTo(eye) - items[i]!.r * 0.4); drawn = pickLevels(kindOf, dist, levels as Kind[], room - still, pick); }
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(lod.matrixWorld);
    frustum.setFromProjectionMatrix(view);
    for (const row of sets) for (const s of row) s.mesh.count = 0;
    // Far to near, so that see-through trees lie over each other the right way round.
    const order = [...items.keys()].sort((a, b) => dist[b]! - dist[a]!);
    for (const i of order) {
      const it = items[i]!, l = pick[i]!;
      if (l === HIDDEN) continue;
      ball.center.copy(it.at); ball.center.y += it.r * 0.6; ball.radius = it.r * 1.25 + 1;
      if (!frustum.intersectsSphere(ball)) continue;
      const s = sets[it.sort]![l]!, k = s.mesh.count++;
      s.mesh.setMatrixAt(k, it.m);
      const b = s.mesh.geometry.getAttribute('body') as THREE.InstancedBufferAttribute;
      b.setXYZW(k, it.body[0], it.body[1], it.body[2], list[it.sort]!.wood ? chance(i, 19) : it.body[3]);
      if (s.mesh.instanceColor) s.mesh.setColorAt(k, it.color);
    }
    for (const row of sets) for (const s of row) if (s.mesh.count) { s.mesh.instanceMatrix.needsUpdate = true; (s.mesh.geometry.getAttribute('body') as THREE.InstancedBufferAttribute).needsUpdate = true; if (s.mesh.instanceColor) s.mesh.instanceColor.needsUpdate = true; }
  };
  lod.stats = () => still + drawn;
  lod.still = still;
  lod.changed = () => { stale = true; };

  // ---------- files
  let leafAsked = false, gone = false, season: Season = seasonOf(new Date().getMonth() + 1, spec.latitude), asked = '', anis = 4;
  const swap = (kind: number, j: number, g: THREE.BufferGeometry, flat = false) => { const s = sets[kind]![j]!; dress(g, byKind[kind]!, !!list[kind]!.wood && !flat); s.mesh.geometry.dispose(); s.mesh.geometry = g; s.tris = (g.index?.count ?? 0) / 3; levels[kind]!.levels[j]!.tris = s.tris; stale = true; };
  const fetchMeshes = async (file: string, real: string, wanted = () => true) => { const p = await pack(real); if (gone || !wanted()) return; list.forEach((s, k) => { if (byKind[k]) s.looks.forEach((l, j) => { const m = l.file === file && l.mesh ? p.get(l.mesh) : undefined; if (m) swap(k, j, geometryOf(m)); }); }); };
  const wear = (u: { value: THREE.Texture }, t: THREE.Texture) => { if (gone) { t.dispose(); return; } const old = u.value; u.value = t; old.dispose(); };
  const grow = async () => {
    const bare = season === 'winter', name = bare ? 'trees-bare' : 'trees-leaf';
    const [lime, cherry, bush] = LEAVES[season];
    leafTint.value.setRGB(...lime); cherryTint.value.setRGB(...cherry); bushTint.value.setRGB(...bush);
    if ((byKind[of('bush')] || byKind[of('hedge')]) && !leafAsked) { leafAsked = true; wear(leaf, leafSheet()); }
    if (!byKind[0] && !byKind[1]) return;
    if (asked === name) return;
    asked = name;
    for (const n of ['lime', 'cherry'] as const) {
      const k = of(n); if (!byKind[k]) continue;
      list[k]!.looks.forEach((l, j) => {
        if (!bare) swap(k, j, leafyTree(n, (l.card && quality === 'low' ? 3 : j) as 0 | 1 | 2 | 3));
        else if (l.card) swap(k, j, l.stand(), true);
        // Far away a bare tree is three flat pictures; one in leaf is a real crown, drawn as the near ones are.
        if (l.card) { const m = sets[k]![j]!.mesh; m.material = bare ? flats[n]! : sets[k]![0]!.mesh.material; m.renderOrder = bare ? 3 - 20 : 4; }
      });
    }
    if (!bare && !leafAsked) { leafAsked = true; wear(leaf, leafSheet()); }
    await Promise.allSettled([bare ? fetchMeshes('trees', `${name}-1`, () => asked === name) : null, tile(`${STREET_FILES}${name}-cards.webp`, true, anis).then((t) => { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; if (asked === name) wear(sheet, t); else t.dispose(); })]);
  };
  lod.setSeason = (s) => { if (s === season) return; season = s; if (asked) void grow().then(wake); };
  lod.load = async (an) => {
    anis = an;
    await Promise.allSettled([
      byKind[of('car')] ? fetchMeshes('car', 'car-1') : null, spec.things.length || spec.lamps.length ? fetchMeshes('things', 'things-1') : null, grow(),
      byKind[0] || byKind[1] ? tile(`${STREET_FILES}bark-c.webp`, true, an).then((t) => wear(bark, t)) : null,
    ]);
  };
  lod.dispose = () => { gone = true; for (const d of drop) d.dispose(); for (const row of sets) for (const s of row) { s.mesh.geometry.dispose(); s.mesh.dispose(); } for (const u of [bark, leaf, sheet]) u.value.dispose(); };
  return lod;
}

/** Until the leaves' picture has come there are none, rather than green squares. */
function noLeaves(): THREE.Texture { const t = new THREE.DataTexture(new Uint8Array([93, 107, 52, 0]), 1, 1); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; }

/** How far a lamp's wire runs that way before it meets a house. */
function wireTo(spec: StreetSpec, e: number, n: number, ux: number, uy: number): number {
  let best = 14;
  const rings = [...spec.houses.map((h) => h.outline), ...ownHouses(spec).map((o) => o.rings[0]!)];
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!, dx = q[0] - p[0], dy = q[1] - p[1], den = ux * dy - uy * dx;
    if (Math.abs(den) < 1e-6) continue;
    const t = ((p[0] - e) * dy - (p[1] - n) * dx) / den, s = ((p[0] - e) * uy - (p[1] - n) * ux) / den;
    if (t > 0.5 && t < best && s >= 0 && s <= 1) best = t;
  }
  return best;
}
