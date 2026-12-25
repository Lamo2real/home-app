/**
 * Walls, furniture and lamps that open for the camera behind you (docs/WALK.md "Walls open for the camera").
 * lib/walk-walls.ts says what is in the way; here it fades away, evenly, and comes back.
 *
 * - A wall opens from corner to corner, with its lintels, window frames, glass and shut doors. A drawn piece that runs on
 *   past the corner is cut there while you walk (`split`); the plan's own meshes come back as they were when you leave.
 * - The uppermost strip of a wall between two rooms stays, as a beam across the ceiling (`BEAM`): each room has its own light, and
 *   without it their two ceilings would meet in a bare line.
 * - A small room is looked into as through a wide opening in one plain wall (`WING`): what would show past its side walls' ends, the hall
 *   and the backs of those walls, is behind plaster that stands in line with the open wall.
 * - The walls' shadows stay: the sun is stopped by their shadow-only twins (build.ts). Furniture that has gone is still
 *   there without a colour (`M.shadowOnly`); its shadow goes with it, and an open door's too (`gone`, light/caster.ts). A lamp's body goes, never its light.
 * - The first fade must not stall: `wear` puts everything in its fading look for a moment, so the engine can have it
 *   compiled and drawn once beforehand (index.ts `warmWalk`). Until then things go and come at once.
 * - A door that stands open against its wall goes on its own, whole, when it would fill more than a fifth of the picture (`LEAF`), or a twentieth when it stands nearer to the camera than you (`NEAR_LEAF`), and when the side of the picture cuts most of it off (`CUT_LEAF`).
 * - Anything fixed to a wall belongs in that wall's group (`userData.wall`, `index`), so it opens with it.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../shared/contract';
import { allShut, isSmall, mouthOf, moveOpen, OPEN, openPlan, type OpenPlan, type OpenState, type Sight, type Stretch } from '../lib/walk-walls';
import { M } from './build';
import { leafKey } from './light/caster';
import { mesh as drawn, paint } from './materials/shapes';
import { WALL_COLOR } from './materials/palette';

/** Where the drawn home is: its walls, the doors that are shut only while you walk, and each piece of furniture and lamp. */
export type OpenParts = {
  walls: THREE.Object3D | null; doors: THREE.Object3D | null;
  objectFor(ref: { kind: 'furniture' | 'fixture'; id: string }): THREE.Object3D | null;
};

type Mats = THREE.Material | THREE.Material[];
/** One mesh that opens, and what it wears when it has not. */
type Part = { mesh: THREE.Mesh; mat: Mats; fades?: Mats; /** gone as soon as it starts: glass, whose photo would hang in the air. */ glass: boolean };
type Item = { parts: Part[]; /** A lamp's washes on the wall, and what they are seen by. */ glows: THREE.Object3D[]; wall: boolean; now: number; /** What stays of a wall while it is open. */ beam?: THREE.Mesh };

/** How much of an open wall stays under the ceiling, m. */
const BEAM = 0.07;
/** How far that plaster goes on past each end of the open wall, m: out of the picture. */
const WING = 5;
/** An open door goes when it fills this much of the picture, and is back when it would fill less than that. */
const LEAF = { goes: 0.2, back: 0.14 } as const;
/** One that stands nearer to the camera than you do is a blank slab at the side of the picture: it goes when it fills this much already. */
const NEAR_LEAF = { goes: 0.012, back: 0.008 } as const;
/** One that the side of the picture cuts, so that less than this share of it is seen, is a white strip at the edge: it goes too, unless it is as small as `least` of the picture. */
const CUT_LEAF = { goes: 0.5, back: 0.65, least: 0.004 } as const;
/** One such door: the stretch of wall it is in, its corners in the home, whether it is away, and how much of it is there. */
type Leaf = { item: Item; /** What the home's one shadow knows it by. */ key: string; stretch: number; corners: THREE.Vector3[]; away: boolean; shown: number };

/** How much of the picture a flat shape fills, 0 to 1. `m`: from the home to the picture. `past`: what is past its sides counts too. */
export function shareOf(corners: readonly THREE.Vector3[], m: THREE.Matrix4, past = false): number {
  let poly = corners.map((p) => new THREE.Vector4(p.x, p.y, p.z, 1).applyMatrix4(m));
  const inside: ((p: THREE.Vector4) => number)[] = [(p) => p.w - 1e-3, (p) => p.w - p.y, (p) => p.w + p.y, ...(past ? [] : [(p: THREE.Vector4) => p.w - p.x, (p: THREE.Vector4) => p.w + p.x])];
  for (const f of inside) poly = poly.flatMap((p, i) => {
    const q = poly[(i + 1) % poly.length]!, a = f(p), b = f(q);
    return [...(a >= 0 ? [p] : []), ...(a * b < 0 ? [p.clone().lerp(q, a / (a - b))] : [])];
  });
  return Math.abs(poly.reduce((sum, p, i) => { const q = poly[(i + 1) % poly.length]!; return sum + (p.x / p.w) * (q.y / q.w) - (q.x / q.w) * (p.y / p.w); }, 0)) / 8;
}

/** The parts of a drawn piece that `which` picks, as a piece of its own. `starts`: where each part begins. */
function pickParts(geometry: THREE.BufferGeometry, starts: readonly number[], which: (part: number) => boolean): THREE.BufferGeometry {
  const all = geometry.index ? geometry.toNonIndexed() : geometry, count = all.getAttribute('position').count, g = new THREE.BufferGeometry();
  const spans = starts.map((from, i) => [from, starts[i + 1] ?? count] as const).filter((_, i) => which(i)), n = spans.reduce((sum, [a, b]) => sum + b - a, 0);
  for (const [name, a] of Object.entries(all.attributes) as [string, THREE.BufferAttribute][]) {
    const out = new (a.array.constructor as Float32ArrayConstructor)(n * a.itemSize);
    let at = 0;
    for (const [from, to] of spans) { out.set(a.array.subarray(from * a.itemSize, to * a.itemSize) as Float32Array, at); at += (to - from) * a.itemSize; }
    g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize, a.normalized));
  }
  let at = 0;
  const { with: goes } = geometry.userData as { with?: unknown[] };
  g.userData = { ...geometry.userData, leaves: undefined, with: goes?.filter((_, i) => which(i)), parts: spans.map(([from, to]) => { const was = at; at += to - from; return was; }) };
  if (all !== geometry) all.dispose();
  return g;
}

const each = <T,>(m: Mats, f: (x: THREE.Material) => T): T[] => (Array.isArray(m) ? m.map(f) : [f(m)]);
const swap = (m: Mats, f: (x: THREE.Material) => THREE.Material): Mats => (Array.isArray(m) ? m.map(f) : f(m));

/**
 * The fading look of a material: more and more see-through. Only its nearest side is seen meanwhile (it still writes depth), so
 * no back or inside shows. What cuts out of a picture stays a cut-out.
 */
function fading(m: THREE.Material): THREE.Material {
  const { userData } = m;
  m.userData = {}; // not copied: it may hold anything
  const c = m.clone();
  m.userData = userData;
  c.onBeforeCompile = m.onBeforeCompile;
  c.customProgramCacheKey = m.customProgramCacheKey;
  if (!m.alphaTest) c.transparent = true;
  return c;
}

/** A fading look at this much, with its lamp's light as it is now. */
function setFading(c: THREE.Material, m: THREE.Material, shown: number) {
  c.opacity = m.opacity * shown;
  const a = c as THREE.MeshStandardMaterial, b = m as THREE.MeshStandardMaterial;
  if (b.color) a.color.copy(b.color);
  if (b.emissive) { a.emissive.copy(b.emissive); a.emissiveIntensity = b.emissiveIntensity; }
}

const box = new THREE.Box3();
/** From where to where along its wall a mesh is drawn, m. `into`: from the mesh to the wall's own frame. */
function along(m: THREE.Mesh, into: THREE.Matrix4): [number, number] {
  if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
  box.copy(m.geometry.boundingBox!).applyMatrix4(into);
  return [box.min.x, box.max.x];
}

/**
 * The part of a drawn piece from `lo` to `hi` along its wall: what is past the cut is pushed back onto it, which shuts a
 * piece that looks the same all along (a box, a skirting board). A picture on it stays where it was.
 */
export function cutPiece(geometry: THREE.BufferGeometry, into: THREE.Matrix4, lo: number, hi: number): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone(), back = into.clone().invert();
  const pos = g.getAttribute('position') as THREE.BufferAttribute, uvs = ['uv', 'uv1', 'uv2'].map((k) => g.getAttribute(k) as THREE.BufferAttribute | undefined).filter((a) => a !== undefined);
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), way = new THREE.Vector3(1, 0, 0);
  // A part of its own that is wholly past the cut (a door's frame, another picture) belongs to the other piece: pushed onto the
  // cut it would stand there as a thin upright line.
  // An open door's leaf lies over the wall beside its doorway, past a corner even: all of it goes with the doorway (`with`), or
  // a slice of the door would stay behind.
  const { parts: starts = [], with: goes = [] } = geometry.userData as { parts?: number[]; with?: (number | null)[] }, uncut: [number, number][] = [];
  starts.forEach((from, n) => {
    const to = starts[n + 1] ?? pos.count, own = goes[n] ?? null;
    if (own !== null) {
      if (own >= lo && own < hi) uncut.push([from, to]);
      else for (let i = from + 1; i < to; i++) pos.setXYZ(i, pos.getX(from), pos.getY(from), pos.getZ(from));
      return;
    }
    let a = Infinity, b = -Infinity;
    for (let i = from; i < to; i++) { const { x } = v[0]!.fromBufferAttribute(pos, i).applyMatrix4(into); a = Math.min(a, x); b = Math.max(b, x); }
    if (a >= hi || b <= lo) for (let i = from + 1; i < to; i++) pos.setXYZ(i, pos.getX(from), pos.getY(from), pos.getZ(from));
  });
  for (let i = 0; i + 2 < pos.count; i += 3) {
    if (uncut.some(([a, b]) => i >= a && i < b)) continue;
    v.forEach((p, k) => p.fromBufferAttribute(pos, i + k).applyMatrix4(into));
    const moves = v.map((p) => THREE.MathUtils.clamp(p.x, lo, hi) - p.x);
    if (!moves.some(Boolean)) continue;
    // How the picture runs along the wall on this triangle: `x` metres on is `a` first and `b` second edges on.
    e1.subVectors(v[1]!, v[0]!); e2.subVectors(v[2]!, v[0]!);
    const d11 = e1.dot(e1), d12 = e1.dot(e2), d22 = e2.dot(e2), det = d11 * d22 - d12 * d12;
    const w1 = way.dot(e1), w2 = way.dot(e2), a = det > 1e-12 ? (d22 * w1 - d12 * w2) / det : 0, b = det > 1e-12 ? (d11 * w2 - d12 * w1) / det : 0;
    const flat = Math.abs(a * w1 + b * w2 - 1) < 1e-3; // else the triangle doesn't run that way
    if (flat) for (const uv of uvs) {
      const [u0, v0, u1, v1, u2, v2] = [0, 1, 2].flatMap((k) => [uv.getX(i + k), uv.getY(i + k)]) as [number, number, number, number, number, number];
      const du = a * (u1 - u0) + b * (u2 - u0), dv = a * (v1 - v0) + b * (v2 - v0);
      moves.forEach((m, k) => uv.setXY(i + k, uv.getX(i + k) + du * m, uv.getY(i + k) + dv * m));
    }
    v.forEach((p, k) => { p.x += moves[k]!; p.applyMatrix4(back); pos.setXYZ(i + k, p.x, p.y, p.z); });
  }
  g.boundingBox = g.boundingSphere = null;
  return g;
}

export class WalkOpen {
  /** The fading look has been drawn once: until then nothing fades, it goes and comes at once. */
  warm = false;
  private plan: OpenPlan | null = null;
  private state: OpenState | null = null;
  private stretches: Item[] = [];
  private things: Item[] = [];
  private leaves: Leaf[] = [];
  /** The plaster on both sides of a small room's open wall, by its face; how much of it is there. */
  private wings: { face: number; mesh: THREE.Mesh; mat: THREE.Material; fade: THREE.Material; shown: number }[] = [];
  /** Pieces that were cut, and what stands in for them. */
  private cut: { mesh: THREE.Mesh; copies: THREE.Mesh[] }[] = [];
  private readonly stretchOf = new Map<THREE.Object3D, number>();
  private readonly thingOf = new Map<THREE.Object3D, number>();
  private clones = new Set<THREE.Material>();
  /** One fading look of each shader that was made ready: as long as one lives, so does its shader. */
  private kept: THREE.Material[] = [];
  /** Looks that were compiled but not drawn yet: they hold on to their shaders until then. */
  private spare: THREE.Material[] = [];
  /** What was open when it was last taken off. */
  private was: OpenState | null = null;
  private wasWings: { face: number; shown: number }[] = [];
  private last = 0;
  private readonly v = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  get on(): boolean { return !!this.plan; }

  /** You walk in this home: everything that can open is looked up, and walls are cut at the corners. `keep`: what is open stays open (the plan changed under your feet). */
  dress(layout: HomeLayout, parts: OpenParts, keep = false) {
    this.undress();
    const was = keep ? this.was : null;
    const plan = this.plan = openPlan(layout);
    this.state = allShut(plan);
    this.stretches = plan.stretches.map(() => ({ parts: [], glows: [], wall: true, now: 1 }));
    parts.walls?.updateWorldMatrix(true, true);
    for (const wall of parts.walls?.children ?? []) {
      const mine = plan.stretches.map((s, i) => ({ s, i })).filter(({ s }) => s.wall === (wall.userData as { index?: number }).index);
      if (mine.length) this.takeWall(layout, wall, mine);
    }
    for (const door of parts.doors?.children ?? []) this.takeDoor(door);
    this.things = plan.things.map((t, i) => {
      const item: Item = { parts: [], glows: [], wall: false, now: 1 }, root = parts.objectFor(t);
      root?.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if ((m.userData as { glow?: number }).glow !== undefined) { if (t.hangs.length) item.glows.push(m); return; }
        item.parts.push({ mesh: m, mat: m.material as Mats, glass: false });
      });
      if (root) this.thingOf.set(root, i);
      return item;
    });
    if (was && was.stretches.length === this.state.stretches.length && was.things.length === this.state.things.length && was.faces.length === this.state.faces.length) this.state = was;
    this.makeWings(plan, parts.walls, this.state === was ? this.wasWings : []);
    this.last = 0;
    this.apply();
  }

  /** Everything is as the plan drew it again. */
  undress() {
    if (!this.plan) return;
    this.was = this.state;
    for (const item of this.items()) {
      this.show(item, 1);
      if (item.beam) { item.beam.removeFromParent(); item.beam.geometry.dispose(); }
    }
    this.wasWings = this.wings.map(({ face, shown }) => ({ face, shown }));
    for (const { mesh } of this.wings) { mesh.removeFromParent(); mesh.geometry.dispose(); }
    this.wings = [];
    for (const { mesh, copies } of this.cut) {
      mesh.visible = true;
      for (const c of copies) { c.removeFromParent(); c.geometry.dispose(); }
    }
    if (this.warm) for (const m of this.clones) m.dispose();
    else this.spare.push(...this.clones);
    this.clones.clear();
    this.cut = [];
    this.stretches = [];
    this.things = [];
    this.leaves = [];
    this.stretchOf.clear();
    this.thingOf.clear();
    this.plan = this.state = null;
  }

  /** One drawn frame. `s`: where you and the camera are; null when nothing need be open (through your own eyes, on the way out). `lens`: what the picture is taken with. True while there is more to draw. */
  tick(s: Sight | null, now: number, instant: boolean, lens?: THREE.PerspectiveCamera): boolean {
    if (!this.plan || !this.state) return false;
    // With Reduce Motion the camera is in your eyes, or away, in one cut: what was open for it need not wait to shut.
    const dt = !s && instant ? OPEN.hold : this.last ? Math.min((now - this.last) / 1000, 0.1) : 0;
    let more = moveOpen(this.plan, this.state, s, dt, instant || !this.warm);
    if (lens && this.leaves.length) {
      lens.updateMatrixWorld();
      this.m.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse);
      for (const l of this.leaves) {
        const most = s && this.isNear(l, s) ? NEAR_LEAF : LEAF;
        const share = s ? shareOf(l.corners, this.m) : 0;
        l.away = share > (l.away ? most.back : most.goes) || (share > CUT_LEAF.least && share < shareOf(l.corners, this.m, true) * (l.away ? CUT_LEAF.back : CUT_LEAF.goes));
        const to = l.away ? 0 : 1, by = instant || !this.warm ? 1 : dt / OPEN.fade;
        l.shown = to ? Math.min(1, l.shown + by) : Math.max(0, l.shown - by);
        if (l.shown !== to) more = true;
      }
    }
    const mouth = s && this.wings.length ? mouthOf(this.plan, this.state, s) : -1;
    for (const w of this.wings) {
      const to = w.face === mouth ? 1 : 0, by = instant || !this.warm ? 1 : dt / OPEN.fade;
      w.shown = to ? Math.min(1, w.shown + by) : Math.max(0, w.shown - by);
      if (w.shown !== to) more = true;
      this.showWing(w, w.shown);
    }
    this.last = more ? now : 0;
    this.apply();
    return more;
  }

  /** All of this door's leaf stands before you, seen from the camera. */
  private isNear(l: Leaf, s: Sight): boolean {
    const x = -Math.sin(s.yaw), z = -Math.cos(s.yaw), you = (s.me[0] - s.cam[0]) * x + (s.me[1] - s.cam[2]) * z;
    return l.corners.every((p) => (p.x - s.cam[0]) * x + (p.z - s.cam[2]) * z < you + 0.1);
  }

  /** Nothing is open and nothing is on its way. */
  get shut(): boolean {
    return !this.state || ([...this.state.stretches, ...this.state.things].every((f) => f.shown === 1 && f.rest === Infinity) && this.leaves.every((l) => l.shown === 1) && this.wings.every((w) => w.shown === 0));
  }

  /** This is open, or opening: you see past it, and it can't be aimed at. */
  isOpen(o: THREE.Object3D | null): boolean {
    for (; o && this.state; o = o.parent) {
      const w = this.stretchOf.get(o), t = this.thingOf.get(o), f = w !== undefined ? this.state.stretches[w] : t !== undefined ? this.state.things[t] : null;
      if (f) return f.rest < OPEN.hold;
    }
    return false;
  }

  /** The furniture and the open doors that are not there at all now (light/caster.ts leaves their shadow out). */
  *gone(): Generator<THREE.Mesh | string> {
    for (const t of this.things) if (t.now <= 0) for (const p of t.parts) yield p.mesh;
    for (const l of this.leaves) if (l.item.now <= 0) yield l.key;
  }

  /** For a mirror (engine/mirrors.ts): the walls and things that are open for the camera stand in it as they are; `false`: open again. */
  whole(on: boolean) {
    for (const item of this.items()) if (item.now < 1) this.show(item, on ? 1 : item.now);
    for (const w of this.wings) this.showWing(w, on ? 0 : w.shown);
  }

  /** Everything in its fading look, for the engine to compile and draw once; `false`: as it was. */
  wear(on: boolean) {
    for (const item of this.items()) this.show(item, on ? 0.5 : item.now, on);
    for (const w of this.wings) this.showWing(w, on ? 0.5 : w.shown);
  }

  /** All of it has been drawn: one look of each shader is kept from now on, the rest may go. `props`: the renderer's, to tell which is which. */
  keep(props?: { get(m: THREE.Material): { currentProgram?: unknown } | undefined }) {
    const seen = new Set<unknown>(), old = [...this.kept, ...this.spare];
    this.kept = [...this.clones].filter((m) => { const p = props?.get(m)?.currentProgram; return !!p && !seen.has(p) && !!seen.add(p); });
    for (const m of this.kept) this.clones.delete(m);
    for (const m of old) m.dispose();
    this.spare = [];
  }

  dispose() {
    this.undress();
    for (const m of [...this.kept, ...this.spare]) m.dispose();
    this.kept = [];
    this.spare = [];
  }

  /** Tests: which walls (their place in the plan) and things are open now. */
  get open(): { walls: number[]; things: string[] } {
    const { plan, state } = this;
    if (!plan || !state) return { walls: [], things: [] };
    return {
      walls: [...new Set(plan.stretches.filter((_, i) => state.stretches[i]!.shown < 1).map((s) => s.wall))],
      things: plan.things.filter((_, i) => state.things[i]!.shown < 1).map((t) => t.id),
    };
  }

  /** (They wear the wall's own paint, as the beam does, and the fading look every wall has.) */
  private makeWings(plan: OpenPlan, walls: THREE.Object3D | null, were: readonly { face: number; shown: number }[]) {
    if (!walls) return;
    plan.faces.forEach((f, face) => {
      if (![...f.rooms].some((id) => isSmall(plan, id)) || !f.stretches.length) return;
      const top = plan.stretches[f.stretches[0]!]!.top, g = new THREE.BufferGeometry(), pos: number[] = [], uv: number[] = [], normal: number[] = [];
      for (const [from, to] of [[f.from - WING, f.from], [f.to, f.to + WING]] as const) for (const [t, y] of [[from, 0], [to, 0], [to, top], [from, 0], [to, top], [from, top]] as const) {
        pos.push(f.a[0] + f.u[0] * t - f.n[0] * f.r, y, f.a[1] + f.u[1] * t - f.n[1] * f.r);
        normal.push(-f.n[0], 0, -f.n[1]); uv.push(t, y);
      }
      // Seen from outside the room: turned over where the wall runs the other way.
      if (f.u[0] * f.n[1] - f.u[1] * f.n[0] > 0) for (const [list, k] of [[pos, 3], [uv, 2], [normal, 3]] as const) for (let i = 0; i < list.length; i += 3 * k) for (let j = 0; j < k; j++) { const x = list[i + k + j]!; list[i + k + j] = list[i + 2 * k + j]!; list[i + 2 * k + j] = x; }
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const mesh = drawn(paint(g, WALL_COLOR.inside), M.wall, false, [0, 0, 0]), mat = mesh.material as THREE.Material, fade = fading(mat);
      this.clones.add(fade);
      mesh.visible = false; mesh.raycast = () => {}; mesh.name = 'open-wing';
      walls.add(mesh); // `walls` stands in the home's own metres
      const w = { face, mesh, mat, fade, shown: were.find((x) => x.face === face)?.shown ?? 0 };
      this.wings.push(w);
      this.showWing(w, w.shown);
    });
  }

  private showWing(w: (typeof this.wings)[number], shown: number) {
    w.mesh.visible = shown > 0;
    w.mesh.material = shown < 1 ? w.fade : w.mat;
    if (shown < 1) setFading(w.fade, w.mat, shown);
  }

  private items(): Item[] { return [...this.stretches, ...this.things, ...this.leaves.map((l) => l.item)]; }

  /** A copy of a mesh of the plan's with a shape of its own. */
  private copyOf(m: THREE.Mesh, geometry: THREE.BufferGeometry): THREE.Mesh {
    const c = new THREE.Mesh(geometry, m.material);
    c.position.copy(m.position); c.quaternion.copy(m.quaternion); c.scale.copy(m.scale);
    c.castShadow = m.castShadow; c.receiveShadow = m.receiveShadow; c.renderOrder = m.renderOrder;
    c.layers.mask = m.layers.mask;
    c.onBeforeRender = m.onBeforeRender;
    c.userData = { ...m.userData, leans: undefined }; // the piece it was cut from is in the home's one shadow
    if (Object.hasOwn(m, 'raycast')) c.raycast = m.raycast; // what hangs on a wall still lets a click through to it
    m.parent!.add(c);
    c.updateWorldMatrix(false, false);
    return c;
  }

  /** The doors that stand open in a drawn piece become meshes of their own; what is left of it is given back. */
  private takeLeaves(m: THREE.Mesh, into: THREE.Matrix4, mine: { s: Stretch; i: number }[]): THREE.Mesh {
    const { leaves, parts, with: goes } = m.geometry.userData as { leaves?: number[]; parts?: number[]; with?: (number | null)[] };
    if (!leaves || !parts) return m;
    const copies = [...new Set(leaves)].filter(Boolean).map((id) => {
      const c = this.copyOf(m, pickParts(m.geometry, parts, (i) => leaves[i] === id));
      const [x0, x1] = along(c, into.clone().multiply(m.matrixWorld)), { min, max } = c.geometry.boundingBox!, z = (min.z + max.z) / 2;
      const x = goes?.[leaves.indexOf(id)] ?? (x0 + x1) / 2; // it goes with its doorway, even where it lies past a corner
      const stretch = (mine.find(({ s }) => x > s.from && x < s.to) ?? mine[0]!).i;
      const corners = [[min.x, min.y], [max.x, min.y], [max.x, max.y], [min.x, max.y]].map(([a, b]) => new THREE.Vector3(a, b, z).applyMatrix4(m.matrixWorld));
      this.leaves.push({ key: leafKey(m, id), item: { parts: [{ mesh: c, mat: c.material as Mats, glass: false }], glows: [], wall: true, now: 1 }, stretch, corners, away: false, shown: 1 });
      this.stretchOf.set(c, stretch);
      return c;
    });
    const rest = this.copyOf(m, pickParts(m.geometry, parts, (i) => !leaves[i]));
    m.visible = false;
    this.cut.push({ mesh: m, copies: [...copies, rest] });
    return rest;
  }

  private takeWall(layout: HomeLayout, wall: THREE.Object3D, mine: { s: Stretch; i: number }[]) {
    // (A little thinner than the wall: while that fades, it is the wall you see.)
    for (const { s, i } of mine) if (s.rooms[0].length && s.rooms[1].length && s.to - s.from > 0.1) {
      // Its underside has a shallow ridge: each half of it is lit by its own room, and the light changes at an edge that is there.
      const r = s.r - 0.002, side = 0.015 - BEAM, shape = new THREE.Shape(([[-r, 0], [-r, side], [0, -BEAM], [r, side], [r, 0]] as const).map(([z, y]) => new THREE.Vector2(z, y)));
      const g = new THREE.ExtrudeGeometry(shape, { depth: s.to - s.from, bevelEnabled: false }).rotateY(Math.PI / 2).translate(s.from, s.top, 0);
      // Past the middle of the wall it ends at, the ridge runs out: it would stand out of that wall's own beam; and its end stays just inside that one's face.
      const at = g.getAttribute('position'), end = layout.walls[s.wall]!, len = Math.hypot(end.b[0] - end.a[0], end.b[1] - end.a[1]);
      for (let k = 0; k < at.count; k++) { const over = at.getY(k) < s.top - BEAM + 1e-4 ? 0 : r - 0.004; at.setX(k, Math.min(len + over, Math.max(-over, at.getX(k)))); }
      g.computeVertexNormals();
      const beam = drawn(paint(g, WALL_COLOR.inside), M.wall, false, [s.wall * 1.37, 0, s.wall * 0.71]);
      beam.visible = false; beam.raycast = () => {}; beam.name = 'open-beam';
      this.stretches[i]!.beam = beam;
    }
    const into = wall.matrixWorld.clone().invert(), found: THREE.Mesh[] = [];
    wall.traverse((o) => { if ((o as THREE.Mesh).isMesh) found.push(o as THREE.Mesh); });
    for (const drawn of found) {
      const m = this.takeLeaves(drawn, into, mine);
      const local = into.clone().multiply(m.matrixWorld), [x0, x1] = along(m, local);
      const over = mine.filter(({ s }) => Math.min(x1, s.to) - Math.max(x0, s.from) > 0.02);
      const best = over.length ? over : [mine.reduce((p, q) => (Math.abs((q.s.from + q.s.to - x0 - x1) / 2) < Math.abs((p.s.from + p.s.to - x0 - x1) / 2) ? q : p))];
      if (best.length === 1) { this.addPart(best[0]!.i, m); continue; }
      const copies = best.map(({ s, i }, k) => {
        const c = this.copyOf(m, cutPiece(m.geometry, local, k ? s.from : -Infinity, k < best.length - 1 ? s.to : Infinity));
        this.addPart(i, c);
        return c;
      });
      m.visible = false;
      this.cut.push({ mesh: m, copies });
    }
    for (const { i } of mine) { const { beam } = this.stretches[i]!; if (beam) wall.add(beam); }
  }

  /** A door that is shut only while you walk stands in a wall, and opens with it. */
  private takeDoor(door: THREE.Object3D) {
    door.updateWorldMatrix(true, true);
    box.setFromObject(door);
    if (box.isEmpty()) return;
    box.getCenter(this.v);
    let best = -1, gap = 0.3;
    this.plan!.stretches.forEach((s, i) => {
      const dx = this.v.x - s.a[0], dz = this.v.z - s.a[1], t = dx * s.u[0] + dz * s.u[1], off = Math.abs(dx * s.n[0] + dz * s.n[1]);
      if (t > s.from && t < s.to && off < gap) { best = i; gap = off; }
    });
    if (best >= 0) door.traverse((o) => { if ((o as THREE.Mesh).isMesh) this.addPart(best, o as THREE.Mesh); });
  }

  private addPart(i: number, mesh: THREE.Mesh) {
    this.stretches[i]!.parts.push({ mesh, mat: mesh.material as Mats, glass: (mesh.userData as { kind?: string }).kind === 'window' || mesh.material === M.glass });
    this.stretchOf.set(mesh, i);
  }

  private apply() {
    const { state } = this;
    if (!state) return;
    this.stretches.forEach((item, i) => { const k = state.stretches[i]!.shown; if (k !== item.now) { item.now = k; this.show(item, k); } });
    for (const l of this.leaves) { const k = Math.min(l.shown, state.stretches[l.stretch]!.shown); if (k !== l.item.now) { l.item.now = k; this.show(l.item, k); } }
    this.things.forEach((item, i) => { const k = state.things[i]!.shown; if (k !== item.now || (k > 0 && k < 1)) { item.now = k; this.show(item, k); } });
  }

  /** Whether the beams of open walls are drawn: not over a camera that stands behind one, where a beam is a bar across the picture. */
  private across = true;
  beams(on: boolean) {
    if (on === this.across) return;
    this.across = on;
    for (const { beam, now } of this.stretches) if (beam) beam.visible = on && now < 1;
  }

  /** This much of an item: all of it as the plan drew it, none of it but its shadow, or in between. `all`: glass too (for the warm-up). */
  private show(item: Item, shown: number, all = false) {
    if (item.beam) item.beam.visible = shown < 1 && this.across;
    for (const p of item.parts) {
      const { mesh, mat } = p;
      if (shown >= 1) { mesh.material = mat; if (item.wall) mesh.visible = true; continue; }
      if (item.wall) mesh.visible = shown > 0 && (!p.glass || all);
      if (shown <= 0) { if (!item.wall) mesh.material = M.shadowOnly; continue; }
      if (p.glass) continue;
      if (!p.fades) { p.fades = swap(mat, fading); each(p.fades, (c) => this.clones.add(c)); }
      const from = Array.isArray(mat) ? mat : [mat];
      each(p.fades, (c) => c).forEach((c, i) => setFading(c, from[i]!, shown));
      mesh.material = p.fades;
    }
    // On no layer nothing draws it; whether it glows stays the engine's business (index.ts applyLamp).
    for (const g of item.glows) g.layers.mask = shown >= 1 ? 1 : 0;
  }
}
