/**
 * The building around the home (docs/BUILDING.md "How it is drawn"): one clean volume per outline, its walls drawn
 * by one facade shader (a crisp window grid in real metres, frames, reveals and sills, a taller ground floor with its
 * entrance on the wall you first see, about a third of the windows lit at night), a parapet round a flat roof with the
 * photo from above laid on it, the home's own windows in accent glass and the rooms glowing inside, a soft contact
 * shadow and the sun's shadow on the ground, and the navy ground (docs/TOUR.md "How the pages take it on") with its
 * photo from above fading into the sky at the edge. At night nothing goes black: the ground and roofs keep the navy
 * (the Night Blueprint look) and the parapet a fine light edge. About twenty draw calls, one shader for every wall, no
 * shadow pass; `setFade` runs the fly-in's fade.
 */
import * as THREE from 'three';
import type { Building, LayoutRoom } from '../../../shared/contract';
import { edgeFade, type GroundPhoto } from '../lib/aerial';
import { fadeParts } from '../lib/flight';
import { buildingHeights, enuToPlan, homeMiddle, planToEnu, type P2 } from '../lib/building';
import {
  bayWidth, buildingSeed, contactStrip, edgeNormal, facadeOf, footprintMask, homeColumns, offsetRing, PARAPET_M, PARAPET_T, roofShade, shadeSize,
  sunShadowOffset, windowTable, type Facade,
} from '../lib/facade';
import { buildBuildingGrid, buildPlate } from './blueprint';
import { disposeObject } from './build';

const ACCENT = '#4d9bff';
/** A light warm render, anthracite frames, a dark bitumen roof behind the parapet, a slate pitched roof. */
const LOOK = { wall: '#ddd7cb', frame: '#3a3e43', warm: '#ffb769', roof: '#7a7c7e', slate: '#5a5f66', coping: '#cfccc6' } as const;
/** How far the contact shadow reaches from the walls, metres, and how dark it is at the wall's foot. */
const SHADOW_REACH = 5.5;
const SHADOW_STRENGTH = 0.48;
/** The sun's shadow on the ground by day: its darkness, and its colour (a deep navy grey, never pure black). */
const SUN_SHADOW = { opacity: 0.3, color: '#0d1424' } as const;
/** The fine light edge along the parapet's top at night. */
const EDGE = '#b8c7ea';
/** Draw order of what lies on the ground (none writes depth): the plate, the photo's layers, the shadows. */
const ORDER = { plate: -3, photo: -2.5, sun: -2.2, shadow: -2 } as const;

// ---------- the facade shader ----------

/** Uniforms of one facade material (each material has its own; all share one shader program). */
type FacadeUniforms = {
  fcCells: { value: THREE.DataTexture };
  fcGlow: { value: number };
  fcNight: { value: number };
  fcHome: { value: number };
  fcWall: { value: THREE.Color };
  fcFrame: { value: THREE.Color };
  fcAccent: { value: THREE.Color };
  fcWarm: { value: THREE.Color };
  /** The home's box on the plan (min x, min z, max x, max z), and how much of the wall outside it shows (the fly-in). */
  fcClip: { value: THREE.Vector4 };
  fcClipOut: { value: number };
  /** 1: the wall as drawn; toward 0 (the floors above in the fly-in) the windows give way to the plain wall, so a
   *  see-through floor is a soft volume, never a ghost of the window grid. */
  fcSolid: { value: number };
};

const FACADE_HEAD = /* glsl */ `
uniform highp sampler2D fcCells;
uniform float fcGlow;
uniform float fcNight;
uniform float fcHome;
uniform vec3 fcWall;
uniform vec3 fcFrame;
uniform vec3 fcAccent;
uniform vec3 fcWarm;
uniform vec4 fcClip;
uniform float fcClipOut;
uniform float fcSolid;
varying vec4 vFacade;
varying vec2 vFcXZ;
struct FacadeLook { vec3 color; float rough; vec3 glow; float alpha; };
// A span's coverage of this pixel along one axis: soft edges (w = metres a pixel), never a jagged one.
float fcSpan(float p, float a, float b, float w) { return smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); }
// A box's coverage, r = (x0, y0, x1, y1) metres. Along an axis too fine to draw (far, or seen edge-on) it is the box's
// share of the cell instead, worked out per axis: so a wall at a grazing angle averages along it and never shows
// bars, and a far wall turns to its average colour.
vec2 fcSize;
vec2 fcM;
vec2 fcPx;
vec2 fcFar;
float fcArea(vec4 r) {
  float x = mix(fcSpan(fcM.x, r.x, r.z, fcPx.x), clamp((r.z - r.x) / fcSize.x, 0.0, 1.0), fcFar.x);
  float y = mix(fcSpan(fcM.y, r.y, r.w, fcPx.y), clamp((r.w - r.y) / fcSize.y, 0.0, 1.0), fcFar.y);
  return x * y;
}
FacadeLook facadeLook() {
  vec2 cell = floor(vFacade.xy);
  fcSize = vFacade.zw;
  fcM = (vFacade.xy - cell) * fcSize;
  fcPx = max(fwidth(vFacade.xy) * fcSize, vec2(1e-4));
  fcFar = smoothstep(vec2(0.3), vec2(0.8), fcPx);
  ivec2 at = clamp(ivec2(cell), ivec2(0), textureSize(fcCells, 0) - 1);
  vec4 c = texelFetch(fcCells, at, 0);
  float kind = floor(c.b * 255.0 + 0.5);
  float lit = c.r, tone = c.g;
  // Only the home's own windows (A) take the accent and its light; the rest of its floor is the neighbours'.
  float hm = fcHome * step(0.5, c.a);
  float W = fcSize.x, H = fcSize.y;
  float ground = at.y == 0 ? 1.0 : 0.0;
  // The render: each bay's panel a shade different, over a slow tone that drifts across bays and floors (weathering,
  // never a flat colour), a fine joint at every floor slab and between panels.
  vec2 lf = vFacade.xy * vec2(0.23, 0.31);
  float drift = sin(lf.x * 2.1 + 1.3) * sin(lf.y * 1.7 + lf.x * 0.6) * 0.5 + sin(lf.x * 0.7 - lf.y * 1.1 + 2.0) * 0.5;
  vec3 wall = fcWall * (0.975 + 0.05 * fract(tone * 7.31)) * (1.0 + 0.045 * drift);
  float nearY = 1.0 - fcFar.y;
  wall *= 1.0 - 0.3 * ground * (1.0 - smoothstep(0.5 - fcPx.y, 0.5 + fcPx.y, fcM.y)) * nearY;
  wall *= 1.0 - 0.07 * (1.0 - ground) * (1.0 - smoothstep(0.05 - fcPx.y, 0.05 + fcPx.y, fcM.y)) * nearY;
  wall *= 1.0 - 0.035 * (1.0 - smoothstep(0.03 - fcPx.x, 0.03 + fcPx.x, fcM.x)) * (1.0 - fcFar.x);
  // Soft shade (ambient occlusion): a band under each floor slab's joint, and a deeper one under the coping on the
  // top floor. Far off they turn to their average, a slightly darker floor.
  float top = at.y == textureSize(fcCells, 0).y - 1 ? 1.0 : 0.0;
  float slabAo = mix(1.0 - smoothstep(H - 0.35, H, fcM.y), 1.0 - 0.175 / H, fcFar.y);
  float copeAo = mix(1.0 - smoothstep(H - 0.6, H, fcM.y), 1.0 - 0.3 / H, fcFar.y);
  wall *= 1.0 - (0.06 * (1.0 - top) * (1.0 - slabAo) + 0.14 * top * (1.0 - copeAo));
  // Too small to read (a bay under about 2 px), a quarter fewer window: the far wall is a calm tone, never a mesh.
  float sparse = 1.0 - 0.25 * (1.0 - smoothstep(2.0, 4.0, W / fcPx.x));
  // The opening: a shop window on the ground floor, the door in the entrance bay, a window above.
  vec4 r;
  if (kind > 2.5) { float w = min(W * 0.74, 2.4); r = vec4((W - w) * 0.5, H * 0.14, (W + w) * 0.5, H * 0.84); }
  else if (kind > 1.5) { float w = min(W * 0.5, 1.6); r = vec4((W - w) * 0.5, 0.0, (W + w) * 0.5, H * 0.78); }
  else { float w = min(W * 0.56, 1.7); r = vec4((W - w) * 0.5, H * 0.3, (W + w) * 0.5, H * 0.82); }
  float has = (kind > 0.5 && kind < 1.5) ? 0.0 : 1.0;
  const float ft = 0.07;
  float open = fcArea(r) * has * sparse * fcSolid;
  float glass = fcArea(r + vec4(ft, ft, -ft, -ft)) * has * sparse * fcSolid;
  float mid = (r.x + r.z) * 0.5;
  float mullion = (r.z - r.x) > 1.2 ? fcArea(vec4(mid - 0.03, r.y, mid + 0.03, r.w)) : 0.0;
  float transom = kind > 1.5 ? fcArea(vec4(r.x, r.w - 0.52, r.z, r.w - 0.46)) : 0.0;
  glass *= (1.0 - mullion) * (1.0 - transom);
  // The reveal: the glass sits back in the wall, so an 8 cm band under the head and down one side is in shade.
  float reveal = clamp(fcArea(vec4(r.x + ft, r.w - ft - 0.08, r.z - ft, r.w - ft)) + fcArea(vec4(r.x + ft, r.y + ft, r.x + ft + 0.08, r.w - ft)), 0.0, 1.0);
  // A light stone sill under every window, a little wider than it.
  float sill = kind < 0.5 ? fcArea(vec4(r.x - 0.06, r.y - 0.07, r.z + 0.06, r.y)) * (1.0 - open) * fcSolid : 0.0;
  // Glass shows the sky, lighter at the top, each window a little different (curtains, blinds). The home's own
  // glass is the same glass with 30 % of the accent in it, in an accent-tinted frame.
  float sky = clamp((fcM.y - r.y) / max(r.w - r.y, 0.1), 0.0, 1.0);
  vec3 g = mix(vec3(0.045, 0.06, 0.08), vec3(0.3, 0.37, 0.45), 0.25 + 0.4 * tone * tone + 0.35 * sky);
  g = mix(g, fcAccent * 0.8, 0.3 * hm);
  g *= 1.0 - 0.5 * reveal;
  vec3 frame = mix(fcFrame, fcAccent * 0.45, 0.4 * hm);
  vec3 col = mix(mix(mix(wall, min(fcWall * 1.12, vec3(1.0)), sill), frame, open), g, glass);
  // Lit windows are warm, some a little whiter but never white; the home's own glow faintly in the accent by day,
  // warm at night. Each is lit from a lamp low in the room: brightest at the sill, dimmer at the head, with a faint
  // line of its inner frame over the light.
  vec3 warm = mix(fcWarm, vec3(1.0, 0.84, 0.64), tone * 0.45) * 0.95;
  warm *= mix(1.0, 0.62, sky * sky);
  float inner = fcArea(r + vec4(ft + 0.1, ft + 0.1, -ft - 0.1, -ft - 0.1)) - fcArea(r + vec4(ft + 0.13, ft + 0.13, -ft - 0.13, -ft - 0.13));
  warm *= 1.0 - 0.3 * clamp(inner, 0.0, 1.0) * (1.0 - max(fcFar.x, fcFar.y));
  warm = mix(warm, mix(fcAccent * 0.9, warm, 0.88 * fcNight), hm);
  float strength = hm > 0.5 ? max(fcGlow, 0.15) : fcGlow;
  // Where a window is too fine to draw its light is spread over the cell, and a little dimmer: never brighter bars.
  vec3 glow = warm * (lit * strength * glass) * (1.0 - 0.3 * max(fcFar.x, fcFar.y));
  // Never white: the brightest window stays at about 0.85 luminance.
  glow *= min(1.0, 0.85 / max(dot(glow, vec3(0.2126, 0.7152, 0.0722)), 1e-4));
  // At night the walls keep a faint navy, so the building reads against the dark ground.
  glow += vec3(0.010, 0.016, 0.034) * fcNight * (1.0 - glass);
  // In the fly-in, the home's floor outside the home's own box goes with the floors above (no stray wall is left).
  float inside = step(fcClip.x, vFcXZ.x) * step(vFcXZ.x, fcClip.z) * step(fcClip.y, vFcXZ.y) * step(vFcXZ.y, fcClip.w);
  return FacadeLook(col, mix(0.92, 0.3, glass), glow, mix(fcClipOut, 1.0, inside));
}
`;

/** One function for every facade material, so they all share one program; each brings its own uniforms. */
function facadeShader(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, (this.userData as { fc: FacadeUniforms }).fc);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nvarying vec4 vFacade;\nvarying vec2 vFcXZ;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;\nvFcXZ = position.xz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FACADE_HEAD}`)
    .replace('#include <color_fragment>', '#include <color_fragment>\nFacadeLook fc = facadeLook();\ndiffuseColor.rgb = fc.color;\ndiffuseColor.a *= fc.alpha;')
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = fc.rough;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fc.glow;');
}

function facadeMaterial(cells: THREE.DataTexture, home: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.92, transparent: true });
  const fc: FacadeUniforms = {
    fcCells: { value: cells },
    fcGlow: { value: 0 },
    fcNight: { value: 0 },
    fcHome: { value: home ? 1 : 0 },
    fcWall: { value: new THREE.Color(LOOK.wall) },
    fcFrame: { value: new THREE.Color(LOOK.frame) },
    fcAccent: { value: new THREE.Color(ACCENT) },
    fcWarm: { value: new THREE.Color(LOOK.warm) },
    fcClip: { value: new THREE.Vector4(-1e6, -1e6, 1e6, 1e6) },
    fcClipOut: { value: 1 },
    fcSolid: { value: 1 },
  };
  m.userData = { fc };
  m.onBeforeCompile = facadeShader;
  return m;
}

// ---------- the ground and roofs at night (the Night Blueprint look, docs/BUILDING.md "At night") ----------

/** The navy every surface keeps at night, and how much of the photo still shows through it. */
const NAVY = '#16223f';
const NAVY_PHOTO = 0.4;

/** Uniforms of a ground or roof material: how far into the night it is, and the roof's own shading (when it has one). */
type NightUniforms = { nvNight: { value: number }; nvNavy: { value: THREE.Color }; rfShade?: { value: THREE.Texture } };

/**
 * The photo and the flat roofs at night: never black. They keep the navy, with 40 % of the photo multiplied toward
 * it, so the streets and the roof's outline still read. A roof also takes its parapet shading from `rfShade`, over
 * its own coordinates (attribute shadeUv), whatever its colour map (the photo) is.
 */
function nightShader(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms) {
  const u = (this.userData as { nv: NightUniforms }).nv;
  Object.assign(shader.uniforms, u);
  const roof = !!u.rfShade;
  if (roof) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 shadeUv;\nvarying vec2 vShadeUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShadeUv = shadeUv;');
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nuniform float nvNight;\nuniform vec3 nvNavy;\n${roof ? 'uniform sampler2D rfShade;\nvarying vec2 vShadeUv;' : ''}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${roof ? 'diffuseColor.rgb *= texture2D(rfShade, vShadeUv).r;' : ''}`)
    .replace('#include <tonemapping_fragment>', `vec3 nvLook = mix(nvNavy, diffuseColor.rgb * nvNavy * 6.0, ${NAVY_PHOTO.toFixed(2)});\ngl_FragColor.rgb = mix(gl_FragColor.rgb, max(gl_FragColor.rgb, nvLook), nvNight);\n#include <tonemapping_fragment>`);
}

function nightMaterial<T extends THREE.MeshStandardMaterial>(m: T, night: { value: number }, shade?: THREE.Texture): T {
  const nv: NightUniforms = { nvNight: night, nvNavy: { value: new THREE.Color(NAVY) } };
  if (shade) nv.rfShade = { value: shade };
  m.userData = { ...m.userData, nv };
  m.onBeforeCompile = nightShader;
  m.customProgramCacheKey = () => (shade ? 'lumen-roof' : 'lumen-night');
  return m;
}

/** The window table as a texture: one texel per bay and floor, read exactly (no filtering). */
function cellsTexture(f: Facade, levels: number, seed: number, homeFloor: number, home: ReadonlySet<number>): THREE.DataTexture {
  const t = new THREE.DataTexture(windowTable(f, levels, seed, homeFloor, home), f.columns, levels);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

// ---------- geometry ----------

/** Pushes the quad p0 p1 p2 p3 (in order round it) so its front faces `normal`. */
function quad(pos: number[], index: number[], q: THREE.Vector3[], normal: THREE.Vector3) {
  const k = pos.length / 3;
  for (const p of q) pos.push(p.x, p.y, p.z);
  const n = new THREE.Vector3().subVectors(q[1]!, q[0]!).cross(new THREE.Vector3().subVectors(q[2]!, q[0]!));
  if (n.dot(normal) >= 0) index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  else index.push(k, k + 2, k + 1, k, k + 3, k + 2);
}

/**
 * The walls of every ring between two heights, as one mesh facing out. `facade` per vertex: x the bay column (the
 * window table's), y the floor counted from the ground, z one bay's width and w that floor's height, metres. The
 * ground floor is `groundFloor` tall, the others `levelHeight`: the walls are split where it ends.
 */
function wallGeometry(f: Facade, y0: number, y1: number, ground: number, levelHeight: number, groundFloor = levelHeight): THREE.BufferGeometry {
  const pos: number[] = [], fac: number[] = [], index: number[] = [];
  const g1 = ground + groundFloor;
  const floorAt = (y: number) => (y <= g1 ? (y - ground) / groundFloor : 1 + (y - g1) / levelHeight);
  const spans: [number, number, number][] = [];
  if (y0 < g1 - 1e-6) spans.push([y0, Math.min(y1, g1), groundFloor]);
  if (y1 > g1 + 1e-6) spans.push([Math.max(y0, g1), y1, levelHeight]);
  for (const [a0, a1, fh] of spans) {
    const v0 = floorAt(a0), v1 = floorAt(a1);
    for (const e of f.edges) {
      const n = edgeNormal(e.a, e.b);
      quad(pos, index, [
        new THREE.Vector3(e.a[0], a0, e.a[1]), new THREE.Vector3(e.b[0], a0, e.b[1]),
        new THREE.Vector3(e.b[0], a1, e.b[1]), new THREE.Vector3(e.a[0], a1, e.a[1]),
      ], new THREE.Vector3(n[0], 0, n[1]));
      const u1 = e.u0 + Math.max(1, e.bays), w = bayWidth(e);
      fac.push(e.u0, v0, w, fh, u1, v0, w, fh, u1, v1, w, fh, e.u0, v1, w, fh);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('facade', new THREE.Float32BufferAttribute(fac, 4));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** The low wall round a flat roof: its outer face, its inner face and the coping on top (lighter, vertex colours). */
function parapetGeometry(rings: P2[][], eaves: number): THREE.BufferGeometry {
  const pos: number[] = [], index: number[] = [];
  const top = eaves + PARAPET_M, roof = eaves + 0.03;
  const colours: number[] = [];
  const wall = new THREE.Color(LOOK.wall), coping = new THREE.Color(LOOK.coping);
  const paint = (c: THREE.Color) => { for (let i = 0; i < 4; i++) colours.push(c.r, c.g, c.b); };
  const up = new THREE.Vector3(0, 1, 0);
  for (const ring of rings) {
    const inner = offsetRing(ring, -PARAPET_T);
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const a = ring[i]!, b = ring[j]!, ia = inner[i]!, ib = inner[j]!;
      const n = edgeNormal(a, b);
      const out = new THREE.Vector3(n[0], 0, n[1]);
      quad(pos, index, [new THREE.Vector3(a[0], eaves, a[1]), new THREE.Vector3(b[0], eaves, b[1]), new THREE.Vector3(b[0], top, b[1]), new THREE.Vector3(a[0], top, a[1])], out);
      paint(wall);
      quad(pos, index, [new THREE.Vector3(ia[0], roof, ia[1]), new THREE.Vector3(ib[0], roof, ib[1]), new THREE.Vector3(ib[0], top, ib[1]), new THREE.Vector3(ia[0], top, ia[1])], out.clone().negate());
      paint(wall.clone().multiplyScalar(0.82));
      quad(pos, index, [new THREE.Vector3(a[0], top, a[1]), new THREE.Vector3(b[0], top, b[1]), new THREE.Vector3(ib[0], top, ib[1]), new THREE.Vector3(ia[0], top, ia[1])], up);
      paint(coping);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** A flat lid over the outline (and its courtyards) at height y, facing up. */
function capGeometry(outer: P2[], holes: P2[][], y: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)));
  shape.holes = holes.map((h) => new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

/** A pitched roof's sides: the outline drawn up to a small copy of itself round its middle (returned for the lid). */
function pitchedSides(ring: P2[], eaves: number, top: number): { sides: THREE.BufferGeometry; ridge: P2[] } {
  const c: P2 = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const ridge = ring.map((p): P2 => [c[0] + (p[0] - c[0]) * 0.2, c[1] + (p[1] - c[1]) * 0.2]);
  const pos: number[] = [], index: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const n = edgeNormal(ring[i]!, ring[j]!);
    quad(pos, index, [
      new THREE.Vector3(ring[i]![0], eaves, ring[i]![1]), new THREE.Vector3(ring[j]![0], eaves, ring[j]![1]),
      new THREE.Vector3(ridge[j]![0], top, ridge[j]![1]), new THREE.Vector3(ridge[i]![0], top, ridge[i]![1]),
    ], new THREE.Vector3(n[0], 1, n[1]));
  }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  sides.setIndex(index);
  sides.computeVertexNormals();
  return { sides, ridge };
}

/** Lines round every ring at height y, `out` metres outside the walls (so they never flicker on the wall's face). */
function outline(rings: P2[][], y: number, out = 0.04): THREE.BufferGeometry {
  const pts: number[] = [];
  for (const r of rings) {
    const ring = offsetRing(r, out);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      pts.push(a[0], y, a[1], b[0], y, b[1]);
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
}

/** A square of `size` pixels as a texture whose every channel is `alpha` (an alpha map reads green). */
function alphaTexture(alpha: Uint8Array, size: number, linear = true): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < alpha.length; i++) data.set([alpha[i]!, alpha[i]!, alpha[i]!, 255], i * 4);
  const t = new THREE.DataTexture(data, size, size);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = linear ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = linear;
  t.needsUpdate = true;
  return t;
}

/** Values 0..1 as a grey texture used as they are (no sRGB decoding): a multiplier on a material's colour. */
function greyTexture(v: Float32Array, size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < v.length; i++) { const g = Math.round(255 * v[i]!); data.set([g, g, g, 255], i * 4); }
  const t = new THREE.DataTexture(data, size, size);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** A flat geometry's `name` uvs set to where it lies in the plan square `box` (row 0 at min z, as the shade tables run). */
function mapToSquare(g: THREE.BufferGeometry, box: [number, number, number, number], name = 'uv'): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) - box[0]) / (box[2] - box[0]);
    uv[i * 2 + 1] = (pos.getZ(i) - box[1]) / (box[3] - box[1]);
  }
  g.setAttribute(name, new THREE.BufferAttribute(uv, 2));
  return g;
}

/** The contact shadow as a mesh: lib/facade.ts contactStrip's bands, black with their alpha per corner. */
function contactShadowGeometry(rings: P2[][], y: number): THREE.BufferGeometry {
  const { points, alpha, index } = contactStrip(rings, SHADOW_REACH, SHADOW_STRENGTH);
  const pos = new Float32Array(points.length * 3), col = new Float32Array(points.length * 4);
  points.forEach(([x, z], i) => { pos.set([x, y, z], i * 3); col.set([0, 0, 0, alpha[i]!], i * 4); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setIndex(index);
  return g;
}

/**
 * The sun's shadow on the ground (lib/facade.ts sunShadowOffset), drawn once into a picture: every wall swept along
 * the shadow, and the outline moved to where its top's shadow falls, filled as one shape so nothing doubles up.
 * Null without a 2D canvas (tests). `box` is the plan square it covers.
 */
function sunShadowTexture(rings: P2[][], offset: P2, box: [number, number, number, number]): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const side = box[2] - box[0];
  const px = Math.max(128, Math.min(1024, Math.ceil(side / 0.25)));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.beginPath !== 'function' || typeof ctx.setTransform !== 'function') return null;
  const k = px / side;
  // Plan x to the right, plan z down the picture: row 0 is min z, as the plane's uv is set (mapToSquare).
  ctx.setTransform(k, 0, 0, k, -box[0] * k, -box[1] * k);
  if ('filter' in ctx) ctx.filter = 'blur(1.5px)';
  ctx.fillStyle = '#ffffff';
  const path = (pts: P2[]) => { ctx.moveTo(pts[0]![0], pts[0]![1]); for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]); ctx.closePath(); };
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    ctx.beginPath();
    path([a, b, [b[0] + offset[0], b[1] + offset[1]], [a[0] + offset[0], a[1] + offset[1]]]);
    ctx.fill();
  }
  ctx.beginPath();
  for (const ring of rings) path(ring.map((p): P2 => [p[0] + offset[0], p[1] + offset[1]]));
  ctx.fill('evenodd');
  ctx.beginPath();
  for (const ring of rings) path(ring);
  ctx.fill('evenodd');
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  return t;
}

/** The soft fade at a photo's edge (lib/aerial.ts edgeFade), one small texture shared by every layer. */
function edgeFadeTexture(): THREE.DataTexture {
  const n = 64, a = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) a[j * n + i] = Math.round(255 * edgeFade((i + 0.5) / n, (j + 0.5) / n));
  return alphaTexture(a, n, false);
}

const smooth = (a: number, b: number, s: number) => {
  const t = Math.min(1, Math.max(0, (s - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const fading = <T extends THREE.Material>(m: T): T => { m.transparent = true; return m; };

/**
 * What the fly-in fades (lib/flight.ts fadeParts): the floors above and the roof go first, then the photo from above
 * (to the navy), the home's floor, the floors below and the shadows, and the navy ground last.
 */
type Fades = { above: THREE.Material[]; rest: THREE.Material[]; photo: THREE.Material[]; plate: THREE.Material[] };

/** The way the building view's camera first looks from (engine/index.ts buildingCamera), on the plan. */
function cameraSide(bounds: { x0: number; x1: number; z0: number; z1: number }, home: P2): P2 {
  const cx = (bounds.x0 + bounds.x1) / 2, cz = (bounds.z0 + bounds.z1) / 2;
  const dx = home[0] - cx, dz = home[1] - cz;
  // From the home's own side; a home in the middle is seen from the home view's angle (azimuth -0.62).
  return Math.hypot(dx, dz) > 1 ? [dx, dz] : [Math.sin(-0.62), Math.cos(-0.62)];
}

export class BuildingView {
  readonly root = new THREE.Group();
  /** What a tap goes inside by: the home's floor and the glowing rooms. */
  readonly pickables: THREE.Object3D[] = [];
  readonly bounds: THREE.Box3;
  /** How far the ground reaches from the building without a photo, metres. */
  readonly groundRadius: number;
  private readonly fades: Fades = { above: [], rest: [], photo: [], plate: [] };
  private readonly facades: THREE.MeshStandardMaterial[] = [];
  private readonly homeFacade: THREE.MeshStandardMaterial;
  /** The floors above the home's walls (null when the home is on the top floor). */
  private readonly aboveFacade: THREE.MeshStandardMaterial | null = null;
  private readonly textures: THREE.Texture[] = [];
  private readonly heights: ReturnType<typeof buildingHeights>;
  private readonly facade: Facade;
  /** The walls' top: the parapet's on a flat roof, else the ridge. */
  private readonly top: number;
  /** The middle of the rooms on the plan. */
  private readonly home: P2;
  private readonly plate: THREE.Mesh;
  private readonly fadeMap: THREE.DataTexture;
  /** How far into the night it is, 0..1, shared by the photo's and the roof's materials. */
  private readonly night = { value: 0 };
  /** The flat roof (null on a pitched one): the photo from above is laid on it. */
  private readonly flatRoof: THREE.Mesh | null = null;
  /** The parapet's fine light edge at night, and the sun's shadow by day. */
  private readonly edge: THREE.LineBasicMaterial;
  private readonly sunShadow: THREE.MeshBasicMaterial | null = null;
  private photos: THREE.Mesh[] = [];
  /** The faint 5 m grid: on the plain navy only; a photo from above has its own streets. */
  private grid!: THREE.Object3D;
  private photoReach = 0;

  constructor(private readonly building: Building, rooms: LayoutRoom[], private readonly anisotropy: number, northDeg = 0) {
    this.root.name = 'building';
    const b = building;
    const h = this.heights = buildingHeights(b);
    this.home = homeMiddle(rooms);
    const box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const [x, z] of b.footprint) { box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z); }
    // The entrance goes on the street wall the building view's camera first sees.
    const f = this.facade = facadeOf(b.footprint, b.holes ?? [], cameraSide(box, this.home));
    const rings = f.rings;
    const roomShapes = rooms.map((r) => (r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) as P2[]);
    const cells = cellsTexture(f, b.levels, buildingSeed(b.footprint), b.floor, homeColumns(f, roomShapes));
    this.textures.push(cells);
    const add = <T extends THREE.Object3D>(o: T, name: string): T => {
      o.name = name;
      this.root.add(o);
      return o;
    };
    const walls = (y0: number, y1: number, m: THREE.MeshStandardMaterial) => {
      this.facades.push(m);
      return new THREE.Mesh(wallGeometry(f, y0, y1, h.ground, b.levelHeight, h.groundFloor), m);
    };

    if (h.below) {
      const m = facadeMaterial(cells, false);
      this.fades.rest.push(m);
      add(walls(h.below[0], h.below[1], m), 'below');
    }
    // The home's floor is part of the same wall, opaque: its own windows accent glass, lit from inside, the floor
    // outlined top and bottom. In the fly-in the part outside the home's box goes with the floors above.
    const homeMat = this.homeFacade = facadeMaterial(cells, true);
    const hb = new THREE.Box2();
    for (const r of roomShapes) for (const [x, z] of r) hb.expandByPoint(new THREE.Vector2(x, z));
    if (!hb.isEmpty()) (homeMat.userData as { fc: FacadeUniforms }).fc.fcClip.value.set(hb.min.x - 0.6, hb.min.y - 0.6, hb.max.x + 0.6, hb.max.y + 0.6);
    this.fades.rest.push(homeMat);
    const band = add(walls(h.home[0], h.home[1], homeMat), 'home-floor');
    const line = fading(new THREE.LineBasicMaterial({ color: ACCENT }));
    this.fades.above.push(line);
    add(new THREE.LineSegments(outline(rings, h.home[0] + 0.02), line), 'home-floor-base');
    add(new THREE.LineSegments(outline(rings, h.home[1] - 0.02), line), 'home-floor-top');

    // The rooms' glow is cut to the building's outline (lib/facade.ts footprintMask): rooms drawn wider than the
    // building never stick out past its walls as a blue shard.
    const maskBox = this.square(b.footprint, 1);
    const maskN = shadeSize(b.footprint.length + (b.holes ?? []).reduce((k, r) => k + r.length, 0));
    const mask = alphaTexture(footprintMask(b.footprint, b.holes ?? [], maskBox, maskN), maskN, false);
    this.textures.push(mask);
    const glow = fading(new THREE.MeshStandardMaterial({ color: ACCENT, emissive: ACCENT, emissiveIntensity: 0.55, roughness: 0.6, alphaMap: mask, alphaTest: 0.5 }));
    // The rooms' glow is seen through the windows: it goes with the floors above, so the drop in never looks down on
    // blue lids over the rooms.
    this.fades.above.push(glow);
    const blockHeight = b.levelHeight - 0.5;
    for (const r of rooms) {
      const pts = (r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      if (pts.length < 3) continue;
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: blockHeight, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      mapToSquare(geo, maskBox);
      this.pickables.push(add(new THREE.Mesh(geo, glow), `home:${r.id}`));
    }
    this.pickables.push(band);
    for (const o of this.pickables) o.userData = { kind: 'building-home' };

    if (h.above) {
      const m = this.aboveFacade = facadeMaterial(cells, false);
      this.fades.above.push(m);
      add(walls(h.above[0], h.above[1], m), 'above');
    }
    // The fine light edge along the walls' top at night (the Night Blueprint look): the parapet's coping, or the eaves.
    this.edge = fading(new THREE.LineBasicMaterial({ color: EDGE, opacity: 0, toneMapped: false }));
    // The roof is above the home even on the top floor: it goes first.
    if (b.roof === 'pitched' && !b.holes?.length) {
      const roofMat = fading(new THREE.MeshStandardMaterial({ color: LOOK.slate, roughness: 0.85, side: THREE.DoubleSide }));
      this.fades.above.push(roofMat);
      const { sides, ridge } = pitchedSides(rings[0]!, h.eaves, h.top);
      add(new THREE.Mesh(sides, roofMat), 'roof');
      add(new THREE.Mesh(capGeometry(ridge, [], h.top), roofMat), 'roof-top');
      add(new THREE.LineSegments(outline(rings.slice(0, 1), h.eaves + 0.01, 0.02), this.edge), 'roof-edge');
      this.top = h.top;
    } else {
      // The roof behind the parapet: the photo from above laid on it when there is one (setGround), else a dark
      // roofing; darker in the corner along the parapet with faint patches either way (lib/facade.ts roofShade).
      const sq = this.square(b.footprint, 0);
      const n = shadeSize(b.footprint.length + (b.holes ?? []).reduce((k, r) => k + r.length, 0));
      const shade = roofShade(b.footprint, b.holes ?? [], sq, n, buildingSeed(b.footprint));
      const shadeTex = greyTexture(shade, n);
      this.textures.push(shadeTex);
      const roofMat = nightMaterial(fading(new THREE.MeshStandardMaterial({ color: LOOK.roof, roughness: 0.97 })), this.night, shadeTex);
      const trimMat = nightMaterial(fading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })), this.night);
      this.fades.above.push(roofMat, trimMat);
      const geo = mapToSquare(capGeometry(b.footprint, b.holes ?? [], h.eaves + 0.03), sq, 'shadeUv');
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((geo.getAttribute('position') as THREE.BufferAttribute).count * 2), 2));
      this.flatRoof = add(new THREE.Mesh(geo, roofMat), 'roof');
      add(new THREE.Mesh(parapetGeometry(rings, h.eaves), trimMat), 'parapet');
      this.top = h.eaves + PARAPET_M;
      add(new THREE.LineSegments(outline(rings, this.top + 0.01, 0), this.edge), 'roof-edge');
    }

    this.bounds = new THREE.Box3();
    for (const [x, z] of b.footprint) this.bounds.expandByPoint(new THREE.Vector3(x, h.ground, z)).expandByPoint(new THREE.Vector3(x, this.top, z));
    const size = this.bounds.getSize(new THREE.Vector3());
    this.groundRadius = Math.max(80, Math.hypot(size.x, size.z) * 1.6);
    const mid = this.bounds.getCenter(new THREE.Vector3());

    // The building's soft shadow on the ground at its foot: 0.48 dark under the walls, gone 5.5 m out. A strip of
    // bands, not a picture, so it is as sharp at 300 m as up close.
    const shadowMat = fading(new THREE.MeshBasicMaterial({ vertexColors: true, depthWrite: false, toneMapped: false }));
    this.fades.rest.push(shadowMat);
    const shadow = add(new THREE.Mesh(contactShadowGeometry(rings, h.ground - 0.01), shadowMat), 'contact-shadow');
    shadow.renderOrder = ORDER.shadow;

    // The sun's shadow by day, the way the photo's own shadows fall (lib/facade.ts sunShadowOffset): drawn once.
    const off = sunShadowOffset(this.top - h.ground, northDeg);
    const reach = Math.hypot(off[0], off[1]) + 4;
    const sbox = this.square(b.footprint, reach);
    const sunTex = sunShadowTexture(rings, off, sbox);
    if (sunTex) {
      this.textures.push(sunTex);
      const mat = this.sunShadow = fading(new THREE.MeshBasicMaterial({ color: SUN_SHADOW.color, alphaMap: sunTex, depthWrite: false, opacity: 0 }));
      const geo = mapToSquare(capGeometry([[sbox[0], sbox[1]], [sbox[2], sbox[1]], [sbox[2], sbox[3]], [sbox[0], sbox[3]]], [], h.ground - 0.015), sbox);
      const sun = add(new THREE.Mesh(geo, mat), 'sun-shadow');
      sun.renderOrder = ORDER.sun;
    }

    // The ground is the app's navy (docs/TOUR.md "How the pages take it on"): a plate whose rim fades into the page,
    // with a faint 5 m grid round the building. Neither writes depth, so the photo from above simply lies on top.
    const plate = this.plate = add(buildPlate(this.groundRadius, h.ground - 0.03), 'ground');
    plate.position.x = mid.x;
    plate.position.z = mid.z;
    plate.renderOrder = ORDER.plate;
    const grid = add(buildBuildingGrid({ minX: this.bounds.min.x, maxX: this.bounds.max.x, minZ: this.bounds.min.z, maxZ: this.bounds.max.z }, h.ground - 0.025), 'building-grid');
    for (const o of [plate, grid]) this.fades.plate.push((o as THREE.Mesh).material as THREE.Material);
    this.grid = grid;
    this.fadeMap = edgeFadeTexture();
    this.textures.push(this.fadeMap);
  }

  /** A square round the outline (its middle at the outline's box's), `margin` metres wider on each side. */
  private square(ring: P2[], margin: number): [number, number, number, number] {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const half = Math.max(x1 - x0, z1 - z0) / 2 + margin, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    return [cx - half, cz - half, cx + half, cz + half];
  }

  /**
   * Where the home's floor shows on the outside, looking from `from` (the camera): the middle of the band on the first
   * wall between the home and that side. Where the Your home button sits, and what a tap there meets.
   */
  facadeToward(from: THREE.Vector3): THREE.Vector3 {
    const [mx, mz] = this.home;
    const y = (this.heights.home[0] + this.heights.home[1]) / 2;
    const len = Math.hypot(from.x - mx, from.z - mz);
    const dx = (from.x - mx) / len, dz = (from.z - mz) / len;
    let best = Infinity;
    if (len > 1e-6) for (const ring of this.facade.rings) for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const ex = b[0] - a[0], ez = b[1] - a[1];
      const den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const ax = a[0] - mx, az = a[1] - mz;
      const t = (ax * ez - az * ex) / den, s = (ax * dz - az * dx) / den;
      if (t > 0 && s >= 0 && s <= 1 && t < best) best = t;
    }
    return best === Infinity ? new THREE.Vector3(mx, y, mz) : new THREE.Vector3(mx + dx * best, y, mz + dz * best);
  }

  /** The middle of the rooms, for the camera to look from the home's own side. */
  get homeMiddle(): P2 { return this.home; }

  /** The outline and courtyards on the plan, for the camera's flight over the roof. */
  get rings(): { outline: P2[]; holes: P2[][] } { return { outline: this.building.footprint, holes: this.building.holes ?? [] }; }

  /** How far the ground reaches from the building's middle now, metres: the photo's edge, or the plate's. */
  get reach(): number { return Math.max(this.groundRadius, this.photoReach); }

  /**
   * How high the walls that still show stand, for the flight (1: the whole building, 0: nothing): the top while the
   * floors above show, the home's floor's top while it shows, the ground once everything has gone.
   */
  solidTop(): number {
    const h = this.heights;
    const parts = fadeParts(this.fade);
    const above = smooth(0, 0.4, parts.above);
    const rest = smooth(0, 0.4, parts.rest);
    return h.ground + (h.home[1] - h.ground) * rest + (this.top - h.home[1]) * above * rest;
  }

  /**
   * The photo from above, pinned at the building's origin and turned by north: a wide layer and a sharp one over it
   * (any order), each fading into the sky at its edge. A real photo is also laid on the flat roof (the sharpest layer
   * that covers it, 10 % darker), so the roof is the real roof seen from above. Null or none takes it away.
   */
  setGround(photo: GroundPhoto | readonly GroundPhoto[] | null, northDeg: number) {
    for (const mesh of this.photos) {
      this.root.remove(mesh);
      const m = mesh.material as THREE.MeshStandardMaterial;
      this.fades.photo = this.fades.photo.filter((f) => f !== m);
      m.map?.dispose();
      disposeObject(mesh);
    }
    this.photos = [];
    this.photoReach = 0;
    this.plate.scale.set(1, 1, 1);
    this.grid.visible = true;
    this.roofPhoto(null, null, northDeg);
    const list = (photo === null ? [] : Array.isArray(photo) ? [...photo] : [photo as GroundPhoto])
      .sort((a, b) => (b.east - b.west) * (b.north - b.south) - (a.east - a.west) * (a.north - a.south));
    if (!list.length) { this.setFade(this.fade); return; }
    const mid = this.bounds.getCenter(new THREE.Vector3());
    const textures: THREE.Texture[] = [];
    list.forEach((p, i) => {
      const tex = new THREE.CanvasTexture(p.image);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.anisotropy;
      textures.push(tex);
      const mat = nightMaterial(fading(new THREE.MeshStandardMaterial({ map: tex, alphaMap: this.fadeMap, roughness: 1, depthWrite: false })), this.night);
      this.fades.photo.push(mat);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(p.east - p.west, p.north - p.south), mat);
      mesh.name = i === 0 ? 'ground-photo' : `ground-photo-${i}`;
      mesh.rotation.set(-Math.PI / 2, 0, 0, 'YXZ');
      mesh.rotation.y = (-northDeg * Math.PI) / 180;
      const c = enuToPlan([(p.west + p.east) / 2, (p.south + p.north) / 2], northDeg, this.building.origin);
      mesh.position.set(c[0], this.heights.ground - 0.02, c[1]);
      // The wide layer first, the sharp one over it; the shadows over both.
      mesh.renderOrder = ORDER.photo + i * 0.1;
      this.photos.push(mesh);
      this.root.add(mesh);
      const half = Math.max(p.east - p.west, p.north - p.south) / 2;
      this.photoReach = Math.max(this.photoReach, Math.hypot(c[0] - mid.x, c[1] - mid.z) + half);
    });
    // The roof takes the sharpest real photo that covers all of it (layers run from the widest to the sharpest).
    const enu = this.building.footprint.map((p) => planToEnu(p, northDeg, this.building.origin));
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i]!;
      if (p.roof === false) continue;
      if (enu.every(([e, n]) => edgeFade((e - p.west) / (p.east - p.west), (n - p.south) / (p.north - p.south)) > 0.99)) { this.roofPhoto(p, textures[i]!, northDeg); break; }
    }
    // The navy reaches past the widest photo, so its faded rim lies on navy, not on nothing.
    const k = Math.max(1, (this.photoReach * 1.15) / this.groundRadius);
    this.plate.scale.set(k, 1, k);
    this.grid.visible = false;
    this.setFade(this.fade);
  }

  /** Whether the flat roof shows the photo from above now (tests). */
  get roofShowsPhoto(): boolean { return !!(this.flatRoof?.material as THREE.MeshStandardMaterial | undefined)?.map; }

  /** Lays `photo` (its texture `tex`) on the flat roof by where each corner lies on it; null puts the roofing back. */
  private roofPhoto(photo: GroundPhoto | null, tex: THREE.Texture | null, northDeg: number) {
    const roof = this.flatRoof;
    if (!roof) return;
    const m = roof.material as THREE.MeshStandardMaterial;
    const had = !!m.map;
    if (photo && tex) {
      const pos = roof.geometry.getAttribute('position') as THREE.BufferAttribute;
      const uv = roof.geometry.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const [e, n] = planToEnu([pos.getX(i), pos.getZ(i)], northDeg, this.building.origin);
        uv.setXY(i, (e - photo.west) / (photo.east - photo.west), (n - photo.south) / (photo.north - photo.south));
      }
      uv.needsUpdate = true;
      m.map = tex;
      m.color.setScalar(0.9);
    } else {
      m.map = null;
      m.color.set(LOOK.roof);
    }
    if (had !== !!m.map) m.needsUpdate = true;
  }

  private fade = 1;
  private nightK = 0;
  /** 1: the whole building shows; 0: nothing does. */
  setFade(s: number) {
    this.fade = s;
    const { above, rest, photo, plate } = fadeParts(s);
    for (const m of this.fades.above) m.opacity = above;
    for (const m of this.fades.rest) m.opacity = rest;
    for (const m of this.fades.photo) m.opacity = photo;
    for (const m of this.fades.plate) m.opacity = plate;
    // The home's floor outside the home's own box goes with the floors above: no stray piece of wall is left.
    (this.homeFacade.userData as { fc: FacadeUniforms }).fc.fcClipOut.value = above;
    // While the floors above are see-through their windows give way to the plain wall (no ghost of the window grid).
    if (this.aboveFacade) (this.aboveFacade.userData as { fc: FacadeUniforms }).fc.fcSolid.value = smooth(0.5, 1, above);
    this.edge.opacity = above * this.nightK * 0.85;
    if (this.sunShadow) this.sunShadow.opacity = above * (1 - this.nightK) * SUN_SHADOW.opacity;
    this.root.visible = s > 0.001;
  }

  /**
   * The windows' glow, 0 by day .. 0.9 at night (engine/index.ts). The home's own windows glow a little even by day.
   * The ground and roofs turn navy with it, the parapet's light edge comes up and the sun's shadow goes.
   */
  setGlow(g: number) {
    for (const m of this.facades) {
      const fc = (m.userData as { fc: FacadeUniforms }).fc;
      fc.fcGlow.value = g;
      fc.fcNight.value = g;
    }
    this.nightK = Math.min(1, Math.max(0, g / 0.9));
    this.night.value = this.nightK;
    this.setFade(this.fade);
  }

  /** The windows' glow now, for tests. */
  get glow(): number {
    return (this.homeFacade.userData as { fc: FacadeUniforms }).fc.fcGlow.value;
  }

  /** How far into the night the ground and roofs are, 0..1 (tests). */
  get nightness(): number { return this.night.value; }

  dispose() {
    this.setGround(null, 0);
    for (const t of this.textures) t.dispose();
    disposeObject(this.root);
  }
}
