/**
 * Walls, furniture and lamps that open for the camera behind you (docs/WALK.md "Walls open for the camera").
 * lib/walk-walls.ts says what is in the way; here it fades away, evenly, and comes back.
 *
 * - A wall opens from corner to corner, with its lintels, window frames, glass and shut doors. A drawn piece that runs on
 *   past the corner is cut there while you walk (`split`); the plan's own meshes come back as they were when you leave.
 * - Shadows stay: the sun is stopped by the walls' shadow-only twins (build.ts), and furniture that has gone is still
 *   there for the shadow map (`M.shadowOnly`). A lamp's body goes, never its light.
 * - The first fade must not stall: `wear` puts everything in its fading look for a moment, so the engine can have it
 *   compiled and drawn once beforehand (index.ts `warmWalk`). Until then things go and come at once.
 * - Anything fixed to a wall belongs in that wall's group (`userData.wall`, `index`), so it opens with it.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../shared/contract';
import { allShut, moveOpen, OPEN, openPlan, type OpenPlan, type OpenState, type Sight, type Stretch } from '../lib/walk-walls';
import { M } from './build';

/** Where the drawn home is: its walls, the doors that are shut only while you walk, and each piece of furniture and lamp. */
export type OpenParts = {
  walls: THREE.Object3D | null; doors: THREE.Object3D | null;
  objectFor(ref: { kind: 'furniture' | 'fixture'; id: string }): THREE.Object3D | null;
};

type Mats = THREE.Material | THREE.Material[];
/** One mesh that opens, and what it wears when it has not. */
type Part = { mesh: THREE.Mesh; mat: Mats; fades?: Mats; /** gone as soon as it starts: glass, whose photo would hang in the air. */ glass: boolean };
type Item = { parts: Part[]; /** A lamp's washes on the wall, and what they are seen by. */ glows: THREE.Object3D[]; wall: boolean; now: number };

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
  private last = 0;
  private readonly v = new THREE.Vector3();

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
      if (mine.length) this.takeWall(wall, mine);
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
    this.last = 0;
    this.apply();
  }

  /** Everything is as the plan drew it again. */
  undress() {
    if (!this.plan) return;
    this.was = this.state;
    for (const item of [...this.stretches, ...this.things]) this.show(item, 1);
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
    this.stretchOf.clear();
    this.thingOf.clear();
    this.plan = this.state = null;
  }

  /** One drawn frame. `s`: where you and the camera are; null when nothing need be open (through your own eyes, on the way out). True while there is more to draw. */
  tick(s: Sight | null, now: number, instant: boolean): boolean {
    if (!this.plan || !this.state) return false;
    // With Reduce Motion the camera is in your eyes, or away, in one cut: what was open for it need not wait to shut.
    const dt = !s && instant ? OPEN.hold : this.last ? Math.min((now - this.last) / 1000, 0.1) : 0;
    const more = moveOpen(this.plan, this.state, s, dt, instant || !this.warm);
    this.last = more ? now : 0;
    this.apply();
    return more;
  }

  /** Nothing is open and nothing is on its way. */
  get shut(): boolean {
    return !this.state || [...this.state.stretches, ...this.state.things].every((f) => f.shown === 1 && f.rest === Infinity);
  }

  /** This is open, or opening: you see past it, and it can't be aimed at. */
  isOpen(o: THREE.Object3D | null): boolean {
    for (; o && this.state; o = o.parent) {
      const w = this.stretchOf.get(o), t = this.thingOf.get(o), f = w !== undefined ? this.state.stretches[w] : t !== undefined ? this.state.things[t] : null;
      if (f) return f.rest < OPEN.hold;
    }
    return false;
  }

  /** For a mirror (engine/mirrors.ts): the walls and things that are open for the camera stand in it as they are; `false`: open again. */
  whole(on: boolean) {
    for (const item of [...this.stretches, ...this.things]) if (item.now < 1) this.show(item, on ? 1 : item.now);
  }

  /** Everything in its fading look, for the engine to compile and draw once; `false`: as it was. */
  wear(on: boolean) {
    for (const item of [...this.stretches, ...this.things]) this.show(item, on ? 0.5 : item.now, on);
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

  private takeWall(wall: THREE.Object3D, mine: { s: Stretch; i: number }[]) {
    const into = wall.matrixWorld.clone().invert(), found: THREE.Mesh[] = [];
    wall.traverse((o) => { if ((o as THREE.Mesh).isMesh) found.push(o as THREE.Mesh); });
    for (const m of found) {
      const local = into.clone().multiply(m.matrixWorld), [x0, x1] = along(m, local);
      const over = mine.filter(({ s }) => Math.min(x1, s.to) - Math.max(x0, s.from) > 0.02);
      const best = over.length ? over : [mine.reduce((p, q) => (Math.abs((q.s.from + q.s.to - x0 - x1) / 2) < Math.abs((p.s.from + p.s.to - x0 - x1) / 2) ? q : p))];
      if (best.length === 1) { this.addPart(best[0]!.i, m); continue; }
      const copies = best.map(({ s, i }, k) => {
        const c = new THREE.Mesh(cutPiece(m.geometry, local, k ? s.from : -Infinity, k < best.length - 1 ? s.to : Infinity), m.material);
        c.position.copy(m.position); c.quaternion.copy(m.quaternion); c.scale.copy(m.scale);
        c.castShadow = m.castShadow; c.receiveShadow = m.receiveShadow; c.renderOrder = m.renderOrder;
        c.layers.mask = m.layers.mask;
        c.onBeforeRender = m.onBeforeRender;
        c.userData = { ...m.userData };
        if (Object.hasOwn(m, 'raycast')) c.raycast = m.raycast; // what hangs on a wall still lets a click through to it
        m.parent!.add(c);
        this.addPart(i, c);
        return c;
      });
      m.visible = false;
      this.cut.push({ mesh: m, copies });
    }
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
    this.things.forEach((item, i) => { const k = state.things[i]!.shown; if (k !== item.now || (k > 0 && k < 1)) { item.now = k; this.show(item, k); } });
  }

  /** This much of an item: all of it as the plan drew it, none of it but its shadow, or in between. `all`: glass too (for the warm-up). */
  private show(item: Item, shown: number, all = false) {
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
