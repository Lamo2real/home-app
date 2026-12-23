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
import { onlyOnTour } from './light/materials';
import { MASK_CORNER, MAX_MASK_RECTS, maskAtPoint, type MaskRect } from '../lib/tour-shots';

/** `--bp`, `--bp-edge` and `--accent` in app.css (docs/TOUR.md "Colour tokens"). */
export const BP = { fill: '#1e6bff', edge: '#6fb6ff', ring: '#4d9bff' } as const;

/** The fill-in wash's colour: `--bp` at about 60 % of its value. */
export const GLOW_TINT = '#123f99';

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
/**
 * Added light, no depth write: the order faces are drawn in changes nothing, so a two-sided part is drawn in one pass.
 * (Three draws a see-through two-sided material twice, back then front, and flags it for a new program both times:
 * with some 350 blueprint parts that was 700 program look-ups a frame, the stall at the start of a move on a slow
 * machine.)
 */
const additive = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, forceSinglePass: true } as const;

/**
 * The tour's screen mask (docs/TOUR.md "Framing"): the blueprint fades out round the HUD, the card and the controls, so
 * they always sit on clean navy, and runs to the screen's edges everywhere else. `bpMaskRects` are those boxes in
 * drawing-buffer pixels (x0, y0, x1, y1, from the bottom left, as gl_FragCoord; an unused one lies far off screen),
 * `feather` how far past them the blueprint comes back; `on` 0 turns it off (Home). Uniforms only: moving it compiles
 * nothing.
 */
const FAR = -1e6;
const mask = {
  bpMaskRects: { value: Array.from({ length: MAX_MASK_RECTS }, () => new THREE.Vector4(FAR, FAR, FAR + 1, FAR + 1)) },
  bpMaskFeather: { value: 1 },
  /** MASK_CORNER in drawing-buffer pixels. */
  bpMaskCorner: { value: MASK_CORNER },
  bpMaskOn: { value: 0 },
  /** 0..1: how much of the fade shows (eased in with a room shot's move). */
  bpMaskK: { value: 0 },
};
/** The boxes as given (CSS px) and the view's height and pixel ratio, for maskAt. */
let maskCss: { rects: MaskRect[]; h: number; pr: number } = { rects: [], h: 0, pr: 1 };

/** How much the mask fades the blueprint, 0 (not at all) to 1; uniforms only. */
export function setBlueprintMaskStrength(k: number) {
  mask.bpMaskK.value = Math.max(0, Math.min(1, k));
}

/**
 * Sets the mask to the boxes the blueprint fades from (CSS px of a w × h canvas at pixel ratio `pr`; at most
 * MAX_MASK_RECTS), or turns it off (null).
 */
export function setBlueprintMask(m: { w: number; h: number; pr: number; rects: readonly MaskRect[]; feather: number } | null) {
  if (!m || !(m.w > 0) || !(m.h > 0)) { mask.bpMaskOn.value = 0; mask.bpMaskK.value = 0; maskCss = { rects: [], h: 0, pr: 1 }; return; }
  const k = m.pr > 0 ? m.pr : 1;
  const rects = m.rects.filter((r) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0).slice(0, MAX_MASK_RECTS);
  mask.bpMaskRects.value.forEach((v, i) => {
    const r = rects[i];
    if (!r) v.set(FAR, FAR, FAR + 1, FAR + 1);
    else v.set(r.x * k, (m.h - r.y - r.h) * k, (r.x + r.w) * k, (m.h - r.y) * k);
  });
  mask.bpMaskFeather.value = Math.max(1, m.feather * k);
  mask.bpMaskCorner.value = MASK_CORNER * k;
  mask.bpMaskOn.value = 1;
  maskCss = { rects, h: m.h, pr: k };
}

/** The mask's strength at a drawing-buffer pixel (tests; the shader does the same, lib/tour-shots.ts maskAtPoint). */
export function maskAt(x: number, y: number): number {
  if (!mask.bpMaskOn.value) return 1;
  const k = maskCss.pr;
  return maskAtPoint(x / k, maskCss.h - y / k, maskCss.rects, mask.bpMaskFeather.value / k, mask.bpMaskK.value);
}

/**
 * The fade round the HUD, the card and the controls: the nearest box's distance (each a rounded rectangle, corner
 * MASK_CORNER), smoothstep from 0 on its edge to full a feather away. No straight cut shows, and no blob.
 */
function maskShader(shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, mask);
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `uniform vec4 bpMaskRects[${MAX_MASK_RECTS}];\nuniform float bpMaskFeather;\nuniform float bpMaskCorner;\nuniform float bpMaskOn;\nuniform float bpMaskK;\nvoid main() {`)
    .replace('#include <opaque_fragment>', `#include <opaque_fragment>
  if (bpMaskOn > 0.5 && bpMaskK > 0.0) {
    float d = 1e9;
    for (int i = 0; i < ${MAX_MASK_RECTS}; i++) {
      vec4 r = bpMaskRects[i];
      vec2 hs = max(vec2(0.0), (r.zw - r.xy) * 0.5);
      float rr = min(bpMaskCorner, min(hs.x, hs.y));
      vec2 q = abs(gl_FragCoord.xy - (r.xy + r.zw) * 0.5) - hs + rr;
      d = min(d, length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr);
    }
    float t = smoothstep(0.0, 1.0, clamp(d / bpMaskFeather, 0.0, 1.0));
    gl_FragColor.a *= 1.0 - bpMaskK * (1.0 - t);
  }`);
}

/** Gives a blueprint material the screen mask (the same function on every one, so they share their shaders). */
function masked<T extends THREE.Material>(m: T): T {
  m.onBeforeCompile = maskShader;
  return m;
}

let mats: {
  fill: THREE.MeshBasicMaterial; floor: THREE.MeshBasicMaterial; furniture: THREE.MeshBasicMaterial; edge: THREE.LineBasicMaterial; softEdge: THREE.LineBasicMaterial;
  glowFill: THREE.MeshBasicMaterial; glowEdge: THREE.LineBasicMaterial;
} | null = null;

/**
 * The shared blueprint materials, made once for the whole app. `glowFill` and `glowEdge` carry the fill-in: the same
 * shaders as `fill` and `edge` (only their opacity moves), so a fill compiles nothing.
 */
export function blueprintMaterials() {
  if (mats) return mats;
  const fill = shareMaterial(masked(new THREE.MeshBasicMaterial({ color: BP.fill, opacity: FILL_OPACITY, side: THREE.DoubleSide, ...additive })));
  const floor = shareMaterial(masked(new THREE.MeshBasicMaterial({ color: BP.fill, opacity: FLOOR_OPACITY, side: THREE.DoubleSide, ...additive })));
  // Furniture and lamps: the same shader as `fill`, its own opacity, so the flat plan can draw them softer.
  const furniture = shareMaterial(masked(new THREE.MeshBasicMaterial({ color: BP.fill, opacity: FILL_OPACITY, side: THREE.DoubleSide, ...additive })));
  const edge = shareMaterial(masked(new THREE.LineBasicMaterial({ color: BP.edge, opacity: EDGE_OPACITY, ...additive })));
  // The same shader as `edge`: only its opacity differs.
  const softEdge = shareMaterial(masked(new THREE.LineBasicMaterial({ color: BP.edge, opacity: SOFT_EDGE_OPACITY, ...additive })));
  // The fill-in wash tints toward a darker blueprint blue (normal blending, not added light), so a light material turns
  // a soft blue, never a near-white flash (docs/TOUR.md "Motion": no glints).
  const glowFill = shareMaterial(new THREE.MeshBasicMaterial({
    color: GLOW_TINT, opacity: 0, side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    transparent: true, depthWrite: false, toneMapped: false,
  }));
  const glowEdge = shareMaterial(new THREE.LineBasicMaterial({ color: BP.edge, opacity: 0, ...additive }));
  mats = { fill, floor, furniture, edge, softEdge, glowFill, glowEdge };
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
  b.furniture.opacity = FILL_OPACITY * k(fill) * furnitureK;
  b.floor.opacity = FLOOR_OPACITY * k(floor);
  b.edge.opacity = EDGE_OPACITY * k(edge);
  b.softEdge.opacity = SOFT_EDGE_OPACITY * k(edge);
  syncClipped();
}

/** How strong furniture and lamps are against the walls' fill: PLAN_FURNITURE on the flat plan, 1 once the walls are up. */
let furnitureK = 1;
/** On the flat plan furniture draws at this share of the fill, so the rooms read as flat fills with crisp edges. */
export const PLAN_FURNITURE = 0.25;
/** Sets furniture's share of the fill (0..1); opacity only. */
export function setFurnitureStrength(k: number) {
  furnitureK = Math.max(0, Math.min(1, k));
  const b = blueprintMaterials();
  b.furniture.opacity = b.fill.opacity * furnitureK;
}

/** The edge material of a part: walls and floors draw strong lines, furniture and lamps soft ones. */
const edgeMaterialFor = (kind: TourPart['kind']) => (kind === 'wall' || kind === 'floor' || kind === 'slab' ? blueprintMaterials().edge : blueprintMaterials().softEdge);

/** Whether a material is one of the blueprint ones (tests, and the engine's own checks). */
export function isBlueprint(m: THREE.Material | THREE.Material[] | undefined): boolean {
  if (!m || Array.isArray(m)) return false;
  const b = blueprintMaterials();
  return m === b.fill || m === b.floor || m === b.furniture || m === b.glowFill;
}

/** How a part looks: its real materials, blueprint, or not drawn at all (lamps on the plan). */
export type Look = 'real' | 'blueprint' | 'hidden';

type Saved = { material: THREE.Material | THREE.Material[]; cast: boolean; receive: boolean; visible: boolean };

const isMesh = (o: THREE.Object3D): o is THREE.Mesh => (o as THREE.Mesh).isMesh === true;
/** Meshes the look changes: not the shadow-only stand-ins, the selection outline or the look's own pieces. */
const ownMesh = (o: THREE.Object3D): o is THREE.Mesh =>
  isMesh(o) && !o.userData.shadowOnly && !o.userData.outline && !o.userData.bpOwn;
/** What only dresses the real rooms (skirting, door and window frames, curtains, books on a table; docs/MATERIALS.md). */
const isDressing = (o: THREE.Object3D) => o.userData.dressing === true;
/** A lamp's glow (pool, wash, halo): the engine decides when it shows in the real look. */
const isGlow = (o: THREE.Object3D) => !!o.userData.decor && !o.userData.shadowOnly && !isDressing(o);
/** Shown in the real look only: no fill, no lines. */
const isGlass = (o: THREE.Object3D) => o.userData.kind === 'window' || isDressing(o);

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
    if (isGlow(m) || isDressing(m)) continue;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    all.union(box.copy(m.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)));
  }
  if (all.isEmpty()) { part.userData.bpBox = null; return null; }
  const s = all.getSize(new THREE.Vector3());
  const c = all.getCenter(new THREE.Vector3());
  const geo = new THREE.BoxGeometry(Math.max(s.x, 0.01), Math.max(s.y, 0.01), Math.max(s.z, 0.01));
  const proxy = new THREE.Mesh(geo, blueprintMaterials().furniture);
  proxy.position.copy(c);
  proxy.name = 'bp-box';
  proxy.userData = { decor: true, bpOwn: true };
  proxy.raycast = () => {};
  proxy.visible = false;
  proxy.renderOrder = 3;
  part.add(proxy);
  proxy.updateWorldMatrix(false, false); // its lines are taken from where it stands (buildEdges)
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
    if (!proxy && (isGlow(m) || isDressing(m) || (small && isThin(m, inv)))) continue;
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
  // A wall split by setWallSpan is whole again before its look changes (the saved materials are its own).
  setWallSpan(part, null);
  part.obj.userData.bpLook = look;
  const b = blueprintMaterials();
  const fill = part.kind === 'floor' ? b.floor : part.kind === 'furniture' || part.kind === 'fixture' ? b.furniture : b.fill;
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
 * The part's fill-in overlay: every mesh it shows in its real look (not glows, not glass), merged into one mesh in the
 * part's own frame, so a part filling in costs one more draw, not one per piece (docs/TOUR.md "Performance"). Built the
 * first time it is asked for, then kept on the part. `null` when the part has nothing to cover.
 */
/** A part's fill-in overlay with more triangles than this is its box instead (overlayOf). */
const OVERLAY_MAX_TRIANGLES = 12000;

function overlayOf(part: TourPart): THREE.Mesh | null {
  const got = part.obj.userData.bpOverlay as THREE.Mesh | null | undefined;
  if (got !== undefined) return got;
  const obj = part.obj;
  obj.updateWorldMatrix(true, true);
  const inv = obj.matrixWorld.clone().invert();
  const rel = new THREE.Matrix4();
  const v = new THREE.Vector3();
  const pos: number[] = [];
  const idx: number[] = [];
  const add = (m: THREE.Mesh) => {
    const g = m.geometry;
    const at = g.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!at) return;
    rel.multiplyMatrices(inv, m.matrixWorld);
    const base = pos.length / 3;
    for (let i = 0; i < at.count; i++) {
      v.fromBufferAttribute(at, i).applyMatrix4(rel);
      pos.push(v.x, v.y, v.z);
    }
    // A mirrored piece turns its faces round when its points are moved: turn them back, so the front stays the front.
    const flip = rel.determinant() < 0;
    const tri = (a: number, b: number, c: number) => (flip ? idx.push(base + a, base + c, base + b) : idx.push(base + a, base + b, base + c));
    const index = g.getIndex();
    if (index) for (let i = 0; i + 2 < index.count; i += 3) tri(index.getX(i), index.getX(i + 1), index.getX(i + 2));
    else for (let i = 0; i + 2 < at.count; i += 3) tri(i, i + 1, i + 2);
  };
  for (const m of meshesOf(obj)) {
    if (isGlow(m) || isGlass(m)) continue;
    const saved = m.userData.bpSaved as Saved | undefined;
    if (saved ? saved.visible : m.visible) add(m);
  }
  // A piece of many small parts (a shelf full of books) is washed as its one box: drawing each book again would cost
  // more than the whole room.
  const proxy = idx.length / 3 > OVERLAY_MAX_TRIANGLES ? boxProxy(obj) : null;
  if (proxy) { pos.length = 0; idx.length = 0; add(proxy); }
  if (!idx.length) { obj.userData.bpOverlay = null; return null; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  const o = new THREE.Mesh(geo, blueprintMaterials().glowFill);
  o.name = 'bp-glow';
  o.userData = { decor: true, bpOwn: true };
  o.raycast = () => {};
  o.renderOrder = 3;
  o.visible = false;
  obj.add(o);
  obj.userData.bpOverlay = o;
  return o;
}

/**
 * A blue overlay on a part while it fills in or goes back to blueprint: the part drawn again in `glowFill` over its
 * real self (one merged mesh, overlayOf), and the edges in `glowEdge`. Kept for the next fill.
 */
export function setGlow(part: TourPart, on: boolean) {
  const b = blueprintMaterials();
  part.obj.userData.bpGlow = on;
  // A split wall glows only where it is real.
  const st = spanState(part);
  const glowFill = st?.span ? st.glowFill : b.glowFill;
  const glowEdge = st?.span ? st.glowEdge : b.glowEdge;
  const o = on || part.obj.userData.bpOverlay !== undefined ? overlayOf(part) : null;
  if (o) { o.material = glowFill; o.visible = on && lookOf(part) !== 'hidden'; }
  const lines = partEdges(part, false);
  if (lines) {
    if (on) { lines.material = glowEdge; lines.visible = true; }
    else { lines.material = edgeMaterialFor(part.kind); lines.visible = lookOf(part) === 'blueprint' && lines.visible; }
  }
}

/** How strong the fill-in overlay is now (0..1 of its own scale): one value for every part filling at once. */
export function setGlowStrength(k: number) {
  const b = blueprintMaterials();
  b.glowFill.opacity = Math.max(0, Math.min(1, k));
  b.glowEdge.opacity = EDGE_OPACITY * Math.max(0, Math.min(1, k / GLOW_EDGE_FULL));
  syncClipped();
}

/** The overlay strength at which the edges of a part filling in are fully lit. */
const GLOW_EDGE_FULL = 0.35;

// ---------- part of a wall real (docs/TOUR.md "01 … R, one room") ----------

/**
 * A wall's real span: metres along it from its `a` end (the wall's own x). Outside it the wall stays blueprint, so an
 * outside wall that runs the length of the home turns real only along the room being shown.
 */
export type WallSpan = readonly [number, number];

type SpanState = {
  span: WallSpan | null;
  /** Keep x in [t0, t1] (both must hold), and keep x outside it (either may hold). World space. */
  inPlanes: THREE.Plane[]; outPlanes: THREE.Plane[];
  /** Clipped copies of the wall's own materials, by material: kept for the next span (nothing compiles again). */
  inMats: Map<THREE.Material, THREE.Material>;
  /** The blueprint copy of the wall outside the span: its own scale, so the dollhouse cut can differ. */
  ghost: THREE.Group | null;
  outFill: THREE.MeshBasicMaterial; outEdge: THREE.LineBasicMaterial;
  glowFill: THREE.MeshBasicMaterial; glowEdge: THREE.LineBasicMaterial;
};

/** Every clipped copy of a blueprint material, by the material: their opacity follows it. */
const clippedCopies = new Map<THREE.Material, Set<THREE.Material>>();

function clippedCopy<T extends THREE.Material>(base: T, planes: THREE.Plane[], union: boolean): T {
  const c = base.clone() as T;
  // clone() leaves out onBeforeCompile: the blueprint rest of a split wall keeps the screen mask.
  if (base.onBeforeCompile === maskShader) masked(c);
  c.clippingPlanes = planes;
  c.clipIntersection = union;
  let set = clippedCopies.get(base);
  if (!set) { set = new Set(); clippedCopies.set(base, set); }
  set.add(c);
  const own = set;
  c.addEventListener('dispose', () => own.delete(c));
  return c;
}

function syncClipped() {
  for (const [base, set] of clippedCopies) for (const c of set) c.opacity = base.opacity;
}

const spanState = (part: TourPart) => part.obj.userData.bpSpan as SpanState | undefined;

/** The real span of a wall now; null when it is whole (or not split). */
export const wallSpanOf = (part: TourPart): WallSpan | null => spanState(part)?.span ?? null;

/** The blueprint copy outside a split wall's span (to scale on its own); null when the wall is not split. */
export function wallGhost(wall: THREE.Object3D): THREE.Object3D | null {
  const st = wall.userData.bpSpan as SpanState | undefined;
  return st?.span && st.ghost ? st.ghost : null;
}

const sameSpan = (a: WallSpan | null, b: WallSpan | null) =>
  a === b || (!!a && !!b && Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6);

function placePlanes(st: SpanState, wall: THREE.Object3D, [t0, t1]: WallSpan) {
  wall.updateWorldMatrix(true, false);
  const o = new THREE.Vector3().setFromMatrixPosition(wall.matrixWorld);
  const ax = new THREE.Vector3().setFromMatrixColumn(wall.matrixWorld, 0).normalize();
  const d = ax.dot(o);
  // Three keeps what is on a plane's positive side: x ≥ t0 and x ≤ t1 inside; x ≤ t0 or x ≥ t1 outside.
  st.inPlanes[0]!.set(ax, -d - t0);
  st.inPlanes[1]!.set(ax.clone().negate(), d + t1);
  st.outPlanes[0]!.set(ax.clone().negate(), d + t0);
  st.outPlanes[1]!.set(ax, -d - t1);
}

function newSpanState(): SpanState {
  const b = blueprintMaterials();
  const inPlanes = [new THREE.Plane(), new THREE.Plane()];
  const outPlanes = [new THREE.Plane(), new THREE.Plane()];
  return {
    span: null, inPlanes, outPlanes, inMats: new Map(), ghost: null,
    outFill: clippedCopy(b.fill, outPlanes, true), outEdge: clippedCopy(b.edge, outPlanes, true),
    glowFill: clippedCopy(b.glowFill, inPlanes, false), glowEdge: clippedCopy(b.glowEdge, inPlanes, false),
  };
}

/** The blueprint copy of a wall: its meshes (not glass, not glows) and its edge lines, sharing their geometry. */
function buildGhost(part: TourPart, st: SpanState, edges: boolean): THREE.Group {
  const wall = part.obj;
  const ghost = new THREE.Group();
  ghost.name = 'bp-ghost';
  ghost.userData = { decor: true, bpOwn: true };
  wall.updateWorldMatrix(true, true);
  const inv = wall.matrixWorld.clone().invert();
  for (const m of meshesOf(wall)) {
    if (isGlow(m) || isGlass(m)) continue;
    const g = new THREE.Mesh(m.geometry, st.outFill);
    new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld).decompose(g.position, g.quaternion, g.scale);
    g.userData = { decor: true, bpOwn: true };
    g.raycast = () => {};
    g.renderOrder = 3;
    ghost.add(g);
  }
  const lines = partEdges(part, edges);
  if (lines) {
    const l = new THREE.LineSegments(lines.geometry, st.outEdge);
    l.userData = { decor: true, bpOwn: true };
    l.raycast = () => {};
    l.renderOrder = 4;
    ghost.add(l);
  }
  wall.add(ghost);
  return ghost;
}

/**
 * Makes a real wall real only along `span` and blueprint outside it (clipping planes along the wall: strength and
 * planes only, so nothing compiles after the tour's first compile). `null` makes it whole again. Only a wall in the
 * real look is split. Returns whether anything changed.
 */
export function setWallSpan(part: TourPart, span: WallSpan | null, edges = true): boolean {
  if (part.kind !== 'wall') return false;
  let st = spanState(part);
  if (sameSpan(st?.span ?? null, span)) return false;
  if (!span) {
    for (const m of meshesOf(part.obj)) {
      const orig = m.userData.bpSpanMat as THREE.Material | undefined;
      if (orig) { m.material = orig; delete m.userData.bpSpanMat; }
    }
    if (st) { st.span = null; if (st.ghost) st.ghost.visible = false; }
    setGlowMaterials(part);
    return true;
  }
  if (lookOf(part) !== 'real') return false;
  if (!st) { st = newSpanState(); part.obj.userData.bpSpan = st; }
  st.span = [span[0], span[1]];
  placePlanes(st, part.obj, span);
  for (const m of meshesOf(part.obj)) {
    if (isGlow(m) || Array.isArray(m.material)) continue;
    const orig = (m.userData.bpSpanMat as THREE.Material | undefined) ?? m.material;
    m.userData.bpSpanMat = orig;
    let c = st.inMats.get(orig);
    if (!c) { c = onlyOnTour(orig.clone()); c.clippingPlanes = st.inPlanes; c.clipIntersection = false; st.inMats.set(orig, c); }
    m.material = c;
  }
  st.ghost ??= buildGhost(part, st, edges);
  st.ghost.visible = true;
  setGlowMaterials(part);
  return true;
}

/** A glowing part's overlays take the material that fits its span now. */
function setGlowMaterials(part: TourPart) {
  if (part.obj.userData.bpGlow) setGlow(part, true);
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

/**
 * How bright the ring is at a distance `r` from the middle, for a ring of radius `radius`: a thin soft band with a
 * narrow falloff, no hard edge. Kept low (peak about 0.6) so it sits under the home like a plinth, never the
 * brightest thing on screen.
 */
export function ringProfile(r: number, radius: number): number {
  const d = (r - radius) / Math.max(0.01, radius);
  return Math.exp(-((d / 0.028) ** 2)) * 0.56 + Math.exp(-((d / 0.09) ** 2)) * 0.1;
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
