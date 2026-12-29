/**
 * You while walking (docs/WALK.md "Seen from behind"): where you stand and where the camera is, kept from frame to frame.
 * lib/third-person.ts works both out. Here they get a body (avatar.ts), a soft patch of shade under its feet, a fade when
 * the camera comes too near, and a hold on what you aim at while the camera changes over.
 *
 * The engine (index.ts) asks for a step, takes the view and draws. Through your own eyes there is no figure, and walking
 * is lib/walk.ts `step`, as it was before there was one. The root goes in the scene but not in its pickable world, so no
 * ray ever meets the figure.
 *
 * Outside, on the street (docs/WALK.md "Outside"), the ground goes up and down. You and the camera are still worked out with
 * your feet at 0; the whole rig is lifted to the ground under you (`lift`), and what stops the camera is lowered by as much.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../shared/contract';
import { canTouch, handAt, REACH } from '../lib/gait';
import {
  aimPast, aside, cameraAt, cameraWorld, headLook, inBetween, inSun, moveFigure, moveRig, ownEyes, setsOff, standAt, standsStill, strideLength, THIRD, turnBetween, turnedTo,
  type Anim, type CameraWorld, type Figure, type Rig, type Vec3, type WalkCamera,
} from '../lib/third-person';
import { distance, type Point } from '../lib/layout-edit';
import { clampPitch, step, WALK, type FirstPicture, type WalkInput, type WalkWorld } from '../lib/walk';
import { firstView, openWorld, type WalkWalls } from '../lib/walk-walls';
import { makeAvatar, type Avatar, type AvatarPose, type Sole } from './avatar';

/** What a step needs: what is in the way, what you press, the way you look, the screen's shape and the time since the last one, s. */
export type WalkStep = { world: WalkWorld; input: WalkInput; yaw: number; pitch: number; aspect: number; dt: number };
/** Tests: whose eyes, where you stand and what you do, the camera and its place beside, behind and over you, how much of the figure is drawn (0..1), and whether it is the person from his file. */
export type WalkFigure = {
  camera: WalkCamera; pos: Point; heading: number; speed: number; anim: Anim;
  eye: Vec3; side: number; arm: number; up: number; /** How far it is turned from the way you look, to the left, radians. */ toe: number; /** How much of a doorway's own picture it has, 0..1. */ door: number; shown: number; still: boolean; person: boolean;
};

/** The person's file, with his pictures in full and at half the size. Hosted files are kept for a year: a new one gets a new name (scripts/person.mjs). */
export const PERSON_FILE = { full: '/assets/person/person-11.bin', small: '/assets/person/person-11-small.bin' } as const;
/** His file could not be had while you walk: it is asked for again after this long, ms, then twice as long, and so on up to the last. */
const AGAIN_MS = { first: 3000, last: 60_000 } as const;
/** The figure comes and goes in this long, s; and at once as the camera comes this near to its head (m: some of it goes, all of it has gone), so you never see into it. */
const FADE_S = 0.14;
const HEAD = { some: 0.3, all: 0.2 } as const;
/** What you aim at stays under the dot only when it is at least this far from you, m: nearer, the view would swing round for it. */
const HOLD_FROM = 1.2;
/** And for so long at most, s: by then the camera is in its place to a hair, and each hair's turn would move it by another for ever. */
const HOLD_FOR = 3;
/** Moved further than this by a change of the plan, m, the camera is with you at once. */
const CUT_FROM = 0.3;
/** Further to the side than this, radians, the body turns to what the hand goes for; and after so long, s, the hand lets it be. */
const TO_THE_SIDE = 1.05, GIVES_UP = 0.8;
/** You look a little down when you walk in with your own eyes, radians. */
const OWN_PITCH = -0.11;
/**
 * The shade under him, `y` m over the floor (over a rug and the lamps' pools of light): darkest under each sole and close round it, gone when the
 * shoe is `off` the floor, with a softer breath of it round about; and the shadow of the light he stands in (`HomeLight.comesFrom`):
 * a leg from each shoe, his hips, his back up to the shoulders and his head, softer and fainter the further it goes. As long as he
 * is tall in that light, m, `most` at most. A lamp's is this `dark`, a window's this, and beside his shadow in the sun this; `soft`: how soft
 * its edges get, a lamp is small and a window wide.
 */
const SHADE = { y: 0.018, off: 0.09, tall: 1.62, hips: 0.88, shoulders: 1.38, most: 1.7, dark: { lamp: 0.76, window: 0.74, sun: 0.5 }, soft: { lamp: 0.55, window: 1 } } as const;
/** Where the middle of each shoe is when a figure does not say: to the right, ahead, m. */
const FEET: readonly Sole[] = [{ x: -0.115, z: -0.12, up: 0, turn: 0.3 }, { x: 0.088, z: -0.06, up: 0, turn: -0.12 }];
/** Outside: how fast you come up or down to the ground under you, part of the way left each second; and from how near you are there, m. */
const LIFT = { rate: 12, there: 0.002 } as const;
/** And the camera stays at least this far over the ground under it, m. */
const OVER_GROUND = 0.3;
/** The nearest the camera is taken to be when it tilts down for having been raised, m. */
const RAISED_FROM = 1.5;
/** Looking up this far, radians, that tilt is gone. */
const UP_FREE = 0.6;

/** The street you walk in outside (lib/street-walk.ts): the scene y of what you stand on, and what is round you, the camera's blocks in scene y. */
export interface OutdoorPlace {
  height(x: number, z: number): number;
  /** The lowest the camera behind you goes there; without it, a little over the ground. */
  floor?(x: number, z: number): number;
  near(at: Point): { walk: WalkWorld; camera: CameraWorld };
}

const sameBody = (a: Figure, b: Figure | null) =>
  !!b && a.pos[0] === b.pos[0] && a.pos[1] === b.pos[1] && a.heading === b.heading && a.phase === b.phase && a.speed === b.speed && a.turn === b.turn;

type Shade = THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> & { userData: { feet: THREE.Vector4[]; away: THREE.Vector4; soft: { value: number } } };
/** One flat piece of floor that works out his shade itself: `underFoot` says where his shoes and the light are. */
function makeShade(): Shade {
  const feet = [new THREE.Vector4(), new THREE.Vector4()], away = new THREE.Vector4(), soft = { value: 1 };
  const mat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { feet: { value: feet }, away: { value: away }, soft });
    s.vertexShader = `varying vec2 vOn;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vOn = position.xz;');
    s.fragmentShader = `varying vec2 vOn;
uniform vec4 feet[2]; // where (right, behind), turned, how much of it is down
uniform vec4 away;    // the way the shadow falls, how far his hips' is, how dark
uniform float soft;
// How far this spot is from a sole, from the line down its middle, m.
float fromSole(vec4 f) {
  vec2 d = vOn - f.xy;
  d = vec2(d.x * cos(f.z) - d.y * sin(f.z), d.x * sin(f.z) + d.y * cos(f.z));
  d.y -= clamp(d.y, -0.1, 0.1);
  return length(d);
}
// The shadow of something round from a to b: this thick and this soft at each end.
float thrown(vec2 a, vec2 b, vec2 thick, vec2 edge, vec2 dark) {
  vec2 ab = b - a;
  float t = clamp(dot(vOn - a, ab) / max(1e-5, dot(ab, ab)), 0.0, 1.0), r = mix(thick.x, thick.y, t), e = mix(edge.x, edge.y, t);
  return mix(dark.x, dark.y, t) * (1.0 - smoothstep(r - e, r + e, distance(vOn, a + ab * t)));
}
${s.fragmentShader}`.replace('#include <map_fragment>', `
  vec2 mid = (feet[0].xy + feet[1].xy) * 0.5, hips = mid + away.xy * away.z, back = mid + away.xy * away.z * ${(SHADE.shoulders / SHADE.hips).toFixed(2)}, head = mid + away.xy * away.z * ${(SHADE.tall / SHADE.hips).toFixed(2)};
  float light = 1.0;
  for (int i = 0; i < 2; i++) { float d = fromSole(feet[i]); light *= (1.0 - 0.86 * feet[i].w * (1.0 - smoothstep(0.036, 0.098, d))) * (1.0 - 0.6 * feet[i].w * (1.0 - smoothstep(0.03, 0.3, d))); }
  if (away.w > 0.0) {
    vec2 across = vec2(-away.y, away.x) * 0.075, thick = vec2(0.05, 0.075), edge = vec2(0.02, 0.09 * soft);
    float legs = max(thrown(feet[0].xy, hips + across * sign(dot(feet[0].xy - mid, across)), thick, edge, vec2(1.0, 0.92)), thrown(feet[1].xy, hips + across * sign(dot(feet[1].xy - mid, across)), thick, edge, vec2(1.0, 0.92)));
    float body = max(thrown(hips, back, vec2(0.13, 0.19), vec2(0.09, 0.19) * soft, vec2(0.92, 0.66)), thrown(back, head, vec2(0.08, 0.1), vec2(0.17, 0.2) * soft, vec2(0.6, 0.5)));
    light *= 1.0 - away.w * max(legs, body);
  }
  diffuseColor.a *= 1.0 - light;`)
      // It takes the same part of the light away in the plain picture, laid over colours that are made for the screen already, as in
      // the still view, laid over light: else it is a black smudge round his shoes while he walks.
      .replace('#include <colorspace_fragment>', '#include <colorspace_fragment>\n  gl_FragColor.a = 1.0 - linearToOutputTexel(vec4(vec3(1.0 - gl_FragColor.a), 1.0)).r;');
  };
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat) as unknown as Shade;
  Object.assign(m.userData, { feet, away, soft });
  m.frustumCulled = false; // it moves inside its own mesh
  m.renderOrder = 1; // after the floor's pools of light
  return m;
}

/** Puts it under two shoes. `light`: where the light is from him, to his right, behind him and over the floor, m; `dark`: how dark a shadow it throws, `soft`: how soft. */
function underFoot(m: Shade, soles: readonly Sole[], light: readonly [x: number, z: number, up: number] | null, dark: number, soft: number) {
  const { feet, away } = m.userData, far = light ? Math.hypot(light[0], light[1]) : 0;
  m.userData.soft.value = soft;
  soles.forEach((f, i) => { const down = 1 - Math.min(1, Math.max(0, f.up) / SHADE.off); feet[i]!.set(f.x, f.z, f.turn, down * down); });
  if (light && far > 0.05) away.set(-light[0] / far, -light[1] / far, (Math.min(SHADE.most, (SHADE.tall * far) / Math.max(0.3, light[2] - SHADE.tall * 0.5)) * SHADE.hips) / SHADE.tall, dark);
  else away.set(0, 0, 0, 0);
  // No more floor than it needs: what is worked out for each point costs something.
  const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute, [l, r] = feet as [THREE.Vector4, THREE.Vector4], end = (away.z * SHADE.tall) / SHADE.hips, x = (l.x + r.x) / 2, z = (l.y + r.y) / 2;
  const box = [Math.min(l.x, r.x) - 0.4, Math.max(l.x, r.x) + 0.4, Math.min(l.y, r.y) - 0.4, Math.max(l.y, r.y) + 0.4] as [number, number, number, number];
  if (away.w) { const ex = x + away.x * end, ez = z + away.y * end; box[0] = Math.min(box[0], ex - 0.55); box[1] = Math.max(box[1], ex + 0.55); box[2] = Math.min(box[2], ez - 0.55); box[3] = Math.max(box[3], ez + 0.55); }
  [[0, 2], [1, 2], [0, 3], [1, 3]].forEach(([a, b], k) => pos.setXYZ(k, box[a!]!, 0, box[b!]!));
  pos.needsUpdate = true;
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
  /** The street, while you walk outside and until you walk in again: `home` is then what is round you there. */
  private out: OutdoorPlace | null = null;
  /** The street's camera blocks as last lowered to your feet, and from what and by how much. */
  private lowered: { from: CameraWorld; by: number; to: CameraWorld } | null = null;
  private fig: Figure = standAt([0, 0], 0);
  private rig: Rig = ownEyes([0, 0]);
  private look: readonly [yaw: number, pitch: number] = [0, 0];
  /** The place under the dot when the camera began to change over: it stays there until you look or walk elsewhere. */
  private hold: Vec3 | null = null;
  /** The way you looked then, kept for as long as you stand and look on: the camera is not turned anew once the place is let go of. */
  private held: number | undefined;
  /** For how long the place has been held, s. */
  private holding = 0;
  private on = false;
  /** Where the right hand goes, how far at most, how long it waited for the body to turn there, and for how long it is on its way, s. */
  private hand: { at: Vec3; most: number; waited: number; t: number } | null = null;
  /** A foot landed in the last step: which one (0 left, 1 right). */
  landed: 0 | 1 | null = null;
  /** Through your own eyes there is no body to go by: how far into a stride you are. */
  private stride = 0;
  private avatar: Avatar | null = null;
  /** The person on his way from his file; and when his file could not be had, what asks for it again and after how long. */
  private coming: Promise<void> | null = null;
  private again = 0;
  private wait: number = AGAIN_MS.first;
  private gone = false;
  private readonly shade = makeShade();
  private ready = false;
  /** How many of his steps are under way: his file, and getting him ready to be drawn. */
  private making = 0;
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
  /** You walk seen from behind, and the figure is still on his way (his file, or the shaders he is drawn with): the picture is not finished without him. */
  get onTheWay(): boolean { return this.on && this.eyes === 'third' && !this.ready && this.making > 0; }
  /** Where you stand. */
  get pos(): Point { return this.fig.pos; }
  /** How high your feet are over the scene's 0, m: the ground under you outside, 0 indoors. */
  get lift(): number { return this.root.position.y; }
  private rise(y: number) {
    if (y === this.root.position.y) return;
    this.root.position.y = y;
    this.root.updateMatrixWorld(true); // the figure works out its bones from where it stands in the scene
  }

  /** What stops the camera outside, round this place, as far under it as you are over 0. */
  private outside(camera: CameraWorld): CameraWorld {
    const by = this.lift;
    if (this.lowered?.from !== camera || this.lowered.by !== by) this.lowered = { from: camera, by, to: { ...camera, solid: camera.solid.map((b) => ({ ...b, y0: b.y0 - by, y1: b.y1 - by })) } };
    return this.lowered.to;
  }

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

  /** How good the first picture of a room is from behind you, standing here and facing a way; null where walls hold the camera up, or through your own eyes. */
  picture(layout: HomeLayout, world: WalkWorld, aspect: number): FirstPicture | null {
    if (this.eyes !== 'third' || this.walls !== 'open') return null;
    const view = firstView(layout, world, aspect), home = this.worldOf(layout);
    const camera = (pos: Point, yaw: number) => cameraAt(moveRig(home, world, ownEyes(pos, yaw), pos, yaw, THIRD.pitch, { camera: 'third', aspect, dt: 0, instant: true }), yaw, THIRD.pitch);
    return (pos, yaw, sure) => view(pos, yaw, sure ? camera(pos, yaw) : undefined);
  }

  /** You stand here now, the camera already in its place. `fades`: the figure comes in softly, as when you walk in. `out`: you are outside, in this street, and `world` is not looked at. */
  enter(layout: HomeLayout, world: WalkWorld, pos: Point, yaw: number, pitch: number, aspect: number, fades = true, out: OutdoorPlace | null = null) {
    const there = this.on && pos[0] === this.fig.pos[0] && pos[1] === this.fig.pos[1];
    this.on = true;
    this.layout = layout;
    this.out = out;
    this.lowered = null;
    this.rise(out ? out.height(pos[0], pos[1]) : 0);
    if (out) {
      const near = out.near(pos);
      world = near.walk;
      this.home = this.outside(near.camera);
    } else this.home = this.worldOf(layout);
    this.fig = standAt(pos, yaw);
    this.look = [yaw, pitch];
    this.hold = this.hand = null;
    this.held = undefined;
    this.cut = this.reduced();
    this.rig = moveRig(this.home, world, ownEyes(pos, yaw), pos, yaw, pitch, { camera: this.eyes, aspect, dt: 0, instant: true });
    // Not there to be drawn yet, he is not said to be: his shade alone would lie on the floor, then fade away again. He is there at once when he can be.
    if (!fades) { this.shown = this.ready ? 1 : 0; this.due ||= !this.ready; }
    else if (!there) this.shown = 0; // changing eyes on the way in, you stand there already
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
    this.held = this.hold ? this.look[0] : undefined;
    this.holding = 0;
    if (this.on && c === 'third') this.dress();
  }

  /** You stop walking: the figure fades (`now`: is gone at once), the camera is the engine's again. */
  leave(now = false) {
    this.on = false;
    this.hold = this.hand = null;
    this.cut = this.reduced();
    // While it fades it stays where it stood, up on a hill too.
    if (now) { this.shown = 0; this.root.visible = false; this.out = null; this.lowered = null; this.rise(0); }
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
    const { input, dt, aspect } = o, calm = this.reduced(), was = this.fig.pos, world = this.out ? this.out.near(was).walk : o.world, before = this.eyes !== 'third' ? this.stride : standsStill(this.fig) ? setsOff(this.fig.phase) : this.fig.phase;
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
    if (input.forward || input.right || yaw !== this.look[0] || pitch !== this.look[1]) { this.hold = null; this.held = undefined; }
    let rising = false;
    if (this.out) {
      const to = this.out.height(...this.fig.pos), next = this.lift + (to - this.lift) * Math.min(1, dt * LIFT.rate), there = this.cut || Math.abs(to - next) < LIFT.there;
      this.rise(there ? to : next);
      rising = !there;
      this.home = this.outside(this.out.near(this.fig.pos).camera);
    }
    const move = () => { this.rig = moveRig(this.home, world, this.rig, this.fig.pos, yaw, pitch, { camera: this.eyes, aspect, dt, instant: this.cut, calm, vel: calm ? undefined : this.fig.vel, held: this.held }); };
    move();
    if (this.hold) {
      const a = aimPast(this.rig, this.hold);
      yaw += turnBetween(yaw, a.yaw);
      pitch = clampPitch(a.pitch);
      if (this.cut) move(); // its place for the way you look now
      if (this.rig.still || (this.holding += dt) > HOLD_FOR) this.hold = null;
    }
    this.look = [yaw, pitch];
    return { yaw, pitch, more: !!this.hold || rising || !this.rig.still || (this.eyes === 'third' && !standsStill(this.fig)) };
  }

  /** The camera now, for the way you look. */
  view(yaw: number, pitch: number): { pos: THREE.Vector3; q: THREE.Quaternion; fov: number } {
    const pos = new THREE.Vector3(...cameraAt(this.rig, yaw, pitch));
    // Up with you, and never into the ground, which may rise behind you.
    // (Over a parked car too, which holds the camera only so high; your own eyes are never moved by one.)
    let down = 0;
    if (this.out) {
      const at = pos.y + this.lift;
      pos.y = Math.max(at, (this.eyes === 'third' ? this.out.floor?.(pos.x, pos.z) : undefined) ?? this.out.height(pos.x, pos.z) + OVER_GROUND);
      // Raised, it looks down by as much, so you stay where you were in the picture and the car's roof under it. The more
      // you look up the less it does, and what looking up lowers by itself is not counted: or beside a van you could not.
      if (this.eyes === 'third') {
        const level = cameraAt(this.rig, yaw, Math.min(pitch, 0))[1] + this.lift;
        down = Math.atan2(Math.max(0, pos.y - Math.max(at, level)), Math.max(RAISED_FROM, this.rig.arm)) * (1 - THREE.MathUtils.smoothstep(pitch, 0, UP_FREE));
      }
    }
    return {
      pos,
      q: new THREE.Quaternion().setFromEuler(this.euler.set(pitch - this.rig.dip - down, yaw + this.rig.toe, 0)),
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
    return this.rig.arm > 0 && inBetween(this.rig, this.look[0], this.look[1], [p.x, p.y - this.lift, p.z]);
  }

  /** One drawn frame: the figure where you are now, its shade under it, coming or going. `sun`: where it shines from, if it does. `from`: where the picture is taken. `light`: where a room's light is, for who stands there. Outside, `sun` and `light` are not looked at: the home's shadow is not drawn for you there. True while something still moves. */
  tick(now: number, sun: THREE.Vector3 | null, from: THREE.Vector3, light?: (x: number, z: number) => readonly [x: number, y: number, z: number, lamp?: boolean] | null): boolean {
    const cut = this.cut || this.due;
    this.due = cut && this.on && !this.ready;
    this.cut = this.castsNew = false;
    if (!this.on && !this.shown) { this.castsNew = this.sunny; this.sunny = false; }
    if (!this.avatar || (!this.on && !this.shown)) { this.last = 0; return false; }
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 0;
    const want = this.on && this.ready && this.rig.seen ? 1 : 0, was = this.shown;
    const near = Math.hypot(from.x - this.fig.pos[0], from.y - this.lift - WALK.eye, from.z - this.fig.pos[1]);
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
    }
    if (this.shown !== this.faded) this.fade();
    if (this.shown !== was || (this.root.visible && (moves || !sameBody(this.fig, this.drawn)))) {
      const sunny = !this.out && !!sun && this.shown > 0 && inSun(this.layout!, this.fig.pos, [sun.x, sun.y, sun.z]);
      this.castsNew = sunny || this.sunny; // once more when you step out of it
      this.sunny = sunny;
    }
    // After that: a first picture that is also the last has to know whether he stands in the sun.
    if (this.root.visible) {
      this.shade.position.set(this.fig.pos[0], SHADE.y, this.fig.pos[1]);
      this.shade.rotation.y = this.fig.heading;
      const [x, z] = this.fig.pos, at = this.out ? null : light?.(x, z), c = Math.cos(this.fig.heading), s = Math.sin(this.fig.heading);
      underFoot(this.shade, this.avatar.soles?.() ?? FEET, at ? [(at[0] - x) * c - (at[2] - z) * s, (at[0] - x) * s + (at[2] - z) * c, at[1]] : null, at?.[3] ? SHADE.dark.lamp : this.sunny ? SHADE.dark.sun : SHADE.dark.window, at?.[3] ? SHADE.soft.lamp : SHADE.soft.window);
    }
    this.drawn = this.fig;
    const more = moves || this.shown !== want;
    this.last = more || !standsStill(this.fig) || this.hand ? now : 0;
    return more;
  }

  get figure(): WalkFigure | null {
    if (!this.on) return null;
    const { pos, heading, speed, anim } = this.fig, { side, arm, up, toe, door, still } = this.rig;
    const [ex, ey, ez] = cameraAt(this.rig, ...this.look);
    return { camera: this.eyes, pos: [...pos], heading, speed, anim, eye: [ex, ey + this.lift, ez], side, arm, up, toe, door, shown: this.shown, still, person: !!this.avatar?.person };
  }

  dispose() {
    this.gone = true;
    clearTimeout(this.again);
    this.drop();
    this.shade.geometry.dispose();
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
   * the camera on its way. While the person's file is on its way nobody is drawn: a cruder figure that is then swapped for
   * him looks worse than none, and he fades in as soon as he is there.
   */
  private dress() {
    if (this.avatar) return;
    if (this.file) void this.fetch(); else void this.put(makeAvatar());
  }

  /** The person from his file, once. Could it not be had, it is asked for again: a little later while you walk, or when you next walk in. */
  private fetch(): Promise<void> {
    if (this.coming) return this.coming;
    this.making++;
    return this.coming = import('./person').then((m) => m.loadPerson(this.file!)).then(async (a) => {
      this.fade(a, 1);
      await this.prepare(a.object);
      if (this.gone) a.dispose(); else await this.put(a);
    }).catch((e: unknown) => {
      console.warn('Lumen: the person did not load; he is asked for again.', e);
      this.coming = null;
      clearTimeout(this.again);
      if (this.gone) return;
      this.again = window.setTimeout(() => { if (this.on && this.eyes === 'third') this.dress(); }, this.wait);
      this.wait = Math.min(this.wait * 2, AGAIN_MS.last);
    }).finally(() => { this.making--; });
  }

  /** This one walks from now on, as soon as it can be drawn. One that can't be loaded is left out: you still walk. */
  private put(a: Avatar): Promise<void> {
    this.avatar = a;
    this.ready = false;
    this.making++;
    this.root.add(a.object);
    a.setPose(this.pose());
    return a.load().then(async () => {
      this.fade(); // its materials as they will be drawn
      await this.prepare(this.root);
      if (this.avatar !== a) return;
      this.ready = true;
      if (this.on) this.changed(); // nobody walks yet: home at rest draws nothing
    }).catch((e: unknown) => console.warn('The figure did not load.', e)).finally(() => { this.making--; });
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
    if (a === this.avatar) { this.faded = shown; this.shade.material.opacity = shown; }
    a?.object.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const x of Array.isArray(m) ? m : m ? [m] : []) { x.alphaHash = !x.alphaTest; x.opacity = shown; }
    });
  }
}
