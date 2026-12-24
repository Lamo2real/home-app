/**
 * You while walking (docs/WALK.md "Seen from behind"): where you stand and where the camera is, kept from frame to frame.
 * lib/third-person.ts works both out. Here they get a body (avatar.ts), a soft patch of shade under its feet, a fade when
 * the camera comes too near, and a hold on what you aim at while the camera changes over.
 *
 * The engine (index.ts) asks for a step, takes the view and draws. Through your own eyes there is no figure, and walking
 * is lib/walk.ts `step`, as it was before there was one. The root goes in the scene but not in its pickable world, so no
 * ray ever meets the figure.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../shared/contract';
import { canTouch, handAt, REACH } from '../lib/gait';
import {
  aimPast, aside, cameraAt, cameraWorld, headLook, inBetween, inSun, moveFigure, moveRig, ownEyes, setsOff, standAt, standsStill, strideLength, THIRD, turnBetween, turnedTo,
  type Anim, type CameraWorld, type Figure, type Rig, type Vec3, type WalkCamera,
} from '../lib/third-person';
import { distance, type Point } from '../lib/layout-edit';
import { clampPitch, step, WALK, type WalkInput, type WalkWorld } from '../lib/walk';
import { openWorld, type WalkWalls } from '../lib/walk-walls';
import { makeAvatar, type Avatar, type AvatarPose } from './avatar';

/** What a step needs: what is in the way, what you press, the way you look, the screen's shape and the time since the last one, s. */
export type WalkStep = { world: WalkWorld; input: WalkInput; yaw: number; pitch: number; aspect: number; dt: number };
/** Tests: whose eyes, where you stand and what you do, the camera and its place beside, behind and over you, how much of the figure is drawn (0..1), and whether it is the person from his file. */
export type WalkFigure = {
  camera: WalkCamera; pos: Point; heading: number; speed: number; anim: Anim;
  eye: Vec3; side: number; arm: number; up: number; /** How much of a doorway's own picture it has, 0..1. */ door: number; shown: number; still: boolean; person: boolean;
};

/** The person's file, with his pictures in full and at half the size. Hosted files are kept for a year: a new one gets a new name (scripts/person.mjs). */
export const PERSON_FILE = { full: '/assets/person/person-1.bin', small: '/assets/person/person-1-small.bin' } as const;
/** You walk in and the person's file is not here yet: this much longer, ms; then the figure built from code walks this once. */
const WAIT_MS = 1500;
/** The figure comes and goes in this long, s; and at once as the camera comes this near to its head (m: some of it goes, all of it has gone), so you never see into it. */
const FADE_S = 0.14;
const HEAD = { some: 0.3, all: 0.2 } as const;
/** What you aim at stays under the dot only when it is at least this far from you, m: nearer, the view would swing round for it. */
const HOLD_FROM = 1.2;
/** Moved further than this by a change of the plan, m, the camera is with you at once. */
const CUT_FROM = 0.3;
/** Further to the side than this, radians, the body turns to what the hand goes for; and after so long, s, the hand lets it be. */
const TO_THE_SIDE = 1.05, GIVES_UP = 0.8;
/** You look a little down when you walk in with your own eyes, radians. */
const OWN_PITCH = -0.06;
/** The patch of shade under the feet: m across and along, m over the floor (over a rug and the lamps' pools of light), and how dark. */
const SHADE = { w: 0.62, d: 0.5, y: 0.018, dark: 0.42 } as const;

const sameBody = (a: Figure, b: Figure | null) =>
  !!b && a.pos[0] === b.pos[0] && a.pos[1] === b.pos[1] && a.heading === b.heading && a.phase === b.phase && a.speed === b.speed && a.turn === b.turn;

/** A soft round patch: dark in the middle, nothing at the edge. */
function makeShade(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const N = 32, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const r2 = ((i + 0.5) / N - 0.5) ** 2 * 4 + ((j + 0.5) / N - 0.5) ** 2 * 4;
    data[(j * N + i) * 4 + 3] = Math.round(255 * Math.max(0, 1 - r2) ** 2);
  }
  const map = new THREE.DataTexture(data, N, N);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(SHADE.w, SHADE.d), new THREE.MeshBasicMaterial({ map, color: '#000000', transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 1; // after the floor's pools of light
  return m;
}

export class WalkRig {
  /** Goes in the scene, outside the pickable world. */
  readonly root = new THREE.Group();
  /** The figure moved, came or went in the sun in the last tick: the home's shadow has to be drawn again. */
  castsNew = false;
  /** Whether walls open for the camera (lib/walk-walls.ts) or stop it. Set before you walk in, or followed by `setLayout`. */
  walls: WalkWalls = 'solid';
  private sunny = false;
  private layout: HomeLayout | null = null;
  private home: CameraWorld = { solid: [], top: Infinity };
  private fig: Figure = standAt([0, 0], 0);
  private rig: Rig = ownEyes([0, 0]);
  private look: readonly [yaw: number, pitch: number] = [0, 0];
  /** The place under the dot when the camera began to change over: it stays there until you look or walk elsewhere. */
  private hold: Vec3 | null = null;
  private on = false;
  /** Where the right hand goes, how far at most, how long it waited for the body to turn there, and for how long it is on its way, s. */
  private hand: { at: Vec3; most: number; waited: number; t: number } | null = null;
  /** A foot landed in the last step: which one (0 left, 1 right). */
  landed: 0 | 1 | null = null;
  /** Through your own eyes there is no body to go by: how far into a stride you are. */
  private stride = 0;
  private avatar: Avatar | null = null;
  /** The person on his way from his file, and he himself when he came too late for this walk. */
  private coming: Promise<void> | null = null;
  private late: Avatar | null = null;
  private wait = 0;
  private gone = false;
  private readonly shade = makeShade();
  private ready = false;
  /** The next frame cuts: with Reduce Motion walking in, changing eyes and leaving glide nowhere. */
  private cut = false;
  /** The figure could not be drawn yet in a frame that cut (the very first walk): then it is there at once when it can. */
  private due = false;
  /** How much of the figure is drawn, 0..1, and what its materials have now. */
  private shown = 0;
  private faded = -1;
  private drawn: Figure | null = null;
  private last = 0;
  /** How long you have been breathing, s, and where the last picture was taken from: you breathe only in frames the camera's own moving asks for, so at rest nothing is drawn for it. */
  private breath = 0;
  private seenFrom = { now: 0, key: '' };
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  /**
   * `reduced`: Reduce Motion is on. `changed`: you walk, and the figure can be drawn now. `prepare`: gets the graphics chip ready to
   * draw this. `file`: the person's (person.ts); without one the figure built from code walks.
   */
  constructor(
    private eyes: WalkCamera, private readonly reduced: () => boolean, private readonly changed: () => void,
    private readonly prepare: (o: THREE.Object3D) => Promise<unknown> = async () => {}, private readonly file?: string,
  ) {
    this.root.name = 'walk';
    this.root.visible = false;
    this.root.add(this.shade);
  }

  get camera(): WalkCamera { return this.eyes; }
  /** Where you stand. */
  get pos(): Point { return this.fig.pos; }
  /** How far up or down you look when you walk in. */
  get startPitch(): number { return this.eyes === 'third' ? THIRD.pitch : OWN_PITCH; }

  /** What stops the camera in this home. */
  private worldOf(layout: HomeLayout): CameraWorld { return this.walls === 'open' ? openWorld(layout) : cameraWorld(layout); }

  /** How far behind you the camera gets, m, standing in this home and facing a way; nothing through your own eyes. */
  behind(layout: HomeLayout, world: WalkWorld, aspect: number): (pos: Point, yaw: number) => number {
    if (this.eyes === 'first') return () => 0;
    const home = this.worldOf(layout);
    return (pos, yaw) => moveRig(home, world, ownEyes(pos, yaw), pos, yaw, THIRD.pitch, { camera: 'third', aspect, dt: 0, instant: true }).arm;
  }

  /** You stand here now, the camera already in its place. `fades`: the figure comes in softly, as when you walk in. */
  enter(layout: HomeLayout, world: WalkWorld, pos: Point, yaw: number, pitch: number, aspect: number, fades = true) {
    const there = this.on && pos[0] === this.fig.pos[0] && pos[1] === this.fig.pos[1];
    this.on = true;
    this.layout = layout;
    this.home = this.worldOf(layout);
    this.fig = standAt(pos, yaw);
    this.look = [yaw, pitch];
    this.hold = this.hand = null;
    this.cut = this.reduced();
    this.rig = moveRig(this.home, world, ownEyes(pos, yaw), pos, yaw, pitch, { camera: this.eyes, aspect, dt: 0, instant: true });
    if (!fades) this.shown = 1;
    else if (!there) this.shown = 0; // changing eyes on the way in, you stand there already
    if (this.late && !this.shown) { this.drop(); this.put(this.late); this.late = null; }
    if (this.eyes === 'third') this.dress();
    this.avatar?.setPose(this.pose());
    this.avatar?.tick(10); // standing, not on its way to it
  }

  /** The plan changed while you walk, and this is where you stand now. Far from where you stood it is a cut: what is in between may be a wall. */
  setLayout(layout: HomeLayout, pos: Point) {
    this.layout = layout;
    this.home = this.worldOf(layout);
    this.cut ||= distance(pos, this.fig.pos) > CUT_FROM;
    this.fig = { ...this.fig, pos };
  }

  /** Whose eyes from now on. `aim` is the place under the dot now, if there is one: it stays there. */
  setCamera(c: WalkCamera, aim: Vec3 | null = null) {
    this.eyes = c;
    this.cut = this.reduced();
    this.hold = this.on && aim && distance([aim[0], aim[2]], this.fig.pos) > HOLD_FROM ? aim : null;
    if (this.on && c === 'third') this.dress();
  }

  /** You stop walking: the figure fades (`now`: is gone at once), the camera is the engine's again. */
  leave(now = false) {
    this.on = false;
    this.hold = this.hand = null;
    this.cut = this.reduced();
    if (now) { this.shown = 0; this.root.visible = false; }
  }

  /**
   * Your hand goes to this place in the room, or points at it when that is too far off; what it is for has happened by then.
   * Standing, you turn to what is beside or behind you. Nobody sees it through your own eyes, and with Reduce Motion it stays down.
   */
  reachFor(at: Vec3) {
    if (!this.on || this.eyes !== 'third' || this.reduced()) return;
    this.hand = { at, most: canTouch(this.fig.pos, at) ? 1 : REACH.points, waited: 0, t: 0 };
    if (standsStill(this.fig) && Math.abs(aside(this.fig, [at[0], at[2]])) > TO_THE_SIDE) this.fig = turnedTo(this.fig, [at[0], at[2]]);
  }

  /** The hand, `dt` seconds on. It sets out once the body faces the place, and not at all when you walk away from it. */
  private moveHand(dt: number) {
    const h = this.hand;
    if (!h) return;
    if (h.t || Math.abs(aside(this.fig, [h.at[0], h.at[2]])) <= TO_THE_SIDE) h.t += dt;
    else if ((h.waited += dt) > GIVES_UP) this.hand = null;
    if (handAt(h.t) === null) this.hand = null;
  }

  /** You and the camera, a moment on. `more`: something still moves. The way you look changes only while the camera changes over. */
  step(o: WalkStep): { yaw: number; pitch: number; more: boolean } {
    const { world, input, dt, aspect } = o, calm = this.reduced(), was = this.fig.pos, before = this.eyes !== 'third' ? this.stride : standsStill(this.fig) ? setsOff(this.fig.phase) : this.fig.phase;
    let { yaw, pitch } = o;
    if (this.eyes === 'third') this.fig = moveFigure(world, this.fig, input, yaw, dt, calm);
    else {
      const pos = step(world, was, yaw, input, dt), k = dt > 0 ? 1 / Math.min(dt, 0.1) : 0;
      // While you still see yourself your body walks on as it was; the speed is kept for the moment you step out of your eyes again.
      const body = this.shown ? moveFigure(world, this.fig, input, yaw, dt, calm) : standAt(pos, yaw);
      this.fig = { ...body, pos, vel: [(pos[0] - was[0]) * k, (pos[1] - was[1]) * k] };
    }
    const gone = distance(this.fig.pos, was);
    this.stride = this.eyes === 'third' ? this.fig.phase : gone ? (this.stride + gone / strideLength(gone / Math.max(dt, 1e-3))) % 1 : 0;
    // Half a stride further on, or round to its start again: that is where a foot comes down. Not when it only stands up straight.
    const half = (p: number) => Math.floor(p * 2) % 2;
    this.landed = gone && half(before) !== half(this.stride) ? (half(this.stride) as 0 | 1) : null;
    if (input.forward || input.right || yaw !== this.look[0] || pitch !== this.look[1]) this.hold = null;
    const move = () => { this.rig = moveRig(this.home, world, this.rig, this.fig.pos, yaw, pitch, { camera: this.eyes, aspect, dt, instant: this.cut, calm, vel: calm ? undefined : this.fig.vel }); };
    move();
    if (this.hold) {
      const a = aimPast(this.rig, this.hold);
      yaw += turnBetween(yaw, a.yaw);
      pitch = clampPitch(a.pitch);
      if (this.cut) move(); // its place for the way you look now
      if (this.rig.still) this.hold = null;
    }
    this.look = [yaw, pitch];
    return { yaw, pitch, more: !!this.hold || !this.rig.still || (this.eyes === 'third' && !standsStill(this.fig)) };
  }

  /** The camera now, for the way you look. */
  view(yaw: number, pitch: number): { pos: THREE.Vector3; q: THREE.Quaternion; fov: number } {
    return {
      pos: new THREE.Vector3(...cameraAt(this.rig, yaw, pitch)),
      q: new THREE.Quaternion().setFromEuler(this.euler.set(pitch - this.rig.dip, yaw + this.rig.toe, 0)),
      fov: this.rig.lens,
    };
  }

  /** How far the camera is turned in past you and tipped down in a doorway, radians (THIRD.doorway). */
  get turnedIn(): { toe: number; dip: number } { return this.rig; }
  /** How far the camera is behind you, m. */
  get arm(): number { return this.rig.arm; }
  /** The figure stands in the sun and is seen: it has a shadow. */
  get casts(): boolean { return this.sunny; }

  /** Something seen here is between the camera and you: aiming goes past it. */
  between(p: THREE.Vector3): boolean {
    return this.rig.arm > 0 && inBetween(this.rig, this.look[0], this.look[1], [p.x, p.y, p.z]);
  }

  /** One drawn frame: the figure where you are now, its shade under it, coming or going. `sun`: where it shines from, if it does. `from`: where the picture is taken. True while something still moves. */
  tick(now: number, sun: THREE.Vector3 | null, from: THREE.Vector3): boolean {
    const cut = this.cut || this.due;
    this.due = cut && this.on && !this.ready;
    this.cut = this.castsNew = false;
    if (!this.on && !this.shown) { this.castsNew = this.sunny; this.sunny = false; }
    if (!this.avatar || (!this.on && !this.shown)) { this.last = 0; return false; }
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 0;
    const want = this.on && this.ready && this.rig.seen ? 1 : 0, was = this.shown;
    const near = Math.hypot(from.x - this.fig.pos[0], from.y - WALK.eye, from.z - this.fig.pos[1]);
    this.shown = Math.min(cut ? want : was + THREE.MathUtils.clamp(want - was, -dt / FADE_S, dt / FADE_S), THREE.MathUtils.clamp((near - HEAD.all) / (HEAD.some - HEAD.all), 0, 1));
    this.root.visible = this.shown > 0;
    let moves = false;
    this.moveHand(dt);
    const key = [from.x, from.y, from.z, ...this.look].join();
    if (key !== this.seenFrom.key) {
      const gap = (now - this.seenFrom.now) / 1000;
      if (gap > 0 && gap < 0.1 && !this.reduced()) this.breath += gap;
      this.seenFrom = { now, key };
    }
    if (this.root.visible) {
      this.avatar.setPose(this.pose());
      moves = this.avatar.tick(this.reduced() ? 10 : dt) || !!this.hand;
      this.shade.position.set(this.fig.pos[0], SHADE.y, this.fig.pos[1]);
      this.shade.rotation.z = this.fig.heading;
    }
    if (this.shown !== this.faded) this.fade();
    if (this.shown !== was || (this.root.visible && (moves || !sameBody(this.fig, this.drawn)))) {
      const sunny = !!sun && this.shown > 0 && inSun(this.layout!, this.fig.pos, [sun.x, sun.y, sun.z]);
      this.castsNew = sunny || this.sunny; // once more when you step out of it
      this.sunny = sunny;
    }
    this.drawn = this.fig;
    const more = moves || this.shown !== want;
    this.last = more || !standsStill(this.fig) || this.hand ? now : 0;
    return more;
  }

  get figure(): WalkFigure | null {
    if (!this.on) return null;
    const { pos, heading, speed, anim } = this.fig, { side, arm, up, door, still } = this.rig;
    return { camera: this.eyes, pos: [...pos], heading, speed, anim, eye: cameraAt(this.rig, ...this.look), side, arm, up, door, shown: this.shown, still, person: !!this.avatar?.person };
  }

  dispose() {
    this.gone = true;
    clearTimeout(this.wait);
    this.drop();
    this.late?.dispose();
    this.shade.geometry.dispose();
    this.shade.material.map?.dispose();
    this.shade.material.dispose();
  }

  /** Has the figure ready before anyone walks in: home at rest is a good time for it. True once it can be drawn. */
  async makeReady(): Promise<boolean> {
    if (this.eyes !== 'third' || !this.file) return this.ready;
    await this.fetch();
    return this.ready;
  }

  /** For a picture nobody sees: the whole figure, or as it is again. */
  wear(on: boolean) { this.root.visible = on ? this.ready : this.shown > 0; }

  /** For a mirror (engine/mirrors.ts): all of you, though through your own eyes, or close behind you, you are not drawn; or as you are again. */
  mirrored(on: boolean) {
    if (!this.on || !this.ready || !this.avatar) return;
    if (this.shown < 1) { const now = this.shown; if (on && !now) this.avatar.setPose(this.pose()); this.fade(this.avatar, on ? 1 : now); this.faded = now; }
    this.root.visible = on || this.shown > 0;
  }

  /**
   * The figure is made the first time someone walks seen from behind, and comes in once it can be drawn without holding up
   * the camera on its way.
   */
  private dress() {
    if (this.avatar) return;
    if (!this.file) { this.put(makeAvatar()); return; }
    void this.fetch();
    this.wait ||= window.setTimeout(() => { if (!this.avatar && !this.gone) this.put(makeAvatar()); }, WAIT_MS);
  }

  /** The person from his file, once. Too late for this walk he walks the next one; without him the figure built from code does. */
  private fetch(): Promise<void> {
    return this.coming ??= import('./person').then((m) => m.loadPerson(this.file!)).then(async (a) => {
      this.fade(a, 1);
      await this.prepare(a.object);
      if (this.gone) a.dispose();
      else if (this.avatar) this.late = a;
      else await this.put(a);
    }).catch((e: unknown) => {
      console.warn('Lumen: the person did not load, so the figure built from code walks.', e);
      if (!this.avatar && !this.gone) return this.put(makeAvatar());
    });
  }

  /** This one walks from now on, as soon as it can be drawn. One that can't be loaded is left out: you still walk. */
  private put(a: Avatar): Promise<void> {
    this.avatar = a;
    this.ready = false;
    this.root.add(a.object);
    a.setPose(this.pose());
    return a.load().then(async () => {
      this.fade(); // its materials as they will be drawn
      await this.prepare(this.root);
      if (this.avatar !== a) return;
      this.ready = true;
      if (this.on) this.changed(); // nobody walks yet: home at rest draws nothing
    }).catch((e: unknown) => console.warn('The figure did not load.', e));
  }

  private drop() {
    this.avatar?.object.removeFromParent();
    this.avatar?.dispose();
    this.avatar = null;
    this.ready = false;
  }

  private pose(): AvatarPose {
    const k = this.hand && (handAt(this.hand.t) ?? 0) * this.hand.most;
    return { ...this.fig, look: headLook(this.fig.heading, ...this.look), reach: k ? { at: this.hand!.at, k } : null, breath: this.breath };
  }

  /**
   * Grain by grain (alphaHash, for a character from a file too), not see-through: half gone, you never see into its head.
   * Hair cut out of a picture (alphaTest) stays a cut-out, gone half-way: its soft edges would be grainy for good.
   */
  private fade(a = this.avatar, shown = this.shown) {
    if (a === this.avatar) { this.faded = shown; this.shade.material.opacity = shown * SHADE.dark; }
    a?.object.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const x of Array.isArray(m) ? m : m ? [m] : []) { x.alphaHash = !x.alphaTest; x.opacity = shown; }
    });
  }
}
