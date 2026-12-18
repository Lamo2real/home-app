/**
 * The tour's blueprint look in 3D (docs/TOUR.md "Performance", "The grid backdrop", "Whole home"): the shared unlit
 * materials, the edge lines of each wall, floor, piece of furniture and lamp, the ground grid and the soft ring.
 *
 * A part in blueprint keeps its meshes and geometry; only their material is swapped for one shared additive
 * `MeshBasicMaterial` (no light, no depth write, no shadow), and one merged `LineSegments` of its edges shows. Edges are
 * built once per part and kept on it, so a layout edit (which rebuilds the parts it touched) is the only thing that
 * builds them again. Lights are never hidden or added here: a change in the number of lights would rebuild every
 * shader, so lamps in blueprint keep their light and only their meshes change.
 */
import * as THREE from 'three';
import { shareMaterial } from './build';
import type { TourPart } from './layout-view';

/** `--bp`, `--bp-edge` and `--accent` in app.css (docs/TOUR.md "Colour tokens"). */
export const BP = { fill: '#1e6bff', edge: '#6fb6ff', ring: '#4d9bff' } as const;

/** Opacity of the blueprint fill on walls, furniture and lamps, and on floors (which read as the plan's blue). */
export const FILL_OPACITY = 0.14;
export const FLOOR_OPACITY = 0.42;
export const EDGE_OPACITY = 0.78;
/** Furniture and lamps outline softer than walls and floors, so their many small edges never add up to white. */
export const SOFT_EDGE_OPACITY = 0.35;
/** A mesh at most this thick on two of its three sides (a leg, a lamp stem, a rail) draws nothing in blueprint, m. */
export const THIN = 0.06;
/** A piece of furniture with more pieces than this that are not thin (a full bookshelf) is one box in blueprint. */
export const COMPLEX_MESHES = 12;
/**
 * How strong the blueprint is on the rest of the home while one room is presented (docs/TOUR.md "01 … R, one room"):
 * the fill and the edges of the parts that are not the room fade to these, so the real room is the focus.
 */
export const FOCUS_FILL = 0.35;
export const FOCUS_EDGE = 0.6;
/** The other rooms' floors fade further: a big blue floor in front of the room would pull the eye most. */
export const FOCUS_FLOOR = 0.25;
/** Faces meeting at more than this angle draw an edge (a rounded box's steps of 30° do). */
const EDGE_ANGLE = 25;

/**
 * Light added on top. The tour clears the canvas to opaque navy (engine/index.ts), so adding colour never leaves a
 * see-through pixel brighter than its alpha (WebKit draws those in false colours).
 */
const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false } as const;

let mats: {
  fill: THREE.MeshBasicMaterial; floor: THREE.MeshBasicMaterial; edge: THREE.LineBasicMaterial; softEdge: THREE.LineBasicMaterial;
  glowFill: THREE.MeshBasicMaterial; glowEdge: THREE.LineBasicMaterial;
} | null = null;

/**
 * The shared blueprint materials, made once for the whole app. `glowFill` and `glowEdge` carry the fill-in: the same
 * shaders as `fill` and `edge` (only their opacity moves), so a fill compiles nothing.
 */
export function blueprintMaterials() {
  if (mats) return mats;
  const fill = shareMaterial(new THREE.MeshBasicMaterial({ color: BP.fill, opacity: FILL_OPACITY, side: THREE.DoubleSide, ...additive }));
  const floor = shareMaterial(new THREE.MeshBasicMaterial({ color: BP.fill, opacity: FLOOR_OPACITY, side: THREE.DoubleSide, ...additive }));
  const edge = shareMaterial(new THREE.LineBasicMaterial({ color: BP.edge, opacity: EDGE_OPACITY, ...additive }));
  // The same shader as `edge`: only its opacity differs.
  const softEdge = shareMaterial(new THREE.LineBasicMaterial({ color: BP.edge, opacity: SOFT_EDGE_OPACITY, ...additive }));
  const glowFill = shareMaterial(new THREE.MeshBasicMaterial({
    color: BP.fill, opacity: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, ...additive,
  }));
  const glowEdge = shareMaterial(new THREE.LineBasicMaterial({ color: BP.edge, opacity: 0, ...additive }));
  mats = { fill, floor, edge, softEdge, glowFill, glowEdge };
  return mats;
}

/**
 * How strong the blueprint is, 0..1 of its own opacities: `fill` for the fill on walls and furniture, `edge` for the
 * edge lines, `floor` for the floors (`fill` unless given). One value for every part in blueprint (opacity only:
 * nothing compiles).
 */
export function setBlueprintStrength(fill: number, edge: number, floor = fill) {
  const b = blueprintMaterials();
  const k = (n: number) => Math.max(0, Math.min(1, n));
  b.fill.opacity = FILL_OPACITY * k(fill);
  b.floor.opacity = FLOOR_OPACITY * k(floor);
  b.edge.opacity = EDGE_OPACITY * k(edge);
  b.softEdge.opacity = SOFT_EDGE_OPACITY * k(edge);
}

/** The edge material of a part: walls and floors draw strong lines, furniture and lamps soft ones. */
const edgeMaterialFor = (kind: TourPart['kind']) => (kind === 'wall' || kind === 'floor' || kind === 'slab' ? blueprintMaterials().edge : blueprintMaterials().softEdge);

/** Whether a material is one of the blueprint ones (tests, and the engine's own checks). */
export function isBlueprint(m: THREE.Material | THREE.Material[] | undefined): boolean {
  if (!m || Array.isArray(m)) return false;
  const b = blueprintMaterials();
  return m === b.fill || m === b.floor || m === b.glowFill;
}

/** How a part looks: its real materials, blueprint, or not drawn at all (lamps on the plan). */
export type Look = 'real' | 'blueprint' | 'hidden';

type Saved = { material: THREE.Material | THREE.Material[]; cast: boolean; receive: boolean; visible: boolean };

const isMesh = (o: THREE.Object3D): o is THREE.Mesh => (o as THREE.Mesh).isMesh === true;
/** Meshes the look changes: not the shadow-only stand-ins, the selection outline or the look's own pieces. */
const ownMesh = (o: THREE.Object3D): o is THREE.Mesh =>
  isMesh(o) && !o.userData.shadowOnly && !o.userData.outline && !o.userData.bpOwn;
/** A lamp's glow (pool, wash, halo): the engine decides when it shows in the real look. */
const isGlow = (o: THREE.Object3D) => !!o.userData.decor && !o.userData.shadowOnly;
const isGlass = (o: THREE.Object3D) => o.userData.kind === 'window';

const box = new THREE.Box3();
const size = new THREE.Vector3();

/** A mesh's size in its part's frame (`inv`: the part's world matrix inverted). */
function sizeIn(m: THREE.Mesh, inv: THREE.Matrix4): THREE.Vector3 {
  if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
  box.copy(m.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
  return box.getSize(size);
}

/** Thin on two of its three sides: a leg, a stem, a rail (THIN). Worked out once per mesh. */
function isThin(m: THREE.Mesh, inv: THREE.Matrix4): boolean {
  const got = m.userData.bpThin as boolean | undefined;
  if (got !== undefined) return got;
  const s = sizeIn(m, inv);
  const thin = [s.x, s.y, s.z].filter((n) => n < THIN).length >= 2;
  m.userData.bpThin = thin;
  return thin;
}

/**
 * Whether a part is drawn in blueprint as one box: furniture whose kind asks for it (a plant, build.ts
 * BOXED_IN_BLUEPRINT), or with more than COMPLEX_MESHES pieces that are not thin (a full bookshelf).
 */
export function isComplex(part: TourPart): boolean {
  if (part.kind !== 'furniture') return false;
  const got = part.obj.userData.bpComplex as boolean | undefined;
  if (got !== undefined) return got;
  part.obj.updateWorldMatrix(true, true);
  const inv = part.obj.matrixWorld.clone().invert();
  const solid = meshesOf(part.obj).filter((m) => !isGlow(m) && !isGlass(m) && !isThin(m, inv));
  const complex = !!part.obj.userData.bpBoxed || solid.length > COMPLEX_MESHES;
  part.obj.userData.bpComplex = complex;
  return complex;
}

/** The part's meshes as one box in its own frame (for a complex part in blueprint): a fill mesh and its 12 edges. */
function boxProxy(part: THREE.Object3D): THREE.Mesh | null {
  const got = part.userData.bpBox as THREE.Mesh | null | undefined;
  if (got !== undefined) return got;
  part.updateWorldMatrix(true, true);
  const inv = part.matrixWorld.clone().invert();
  const all = new THREE.Box3();
  for (const m of meshesOf(part)) {
    if (isGlow(m)) continue;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    all.union(box.copy(m.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)));
  }
  if (all.isEmpty()) { part.userData.bpBox = null; return null; }
  const s = all.getSize(new THREE.Vector3());
  const c = all.getCenter(new THREE.Vector3());
  const geo = new THREE.BoxGeometry(Math.max(s.x, 0.01), Math.max(s.y, 0.01), Math.max(s.z, 0.01));
  const proxy = new THREE.Mesh(geo, blueprintMaterials().fill);
  proxy.position.copy(c);
  proxy.name = 'bp-box';
  proxy.userData = { decor: true, bpOwn: true };
  proxy.raycast = () => {};
  proxy.visible = false;
  proxy.renderOrder = 3;
  part.add(proxy);
  part.userData.bpBox = proxy;
  return proxy;
}

function meshesOf(part: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  part.traverse((o) => {
    if (o.userData.outline) return;
    if (ownMesh(o)) out.push(o);
  });
  return out;
}

/**
 * The part's edges, merged into one LineSegments in the part's own frame; null when it has nothing to outline. Thin
 * meshes of furniture and lamps are left out; a complex part outlines its one box.
 */
function buildEdges(p: TourPart): THREE.LineSegments | null {
  const part = p.obj;
  part.updateWorldMatrix(true, true);
  const inv = part.matrixWorld.clone().invert();
  const rel = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const chunks: Float32Array[] = [];
  let total = 0;
  const small = p.kind === 'furniture' || p.kind === 'fixture';
  const proxy = isComplex(p) ? boxProxy(part) : null;
  const sources = proxy ? [proxy] : meshesOf(part);
  for (const m of sources) {
    if (!proxy && (isGlow(m) || (small && isThin(m, inv)))) continue;
    const e = new THREE.EdgesGeometry(m.geometry, EDGE_ANGLE);
    const pos = e.getAttribute('position') as THREE.BufferAttribute;
    rel.multiplyMatrices(inv, m.matrixWorld);
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rel);
      out[i * 3] = v.x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = v.z;
    }
    e.dispose();
    chunks.push(out);
    total += out.length;
  }
  if (!total) return null;
  const all = new Float32Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(all, 3));
  const lines = new THREE.LineSegments(geo, edgeMaterialFor(p.kind));
  lines.name = 'bp-edges';
  lines.userData = { decor: true, bpOwn: true };
  lines.raycast = () => {};
  lines.visible = false;
  lines.renderOrder = 4;
  return lines;
}

/**
 * The part's edge lines: built the first time they are asked for, then kept on the part (a rebuilt part is a new
 * object, so the cache follows the layout). `null` when the part has no faces or edges are off for it.
 */
export function partEdges(p: TourPart, build = true): THREE.LineSegments | null {
  const part = p.obj;
  const got = part.userData.bpEdges as THREE.LineSegments | null | undefined;
  if (got !== undefined || !build) return got ?? null;
  const lines = buildEdges(p);
  if (lines) part.add(lines);
  part.userData.bpEdges = lines;
  return lines;
}

function save(m: THREE.Mesh): Saved {
  let s = m.userData.bpSaved as Saved | undefined;
  if (!s) {
    s = { material: m.material, cast: m.castShadow, receive: m.receiveShadow, visible: m.visible };
    m.userData.bpSaved = s;
  }
  return s;
}

/**
 * Gives a part a look. `edges`: whether it outlines in blueprint (the low quality path has none on furniture and
 * lamps). Floors take the stronger floor fill. Returns whether anything changed.
 */
export function setLook(part: TourPart, look: Look, edges: boolean): boolean {
  const cur = (part.obj.userData.bpLook as Look | undefined) ?? 'real';
  if (cur === look) return false;
  part.obj.userData.bpLook = look;
  const b = blueprintMaterials();
  const fill = part.kind === 'floor' ? b.floor : b.fill;
  const small = part.kind === 'furniture' || part.kind === 'fixture';
  const complex = isComplex(part);
  const proxy = complex ? boxProxy(part.obj) : null;
  if (proxy) proxy.visible = look === 'blueprint';
  part.obj.updateWorldMatrix(true, true);
  const inv = part.obj.matrixWorld.clone().invert();
  for (const m of meshesOf(part.obj)) {
    if (look === 'real') {
      const s = m.userData.bpSaved as Saved | undefined;
      if (!s) continue;
      m.material = s.material; m.castShadow = s.cast; m.receiveShadow = s.receive;
      // A lamp's glows show again when the engine applies its light.
      if (!isGlow(m)) m.visible = s.visible;
      delete m.userData.bpSaved;
      continue;
    }
    const s = save(m);
    if (look === 'hidden' || isGlow(m) || isGlass(m) || part.kind === 'slab') { m.visible = false; continue; }
    m.material = fill;
    // Same flags on every mesh with the shared material: three would switch its shader per mesh otherwise.
    m.castShadow = false; m.receiveShadow = false;
    // A complex part shows its one box instead; a leg or a stem draws nothing in blueprint.
    m.visible = s.visible && !complex && !(small && isThin(m, inv));
  }
  const lines = partEdges(part, look === 'blueprint' && edges);
  if (lines) { lines.visible = look === 'blueprint' && edges; lines.material = edgeMaterialFor(part.kind); }
  setGlow(part, false);
  return true;
}

/** The part's look now. */
export const lookOf = (part: TourPart): Look => (part.obj.userData.bpLook as Look | undefined) ?? 'real';

/**
 * A blue overlay on a part while it fills in or goes back to blueprint: every mesh drawn again in `glowFill` over its
 * real self, and the edges in `glowEdge`. The overlay meshes share the mesh's geometry and are kept for the next fill.
 */
export function setGlow(part: TourPart, on: boolean) {
  const b = blueprintMaterials();
  part.obj.userData.bpGlow = on;
  for (const m of meshesOf(part.obj)) {
    if (isGlow(m) || isGlass(m)) continue;
    let o = m.userData.bpOverlay as THREE.Mesh | undefined;
    if (!o) {
      if (!on) continue;
      o = new THREE.Mesh(m.geometry, b.glowFill);
      o.name = 'bp-glow';
      o.userData = { decor: true, bpOwn: true };
      o.raycast = () => {};
      o.renderOrder = 3;
      m.add(o);
      m.userData.bpOverlay = o;
    }
    o.visible = on && m.visible;
  }
  const lines = partEdges(part, false);
  if (lines) {
    if (on) { lines.material = b.glowEdge; lines.visible = true; }
    else { lines.material = edgeMaterialFor(part.kind); lines.visible = lookOf(part) === 'blueprint' && lines.visible; }
  }
}

/** How strong the fill-in overlay is now (0..1 of its own scale): one value for every part filling at once. */
export function setGlowStrength(k: number) {
  const b = blueprintMaterials();
  b.glowFill.opacity = Math.max(0, Math.min(1, k));
  b.glowEdge.opacity = EDGE_OPACITY * Math.max(0, Math.min(1, k / 0.7));
}

// ---------- the ground grid (docs/TOUR.md "The grid backdrop") ----------

/** The home's footprint on the plan, metres. */
export type Footprint = { minX: number; maxX: number; minZ: number; maxZ: number };

/** The grid fades to nothing this far from the home, metres. */
export const GRID_REACH = 12;
/** A stronger line every this many metres. */
export const GRID_MAJOR = 5;
/**
 * The line colour (linear RGB) and its strength: the grid is drawn over a see-through canvas on Home, so it fades by
 * alpha with normal blending, not by adding light.
 */
const GRID_RGB = [0.14, 0.33, 1] as const;
const GRID_MINOR_ALPHA = 0.3;
const GRID_MAJOR_ALPHA = 0.55;

/** Distance from a plan point to the footprint (0 inside it). */
function outside(f: Footprint, x: number, z: number) {
  const dx = Math.max(f.minX - x, 0, x - f.maxX);
  const dz = Math.max(f.minZ - z, 0, z - f.maxZ);
  return Math.hypot(dx, dz);
}

/** How strong the grid is at a distance from the home: 1 under it, smoothly to 0 at GRID_REACH. */
export function gridFade(d: number, reach = GRID_REACH): number {
  const t = Math.max(0, Math.min(1, d / reach));
  return 1 - t * t * (3 - 2 * t);
}

/**
 * The grid's line segments: `cell`-metre cells on whole multiples of it (1 m under the home), a major line every
 * `major` metres, out to `reach` round the footprint. Each line is cut into one-cell pieces so the fade follows the
 * distance from the footprint. Pure: positions (x, y, z per point, two points a segment) and colours (r, g, b, a per
 * point). `strength` scales the alpha (the building's ground grid is fainter).
 */
export function gridSegments(f: Footprint, y: number, reach = GRID_REACH, cell = 1, major = GRID_MAJOR, strength = 1) {
  const i0 = Math.floor((f.minX - reach) / cell), i1 = Math.ceil((f.maxX + reach) / cell);
  const j0 = Math.floor((f.minZ - reach) / cell), j1 = Math.ceil((f.maxZ + reach) / cell);
  const every = Math.max(1, Math.round(major / cell));
  const pos: number[] = [];
  const col: number[] = [];
  const point = (x: number, z: number, isMajor: boolean) => {
    const k = gridFade(outside(f, x, z), reach);
    pos.push(x, y, z);
    col.push(GRID_RGB[0], GRID_RGB[1], GRID_RGB[2], k * strength * (isMajor ? GRID_MAJOR_ALPHA : GRID_MINOR_ALPHA));
  };
  const seg = (ax: number, az: number, bx: number, bz: number, isMajor: boolean) => {
    // A piece faded out at both ends draws nothing: leave it out.
    if (gridFade(outside(f, ax, az), reach) <= 0 && gridFade(outside(f, bx, bz), reach) <= 0) return;
    point(ax, az, isMajor); point(bx, bz, isMajor);
  };
  const onMajor = (i: number) => ((i % every) + every) % every === 0;
  for (let i = i0; i <= i1; i++) for (let j = j0; j < j1; j++) seg(i * cell, j * cell, i * cell, (j + 1) * cell, onMajor(i));
  for (let j = j0; j <= j1; j++) for (let i = i0; i < i1; i++) seg(i * cell, j * cell, (i + 1) * cell, j * cell, onMajor(j));
  return { positions: new Float32Array(pos), colors: new Float32Array(col) };
}

/** Grid lines as one LineSegments: never pickable, casts nothing, drawn before the rest and writing no depth. */
function gridLines(segments: ReturnType<typeof gridSegments>, name: string): THREE.LineSegments {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(segments.positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(segments.colors, 4));
  const grid = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
  grid.name = name;
  grid.userData = { decor: true };
  grid.raycast = () => {};
  grid.renderOrder = -1;
  return grid;
}

/** The ground grid as one LineSegments (built once per layout footprint). */
export function buildGroundGrid(f: Footprint, y: number): THREE.LineSegments {
  return gridLines(gridSegments(f, y), 'ground-grid');
}

// ---------- the navy plate under the building (docs/TOUR.md "How the pages take it on") ----------

/** `--bg-raised` in app.css: the building stands on a navy plate a shade lighter than the page. */
export const PLATE_COLOR = '#0a1120';
/** The building's grid: 5 m cells, a major line every 25 m, fading out this far from the building, a little fainter. */
export const BUILDING_GRID = { cell: 5, major: 25, reach: 45, strength: 0.7 } as const;

/** How solid the plate is at a distance `r` from its middle: 1 out to 55 % of the radius, then smoothly to 0 at the rim. */
export function plateAlpha(r: number, radius: number): number {
  const t = Math.max(0, Math.min(1, (r / Math.max(0.01, radius) - 0.55) / 0.45));
  return 1 - t * t * (3 - 2 * t);
}

/**
 * The plate: a flat navy disc whose rim fades into the page's navy behind the canvas, so the building sits on the same
 * ground as the home and the tour, with no edge. Unlit (the same navy by day and by night), vertex alpha, no texture.
 */
export function buildPlate(radius: number, y: number): THREE.Mesh {
  const geo = new THREE.RingGeometry(0, radius, 64, 8);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const c = new THREE.Color(PLATE_COLOR);
  const col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) col.set([c.r, c.g, c.b, plateAlpha(Math.hypot(pos.getX(i), pos.getZ(i)), radius)], i * 4);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  const plate = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
  plate.position.y = y;
  plate.renderOrder = -2;
  return plate;
}

/** The building's ground grid round its footprint (`BUILDING_GRID`). */
export function buildBuildingGrid(f: Footprint, y: number): THREE.LineSegments {
  const g = BUILDING_GRID;
  return gridLines(gridSegments(f, y, g.reach, g.cell, g.major, g.strength), 'building-grid');
}

// ---------- the ring under the whole home (docs/TOUR.md "Whole home") ----------

/** How bright the ring is at a distance `r` from the middle, for a ring of radius `radius`: a soft band, no hard edge. */
export function ringProfile(r: number, radius: number): number {
  const d = (r - radius) / Math.max(0.01, radius);
  return Math.exp(-((d / 0.035) ** 2)) * 0.9 + Math.exp(-((d / 0.16) ** 2)) * 0.22;
}

/** A flat soft ring of light on the ground (vertex colours, additive: no texture, no glint). */
export function buildRing(radius: number, y: number, quality: 'high' | 'low'): THREE.Mesh {
  const inner = radius * 0.6, outer = radius * 1.4;
  const geo = new THREE.RingGeometry(inner, outer, quality === 'high' ? 192 : 96, quality === 'high' ? 24 : 12);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const base = new THREE.Color(BP.ring);
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = ringProfile(Math.hypot(pos.getX(i), pos.getZ(i)), radius);
    col[i * 3] = base.r * k; col[i * 3 + 1] = base.g * k; col[i * 3 + 2] = base.b * k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const ring = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, opacity: 0, ...additive }));
  ring.position.y = y;
  ring.name = 'tour-ring';
  ring.userData = { decor: true };
  ring.raycast = () => {};
  ring.renderOrder = -1;
  return ring;
}
