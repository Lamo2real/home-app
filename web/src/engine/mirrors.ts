/**
 * The real reflection in a mirror (docs/MATERIALS.md "Mirrors"): the room and you, drawn once more from behind the glass. Only
 * while you walk and stand before one, only the nearest, only the piece of the picture the glass covers, and only when the
 * picture itself is drawn: at rest nothing is.
 *
 * It is drawn just before the picture, with the same lights and the same shaders, so no shader is ever built for it. The moving
 * view's is a finished picture like the canvas; the still view's is plain light, one for each of its pictures, so in the
 * average it has the same soft shadows and clean edges as the room.
 */
import * as THREE from 'three';
import { glasses, SOME_ROOM, type Glass } from './furniture/mirror';
import { SHADOW_LAYER } from './build';
import { realRoom, REAL } from './light/glass';
import { drawsPlain } from './light/no-card';
import { smallScreen } from './light/pace';
import { lt } from './light/shared';
import { jitter } from './light/still';
import { M } from './materials/palette';
import type { FarShapes } from './lod';
import { drawShadows } from './person-shadow';

/** How fine the reflection is beside the picture round it, and the most points it has each way. */
const SHARE = { screen: 0.6, light: 0.75, pane: 0.5 }, MOST = { big: 1024, small: 384 };
/** A mirror further away than this keeps its plain picture, m; so does one when you stand this far outside its room. */
const NEAR = 6, OUTSIDE = 0.9;
/** A TV is large, and seen from across a living room by a camera behind you: a little further, m. */
const NEAR_TV = 8;

/** What is smaller in a mirror than this is left out of it, dots from its middle to its edge: nobody can see it, and in a dark screen's soft, faint picture more is lost. */
const TINY = { mirror: 0.8, faint: 7 };
/** A corner of a thing may be this far off in a mirror, dots (engine/lod.ts). */
const OFF = 1.5;

export type Look = 'screen' | 'light';
/** A window of the room you walk in, as the light knows it (light/rooms.ts). */
type Pane = { at: THREE.Vector3; w: number; h: number; normal?: THREE.Vector3 };
/** One wall's windows as one glass: `o` stands for it in the middle of them. */
type Wall = { o: THREE.Mesh; g: Glass; n: THREE.Vector3; off: number };
type Round = { m: THREE.Mesh; g: THREE.BufferGeometry | null; tall: number; ball: THREE.Sphere; box: THREE.Box3 };
const flip = new THREE.Matrix4().makeScale(-1, 1, 1), HALF = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

/** A camera as the mirror has it: as far behind the plane through `at` facing `n`, turned round, right and left changed over. */
export function behindGlass(from: THREE.PerspectiveCamera, at: THREE.Vector3, n: THREE.Vector3, to: THREE.PerspectiveCamera) {
  const d = at.dot(n), { x, y, z } = n;
  to.matrixWorld.set(
    1 - 2 * x * x, -2 * x * y, -2 * x * z, 2 * d * x,
    -2 * x * y, 1 - 2 * y * y, -2 * y * z, 2 * d * y,
    -2 * x * z, -2 * y * z, 1 - 2 * z * z, 2 * d * z,
    0, 0, 0, 1,
  ).multiply(from.matrixWorld).multiply(flip);
  to.matrixWorldInverse.copy(to.matrixWorld).invert();
  to.projectionMatrix.copy(flip).multiply(from.projectionMatrix).multiply(flip);
}

/**
 * A lit shade is many times as bright as the wall behind it. Looked at, the screen shows both as nearly white; of the little a window gives back
 * the difference is plain to see, and with the shade's glow as it is on the screen it was a brown box in the glass. So much brighter there.
 */
const SHADE_IN_PANE = 4;
/** And so much nearer to cream: on the screen what is that bright is nearly white, whatever its colour; in the glass it is too dim for that and was deep orange. */
const PALER_IN_PANE = 0.12, CREAM = new THREE.Color(0.7, 1, 0.45);

/** So far before the eye a glass counts as seen, m. */
const FRONT = 0.02;
/** The part of a picture the glass covers, -1 to 1: left, right, foot, top. Null when it is out of sight. */
export function covers(cam: THREE.PerspectiveCamera, world: THREE.Matrix4, w: number, h: number): [number, number, number, number] | null {
  const at = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, y]) => new THREE.Vector4((x * w) / 2, (y * h) / 2, 0, 1).applyMatrix4(world).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix));
  const box: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity];
  const take = (v: THREE.Vector4) => { const a = v.x / v.w, b = v.y / v.w; box[0] = Math.min(box[0], a); box[1] = Math.max(box[1], a); box[2] = Math.min(box[2], b); box[3] = Math.max(box[3], b); };
  // What of it lies beside or behind you is cut off: a glass wholly beside you is not "all of the picture" (a TV out of sight had the largest reflection there is).
  at.forEach((v, i) => {
    const u = at[(i + 1) % 4]!;
    if (v.w >= FRONT) take(v);
    if (v.w >= FRONT !== u.w >= FRONT) take(v.clone().lerp(u, (FRONT - v.w) / (u.w - v.w)));
  });
  const cut = box.map((e) => THREE.MathUtils.clamp(e, -1, 1)) as typeof box;
  return cut[1] - cut[0] > 1e-3 && cut[3] - cut[2] > 1e-3 ? cut : null;
}

/** Nothing between the eye and the glass is drawn: the near side of what `cam` sees is the glass itself (Lengyel's way). */
function cutAtGlass(cam: THREE.PerspectiveCamera, at: THREE.Vector3, n: THREE.Vector3) {
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, at).applyMatrix4(cam.matrixWorldInverse), e = cam.projectionMatrix.elements;
  const c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  c.multiplyScalar(2 / c.dot(new THREE.Vector4((Math.sign(c.x) + e[8]!) / e[0]!, (Math.sign(c.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!)));
  e[2] = c.x; e[6] = c.y; e[10] = c.z + 1; e[14] = c.w;
}

const round = (v: number) => Math.ceil(v / 128) * 128;

export class Mirrors {
  /** How often one was drawn. */
  drawn = 0;
  private readonly cam = new THREE.PerspectiveCamera();
  /** Far from everything, and it sees no further than its nose. */
  private readonly away = new THREE.PerspectiveCamera(1, 1, 0.01, 0.02);
  private readonly made: Partial<Record<string, THREE.WebGLRenderTarget>> = {};
  private readonly size = new THREE.Vector2();
  /** What a phone leaves out of this mirror, until the plan changes. */
  private apart: { glass: THREE.Mesh; list: THREE.Mesh[] } | null = null;
  /** A TV's reflection stands from an earlier one of the still view's pictures. */
  private kept = false;
  private readonly small = smallScreen();
  private readonly most = smallScreen() ? MOST.small : MOST.big;

  /**
   * `whole`: all of you and of the walls, or as they were: what is not drawn for the camera's sake still stands in a mirror. `faint`: a TV, and
   * you are left out of it: it hangs at chest height, and would show a body without a head.
   */
  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, private readonly whole: (on: boolean, faint: boolean) => void,
    /** The windows of the room you are in, and what is out of them: that is drawn only when one of them is in the mirror. */
    private readonly windows: () => readonly Pane[], private readonly outside: () => (THREE.Object3D | null)[],
    /** What only throws a shadow: nothing of it shows, so once the shadows are made it is left out. */
    private readonly unseen: () => (THREE.Object3D | null)[] = () => [],
    /** The home: on a phone a bathroom's mirror shows only what is in that room. */
    private readonly home: () => THREE.Object3D | null = () => null,
    /** Simpler shapes for what is small in it. */
    private readonly simpler: FarShapes | null = null) {
    this.away.position.set(0, -1e5, 0);
    this.away.userData.blind = true;
    this.cam.userData.mirror = true;
    this.cam.matrixAutoUpdate = this.cam.matrixWorldAutoUpdate = false;
  }

  /** Just before a picture is drawn. `stand`: where you stand on the plan, while you walk in the home. `turn`: which of the still view's pictures this is. */
  before(look: Look, stand: readonly [number, number] | null, turn = -1) {
    this.mirrors(look, stand, turn);
    this.panes(look, stand, turn);
  }

  /**
   * At night a window mirrors the lit room: while the view moves its shader makes that up from plain boxes (light/glass.ts), and the still
   * view, which has time, draws the room itself behind the panes of the two walls that fill most of the picture. One in four of its pictures
   * draws each; the others keep it. By day the outside outshines it. A phone draws only the largest wall's, small.
   */
  private panes(look: Look, stand: readonly [number, number] | null, turn: number) {
    const on = realRoom.lgReal.value;
    if (look !== 'light' || !stand || turn < 0 || lt.ltHaze.value[3]! > 0.5 || drawsPlain() || typeof this.renderer.getDrawingBufferSize !== 'function') { on.fill(0); this.walls = []; return; }
    if (turn === 0 || !this.walls.length) { on.fill(0); this.walls = this.inSight(); }
    this.walls.forEach((w, i) => {
      if (on[i * 4 + 3] && (turn * 0.6180339887 + 0.5 * i) % 1 > 0.25) return;
      const was = [...glasses.values()].map((g) => [g, g.uniforms.mrOn.value] as const), others = [...on];
      // What other glass shows is right for the camera only, and no picture may be looked up while it is drawn.
      for (const [g] of was) g.uniforms.mrOn.value = 0;
      on.fill(0); realRoom.lgReal0.value = realRoom.lgReal1.value = null;
      const drawn = this.draw(w.o, w.g, look, turn, `pane${i}`);
      for (const [g, v] of was) g.uniforms.mrOn.value = v;
      on.set(others);
      if (drawn) on.set([w.n.x, w.n.z, w.off, 1], i * 4);
      this.walls.forEach((q, j) => { (j ? realRoom.lgReal1 : realRoom.lgReal0).value = on[j * 4 + 3] ? q.g.uniforms.mrMap.value : null; });
      (i ? realRoom.lgRealAt1 : realRoom.lgRealAt0).value.multiplyMatrices(w.g.uniforms.mrAt.value, new THREE.Matrix4().copy(w.o.matrixWorld).invert());
    });
  }
  private walls: Wall[] = [];

  /** The walls with windows of the room you are in that you look at from inside, the ones that fill most of the picture first. */
  private inSight(): Wall[] {
    this.camera.updateMatrixWorld();
    const eye = new THREE.Vector3().setFromMatrixPosition(this.camera.matrixWorld), found = new Map<string, { n: THREE.Vector3; off: number; list: Pane[] }>();
    for (const p of this.windows()) {
      if (!p.normal) continue;
      const off = p.normal.x * p.at.x + p.normal.z * p.at.z, key = [p.normal.x, p.normal.z, off].map((v) => Math.round(v * 20)).join();
      if (p.normal.x * eye.x + p.normal.z * eye.z - off < 0.3) continue;
      const one = found.get(key) ?? { n: p.normal, off, list: [] };
      one.list.push(p); found.set(key, one);
    }
    const out: { wall: Wall; size: number }[] = [];
    for (const { n, off, list } of found.values()) {
      const u = new THREE.Vector3(n.z, 0, -n.x), box = [Infinity, -Infinity, Infinity, -Infinity] as [number, number, number, number];
      let size = 0;
      const place = (p: { x: number; y: number }) => new THREE.Matrix4().makeBasis(u, new THREE.Vector3(0, 1, 0), n).setPosition(u.clone().multiplyScalar(p.x).addScaledVector(n, off).setY(p.y));
      for (const p of list) {
        const x = p.at.dot(u), c = covers(this.camera, place({ x, y: p.at.y }), p.w, p.h);
        if (!c) continue;
        // (A window beside you covers all of the picture, as far as that can tell: it counts when its middle is in sight.)
        const mid = p.at.clone().project(this.camera);
        if (c[1] - c[0] > 1.99 && c[3] - c[2] > 1.99 && (Math.max(Math.abs(mid.x), Math.abs(mid.y)) > 1 || mid.z > 1)) continue;
        size += (c[1] - c[0]) * (c[3] - c[2]);
        box[0] = Math.min(box[0], x - p.w / 2); box[1] = Math.max(box[1], x + p.w / 2); box[2] = Math.min(box[2], p.at.y - p.h / 2); box[3] = Math.max(box[3], p.at.y + p.h / 2);
      }
      if (size < 0.004) continue;
      const o = new THREE.Mesh();
      o.matrixWorld.copy(place({ x: (box[0] + box[1]) / 2, y: (box[2] + box[3]) / 2 }));
      const uniforms: Glass['uniforms'] = { mrOn: { value: 0 }, mrMap: { value: null }, mrAt: { value: new THREE.Matrix4() }, mrLight: { value: 0 } };
      out.push({ size, wall: { o, n, off, g: { w: box[1] - box[0], h: box[3] - box[2], room: SOME_ROOM, uniforms } } });
    }
    return out.sort((a, b) => b.size - a.size).slice(0, this.small ? 1 : REAL).map((e) => e.wall);
  }

  private mirrors(look: Look, stand: readonly [number, number] | null, turn: number) {
    // A TV's reflection is faint and soft: one in four of the still view's pictures draws it, the others keep it. Not every fourth one, or
    // it would always be the same lamp's (each picture has one of them).
    if (stand && look === 'light' && turn > 0 && this.kept && (turn * 0.6180339887) % 1 > 0.25) return;
    this.kept = false;
    for (const g of glasses.values()) g.uniforms.mrOn.value = 0;
    if (!stand) { this.free(); return; }
    if (!glasses.size || typeof this.renderer.getDrawingBufferSize !== 'function') return; // (tests draw with a stand-in)
    const { camera } = this;
    camera.updateMatrixWorld();
    const best = this.nearest(stand);
    if (!best) {
      // You stand still and no glass is in sight: what it was drawn into goes back too.
      if (turn === 0) for (const k of ['screen', 'light'] as const) this.drop(k);
      return;
    }
    const on = [...realRoom.lgReal.value];
    realRoom.lgReal.value.fill(0);
    this.draw(best[0], best[1], look, turn);
    realRoom.lgReal.value.set(on);
  }

  /** The glass before you: seen from its front, near, and you are in its own room or its doorway (the camera may be further back). */
  private nearest(stand: readonly [number, number]): [THREE.Mesh, Glass] | null {
    const eye = new THREE.Vector3(), me = new THREE.Vector3();
    let best: [THREE.Mesh, Glass] | null = null, gap = NEAR_TV;
    for (const [o, g] of glasses) {
      let top: THREE.Object3D = o, seen = o.visible;
      while (top.parent) { top = top.parent; seen &&= top.visible; }
      if (!seen || top !== this.scene) continue;
      o.updateWorldMatrix(true, false);
      o.worldToLocal(eye.setFromMatrixPosition(this.camera.matrixWorld));
      o.worldToLocal(me.set(stand[0], 0, stand[1]));
      if (g.faint && this.small) continue; // too faint to draw a phone's room twice for
      const { room } = g, d = eye.length();
      if (d >= gap || (!g.faint && d >= NEAR) || eye.z < 0.05 || me.z < 0 || me.z > room.deep + OUTSIDE || me.x < room.x0 - OUTSIDE || me.x > room.x1 + OUTSIDE) continue;
      if (!covers(this.camera, o.matrixWorld, g.w, g.h)) continue;
      best = [o, g]; gap = d;
    }
    return best;
  }

  /** `pane`: this is a wall's windows, and which: never the street in it. True when it was drawn. */
  private draw(o: THREE.Mesh, g: Glass, look: Look, turn: number, pane = ''): boolean {
    const { renderer, scene, cam } = this, n = new THREE.Vector3().setFromMatrixColumn(o.matrixWorld, 2).normalize(), at = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    behindGlass(this.camera, at, n, cam);
    cam.near = this.camera.near; cam.far = this.camera.far; cam.layers.mask = this.camera.layers.mask;
    const box = covers(cam, o.matrixWorld, g.w, g.h);
    if (!box) return false;
    renderer.getDrawingBufferSize(this.size);
    const [l, r, b, t] = box, px = (share: number, all: number) => Math.max(8, Math.min(this.most, Math.ceil((share / 2) * all * SHARE[pane ? 'pane' : look])));
    const w = px(r - l, this.size.x), h = px(t - b, this.size.y), to = this.target(look, w, h, pane || look);
    // Only the part of the picture with the glass in it, a point wider all round; each of the still view's is a part of a point aside.
    const [jx, jy] = turn < 0 ? [0, 0] : jitter(turn);
    const kx = (2 / (r - l)) * (1 - 4 / w), ky = (2 / (t - b)) * (1 - 4 / h);
    const crop = new THREE.Matrix4().set(kx, 0, 0, (-kx * (l + r)) / 2 + (2 * jx) / w, 0, ky, 0, (-ky * (b + t)) / 2 + (2 * jy) / h, 0, 0, 1, 0, 0, 0, 0, 1);
    cam.projectionMatrix.premultiply(crop);
    const { mrAt, mrMap, mrOn } = g.uniforms;
    mrAt.value.makeScale(w / to.width, h / to.height, 1).multiply(HALF).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse).multiply(o.matrixWorld);
    cutAtGlass(cam, at.addScaledVector(n, 0.002), n);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    to.viewport.set(0, 0, w, h);
    const was = renderer.getRenderTarget(), sees = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const shut = !g.faint && !pane && this.windows().some((q) => sees.intersectsSphere(new THREE.Sphere(q.at, Math.hypot(q.w, q.h) / 2))) ? [] : this.outside();
    // The shadows are the picture's own: made first, while everything is still as it is there, by a camera that sees nothing.
    if (renderer.shadowMap?.needsUpdate) {
      this.away.layers.mask = cam.layers.mask;
      renderer.setRenderTarget(to);
      drawShadows(renderer, scene, this.away);
    }
    // (What only throws a shadow is on a layer of its own.)
    cam.layers.disable(SHADOW_LAYER);
    this.whole(true, !!g.faint);
    const out = [...shut, ...this.unseen(), ...(this.small && g.room.tiled ? this.elsewhere(o, g) : []), ...this.lost(h, g.faint ? TINY.faint : TINY.mirror, sees)].filter((q) => q?.visible) as THREE.Object3D[];
    for (const q of out) q.visible = false;
    const shades = (pane ? this.shades() : []).map((s) => ({ s, was: s.emissiveIntensity, hue: s.emissive.clone() }));
    for (const { s } of shades) { s.emissiveIntensity *= SHADE_IN_PANE; s.emissive.lerp(CREAM, PALER_IN_PANE); }
    o.visible = false;
    this.simpler?.on((m) => this.simpler!.cell * this.dots(this.ballOf.get(m), h) < OFF);
    try {
      renderer.setRenderTarget(to);
      renderer.render(scene, cam);
      mrMap.value = to.texture;
      mrOn.value = 1;
      g.uniforms.mrLight.value = look === 'light' ? 1 : 0;
      this.drawn++;
      if (!pane) this.kept = look === 'light' && !!g.faint;
      return true;
    } finally {
      this.simpler?.off();
      for (const { s, was, hue } of shades) { s.emissiveIntensity = was; s.emissive.copy(hue); }
      for (const q of out) q.visible = true;
      o.visible = true;
      this.whole(false, !!g.faint);
      renderer.setRenderTarget(was);
    }
  }

  /** Each thing of the home, and the ball and the box round it where it stands. */
  private round: Round[] | null = null;
  private readonly ballOf = new WeakMap<THREE.Mesh, THREE.Sphere>();
  private readonly eye = new THREE.Vector3();

  /** The lamps' shades (furniture/lamps.ts), each once. */
  private shades(): THREE.MeshStandardMaterial[] {
    return [...new Set((this.round ?? []).map((r) => r.m.material as THREE.MeshStandardMaterial))].filter((m) => m.userData?.shade);
  }

  /** How many dots of the mirror's picture, `h` high, a metre is at the nearest point of `ball`. */
  private dots(ball: THREE.Sphere | undefined, h: number): number {
    return ball ? (this.cam.projectionMatrix.elements[5]! * h) / 2 / Math.max(0.1, ball.center.distanceTo(this.eye) - ball.radius) : Infinity;
  }

  /** What is smaller than `least` dots in a picture `h` high, or beside it: a long wall's box says more than the ball round it. */
  private lost(h: number, least: number, sees: THREE.Frustum): THREE.Mesh[] {
    this.eye.setFromMatrixPosition(this.cam.matrixWorld);
    if (!this.round) {
      const list: Round[] = this.round = [];
      this.home()?.traverse((q) => {
        const m = q as THREE.Mesh;
        if (!m.isMesh || m.children.length || (m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return;
        const ball = new THREE.Sphere();
        list.push({ m, g: null, tall: 0, ball, box: new THREE.Box3() });
        this.ballOf.set(m, ball);
      });
    }
    const out: THREE.Mesh[] = [];
    for (const r of this.round) {
      const { m, ball, box } = r, g = m.geometry;
      if (!m.visible) continue;
      // Once for each shape: a wall may have been cut open or lowered when it was last looked at.
      if (r.g !== g || r.tall !== m.matrixWorld.elements[5]) {
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (!g.boundingBox) g.computeBoundingBox();
        m.updateWorldMatrix(true, false);
        ball.copy(g.boundingSphere!).applyMatrix4(m.matrixWorld);
        box.copy(g.boundingBox!).applyMatrix4(m.matrixWorld);
        r.g = g; r.tall = m.matrixWorld.elements[5]!;
      }
      if (ball.radius * this.dots(ball, h) < least || !sees.intersectsBox(box)) out.push(m);
    }
    return out;
  }

  /**
   * On a phone, for a room tiled all round with its door shut: everything that is not in it, not on the walls round it, or
   * behind the tiles. The mirror is small there and each thing in it is drawn a second time.
   */
  private elsewhere(o: THREE.Mesh, g: Glass): THREE.Mesh[] {
    if (this.apart?.glass === o) return this.apart.list;
    const list: THREE.Mesh[] = [], { room } = g, into = o.matrixWorld.clone().invert(), box = new THREE.Box3(), at = new THREE.Matrix4();
    const look = (q: THREE.Object3D, wall: boolean) => {
      wall ||= !!q.userData.wall;
      const m = q as THREE.Mesh;
      if (m.isMesh && m !== o) {
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        q.updateWorldMatrix(true, false);
        box.copy(m.geometry.boundingBox!).applyMatrix4(at.multiplyMatrices(into, m.matrixWorld));
        const e = wall ? 0.14 : -0.1, x = Math.min(box.max.x, room.x1 + e) - Math.max(box.min.x, room.x0 - e), z = Math.min(box.max.z, room.deep + e) - Math.max(box.min.z, -e);
        // A wall that only meets the room at a corner is another room's; so is all that lies on the mirror's own wall out of its sight.
        const here = x > 0 && z > 0 && (!wall || (Math.max(x, z) > 0.4 && box.max.z > 0.2 && m.material !== M.wall));
        if (!here && !m.children.length) list.push(m); // (one that carries others, a light say, stays: they would go with it)
      }
      for (const c of q.children) look(c, wall);
    };
    const home = this.home();
    if (home) look(home, false);
    this.apart = { glass: o, list };
    return list;
  }

  /** The plan changed, or what stands for it while you walk. */
  forget() { this.apart = null; this.round = null; this.kept = false; }

  private target(look: Look, w: number, h: number, key: string): THREE.WebGLRenderTarget {
    let t = this.made[key];
    if (t && t.width >= w && t.height >= h) return t;
    const W = Math.max(round(w), t?.width ?? 0), H = Math.max(round(h), t?.height ?? 0);
    t?.dispose();
    const screen = look === 'screen';
    t = new THREE.WebGLRenderTarget(W, H, {
      type: screen ? THREE.UnsignedByteType : THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
      depthBuffer: true, stencilBuffer: true, samples: screen ? (this.most > 512 ? 4 : 2) : 0, colorSpace: screen ? THREE.SRGBColorSpace : THREE.NoColorSpace,
    });
    // three then draws into it just as onto the canvas, with the very same shaders (the tone curve and the screen's colours in them).
    if (screen) { t.texture.internalFormat = 'RGBA8'; (t as unknown as { isXRRenderTarget: boolean }).isXRRenderTarget = true; }
    return (this.made[key] = t);
  }

  private drop(key: string) {
    const t = this.made[key];
    if (!t) return;
    for (const g of glasses.values()) if (g.uniforms.mrMap.value === t.texture) g.uniforms.mrMap.value = null;
    t.dispose();
    delete this.made[key];
  }

  /** You left the walk: its pictures go. */
  free() {
    this.kept = false;
    this.apart = this.round = null;
    this.walls = [];
    realRoom.lgReal.value.fill(0); realRoom.lgReal0.value = realRoom.lgReal1.value = null;
    for (const k of Object.keys(this.made)) { this.made[k]!.dispose(); delete this.made[k]; }
    for (const g of glasses.values()) { g.uniforms.mrMap.value = null; g.uniforms.mrOn.value = 0; }
  }
}
