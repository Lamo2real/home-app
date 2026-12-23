/**
 * Walking seen from behind (docs/WALK.md "Seen from behind"): how you speed up, turn and stride, and where the camera
 * behind you may be. Pure, so vitest covers it; engine/walk-rig.ts moves the figure and the camera with it.
 *
 * Plan metres as in lib/walk.ts, with y up: at yaw 0 you look along -z, and yaw turns to the left. Everything follows
 * from the time that went by, never from the number of frames, so 20 or 120 frames a second walk the same way.
 */
import type { Fixture, HomeLayout } from '../../../shared/contract';
import { chandelierRadius, furnitureSize, resolveFixture } from './catalog';
import { distance, DOOR_DEFAULTS, WALL_DEFAULTS, wallLength, WINDOW_DEFAULTS, type Point } from './layout-edit';
import { readItem, writeItem } from './storage';
import { pushOut, WALK, type Footprint, type WalkInput, type WalkWorld } from './walk';

export type Vec3 = [number, number, number];

/** Whose eyes you walk with: a camera behind you, or your own. */
export type WalkCamera = 'third' | 'first';

const CAMERA_KEY = 'lumen.walkCamera';
/** The one chosen on this device; from behind until someone chooses. */
export const readWalkCamera = (): WalkCamera => (readItem(CAMERA_KEY) === 'first' ? 'first' : 'third');
export const rememberWalkCamera = (c: WalkCamera) => writeItem(CAMERA_KEY, c);

export const THIRD = {
  /** Speeding up, and slowing down or changing direction, m/s². */
  accel: 7,
  brake: 10,
  /** How quickly the body turns the way it walks, 1/s (see `spring`): half a turn takes about half a second. */
  turnRate: 9,
  /** You look a little down when you walk in, radians: your whole back and the floor ahead are in view. */
  pitch: -0.14,
  /** How far behind you the camera is when nothing is in the way, m. */
  arm: 2.2,
  /** How far beside you it looks past, m: less on a tall, narrow screen. */
  shoulder: [0.25, 0.4],
  /** Nothing solid comes nearer to the camera than this, m. The picture starts `near` in front of it while you walk, so its corners stay out of the wall. */
  margin: 0.12,
  near: 0.05,
  /** Over a thing behind you it goes this much higher still, m: high enough to see all of your back over it, not just your head. */
  over: 0.25,
  /** The camera never goes lower than this, m (looking up at a lamp it goes down behind you). */
  low: 0.7,
  /** With less room than this behind you it also comes in from the side, m, down to your own eyes. */
  close: 0.7,
  /** Nearer than this your figure is not drawn (it would fill the view); it is drawn again a little further out, over your shoulder, m. */
  hide: 0.34,
  show: 0.42,
  /** The lens, degrees up and down, on a wide screen and on a tall one: narrower than your own eyes' (WALK.fov), so you are not small in a far-off room. */
  lens: [52, 70],
  /** With less room than this behind you the lens opens towards your own eyes' again, m: a tight corner still shows the room. */
  openUp: 1.2,
  /** 1/s: in when something comes between, back out when it has gone, over to the other shoulder, after you, and the lens. */
  pullIn: 18,
  easeOut: 4.5,
  swap: 8,
  follow: 16,
  zoom: 9,
} as const;

/** What moving the camera a metre sideways must gain, m of arm: so it never goes to and fro between two places that are as good. */
const STAY = 0.5;
/** The places beside you it tries, on each side: all the way out, and nearer in, to look through a door. */
const SIDES = [1, 0.6, 0.3] as const;
/** A place is only as good as it is this much further round to either side, radians: not one that a small turn blocks. */
const SWAY = 0.07;
/** Room kept beside the camera on top of the margin, m, so a small turn in a doorway doesn't bring it in. */
const SLACK = 0.1;
/** The line to the camera may come this much nearer to a thing than you already are, m. */
const GRAZE = 0.015;
/** Walking, it needs that room where you will be in this many seconds as well: it is behind your head before you go through a door. */
const SOON = [0.13, 0.26, 0.4] as const;
/** While you turn or walk the camera also looks this far ahead, s, and comes in by a share of what it will find: before a door post is in the way, not after. */
const AHEAD = [[0.12, 0.9], [0.24, 0.5]] as const;
/** It looks no further round than this, radians (one flick of the mouse is not a turn that goes on). */
const AHEAD_TURN = 0.45;
/**
 * A quick turn, or a slanting walk through a door: it looks at what will be behind it over the next `time` seconds (at most
 * `turn` radians on), every `step` radians and `walk` metres, and comes in evenly when it would otherwise have to move faster
 * than `speed`, m/s, once it is there.
 */
const RUSH = { speed: 6, time: 0.25, turn: 1.2, step: 0.07, walk: 0.06 } as const;
/** Half the width of the lane between the camera and you, m: about your shoulders. */
const LANE = 0.3;
/** Movement is worked out in steps no longer than 1/120 s, whatever the frame rate. */
const STEPS_PER_S = 120;

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const DEG = Math.PI / 180;

/** The turn from one direction to another the short way round, radians: more than -π, at most π. */
export function turnBetween(from: number, to: number): number {
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d <= -Math.PI ? d + 2 * Math.PI : d;
}

/**
 * A critically damped spring, `dt` seconds on: from `x` moving at `v` towards `to`, starting softly, landing softly and
 * not swinging past. `rate` is how quick (1/s): 95 % of the way takes about 4.7 / rate. Exact for any `dt`.
 */
export function spring(x: number, v: number, to: number, rate: number, dt: number): [number, number] {
  const d = x - to, k = v + rate * d, e = Math.exp(-rate * dt);
  return [to + (d + k * dt) * e, (v - rate * k * dt) * e];
}

// ---------- you ----------

export type Anim = 'idle' | 'walk' | 'run' | 'turn';

/** You, as the figure shows you. */
export type Figure = {
  pos: Point;
  /** m/s over the plan. */
  vel: Point;
  /** The way the body faces, the way it turns to, and how fast it turns now (radians, yaw's way round). */
  heading: number;
  want: number;
  turn: number;
  /** How fast you really get on, m/s: nothing when a wall holds you, so the legs never run on the spot. */
  speed: number;
  /** Where in a stride you are, 0 to 1: the left foot lands at 0, the right one at 0.5. */
  phase: number;
  anim: Anim;
};

export const standAt = (pos: Point, yaw: number): Figure =>
  ({ pos, vel: [0, 0], heading: yaw, want: yaw, turn: 0, speed: 0, phase: 0, anim: 'idle' });

/**
 * One full stride (a left step and a right step), m: short when slow, long when running. A grown-up's own numbers:
 * about 1.4 m at 1.4 m/s and 2.1 m at 2.8 m/s. The legs move by this much ground, so the feet never slide.
 */
export const strideLength = (speed: number) => 0.7 + 0.5 * clamp(speed, 0, 5);
/** Turning on the spot takes small steps: one full stride of them turns you this far, radians. */
const TURN_STRIDE = 2.4;

/** What the body does at this speed over the floor and this turn. The state it is in holds on a little, so it never flickers. */
export function animOf(was: Anim, speed: number, turn: number): Anim {
  if (speed > (was === 'run' ? 1.9 : 2.2)) return 'run';
  if (speed > (was === 'walk' || was === 'run' ? 0.05 : 0.12)) return 'walk';
  return Math.abs(turn) > (was === 'turn' ? 0.2 : 0.6) ? 'turn' : 'idle';
}

/**
 * You, `dt` seconds on (at most 0.1, as `step`: a stalled frame never jumps). You turn towards the way the keys or the
 * stick say, seen from the camera, and speed up once you face it; with only a turning key you turn on the spot.
 * Walls and furniture push you out as they do in `step`. `instant` (Reduce Motion): no speeding up, no easing.
 */
export function moveFigure(world: WalkWorld, f: Figure, input: WalkInput, yaw: number, dt: number, instant = false): Figure {
  const t = clamp(dt, 0, 0.1);
  const fwd = finite(input.forward) ? input.forward : 0, right = finite(input.right) ? input.right : 0;
  const push = Math.hypot(fwd, right), go = push >= 1e-3;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const dx = go ? (-sin * fwd + cos * right) / push : 0, dz = go ? (-cos * fwd - sin * right) / push : 0;
  const want = go ? Math.atan2(-dx, -dz) : input.turn ? yaw : f.want;
  if (t === 0) return { ...f, want };
  const top = go ? Math.min(push, 1) * (input.run ? WALK.run : WALK.speed) : 0;

  let [x, z] = f.pos;
  let [vx, vz] = instant ? [dx * top, dz * top] : f.vel;
  let off = instant ? 0 : turnBetween(want, f.heading), turn = instant ? 0 : f.turn;
  let phase = f.phase, walked = 0;
  const n = Math.ceil(t * STEPS_PER_S), h = t / n;
  for (let i = 0; i < n; i++) {
    const was = off;
    if (!instant) [off, turn] = spring(off, turn, 0, THIRD.turnRate, h);
    // Nearly full speed facing the way you go, none with your back to it: you turn round first, then walk.
    const goal = top * clamp((Math.cos(off) + 0.2) / 0.9, 0, 1);
    const gx = dx * goal - vx, gz = dz * goal - vz, gap = Math.hypot(gx, gz);
    const rate = goal > Math.hypot(vx, vz) ? THIRD.accel : THIRD.brake;
    const until = Math.min(h, gap / rate), gained = rate * until;
    const ux = gap ? gx / gap : 0, uz = gap ? gz / gap : 0;
    const far = gained * (h - until / 2);
    const to: Point = [x + vx * h + ux * far, z + vz * h + uz * far];
    vx += ux * gained; vz += uz * gained;
    const p = pushOut(world, to);
    const ds = distance(p, [x, z]);
    if (distance(p, to) > 1e-6) {
      // Something held you: only the speed that gets you on is left.
      const k = ds > 1e-9 ? Math.min(1 / h, Math.hypot(vx, vz) / ds) : 0;
      vx = (p[0] - x) * k; vz = (p[1] - z) * k;
    }
    const v = Math.hypot(vx, vz);
    walked += ds;
    phase += ds / strideLength(v) + (Math.abs(off - was) / TURN_STRIDE) * Math.max(0, 1 - v / 0.4);
    [x, z] = p;
  }
  if (Math.hypot(vx, vz) < 1e-6) { vx = 0; vz = 0; }
  if (Math.abs(off) < 0.004 && Math.abs(turn) < 0.04) { off = 0; turn = 0; }
  const speed = walked / t;
  return { pos: [x, z], vel: [vx, vz], heading: want + off, want, turn, speed, phase: phase % 1, anim: animOf(f.anim, speed, turn) };
}

/** You stand still, turned the way you want: nothing left to draw. */
export const standsStill = (f: Figure) => !f.speed && !f.vel[0] && !f.vel[1] && !f.turn && f.heading === f.want;

/** How far the head turns from the body to look where the camera looks: as far as a neck goes, and back to straight ahead when that is behind you. */
export function headLook(heading: number, yaw: number, pitch: number): { yaw: number; pitch: number } {
  const d = turnBetween(heading, yaw), a = Math.abs(d), most = 65 * DEG;
  const share = clamp((150 * DEG - a) / (40 * DEG), 0, 1);
  return { yaw: Math.sign(d) * Math.min(a, most) * share, pitch: clamp(pitch * 0.7, -35 * DEG, 40 * DEG) * share };
}

// ---------- the camera behind you ----------

/** Something the camera can't go through: a footprint, from y0 up to y1. */
export type Block = Footprint & { y0: number; y1: number; /** How round its corners are, m: a lamp's shade is all round. */ round?: number };
/** What is in the camera's way: walls (doors cut out, the wall over a door left in; windows block), furniture and lamp shades (one between you would hide you); and the ceiling. */
export type CameraWorld = { solid: Block[]; top: number };

/** The kitchen counter's cupboard on the wall over it, as engine/build.ts draws it: from this high, this tall and this deep, m. */
const OVER_COUNTER = { y: 1.5, h: 0.7, d: 0.34 } as const;

export function cameraWorld(layout: HomeLayout): CameraWorld {
  const solid: Block[] = [];
  let top = 0;
  for (const w of layout.walls) {
    const len = [...w.a, ...w.b].every(finite) ? wallLength(w) : 0;
    if (len <= 1e-3) continue;
    const r = (finite(w.thickness) && w.thickness > 0 ? w.thickness : WALL_DEFAULTS.thickness) / 2;
    const y1 = finite(w.height) && w.height > 0 ? w.height : WALL_DEFAULTS.height;
    top = Math.max(top, y1);
    const ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len;
    const piece = (from: number, to: number, y0: number) => {
      if (to - from <= 1e-3 || y1 - y0 <= 1e-3) return;
      const m = (from + to) / 2;
      solid.push({ c: [w.a[0] + ux * m, w.a[1] + uz * m], hw: (to - from) / 2, hd: r, cos: ux, sin: -uz, y0, y1 });
    };
    let from = -r; // a wall is drawn half its thickness past its ends, so corners meet
    const doors = (w.openings ?? []).filter((o) => o.kind === 'door' && finite(o.at) && finite(o.width) && o.width > 0);
    for (const o of doors.sort((p, q) => p.at - q.at)) {
      const d0 = o.at - o.width / 2, d1 = o.at + o.width / 2;
      piece(from, d0, 0);
      piece(d0, d1, o.head ?? DOOR_DEFAULTS.head);
      from = Math.max(from, d1);
    }
    piece(from, len + r, 0);
  }
  for (const f of layout.furniture) {
    const [w, h, d] = furnitureSize(f), [x, y, z] = f.position ?? [];
    if (![w, h, d, x, z].every(finite)) continue;
    const a = (finite(f.rotation) ? f.rotation : 0) * DEG, cos = Math.cos(a), sin = Math.sin(a), y0 = finite(y) ? y : 0;
    const turn = { cos, sin };
    solid.push({ c: [x!, z!], hw: Math.abs(w) / 2, hd: Math.abs(d) / 2, ...turn, y0, y1: y0 + Math.abs(h) });
    if (f.kind !== 'counter') continue;
    const back = -Math.abs(d) / 2 + OVER_COUNTER.d / 2;
    solid.push({ c: [x! + back * sin, z! + back * cos], hw: Math.abs(w) / 2, hd: OVER_COUNTER.d / 2, ...turn, y0: y0 + OVER_COUNTER.y, y1: y0 + OVER_COUNTER.y + OVER_COUNTER.h });
  }
  for (const f of layout.fixtures) {
    const b = lampBlock(f);
    if (b) solid.push(b);
  }
  // No walls, or walls lower than you: no ceiling, the camera looks over them.
  return { solid, top: top > WALK.eye + THIRD.margin ? top : Infinity };
}

/** The part of a lamp that is big enough to hide you: its shade, or a chandelier. Nothing for the small ones up at the ceiling. */
function lampBlock(f: Fixture): Block | null {
  const [x, y, z] = f.position ?? [];
  if (![x, y, z].every(finite)) return null;
  const { shade, arms, rotation } = resolveFixture(f);
  const r = (finite(shade?.diameter) ? shade!.diameter : 0.1) / 2, h = finite(shade?.height) ? shade!.height : 0.1;
  const box = (y0: number, y1: number, half = r, out = 0): Block => {
    const a = rotation * DEG;
    return { c: [x! + Math.sin(a) * out, z! + Math.cos(a) * out], hw: half, hd: half, cos: 1, sin: 0, y0: y! + y0, y1: y! + y1, round: half };
  };
  switch (f.kind) {
    case 'floor_lamp': return box(1.3, 1.3 + Math.max(h, 0.25));
    case 'table_lamp': return box(0, 0.24 + h, Math.max(r, 0.09));
    case 'pendant': return box(-0.6 * h, 0.4 * h);
    case 'chandelier': return box(-0.14, 0.1, chandelierRadius(arms) + r);
    case 'wall': return box(-0.45 * h, 0.55 * h, r, 0.05 + r);
    default: return null;
  }
}

type Span = readonly [from: number, to: number];
/** When something at `p`, going `u` a metre of the way, is within `h` of the middle: the part of `s`, or null. */
function within(p: number, u: number, h: number, s: Span): Span | null {
  if (Math.abs(u) < 1e-9) return Math.abs(p) < h ? s : null;
  const a = Math.sign(u) * h, from = Math.max(s[0], (-a - p) / u), to = Math.min(s[1], (a - p) / u);
  return from < to ? [from, to] : null;
}
/** The same for a round post of radius `r`, in plan. */
function inPost(x: number, z: number, u: number, v: number, r: number, s: Span): Span | null {
  const a = u * u + v * v, h = x * u + z * v, k = h * h - a * (x * x + z * z - r * r);
  if (a < 1e-9 || k <= 0) return null;
  const q = Math.sqrt(k), from = Math.max(s[0], (-h - q) / a), to = Math.min(s[1], (q - h) / a);
  return from < to ? [from, to] : null;
}

/**
 * How far from `o` along `d` it comes nearer to a block than the margin, up to `max`: `max` when it never does, or starts
 * inside. The distance is the true one, round the corners: past a door post there is more room than past the square round it.
 * Only upwards it counts as THIRD.over taller than it is.
 * Where `o` itself is nearer already, the line may come GRAZE nearer still, so passing a corner does not hold it up.
 */
function upTo(b: Block, o: Vec3, d: Vec3, max: number): number {
  const dx = o[0] - b.c[0], dz = o[2] - b.c[1];
  if (Math.hypot(dx, dz) > b.hw + b.hd + THIRD.margin * 2 + max) return max;
  const y1 = b.y1 + THIRD.over, x = dx * b.cos - dz * b.sin, y = o[1] - (b.y0 + y1) / 2, z = dx * b.sin + dz * b.cos;
  const u = d[0] * b.cos - d[2] * b.sin, v = d[0] * b.sin + d[2] * b.cos;
  const r = b.round ?? 0, hw = b.hw - r, hd = b.hd - r, hy = (y1 - b.y0) / 2;
  const qx = Math.abs(x) - hw, qz = Math.abs(z) - hd;
  const out = Math.max(Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r, Math.abs(y) - hy);
  if (out <= 0) return max;
  const gap = Math.min(THIRD.margin, Math.max(out - GRAZE, out / 2)), high = within(y, d[1], hy + gap, [0, max]);
  const box = (h: number, k: number) => { const s = high && within(x, u, h, high); return s && within(z, v, k, s); };
  if (!box(hw + r + gap, hd + r + gap)) return max; // most of them
  // Grown by the gap it is two boxes, one the longer way and one the wider, and a round post at each corner.
  const posts = [[hw, hd], [hw, -hd], [-hw, hd], [-hw, -hd]].map(([cx, cz]) => inPost(x - cx!, z - cz!, u, v, r + gap, high!));
  return Math.min(max, ...[box(hw + r + gap, hd), box(hw, hd + r + gap), ...posts].map((s) => s ? s[0] : max));
}

/** How far from `o` along `d` the way is free, up to `max`, m. */
function free(solid: readonly Block[], o: Vec3, d: Vec3, max: number): number {
  let far = max;
  for (const b of solid) far = upTo(b, o, d, far);
  return far;
}

/** From you to the camera: straight back from the way you look. */
export function backwards(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return [Math.sin(yaw) * c, -Math.sin(pitch), Math.cos(yaw) * c];
}
/** The point `side` metres to the right of an eye (left when negative). */
const beside = (eye: Point, yaw: number, side: number): Vec3 => [eye[0] + Math.cos(yaw) * side, WALK.eye, eye[1] - Math.sin(yaw) * side];

/** How far back from one point the camera can be: under the ceiling, not down on the floor, and in front of whatever is behind it. */
function boom(w: CameraWorld, o: Vec3, d: Vec3): number {
  let far: number = THIRD.arm;
  if (d[1] > 1e-6) far = Math.min(far, (w.top - THIRD.margin - o[1]) / d[1]);
  if (d[1] < -1e-6) far = Math.min(far, (o[1] - THIRD.low) / -d[1]);
  return free(w.solid, o, d, far);
}

/** How far behind you the camera can be, looking past you `side` metres to the right: with nothing between it and you, nor on the dot's line. */
export function armAt(w: CameraWorld, eye: Point, side: number, yaw: number, pitch: number): number {
  const d = backwards(yaw, pitch), own = boom(w, beside(eye, yaw, 0), d);
  return side ? Math.min(own, boom(w, beside(eye, yaw, side), d)) : own;
}

/** How far to one side (1 right, -1 left) the way is free, up to `max`, m. */
const roomBeside = (w: CameraWorld, eye: Point, yaw: number, s: 1 | -1, max: number) =>
  free(w.solid, [eye[0], WALK.eye, eye[1]], [Math.cos(yaw) * s, 0, -Math.sin(yaw) * s], max);

/** Only what the camera could meet round here: a home has many walls, and each is asked about many times a frame. */
function nearby(w: CameraWorld, eye: Point): CameraWorld {
  return { ...w, solid: w.solid.filter((b) => distance(b.c, eye) < b.hw + b.hd + THIRD.arm + 1) };
}

/** The camera behind you. */
export type Rig = {
  /** You, when it last moved. */
  me: Point;
  /** The point it looks past: you, a moment late, so it swings after you a little. Its speed too. */
  eye: Point;
  eyeV: Point;
  /** How far to the right of the eye (left when negative) and how far back it is now, m, and their speeds. */
  side: number;
  sideV: number;
  arm: number;
  armV: number;
  /** Its lens, degrees up and down, and how fast that changes. */
  lens: number;
  lensV: number;
  /** The way it looked last, to tell how fast you turn. */
  yaw: number;
  /** Your figure is drawn: the camera is far enough from it. */
  seen: boolean;
  /** It is where it wants to be: nothing left to draw. */
  still: boolean;
};

/** Your own eyes: the camera sits in the figure's head. */
export const ownEyes = (at: Point, yaw = 0): Rig =>
  ({ me: at, eye: at, eyeV: [0, 0], side: 0, sideV: 0, arm: 0, armV: 0, lens: WALK.fov, lensV: 0, yaw, seen: false, still: false });

/** How far the camera looks past you on a screen of this shape (width over height), m. */
export const shoulderFor = (aspect: number) => clamp(0.18 + 0.16 * (finite(aspect) ? aspect : 1), THIRD.shoulder[0], THIRD.shoulder[1]);

/** The lens for a screen of this shape with this much room behind you, degrees up and down. */
export function lensFor(aspect: number, arm: number): number {
  const [wide, tall] = THIRD.lens;
  const far = wide + (tall - wide) * clamp((1.4 - (finite(aspect) ? aspect : 1)) / 0.9, 0, 1);
  const k = clamp(arm / THIRD.openUp, 0, 1);
  return WALK.fov + (far - WALK.fov) * k * k * (3 - 2 * k);
}

/**
 * Where the camera wants to be: as far back as it can and well past your shoulder, the right one when both are as good.
 * With a wall beside you it looks past the other shoulder; through a door it comes in closer behind you. `reach` says how
 * far back it can be at a place beside you, looking this way. `way`: where you are, and where you will be very soon.
 */
function wanted(w: CameraWorld, way: readonly Point[], yaw: number, aspect: number, now: number, reach: (side: number, yaw: number) => number) {
  const most = shoulderFor(aspect);
  let side = 0, good = -Infinity;
  for (const s of [1, -1] as const) {
    const room = clamp(Math.min(...way.map((p) => roomBeside(w, p, yaw, s, most + SLACK))) - SLACK, 0, most);
    for (const share of SIDES) {
      const at = s * room * share;
      const arm = Math.min(reach(at, yaw), reach(at, yaw - SWAY), reach(at, yaw + SWAY));
      const score = arm + Math.abs(at) / most - Math.abs(at - now) * STAY;
      if (score > good + 1e-6) { side = at; good = score; }
    }
  }
  const arm = reach(side, yaw);
  if (arm >= THIRD.close) return { side, arm };
  // Hardly any room behind you: in towards your own eyes.
  side *= arm / THIRD.close;
  return { side, arm: Math.min(arm, reach(side, yaw)) };
}

/** Towards `to` by `spring`, and there once it is as good as there. */
function ease(x: number, v: number, to: number, rate: number, dt: number, near = 0.002): [number, number] {
  const [nx, nv] = spring(x, v, to, rate, dt);
  return Math.abs(nx - to) < near && Math.abs(nv) < near * 10 ? [to, 0] : [nx, nv];
}

/**
 * The camera, `dt` seconds on, with you at `me`: in fast when something comes between, out again slowly, and never
 * through a wall, the ceiling or a cupboard at any moment, however fast you turn. With `camera` 'first' it goes to your
 * own eyes. `instant`: there at once (walking in, Reduce Motion).
 */
export function moveRig(
  home: CameraWorld, ground: WalkWorld, r: Rig, me: Point, yaw: number, pitch: number,
  o: { camera: WalkCamera; aspect: number; dt: number; instant?: boolean },
): Rig {
  const dt = Math.max(0, o.dt), third = o.camera === 'third';
  let late: Point = [0, 0], eyeV: Point = [0, 0];
  if (third && !o.instant) {
    const [x, vx] = ease(r.eye[0], r.eyeV[0], me[0], THIRD.follow, dt);
    const [z, vz] = ease(r.eye[1], r.eyeV[1], me[1], THIRD.follow, dt);
    late = [x - me[0], z - me[1]];
    eyeV = [vx, vz];
  } else if (!o.instant) {
    // Your own eyes are never late: what was left when you changed over goes at once, wherever you walk.
    const k = Math.exp(-THIRD.follow * dt);
    late = [(r.eye[0] - r.me[0]) * k, (r.eye[1] - r.me[1]) * k];
    if (Math.hypot(...late) < 0.002) late = [0, 0];
  }
  // Late, but never through the corner you just walked round.
  const eye = late[0] || late[1] ? pushOut(ground, [me[0] + late[0], me[1] + late[1]], THIRD.margin + 0.005) : me;
  const w = nearby(home, eye);
  const turn = o.instant || !dt ? 0 : turnBetween(r.yaw, yaw) / dt;
  const moves = third && (turn !== 0 || eyeV[0] !== 0 || eyeV[1] !== 0);
  /** How far back it can be at this place beside you, a little less when it will soon be less. */
  const reach = (side: number, look: number) => {
    const now = armAt(w, eye, side, look, pitch);
    let arm = now;
    if (moves) for (const [t, share] of AHEAD) {
      const at: Point = [eye[0] + eyeV[0] * t, eye[1] + eyeV[1] * t];
      const then = armAt(w, at, side, look + clamp(turn * t, -AHEAD_TURN, AHEAD_TURN), pitch);
      arm = Math.min(arm, now - (now - then) * share);
    }
    return arm;
  };
  const way: Point[] = [eye];
  if (eyeV[0] || eyeV[1]) for (const t of SOON) way.push([eye[0] + eyeV[0] * t, eye[1] + eyeV[1] * t]);
  const to = third ? wanted(w, way, yaw, o.aspect, r.side, reach) : { side: 0, arm: 0 };
  // On its way to the other shoulder it still has to get past what is behind this one.
  const back = third && !o.instant ? Math.min(to.arm, reach(r.side, yaw)) : to.arm;
  let [side, sideV] = o.instant ? [to.side, 0] : ease(r.side, r.sideV, to.side, THIRD.swap, dt);
  // In, but not a step further than it has to: with the speed it came at it would swing on, past your face.
  const inwards = back < r.arm;
  let [arm, armV] = o.instant ? [back, 0] : ease(r.arm, inwards ? r.armV : Math.max(r.armV, 0), back, inwards ? THIRD.pullIn : THIRD.easeOut, dt);
  if (inwards && arm < back) { arm = back; armV = 0; }
  // A door post on its way (also when it is the camera that moves over, to your other shoulder): come in from now on, just
  // fast enough to be in front of it in time.
  if (moves && dt) {
    const spin = Math.abs(turn), time = Math.min(RUSH.time, RUSH.turn / Math.max(spin, 1e-6));
    const n = Math.ceil(time * Math.max(spin / RUSH.step, (Math.hypot(...eyeV) + Math.abs(sideV)) / RUSH.walk));
    let speed = 0;
    for (let i = 1; i <= n; i++) {
      const t = (time * i) / n, over = spring(side, sideV, to.side, THIRD.swap, t)[0];
      speed = Math.max(speed, (arm - armAt(w, [eye[0] + eyeV[0] * t, eye[1] + eyeV[1] * t], over, yaw + turn * t, pitch)) / (t + dt));
    }
    if (speed > RUSH.speed) { arm -= speed * dt; armV = Math.min(armV, 0); }
  }
  // Whatever it eases towards, right now it is in front of what stands there.
  const room = roomBeside(w, eye, yaw, side < 0 ? -1 : 1, Math.abs(side));
  if (Math.abs(side) > room) { side = Math.sign(side) * room; sideV = 0; }
  const most = armAt(w, eye, side, yaw, pitch);
  if (arm > most) { arm = most; armV = Math.min(armV, 0); }
  const zoom = lensFor(o.aspect, to.arm);
  const [lens, lensV] = o.instant ? [zoom, 0] : ease(r.lens, r.lensV, zoom, THIRD.zoom, dt, 0.05);
  return {
    me, eye, eyeV, side, sideV, arm, armV, lens, lensV, yaw,
    seen: arm > (r.seen ? THIRD.hide : THIRD.show),
    still: !moves && eye[0] === me[0] && eye[1] === me[1] && side === to.side && arm === to.arm && lens === zoom,
  };
}

/** Where the camera is. It looks along yaw and pitch, so the dot in the middle points past your shoulder. */
export function cameraAt(r: Rig, yaw: number, pitch: number): Vec3 {
  const o = beside(r.eye, yaw, r.side), d = backwards(yaw, pitch);
  return [o[0] + d[0] * r.arm, o[1] + d[1] * r.arm, o[2] + d[2] * r.arm];
}

/** The way to look so the dot, `side` metres to the right of your eye, is on `p`. For the moment you change over: what you aim at stays under it. */
export function aimAt(eye: Point, side: number, p: Vec3): { yaw: number; pitch: number } {
  const far = Math.max(distance([p[0], p[2]], eye), Math.abs(side) + 0.05);
  const yaw = Math.atan2(eye[0] - p[0], eye[1] - p[2]) + Math.asin(side / far);
  return { yaw, pitch: Math.atan2(p[1] - WALK.eye, Math.sqrt(far * far - side * side)) };
}

/** Where the sun is asked for: from your feet to your hair, and out to both arms, m. */
const IN_SUN = { up: [0.1, 0.5, 0.9, 1.3, 1.7], out: [0, WALK.radius + 0.03, -WALK.radius - 0.03] } as const;
/** A window lets it in this much past its edge, m: the light's soft rim. */
const RIM = 0.08;

/**
 * Whether any of you stands in the sun, which shines in from direction `d` through windows and open doors (the roof is
 * shut). Only then can your shadow be seen, so only then is the home's shadow drawn again as you walk.
 */
export function inSun(layout: HomeLayout, pos: Point, d: Vec3): boolean {
  const flat = Math.hypot(d[0], d[2]);
  if (!(d[1] > 0 && flat > 0)) return false; // down, or straight overhead: the roof
  return IN_SUN.up.some((y) => IN_SUN.out.some((out) => {
    const x = pos[0] + (d[2] / flat) * out, z = pos[1] - (d[0] / flat) * out;
    return layout.walls.every((w) => {
      const wx = w.b[0] - w.a[0], wz = w.b[1] - w.a[1], ax = w.a[0] - x, az = w.a[1] - z, cross = d[0] * wz - d[2] * wx;
      if (!cross) return true;
      const t = (ax * wz - az * wx) / cross, u = (ax * d[2] - az * d[0]) / cross;
      if (!(t > 0 && u >= 0 && u <= 1)) return true; // the way to the sun does not cross this wall
      const at = u * Math.hypot(wx, wz), high = y + d[1] * t;
      return (w.openings ?? []).some((o) => {
        const [low, top] = o.kind === 'door' ? [0, o.head ?? DOOR_DEFAULTS.head] : [o.sill ?? WINDOW_DEFAULTS.sill, o.head ?? WINDOW_DEFAULTS.head];
        return Math.abs(at - o.at) <= o.width / 2 + RIM && high >= low - RIM && high <= top + RIM;
      });
    });
  }));
}

/** Whether two places are on the same side of a wall's line: only the side of a wall that faces you is yours to measure, not one only the camera sees. */
export function sameSide(w: { a: Point; b: Point }, p: Point, q: Point): boolean {
  const side = (r: Point) => (w.b[0] - w.a[0]) * (r[1] - w.a[1]) - (w.b[1] - w.a[1]) * (r[0] - w.a[0]);
  return side(p) * side(q) > 0;
}

/**
 * Whether something you see at `p` stands between the camera and you: in the lane from it to your back. Aiming goes
 * past it, as it goes past you: what you reach is ahead of you. What stands beside you is not between.
 */
export function inBetween(r: Rig, yaw: number, pitch: number, p: Vec3): boolean {
  const c = cameraAt(r, yaw, pitch), d = backwards(yaw, pitch);
  const dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
  const ahead = -(dx * d[0] + dy * d[1] + dz * d[2]);
  if (ahead >= r.arm - WALK.radius) return false;
  const across = dx * Math.cos(yaw) - dz * Math.sin(yaw); // 0 on the dot's line, -side on yours
  return across > Math.min(0, -r.side) - LANE && across < Math.max(0, -r.side) + LANE;
}
