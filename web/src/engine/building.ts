/**
 * The building around the home (docs/BUILDING.md "How it is drawn"): one clean volume per outline, its walls drawn
 * by one facade shader (a crisp window grid in real metres, frames, a taller ground floor with its entrance, about a
 * third of the windows lit at night), a parapet round a flat roof, the home's own floor in the same wall with accent
 * glass and the rooms glowing inside, a soft contact shadow, and the navy ground (docs/TOUR.md "How the pages take
 * it on") with its photo from above fading into the sky at the edge. About fifteen draw calls, one shader for every
 * wall, no shadow pass; `setFade` runs the fly-in's fade.
 */
import * as THREE from 'three';
import type { Building, LayoutRoom } from '../../../shared/contract';
import { edgeFade, type GroundPhoto } from '../lib/aerial';
import { buildingHeights, enuToPlan, homeMiddle, type P2 } from '../lib/building';
import {
  bayWidth, buildingSeed, contactShadow, edgeNormal, facadeOf, offsetRing, PARAPET_M, PARAPET_T, roofShade, shadeSize, windowTable,
  type Facade,
} from '../lib/facade';
import { buildBuildingGrid, buildPlate } from './blueprint';
import { disposeObject } from './build';

const ACCENT = '#4d9bff';
/** A light warm render, anthracite frames, a dark bitumen roof behind the parapet, a slate pitched roof. */
const LOOK = { wall: '#ddd7cb', frame: '#3a3e43', warm: '#ffb769', roof: '#7a7c7e', slate: '#5a5f66', coping: '#cfccc6' } as const;
/** How far the contact shadow reaches from the walls, metres. */
const SHADOW_REACH = 5;
/** Draw order of what lies on the ground (none writes depth): the plate, the photo's layers, the contact shadow. */
const ORDER = { plate: -3, photo: -2.5, shadow: -2 } as const;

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
varying vec4 vFacade;
struct FacadeLook { vec3 color; float rough; vec3 glow; };
// A box's coverage of this pixel: r = (x0, y0, x1, y1) metres, w = metres a pixel (soft edges, never a jagged one).
float fcBox(vec2 p, vec4 r, vec2 w) {
  vec2 a = smoothstep(r.xy - w, r.xy + w, p) * (1.0 - smoothstep(r.zw - w, r.zw + w, p));
  return a.x * a.y;
}
FacadeLook facadeLook() {
  vec2 cell = floor(vFacade.xy);
  vec2 size = vFacade.zw;
  vec2 m = (vFacade.xy - cell) * size;
  vec2 px = max(fwidth(vFacade.xy) * size, vec2(1e-4));
  ivec2 at = clamp(ivec2(cell), ivec2(0), textureSize(fcCells, 0) - 1);
  vec4 c = texelFetch(fcCells, at, 0);
  float kind = floor(c.b * 255.0 + 0.5);
  float lit = c.r, tone = c.g;
  float W = size.x, H = size.y;
  float ground = at.y == 0 ? 1.0 : 0.0;
  vec3 wall = fcWall;
  // A darker plinth on the ground floor, a faint line at every floor slab above it.
  wall *= 1.0 - 0.3 * ground * (1.0 - smoothstep(0.5 - px.y, 0.5 + px.y, m.y));
  wall *= 1.0 - 0.06 * (1.0 - ground) * (1.0 - smoothstep(0.07 - px.y, 0.07 + px.y, m.y));
  // The opening: a shop window on the ground floor, the door in the entrance bay, a window above.
  vec4 r;
  if (kind > 2.5) { float w = min(W * 0.74, 2.4); r = vec4((W - w) * 0.5, H * 0.16, (W + w) * 0.5, H * 0.86); }
  else if (kind > 1.5) { float w = min(W * 0.5, 1.6); r = vec4((W - w) * 0.5, 0.0, (W + w) * 0.5, H * 0.8); }
  else { float w = min(W * 0.56, 1.7); r = vec4((W - w) * 0.5, H * 0.3, (W + w) * 0.5, H * 0.82); }
  float has = (kind > 0.5 && kind < 1.5) ? 0.0 : 1.0;
  const float ft = 0.07;
  float open = fcBox(m, r, px) * has;
  float glass = fcBox(m, r + vec4(ft, ft, -ft, -ft), px) * has;
  float mid = (r.x + r.z) * 0.5;
  float mullion = (r.z - r.x) > 1.2 ? fcBox(m, vec4(mid - 0.03, r.y, mid + 0.03, r.w), px) : 0.0;
  float transom = kind > 1.5 ? fcBox(m, vec4(r.x, r.w - 0.52, r.z, r.w - 0.46), px) : 0.0;
  glass *= (1.0 - mullion) * (1.0 - transom);
  // Glass shows the sky, lighter at the top, each window a little different (curtains, blinds); the head's shadow.
  float sky = clamp((m.y - r.y) / max(r.w - r.y, 0.1), 0.0, 1.0);
  vec3 g = mix(vec3(0.045, 0.06, 0.08), vec3(0.3, 0.37, 0.45), 0.25 + 0.4 * tone * tone + 0.35 * sky);
  g = mix(g, fcAccent * 0.55, fcHome * 0.7);
  g *= 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.18, r.w - ft - m.y));
  vec3 col = mix(mix(wall, fcFrame, open), g, glass);
  float on = max(lit, fcHome);
  // Lit windows are warm, some a little whiter; the home's own floor glows in the accent by day, warm with a hint of
  // it at night.
  vec3 warm = mix(fcWarm, vec3(1.0, 0.86, 0.68), tone * 0.6) * 1.15;
  warm = mix(warm, mix(fcAccent, warm, fcNight * 0.7), fcHome);
  vec3 glow = warm * (on * fcGlow * glass);
  // At night the walls keep a faint navy, so the building reads against the dark ground.
  glow += vec3(0.010, 0.016, 0.034) * fcNight * (1.0 - glass);
  // Far away a window is a few pixels: the bay's average colour and light, so nothing shimmers.
  float area = has * (r.z - r.x) * (r.w - r.y) / max(W * H, 1e-3);
  float far = smoothstep(0.3, 0.8, max(px.x, px.y));
  col = mix(col, mix(wall, mix(fcFrame, g, 0.75), area), far);
  glow = mix(glow, warm * (on * fcGlow * area * 0.75), far);
  return FacadeLook(col, mix(0.92, 0.3, glass), glow);
}
`;

/** One function for every facade material, so they all share one program; each brings its own uniforms. */
function facadeShader(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, (this.userData as { fc: FacadeUniforms }).fc);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nvarying vec4 vFacade;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFacade = facade;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FACADE_HEAD}`)
    .replace('#include <color_fragment>', '#include <color_fragment>\nFacadeLook fc = facadeLook();\ndiffuseColor.rgb = fc.color;')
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
  };
  m.userData = { fc };
  m.onBeforeCompile = facadeShader;
  return m;
}

/** The window table as a texture: one texel per bay and floor, read exactly (no filtering). */
function cellsTexture(f: Facade, levels: number, seed: number, homeFloor: number): THREE.DataTexture {
  const t = new THREE.DataTexture(windowTable(f, levels, seed, homeFloor), f.columns, levels);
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
 * window table's), y the floor counted from the ground, z one bay's width and w one floor's height, metres.
 */
function wallGeometry(f: Facade, y0: number, y1: number, ground: number, levelHeight: number): THREE.BufferGeometry {
  const pos: number[] = [], fac: number[] = [], index: number[] = [];
  const v0 = (y0 - ground) / levelHeight, v1 = (y1 - ground) / levelHeight;
  for (const e of f.edges) {
    const n = edgeNormal(e.a, e.b);
    quad(pos, index, [
      new THREE.Vector3(e.a[0], y0, e.a[1]), new THREE.Vector3(e.b[0], y0, e.b[1]),
      new THREE.Vector3(e.b[0], y1, e.b[1]), new THREE.Vector3(e.a[0], y1, e.a[1]),
    ], new THREE.Vector3(n[0], 0, n[1]));
    const u1 = e.u0 + Math.max(1, e.bays), w = bayWidth(e);
    fac.push(e.u0, v0, w, levelHeight, u1, v0, w, levelHeight, u1, v1, w, levelHeight, e.u0, v1, w, levelHeight);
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

/** A flat geometry's uv set to where it lies in the plan square `box` (row 0 at min z, as the shade tables run). */
function mapToSquare(g: THREE.BufferGeometry, box: [number, number, number, number]): THREE.BufferGeometry {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) - box[0]) / (box[2] - box[0]);
    uv[i * 2 + 1] = (pos.getZ(i) - box[1]) / (box[3] - box[1]);
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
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

/** What the fly-in fades: the floors above go first, then the home's floor, the floors below and the ground. */
type Fades = { above: THREE.Material[]; rest: { m: THREE.Material; full: number }[] };

export class BuildingView {
  readonly root = new THREE.Group();
  /** What a tap goes inside by: the home's floor and the glowing rooms. */
  readonly pickables: THREE.Object3D[] = [];
  readonly bounds: THREE.Box3;
  /** How far the ground reaches from the building without a photo, metres. */
  readonly groundRadius: number;
  private readonly fades: Fades = { above: [], rest: [] };
  private readonly facades: THREE.MeshStandardMaterial[] = [];
  private readonly homeFacade: THREE.MeshStandardMaterial;
  private readonly textures: THREE.Texture[] = [];
  private readonly heights: ReturnType<typeof buildingHeights>;
  private readonly facade: Facade;
  /** The walls' top: the parapet's on a flat roof, else the ridge. */
  private readonly top: number;
  /** The middle of the rooms on the plan. */
  private readonly home: P2;
  private readonly plate: THREE.Mesh;
  private readonly fadeMap: THREE.DataTexture;
  private photos: THREE.Mesh[] = [];
  /** The faint 5 m grid: on the plain navy only; a photo from above has its own streets. */
  private grid!: THREE.Object3D;
  private photoReach = 0;

  constructor(private readonly building: Building, rooms: LayoutRoom[], private readonly anisotropy: number) {
    this.root.name = 'building';
    const b = building;
    const h = this.heights = buildingHeights(b);
    const f = this.facade = facadeOf(b.footprint, b.holes ?? []);
    const rings = f.rings;
    const cells = cellsTexture(f, b.levels, buildingSeed(b.footprint), b.floor);
    this.textures.push(cells);
    const add = <T extends THREE.Object3D>(o: T, name: string): T => {
      o.name = name;
      this.root.add(o);
      return o;
    };
    const walls = (y0: number, y1: number, m: THREE.MeshStandardMaterial) => {
      this.facades.push(m);
      return new THREE.Mesh(wallGeometry(f, y0, y1, h.ground, b.levelHeight), m);
    };

    if (h.below) {
      const m = facadeMaterial(cells, false);
      this.fades.rest.push({ m, full: 1 });
      add(walls(h.below[0], h.below[1], m), 'below');
    }
    // The home's floor is part of the same wall, opaque: accent glass, lit from inside, outlined top and bottom.
    const homeMat = this.homeFacade = facadeMaterial(cells, true);
    this.fades.rest.push({ m: homeMat, full: 1 });
    const band = add(walls(h.home[0], h.home[1], homeMat), 'home-floor');
    const line = fading(new THREE.LineBasicMaterial({ color: ACCENT }));
    this.fades.rest.push({ m: line, full: 1 });
    add(new THREE.LineSegments(outline(rings, h.home[0] + 0.02), line), 'home-floor-base');
    add(new THREE.LineSegments(outline(rings, h.home[1] - 0.02), line), 'home-floor-top');

    const glow = fading(new THREE.MeshStandardMaterial({ color: ACCENT, emissive: ACCENT, emissiveIntensity: 0.55, roughness: 0.6 }));
    this.fades.rest.push({ m: glow, full: 1 });
    const blockHeight = b.levelHeight - 0.5;
    for (const r of rooms) {
      const pts = (r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      if (pts.length < 3) continue;
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: blockHeight, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      this.pickables.push(add(new THREE.Mesh(geo, glow), `home:${r.id}`));
    }
    this.pickables.push(band);
    for (const o of this.pickables) o.userData = { kind: 'building-home' };

    if (h.above) {
      const m = facadeMaterial(cells, false);
      this.fades.above.push(m);
      add(walls(h.above[0], h.above[1], m), 'above');
    }
    // The roof is above the home even on the top floor: it goes first.
    if (b.roof === 'pitched' && !b.holes?.length) {
      const roofMat = fading(new THREE.MeshStandardMaterial({ color: LOOK.slate, roughness: 0.85, side: THREE.DoubleSide }));
      this.fades.above.push(roofMat);
      const { sides, ridge } = pitchedSides(rings[0]!, h.eaves, h.top);
      add(new THREE.Mesh(sides, roofMat), 'roof');
      add(new THREE.Mesh(capGeometry(ridge, [], h.top), roofMat), 'roof-top');
      this.top = h.top;
    } else {
      // The roof behind the parapet: darker in the corner along it, faint patches of roofing (lib/facade.ts roofShade).
      const sq = this.square(b.footprint, 0);
      const n = shadeSize(b.footprint.length + (b.holes ?? []).reduce((k, r) => k + r.length, 0));
      const shade = roofShade(b.footprint, b.holes ?? [], sq, n, buildingSeed(b.footprint));
      const shadeTex = greyTexture(shade, n);
      this.textures.push(shadeTex);
      const roofMat = fading(new THREE.MeshStandardMaterial({ color: LOOK.roof, map: shadeTex, roughness: 0.97 }));
      const trimMat = fading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
      this.fades.above.push(roofMat, trimMat);
      add(new THREE.Mesh(mapToSquare(capGeometry(b.footprint, b.holes ?? [], h.eaves + 0.03), sq), roofMat), 'roof');
      add(new THREE.Mesh(parapetGeometry(rings, h.eaves), trimMat), 'parapet');
      this.top = h.eaves + PARAPET_M;
    }

    this.bounds = new THREE.Box3();
    for (const [x, z] of b.footprint) this.bounds.expandByPoint(new THREE.Vector3(x, h.ground, z)).expandByPoint(new THREE.Vector3(x, this.top, z));
    const size = this.bounds.getSize(new THREE.Vector3());
    this.groundRadius = Math.max(80, Math.hypot(size.x, size.z) * 1.6);
    const mid = this.bounds.getCenter(new THREE.Vector3());

    // The building's soft shadow on the ground at its foot: dark under the walls, gone 5 m out.
    const sbox = this.square(b.footprint, SHADOW_REACH);
    const sq = sbox[2] - sbox[0];
    const px = shadeSize(b.footprint.length, 160);
    const shadowTex = alphaTexture(contactShadow(b.footprint, b.holes ?? [], sbox, px, SHADOW_REACH), px);
    this.textures.push(shadowTex);
    const shadowMat = fading(new THREE.MeshBasicMaterial({ color: '#000000', alphaMap: shadowTex, depthWrite: false }));
    this.fades.rest.push({ m: shadowMat, full: 1 });
    const shadowGeo = new THREE.PlaneGeometry(sq, sq);
    shadowGeo.rotateX(-Math.PI / 2);
    // The plane's v runs from the far (min z) edge at the top of the texture: flip so row 0 is min z.
    const uv = shadowGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    const shadow = add(new THREE.Mesh(shadowGeo, shadowMat), 'contact-shadow');
    shadow.position.set(mid.x, h.ground - 0.01, mid.z);
    shadow.renderOrder = ORDER.shadow;

    // The ground is the app's navy (docs/TOUR.md "How the pages take it on"): a plate whose rim fades into the page,
    // with a faint 5 m grid round the building. Neither writes depth, so the photo from above simply lies on top.
    const plate = this.plate = add(buildPlate(this.groundRadius, h.ground - 0.03), 'ground');
    plate.position.x = mid.x;
    plate.position.z = mid.z;
    plate.renderOrder = ORDER.plate;
    const grid = add(buildBuildingGrid({ minX: this.bounds.min.x, maxX: this.bounds.max.x, minZ: this.bounds.min.z, maxZ: this.bounds.max.z }, h.ground - 0.025), 'building-grid');
    for (const o of [plate, grid]) this.fades.rest.push({ m: (o as THREE.Mesh).material as THREE.Material, full: 1 });
    this.grid = grid;
    this.fadeMap = edgeFadeTexture();
    this.textures.push(this.fadeMap);
    this.home = homeMiddle(rooms);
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
    const above = smooth(0, 0.4, smooth(0.4, 1, this.fade));
    const rest = smooth(0, 0.4, smooth(0, 0.6, this.fade));
    return h.ground + (h.home[1] - h.ground) * rest + (this.top - h.home[1]) * above * rest;
  }

  /**
   * The photo from above, pinned at the building's origin and turned by north: a wide layer and a sharp one over it
   * (any order), each fading into the sky at its edge. Null or none takes it away.
   */
  setGround(photo: GroundPhoto | readonly GroundPhoto[] | null, northDeg: number) {
    for (const mesh of this.photos) {
      this.root.remove(mesh);
      const m = mesh.material as THREE.MeshStandardMaterial;
      this.fades.rest = this.fades.rest.filter((f) => f.m !== m);
      m.map?.dispose();
      disposeObject(mesh);
    }
    this.photos = [];
    this.photoReach = 0;
    this.plate.scale.set(1, 1, 1);
    this.grid.visible = true;
    const list = (photo === null ? [] : Array.isArray(photo) ? [...photo] : [photo as GroundPhoto])
      .sort((a, b) => (b.east - b.west) * (b.north - b.south) - (a.east - a.west) * (a.north - a.south));
    if (!list.length) return;
    const mid = this.bounds.getCenter(new THREE.Vector3());
    list.forEach((p, i) => {
      const tex = new THREE.CanvasTexture(p.image);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.anisotropy;
      const mat = fading(new THREE.MeshStandardMaterial({ map: tex, alphaMap: this.fadeMap, roughness: 1, depthWrite: false }));
      this.fades.rest.push({ m: mat, full: 1 });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(p.east - p.west, p.north - p.south), mat);
      mesh.name = i === 0 ? 'ground-photo' : `ground-photo-${i}`;
      mesh.rotation.set(-Math.PI / 2, 0, 0, 'YXZ');
      mesh.rotation.y = (-northDeg * Math.PI) / 180;
      const c = enuToPlan([(p.west + p.east) / 2, (p.south + p.north) / 2], northDeg, this.building.origin);
      mesh.position.set(c[0], this.heights.ground - 0.02, c[1]);
      // The wide layer first, the sharp one over it; the contact shadow over both.
      mesh.renderOrder = ORDER.photo + i * 0.1;
      this.photos.push(mesh);
      this.root.add(mesh);
      const half = Math.max(p.east - p.west, p.north - p.south) / 2;
      this.photoReach = Math.max(this.photoReach, Math.hypot(c[0] - mid.x, c[1] - mid.z) + half);
    });
    // The navy reaches past the widest photo, so its faded rim lies on navy, not on nothing.
    const k = Math.max(1, (this.photoReach * 1.15) / this.groundRadius);
    this.plate.scale.set(k, 1, k);
    this.grid.visible = false;
    this.setFade(this.fade);
  }

  private fade = 1;
  /** 1: the whole building shows; 0: nothing does. */
  setFade(s: number) {
    this.fade = s;
    const above = smooth(0.4, 1, s), rest = smooth(0, 0.6, s);
    for (const m of this.fades.above) m.opacity = above;
    for (const { m, full } of this.fades.rest) m.opacity = rest * full;
    this.root.visible = s > 0.001;
  }

  /** The windows' glow, 0 by day .. 1 at night. The home's own floor glows a little even by day. */
  setGlow(g: number) {
    for (const m of this.facades) {
      const fc = (m.userData as { fc: FacadeUniforms }).fc;
      fc.fcGlow.value = m === this.homeFacade ? Math.max(g, 0.35) : g;
      fc.fcNight.value = g;
    }
  }

  /** The windows' glow now, for tests. */
  get glow(): number {
    const other = this.facades.find((m) => m !== this.homeFacade);
    return other ? (other.userData as { fc: FacadeUniforms }).fc.fcGlow.value : 0;
  }

  dispose() {
    this.setGround(null, 0);
    for (const t of this.textures) t.dispose();
    disposeObject(this.root);
  }
}
