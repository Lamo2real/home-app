/**
 * Walking seen from behind (docs/WALK.md "Seen from behind"): how you speed up, turn and stride, and where the camera
 * behind you may be. Pure, so vitest covers it; engine/walk-rig.ts moves the figure and the camera with it.
 *
 * Plan metres as in lib/walk.ts, with y up: at yaw 0 you look along -z, and yaw turns to the left. Everything follows
 * from the time that went by, never from the number of frames, so 20 or 120 frames a second walk the same way.
 */
import type { Fixture, Furniture, HomeLayout } from '../../../shared/contract';
import { chandelierRadius, furnitureParts, resolveFixture } from './catalog';
import { distance, DOOR_DEFAULTS, WALL_DEFAULTS, wallLength, WINDOW_DEFAULTS, type Point } from './layout-edit';
import { readItem, writeItem } from './storage';
import { doorsOf, doorsOut, pushOut, WALK, type Footprint, type WalkInput, type WalkWorld } from './walk';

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
  /**
   * How far behind you the camera is when nothing is in the way, m; and where walls open for it, on a tall and on a wide screen:
   * so far that you are in the picture from head to foot through a lens that does not stretch what is at its edges.
   */
  arm: 2.2,
  back: [2.65, 3.4],
  /** How far beside you it looks past, m: less on a tall, narrow screen; and where walls open, so that you stand about a third of the way in from the side of the picture. */
  shoulder: [0.25, 0.4],
  third: [0.46, 0.52],
  /** And this much more where the room runs on into the next one: he hides less of it, and stands further out. */
  wider: [0, 0.15],
  /** Where the camera is well inside your own room, this much further beside you, m: you stand in the outer third of the picture and the room has the rest. */
  aside: [0.08, 0.08],
  /** In a room that runs on into the next one, away from its doors, it is turned this much away from you, radians (on a tall and on a wide screen): you stand in the outer third, and the room is the picture. */
  away: [0, 0.075],
  /** But where the picture's outer edge would look along a side wall, at its doors end on, it is turned this much of that the other way: sofa, TV, plant and the picture on the far wall are the picture, not the frames. */
  along: 1.5,
  /** At rest it stays as it is turned until that would change by more than this share. */
  settled: 0.04,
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
  lens: [56, 60],
  /** On a phone held upright so much wider, degrees: it shows little to the sides, and you would stand before most of it. And it is tipped down this much more then, radians (less than 0: from further down half of the picture was empty floor, from further up the ceiling was a third of it). */
  narrow: { lens: 16, dip: -0.028 },
  /**
   * It is tipped down past the way you look by this much, radians, on a tall and on a wide screen: you stand in the picture from
   * head to foot, clear of the scenes, and the room fills it, not the ceiling. Looking up or far down takes it back (`tip`).
   */
  dip: [0.22, 0.14],
  /** And this much more where it comes in nearer to you, so your feet are still in the picture. */
  dipNear: 0.09,
  /** With less room than this behind you the lens opens towards your own eyes' again, m: a tight corner still shows the room. */
  openUp: 1.7,
  /** 1/s: in when something comes between, back out when it has gone, over to the other shoulder, after you, and the lens. */
  pullIn: 18,
  easeOut: 4.5,
  swap: 8,
  follow: 16,
  zoom: 9,
  /** Where walls open the camera looks from this much over your eyes, m, and this much more as you come to a door, so you don't hide the way through it: all of it `near` the door, none `far` from it. */
  up: 0.08,
  /** In the middle of a big room, away from its doors, it looks from this much lower than that, m (on a tall and on a wide screen): the room fills the picture, not the floor before you, and no wall that has gone shows its head at the top. */
  lower: [0, 0.14],
  door: { up: 0.2, near: 0.5, far: 1.7 },
  rise: 5,
  /**
   * In a doorway, looking through it, where the wall round the door has gone: this far behind you and beside you, m (on a tall and on a
   * wide screen), turned in past you towards the room you go into, and tipped down this much more, for it is higher there, radians.
   * Its lens is narrower, degrees: the picture is the room you go into, not the walls and the door round you. On a phone it is near enough
   * that the head of the wall that has gone is over the picture; on a wide screen the room is in the middle of it and your shoes stand clear of the scenes (`up`: from lower down).
   */
  doorway: { back: [2.6, 2.85], shoulder: [0.56, 0.62], toe: [0.012, 0.06], dip: [-0.004, 0.078], lens: [0, -8.8], up: [-0.32, -0.16], rate: 5 },
  /**
   * In a small room (a bathroom) the picture is another. The camera draws back through the open wall, `back` on a tall and on a
   * wide screen, m, and its lens is narrower on a wide screen (degrees more, on a wide and on a tall screen): tiles and a mirror at the side
   * keep their shape, and you, the bath and the mirror are in one picture. On a tall screen it is only just outside: from further back
   * the wall's head and the hall's floor frame the room like a stage. `toe`: turned in past you, radians, or a little away
   * from you (less than 0). On a tall screen the mirror is out of the picture whole: half of it showed a cut bath. `up`: it looks from this much higher than elsewhere, m, a little lower than 0: his head only touches the window's lower edge, and on
   * a wide screen the mirror still has all of it (from higher up its edge cuts it off); the walls stand straight and the ceiling is in the picture. From further back a wide screen shows the plaster beside the open wall, not more of the room. The rate is slow: it changes as you walk in.
   */
  snug: { lens: [-6, 7], back: [2.7, 2.6], dip: [0.17, 0.2], shoulder: [0.47, 0.33], toe: [0.079, -0.05], up: [-0.03, -0.05], rate: 4 },
  /** Walking across the picture it leads you by this long, s: you see more of where you go. */
  lead: 0.1,
} as const;

/** What moving the camera a metre sideways must gain, m of arm: so it never goes to and fro between two places that are as good. */
const STAY = 0.5;
/** The same where walls open: there is room behind you nearly everywhere, so it keeps its shoulder longer. */
const STAY_OPEN = 1.2;
/** And where walls open, going over to your other shoulder costs this much more, on a tall screen and on a wide one: on a phone you would jump from one side of the picture to the other. */
const SWAPS = [3.2, 0.6] as const;
/** On a phone held upright the left shoulder is worth this much more, m. */
const LEFT = 1.5;
/** And there, where the picture is narrow, all the way out beside you is worth this much more room behind you, m: the dot is not on your back. */
const BESIDE = 2;
/** The same on a wide screen in a room that runs on and a doorway: you stand in the outer third, and what there is to see is beside you, not behind your back. */
const BESIDE_WIDE = 2.2;
/** Nearer in beside you than this, m, the dot lies on your own back or sleeve: where walls open that is as bad as this much less room behind you, m. */
const ON_YOU = { side: 0.32, cost: 1 } as const;
/** A picture full of a wall right by the camera is as bad as this much less room behind you, m. */
const CROWDED = 5;
/** For a clearer picture it also comes in this far, m, in steps; each metre must be worth this much of what is in the front of it, and so much to change what it has. */
const NEARER = { least: 1.85, steps: 10, worth: 14, stay: 0.25 } as const;
/** The places beside you it tries, on each side: all the way out, and nearer in, to look through a door. */
const SIDES = [1, 0.6, 0.3] as const;
/** A place is only as good as it is this much further round to either side, radians: not one that a small turn blocks. */
const SWAY = 0.07;
/** On a wide screen the shoulder with the longer way to look beside you is worth up to this much more room behind you, m: you stand by the near wall, and the room is beside you. */
const OUTLOOK = 1.6;
/** In a small room what shows past its walls' ends counts this much of what it does elsewhere: the camera stays back. */
const SNUG_WORTH = 0.2;
/** The farthest it is ever behind you, m. */
const FARTHEST = Math.max(...THIRD.back, ...THIRD.snug.back);
/** Room kept beside the camera on top of the margin, m, so a small turn in a doorway doesn't bring it in. */
const SLACK = 0.1;
/** The line to the camera may come this much nearer to a thing than you already are, m. */
const GRAZE = 0.015;
/** Walking or turning, it needs that room where you will be, and as you will look, in this many seconds as well: it is behind your head before you go through a door. */
const SOON = [0.13, 0.26, 0.4] as const;
/** While you turn or walk the camera also looks this far ahead, s, and comes in by a share of what it will find: before a door post is in the way, not after. */
const AHEAD = [[0.12, 0.9], [0.24, 0.5]] as const;
/** It looks no further round than this, radians (one flick of the mouse is not a turn that goes on). */
const AHEAD_TURN = 0.45;
/**
 * What will come between you and it, by the wall you turn past or the door you walk through: it looks at what will be
 * behind it over the next `time` seconds (at most `turn` radians on), every `step` radians and `walk` metres, finds the
 * moment when that is all of a sudden (`sudden`, m) nearer, and comes in evenly, so that it is there a little `early`:
 * a turn may still speed up. Slower than `speed`, m/s, it needn't start yet.
 */
const RUSH = { speed: 2, early: 1.2, time: 0.35, turn: 1.2, step: 0.07, walk: 0.06, sudden: 0.05 } as const;
/** Half the width of the lane between the camera and you, m: about your shoulders. */
const LANE = 0.3;
/** What stands in your way is felt this far ahead, m. With less than this share of your push left to go along it you stand still: nobody creeps along a wall in slow motion. */
const FEEL = 0.05;
const CREEP = 0.1;
/** Movement is worked out in steps no longer than 1/120 s, whatever the frame rate. */
const STEPS_PER_S = 120;

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** From 0 to 1 and no further, starting and ending softly. */
export const smooth = (v: number) => { const k = clamp(v, 0, 1); return k * k * (3 - 2 * k); };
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
/** Turning on the spot takes small steps: one full stride of them turns you this far, radians. A foot stays put under you for 0.6 of it, and a hip turns no further than half of that each way. */
export const TURN_STRIDE = 1.7;

/** From a standstill you set off in the middle of a step, one foot under you and the other on its way: the one that would have gone next. */
export const setsOff = (phase: number) => (phase >= 0.3 && phase < 0.8 ? 0.75 : 0.25);

/** What the body does at this speed over the floor and this turn. The state it is in holds on a little, so it never flickers. */
export function animOf(was: Anim, speed: number, turn: number): Anim {
  if (speed > (was === 'run' ? 1.9 : 2.2)) return 'run';
  if (speed > (was === 'walk' || was === 'run' ? 0.05 : 0.12)) return 'walk';
  return Math.abs(turn) > (was === 'turn' ? 0.2 : 0.6) ? 'turn' : 'idle';
}

/** The way a push along (dx, dz) really takes you from here, as a heading: along a wall when it is slanting into one. Null when that is hardly anywhere. */
function wayOn(world: WalkWorld, [x, z]: Point, dx: number, dz: number): number | null {
  const to: Point = [x + dx * FEEL, z + dz * FEEL], p = pushOut(world, to), mx = p[0] - x, mz = p[1] - z;
  if (distance(p, to) < 1e-6) return Math.atan2(-dx, -dz);
  // A share of the push takes you along the wall, and that share of it again the way you push.
  return (mx * dx + mz * dz) / FEEL < CREEP * CREEP ? null : Math.atan2(-mx, -mz);
}

/**
 * You, `dt` seconds on (at most 0.1, as `step`: a stalled frame never jumps). You turn towards the way the keys or the
 * stick say, seen from the camera, and speed up once you face it; with only a turning key you turn on the spot.
 * Walls and furniture push you out as they do in `step`: you turn to go along them, and stand still when that would hardly
 * get you on. `instant` (Reduce Motion): no speeding up, no easing.
 */
export function moveFigure(world: WalkWorld, f: Figure, input: WalkInput, yaw: number, dt: number, instant = false): Figure {
  const t = clamp(dt, 0, 0.1);
  const fwd = finite(input.forward) ? input.forward : 0, right = finite(input.right) ? input.right : 0;
  const push = Math.hypot(fwd, right), go = push >= 1e-3;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const dx = go ? (-sin * fwd + cos * right) / push : 0, dz = go ? (-cos * fwd - sin * right) / push : 0;
  const way = go ? wayOn(world, f.pos, dx, dz) : null;
  const want = go ? way ?? Math.atan2(-dx, -dz) : input.turn ? yaw : f.want;
  if (t === 0) return { ...f, want };
  const top = way === null ? 0 : Math.min(push, 1) * (input.run ? WALK.run : WALK.speed);

  let [x, z] = f.pos;
  let [vx, vz] = instant ? [dx * top, dz * top] : f.vel;
  let off = instant ? 0 : turnBetween(want, f.heading), turn = instant ? 0 : f.turn;
  const rests = !f.speed && !f.turn, from = rests ? setsOff(f.phase) : f.phase;
  let phase = from, walked = 0;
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
  return { pos: [x, z], vel: [vx, vz], heading: want + off, want, turn, speed, phase: phase === from ? f.phase : phase % 1, anim: animOf(f.anim, speed, turn) };
}

/** You stand still, turned the way you want: nothing left to draw. */
/** How far a place is to the side of the way the body faces, radians: to its left is more than 0. */
export const aside = (f: Figure, at: Point) => turnBetween(f.heading, Math.atan2(f.pos[0] - at[0], f.pos[1] - at[1]));
/** Standing, the body turns to a place. */
export const turnedTo = (f: Figure, at: Point): Figure => ({ ...f, want: f.heading + aside(f, at) });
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
/** What is in the camera's way: walls (doors cut out, but not one that leads out of the home, and the wall over a door left in; windows block), furniture as it is drawn and lamps (a shade between you would hide you, a pole close by the camera is a black bar); and the ceiling. */
export type CameraWorld = {
  solid: Block[]; top: number;
  /** How much over your eyes it looks from now, m. */
  up?: number;
  /** Where walls open (lib/walk-walls.ts): how much of the picture walls that stay would fill, close by, from this place (0 none, 1 all of it); and how near you are to a door, 0 to 1. */
  crowd?: (cam: Vec3, me: Point, yaw: number, pitch: number, arm: number, aspect: number) => number;
  door?: (me: Point) => number;
  /** How much you stand in a doorway and look through it, 0 to 1. */
  through?: (me: Point, yaw: number) => number;
  /** The camera at `cam` is in your own room with you, a good way from its walls; a room that runs on into yours is yours. */
  withYou?: (cam: Vec3, me: Point) => boolean;
  /** How much more of your room there is to see to the right than to the left, looking this way: -1 to 1. */
  outlook?: (me: Point, yaw: number) => number;
  /** How small the room you stand in is, 0 to 1 (THIRD.snug). */
  snug?: (me: Point) => number;
  /** Your room runs on into the next one: there is more of it to look at than its own walls hold (THIRD.away). */
  runsOn?: (me: Point) => boolean;
  /** How much the outer edge of the picture looks along a side wall, 0 to 1 (THIRD.along); `side`: how far to the right of you the camera is. */
  alongWall?: (cam: Vec3, me: Point, yaw: number, aspect: number, arm: number, side: number) => number;
};

/** A floor lamp's pole, as engine/build.ts draws it: its shade starts this high, and it is this thick, m. */
const POLE = { top: 1.3, r: 0.018 } as const;

export function cameraWorld(layout: HomeLayout): CameraWorld {
  const solid: Block[] = [], shut = doorsOut(layout);
  for (const w of layout.walls) {
    const len = [...w.a, ...w.b].every(finite) ? wallLength(w) : 0;
    if (len <= 1e-3) continue;
    const r = (finite(w.thickness) && w.thickness > 0 ? w.thickness : WALL_DEFAULTS.thickness) / 2;
    const y1 = finite(w.height) && w.height > 0 ? w.height : WALL_DEFAULTS.height;
    const ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len;
    const piece = (from: number, to: number, y0: number) => {
      if (to - from <= 1e-3 || y1 - y0 <= 1e-3) return;
      const m = (from + to) / 2;
      solid.push({ c: [w.a[0] + ux * m, w.a[1] + uz * m], hw: (to - from) / 2, hd: r, cos: ux, sin: -uz, y0, y1 });
    };
    let from = -r; // a wall is drawn half its thickness past its ends, so corners meet
    const doors = doorsOf(w).filter((o) => !shut.has(o));
    for (const o of doors.sort((p, q) => p.at - q.at)) {
      const d0 = o.at - o.width / 2, d1 = o.at + o.width / 2;
      piece(from, d0, 0);
      piece(d0, d1, o.head ?? DOOR_DEFAULTS.head);
      from = Math.max(from, d1);
    }
    piece(from, len + r, 0);
  }
  for (const f of layout.furniture) solid.push(...furnitureBlocks(f));
  for (const f of layout.fixtures) solid.push(...lampBlocks(f));
  return { solid, top: ceilingOver(layout) };
}

/** How high the ceiling is for the camera, m. No walls, or walls lower than you: no ceiling, the camera looks over them. */
export function ceilingOver(layout: HomeLayout): number {
  let top = 0;
  for (const w of layout.walls) if ([...w.a, ...w.b].every(finite) && wallLength(w) > 1e-3) top = Math.max(top, finite(w.height) && w.height > 0 ? w.height : WALL_DEFAULTS.height);
  return top > WALK.eye + THIRD.margin ? top : Infinity;
}

/** A piece of furniture as it is drawn, in blocks. */
export function furnitureBlocks(f: Furniture): Block[] {
  const [x, y, z] = f.position ?? [];
  if (!finite(x) || !finite(z)) return [];
  const a = (finite(f.rotation) ? f.rotation : 0) * DEG, cos = Math.cos(a), sin = Math.sin(a), base = finite(y) ? y : 0;
  return furnitureParts(f).filter((p) => [p.hw, p.hd, p.y1].every(finite))
    .map((p) => ({ c: [x + p.x * cos + p.z * sin, z - p.x * sin + p.z * cos], hw: p.hw, hd: p.hd, cos, sin, y0: base + p.y0, y1: base + p.y1 }));
}

/** The parts of a lamp that would hide you or stand in the picture: its shade, a floor lamp's pole, or a chandelier. Nothing for the small ones up at the ceiling. */
export function lampBlocks(f: Fixture): Block[] {
  const [x, y, z] = f.position ?? [];
  if (![x, y, z].every(finite)) return [];
  const { shade, arms, rotation } = resolveFixture(f);
  const r = (finite(shade?.diameter) ? shade!.diameter : 0.1) / 2, h = finite(shade?.height) ? shade!.height : 0.1;
  const box = (y0: number, y1: number, half = r, out = 0): Block => {
    const a = rotation * DEG;
    return { c: [x! + Math.sin(a) * out, z! + Math.cos(a) * out], hw: half, hd: half, cos: 1, sin: 0, y0: y! + y0, y1: y! + y1, round: half };
  };
  switch (f.kind) {
    case 'floor_lamp': return [box(POLE.top, POLE.top + Math.max(h, 0.25)), box(0, POLE.top, POLE.r)];
    case 'table_lamp': return [box(0, 0.24 + h, Math.max(r, 0.09))];
    case 'pendant': return [box(-0.6 * h, 0.4 * h)];
    case 'chandelier': return [box(-0.14, 0.1, chandelierRadius(arms) + r)];
    case 'wall': return [box(-0.45 * h, 0.55 * h, r, 0.05 + r)];
    default: return [];
  }
}

export type Span = readonly [from: number, to: number];
/** When something at `p`, going `u` a metre of the way, is within `h` of the middle: the part of `s`, or null. */
export function within(p: number, u: number, h: number, s: Span): Span | null {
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
  const flat = Math.max(d[0] * d[0] + d[2] * d[2], 1e-9);
  let far = max;
  for (const b of solid) {
    // Seen from above, does the line come anywhere near it? Most things it doesn't.
    const x = b.c[0] - o[0], z = b.c[1] - o[2], t = clamp((x * d[0] + z * d[2]) / flat, 0, far), r = b.hw + b.hd + THIRD.margin;
    if ((x - d[0] * t) ** 2 + (z - d[2] * t) ** 2 <= r * r) far = upTo(b, o, d, far);
  }
  return far;
}

/** From you to the camera: straight back from the way you look. */
export function backwards(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return [Math.sin(yaw) * c, -Math.sin(pitch), Math.cos(yaw) * c];
}

/**
 * Reduce Motion: this long after your last move the camera rests too, s. Where it stands is good enough from this share of
 * the way back it could be, this near to its place beside you, m, and with this much of the lens still to go, degrees.
 */
const CALM = { rest: 0.05, arm: 0.6, side: 0.15, lens: 6 } as const;

/** The point `side` metres to the right of an eye (left when negative). */
const beside = (eye: Point, yaw: number, side: number, up = 0): Vec3 => [eye[0] + Math.cos(yaw) * side, WALK.eye + up, eye[1] - Math.sin(yaw) * side];

/** How far back from one point the camera can be: under the ceiling, not down on the floor, and in front of whatever is behind it. */
function boom(w: CameraWorld, o: Vec3, d: Vec3): number {
  let far: number = w.crowd ? FARTHEST : THIRD.arm;
  if (d[1] > 1e-6) far = Math.min(far, (w.top - THIRD.margin - o[1]) / d[1]);
  if (d[1] < -1e-6) far = Math.min(far, (o[1] - THIRD.low) / -d[1]);
  return free(w.solid, o, d, far);
}

/**
 * How far behind you the camera can be, looking past you `side` metres to the right: with nothing between it and you, nor
 * on the dot's line, nor between those two (each keeps `margin` free round it; a thin wall fits in between and hid you).
 */
export function armAt(w: CameraWorld, eye: Point, side: number, yaw: number, pitch: number): number {
  const d = backwards(yaw, pitch), n = Math.max(1, Math.ceil(Math.abs(side) / (2 * THIRD.margin)));
  let far = boom(w, beside(eye, yaw, 0, w.up), d);
  if (side) for (let i = 1; i <= n; i++) far = Math.min(far, boom(w, beside(eye, yaw, (side * i) / n, w.up), d));
  return far;
}

/** How far to one side (1 right, -1 left) the way is free, up to `max`, m. */
const roomBeside = (w: CameraWorld, eye: Point, yaw: number, s: 1 | -1, max: number) =>
  free(w.solid, [eye[0], WALK.eye, eye[1]], [Math.cos(yaw) * s, 0, -Math.sin(yaw) * s], max);

/** Only what the camera could meet round here: a home has many walls, and each is asked about many times a frame. */
function nearby(w: CameraWorld, eye: Point): CameraWorld {
  return { ...w, solid: w.solid.filter((b) => distance(b.c, eye) < b.hw + b.hd + FARTHEST + 1) };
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
  /** How far over your eyes, m, and its speed. */
  up: number;
  upV: number;
  /** How much of the doorway's own picture it has (THIRD.doorway), 0 to 1, and how fast that changes; and how far it is turned in past you (to the left) and tipped down for it, radians. */
  door: number;
  doorV: number;
  toe: number;
  dip: number;
  /** How much of a small room's picture it has (THIRD.snug), 0 to 1, and how fast that changes. */
  snug: number;
  snugV: number;
  /** How much it is turned away from you (THIRD.away), 0 to 1, or less than 0 the other way (THIRD.along), and how fast that changes. */
  away: number;
  awayV: number;
  /** Its lens, degrees up and down, and how fast that changes. */
  lens: number;
  lensV: number;
  /** The screen's shape, width over height. */
  aspect: number;
  /** The way it looked last, to tell how fast you turn. */
  yaw: number;
  /** Reduce Motion: how long you have neither walked nor looked round, s, up to 1. */
  rest: number;
  /** Your figure is drawn: the camera is far enough from it. */
  seen: boolean;
  /** It is where it wants to be: nothing left to draw. */
  still: boolean;
};

/** Your own eyes: the camera sits in the figure's head. */
export const ownEyes = (at: Point, yaw = 0): Rig =>
  ({ me: at, eye: at, eyeV: [0, 0], side: 0, sideV: 0, arm: 0, armV: 0, up: 0, upV: 0, door: 0, doorV: 0, toe: 0, dip: 0, snug: 0, snugV: 0, away: 0, awayV: 0, lens: WALK.fov, lensV: 0, aspect: 1.6, yaw, rest: 0, seen: false, still: false });

/** How far the camera looks past you on a screen of this shape (width over height), m. */
export const shoulderFor = (aspect: number) => clamp(0.18 + 0.16 * (finite(aspect) ? aspect : 1), THIRD.shoulder[0], THIRD.shoulder[1]);
/** The same where walls open for it. */
export const thirdFor = (aspect: number) => between(THIRD.third, wideness(aspect));
/** 0 on a tall phone, 1 on a wide screen. */
const wideness = (aspect: number) => clamp(((finite(aspect) ? aspect : 1) - 0.5) / 0.7, 0, 1);
/** How much of a phone held upright a screen is: 1 at twice as tall as wide, 0 from nearly square. */
const upright = (aspect: number) => clamp((0.9 - (finite(aspect) ? aspect : 1)) / 0.4, 0, 1);
const between = ([a, b]: readonly [number, number], k: number) => a + (b - a) * k;

/** How far the camera is turned in past you in a doorway, this far beside you, radians: never past you to the other side. */
export const turnIn = (aspect: number, side: number) => between(THIRD.doorway.toe, wideness(aspect)) * clamp(side / between(THIRD.doorway.shoulder, wideness(aspect)), -1, 1);

/** The same in a big room, away from its doors: always away from you. */
export const awayTurn = (aspect: number, side: number) => -between(THIRD.away, wideness(aspect)) * clamp(side / thirdFor(aspect), -1, 1);

/** The same in a small room: less than 0 is away from you. */
export const snugTurn = (aspect: number, side: number) => between(THIRD.snug.toe, wideness(aspect)) * clamp(side / between(THIRD.snug.shoulder, wideness(aspect)), -1, 1);

/** How far behind you the camera is on a screen of this shape when walls open and nothing is in the way, m. */
export const armFor = (aspect: number) => between(THIRD.back, wideness(aspect));

/** How far the camera is tipped down past the way you look, with this much room behind you, radians: nothing in your own eyes, straight up or straight down. `door`, `snug`: how much of a doorway's or a small room's picture it has. */
export function tip(pitch: number, arm: number, door = 0, snug = 0, aspect = 1.6): number {
  const k = pitch > 0 ? 1 - pitch / 0.6 : 1 + Math.min(0, pitch + 0.25) / 0.8;
  const nearer = clamp((THIRD.doorway.back[1] - arm) / (THIRD.doorway.back[1] - NEARER.least), 0, 1);
  const down = between(THIRD.dip, wideness(aspect)) + THIRD.narrow.dip * upright(aspect) * (1 - door) + between(THIRD.doorway.dip, wideness(aspect)) * door + THIRD.dipNear * nearer;
  return (down + (between(THIRD.snug.dip, wideness(aspect)) - down) * snug) * smooth(k) * smooth(arm / THIRD.openUp);
}

/** The lens for a screen of this shape with this much room behind you, degrees up and down. */
export function lensFor(aspect: number, arm: number, snug = 0, door = 0): number {
  const [wide, tall] = THIRD.lens;
  const far = wide + (tall - wide) * clamp((1.4 - (finite(aspect) ? aspect : 1)) / 0.9, 0, 1) + between([THIRD.snug.lens[1], THIRD.snug.lens[0]], wideness(aspect)) * snug + between(THIRD.doorway.lens, wideness(aspect)) * door + THIRD.narrow.lens * upright(aspect) * (1 - snug);
  return WALK.fov + (far - WALK.fov) * smooth(arm / THIRD.openUp);
}

/**
 * Where the camera wants to be: as far back as it can and well past your shoulder, the right one when both are as good.
 * With a wall beside you it looks past the other shoulder; through a door it comes in closer behind you. `reach` says how
 * far back it can be at a place beside you, looking this way. `way`: where you are and look, and where you will very soon.
 * It goes `near` metres beside you, and `more` on top of it where it is still in your own room there.
 */
function wanted(w: CameraWorld, way: readonly [Point, number][], yaw: number, pitch: number, aspect: number, now: number, had: number, near: number, more: number, snug: number, reach: (side: number, yaw: number) => number) {
  const eye = way[0]![0], back = backwards(yaw, pitch);
  const swaps = between(SWAPS, wideness(aspect)), tall = aspect < 0.7;
  const most = near + more;
  // The camera goes to the side the room is on: you stand by the wall that is near, not in front of what there is to see.
  const outlook = tall || !w.crowd ? 0 : (w.outlook?.(eye, yaw) ?? 0) * OUTLOOK * (1 - snug);
  const roomy = !!w.runsOn?.(eye) || (w.through?.(eye, yaw) ?? 0) > 0;
  let side = 0, good = -Infinity;
  // On a phone held upright it is the left one: you stand on the right, and your thumb's stick has the left.
  for (const s of tall ? [-1, 1] as const : [1, -1] as const) {
    const room = clamp(Math.min(...way.map(([p, look]) => roomBeside(w, p, look, s, most + SLACK))) - SLACK, 0, most);
    for (const share of more > 0.02 && room > near && w.withYou ? [0, ...SIDES] : SIDES) {
      const at = s * (share ? Math.min(room, near) * share : room);
      const arm = Math.min(reach(at, yaw), reach(at, yaw - SWAY), reach(at, yaw + SWAY));
      const o = beside(eye, yaw, at, w.up), cam = o.map((v, i) => v + back[i]! * arm) as Vec3;
      if (!share && !w.withYou!(cam, eye)) continue;
      const score = arm + (Math.abs(at) / near) * (w.crowd ? (tall ? BESIDE : roomy ? BESIDE_WIDE : 1) : 1) - (w.crowd && Math.abs(at) < ON_YOU.side ? ON_YOU.cost : 0) - Math.abs(at - now) * (w.crowd ? STAY_OPEN : STAY) - (w.crowd && at * now < 0 ? swaps : 0) + (w.crowd && tall && s < 0 ? LEFT : 0) + outlook * s - (w.crowd?.(cam, eye, yaw, pitch, arm, aspect) ?? 0) * CROWDED;
      if (score > good + 1e-6) { side = at; good = score; }
    }
  }
  const arm = reach(side, yaw);
  if (w.crowd && arm > NEARER.least) {
    const o = beside(eye, yaw, side, w.up);
    let best = arm, top = -Infinity;
    for (let i = 0; i <= NEARER.steps; i++) {
      const at = arm + ((NEARER.least - arm) * i) / NEARER.steps, cam = o.map((v, k) => v + back[k]! * at) as Vec3;
      const score = at - w.crowd(cam, eye, yaw, pitch, at, aspect) * NEARER.worth * (1 - (1 - SNUG_WORTH) * snug) - Math.abs(at - had) * NEARER.stay;
      if (score > top + 1e-6) { best = at; top = score; }
    }
    return { side, arm: best };
  }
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
 * own eyes. `instant`: there at once (walking in). `calm` (Reduce Motion): it goes with you and does not swing after you.
 * While you move it comes in and goes out as softly as ever, for a camera that cuts at every door post and table
 * flickers. When you stop it stops: where it is if that will do, else at its place, in one cut.
 */
export function moveRig(
  home: CameraWorld, ground: WalkWorld, r: Rig, me: Point, yaw: number, pitch: number,
  o: { camera: WalkCamera; aspect: number; dt: number; instant?: boolean; calm?: boolean; /** How you walk, m/s over the plan: the camera leads you a little to the side. */ vel?: Point; /** The way you looked when the place under the dot was held: how far it turns away from you goes by that. The way you look now follows that turn, and the two would go after each other for ever. */ held?: number },
): Rig {
  const dt = Math.max(0, o.dt), third = o.camera === 'third';
  const over = third && home.crowd && o.vel ? (o.vel[0] * Math.cos(yaw) - o.vel[1] * Math.sin(yaw)) * THIRD.lead : 0;
  const ahead: Point = [me[0] + Math.cos(yaw) * over, me[1] - Math.sin(yaw) * over];
  let late: Point = [0, 0], eyeV: Point = [0, 0];
  if (third && !o.instant && o.calm) {
    if (dt) eyeV = [(me[0] - r.me[0]) / dt, (me[1] - r.me[1]) / dt];
  } else if (third && !o.instant) {
    const [x, vx] = ease(r.eye[0], r.eyeV[0], ahead[0], THIRD.follow, dt);
    const [z, vz] = ease(r.eye[1], r.eyeV[1], ahead[1], THIRD.follow, dt);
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
  // In a doorway it has a picture of its own: turned in past you, into the next room.
  const inDoor = third && home.crowd ? smooth(home.through?.(me, yaw) ?? 0) : 0, { doorway } = THIRD, wide = wideness(o.aspect);
  const [framed, framedV] = o.instant || (o.calm && !dt) ? [inDoor, 0] : ease(r.door, r.doorV, inDoor, doorway.rate, dt);
  const isSnug = third && home.crowd ? smooth(home.snug?.(me) ?? 0) * (1 - inDoor) : 0;
  const [snug, snugV] = o.instant || (o.calm && !dt) ? [isSnug, 0] : ease(r.snug, r.snugV, isSnug, THIRD.snug.rate, dt);
  const big = third && home.crowd && home.runsOn?.(me) ? (1 - inDoor) * (1 - isSnug) : 0;
  const far = home.crowd ? between([between([armFor(o.aspect), between(THIRD.snug.back, wide)], snug), between(doorway.back, wide)], framed) : THIRD.arm;
  // Higher where walls open, and more so by a door; never up into the ceiling.
  const door = third ? smooth(home.door?.(me) ?? 0) : 0;
  const high = third && home.crowd ? clamp(home.top - THIRD.margin - WALK.eye + Math.sin(Math.min(pitch, 0)) * far, 0, THIRD.up + THIRD.door.up * door * (1 - framed * 0.4)) + between(doorway.up, wide) * framed * smooth(1 + (pitch + 0.3) / 0.6) - between(THIRD.lower, wide) * (1 - door) * (1 - framed) * (1 - snug) + between(THIRD.snug.up, wide) * snug * (1 - framed) : 0;
  const [up, upV] = o.instant || (o.calm && !dt) ? [high, 0] : ease(r.up, r.upV, high, THIRD.rise, dt);
  const w = { ...nearby(home, eye), up };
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
  const way: [Point, number][] = [[eye, yaw], [eye, yaw - SWAY], [eye, yaw + SWAY]];
  if (moves) for (const t of SOON) way.push([[eye[0] + eyeV[0] * t, eye[1] + eyeV[1] * t], yaw + clamp(turn * t, -AHEAD_TURN, AHEAD_TURN)]);
  const to = third ? wanted(w, way, yaw, pitch, o.aspect, r.side, o.instant ? far : r.arm, home.crowd ? between([between([thirdFor(o.aspect) + between(THIRD.wider, wide) * big, between(THIRD.snug.shoulder, wide)], snug), between(doorway.shoulder, wide)], framed) : shoulderFor(o.aspect), home.crowd ? between(THIRD.aside, wide) * (1 - framed) * (1 - snug) : 0, snug, (at, look) => Math.min(reach(at, look), far)) : { side: 0, arm: 0 };
  // Not along the side wall: seen from the place it goes to.
  const facing = o.held ?? yaw, place = beside(me, facing, to.side, high), outward = backwards(facing, pitch);
  const wants = big && wide ? big * (1 - (1 + THIRD.along) * (home.alongWall?.(place.map((v, i) => v + outward[i]! * to.arm) as Vec3, me, facing, o.aspect, to.arm, to.side) ?? 0)) : big;
  // Once it rests, a hair more or less leaves it there: the way you look is aimed anew for each turn of the camera, and the two would go after each other for ever.
  const isBig = !o.instant && !r.awayV && Math.abs(wants - r.away) < THIRD.settled ? r.away : wants;
  const [away, awayV] = o.instant || (o.calm && !dt) ? [isBig, 0] : ease(r.away, r.awayV, isBig, THIRD.snug.rate, dt);
  const zoom = lensFor(o.aspect, to.arm, snug, framed), rest = moves || !o.calm ? 0 : Math.min(r.rest + dt, 1);
  const poor = Math.abs(o.aspect - r.aspect) > 0.05 || Math.abs(to.side - r.side) > CALM.side || r.arm < to.arm * CALM.arm || Math.abs(zoom - r.lens) > CALM.lens;
  const stops = !o.instant && rest > CALM.rest, cut = o.instant || (stops && poor), stays = stops && !poor;
  const go = (x: number, v: number, there: number, rate: number, near?: number): [number, number] =>
    cut ? [there, 0] : stays ? [x, 0] : ease(x, v, there, rate, dt, near);
  // On its way to the other shoulder it still has to get past what is behind this one.
  const free0 = third && !cut ? reach(r.side, yaw) : to.arm, back = Math.min(to.arm, free0);
  let [side, sideV] = go(r.side, r.sideV, to.side, THIRD.swap);
  // In, but not a step further than it has to: with the speed it came at it would swing on, past your face.
  const inwards = back < r.arm;
  let [arm, armV] = go(r.arm, inwards ? r.armV : Math.max(r.armV, 0), back, inwards && r.arm > free0 ? THIRD.pullIn : THIRD.easeOut);
  if (inwards && arm < back) { arm = back; armV = 0; }
  // A door post on its way (also when it is the camera that moves over, to your other shoulder): come in from now on, at
  // least as fast as it takes to be in front of it in time.
  if (moves && dt) {
    const spin = Math.abs(turn), time = Math.min(RUSH.time, RUSH.turn / Math.max(spin, 1e-6));
    const n = Math.ceil(time * Math.max(spin / RUSH.step, (Math.hypot(...eyeV) + Math.abs(sideV)) / RUSH.walk));
    const then = (t: number) => armAt(w, [eye[0] + eyeV[0] * t, eye[1] + eyeV[1] * t], spring(side, sideV, to.side, THIRD.swap, t)[0], yaw + turn * t, pitch);
    let speed = 0, before = r.arm;
    for (let i = 1; i <= n; i++) {
      const left = then((time * i) / n);
      let t = (time * i) / n;
      // Nearer all of a sudden: when? Taken for later than it is, all that is left would come in one frame.
      if (left < Math.min(before, r.arm) - RUSH.sudden) {
        let free = (time * (i - 1)) / n;
        for (let k = 0; k < 4; k++) { const m = (free + t) / 2; if (then(m) < (Math.min(before, r.arm) + left) / 2) t = m; else free = m; }
        t = free;
      }
      speed = Math.max(speed, (r.arm - left) / (t / RUSH.early + dt));
      before = left;
    }
    if (speed > RUSH.speed && r.arm - speed * dt < arm) { arm = r.arm - speed * dt; armV = Math.min(armV, 0); }
  }
  // Whatever it eases towards, right now it is in front of what stands there.
  const room = roomBeside(w, eye, yaw, side < 0 ? -1 : 1, Math.abs(side));
  if (Math.abs(side) > room) { side = Math.sign(side) * room; sideV = 0; }
  const most = armAt(w, eye, side, yaw, pitch);
  if (arm > most) { arm = most; armV = Math.min(armV, 0); }
  const [lens, lensV] = go(r.lens, r.lensV, zoom, THIRD.zoom, 0.05);
  // Turned in only as far as it is out beside you: never past you to the other side.
  const toe = turnIn(o.aspect, side) * framed + snugTurn(o.aspect, side) * snug + awayTurn(o.aspect, side) * away;
  return {
    me, eye, eyeV, side, sideV, arm, armV, up, upV, door: framed, doorV: framedV, toe, dip: third || arm ? tip(pitch, arm, framed, snug, o.aspect) : 0, snug, snugV, away, awayV, lens, lensV, aspect: o.aspect, yaw, rest,
    seen: arm > (r.seen ? THIRD.hide : THIRD.show),
    still: !moves && eye[0] === me[0] && eye[1] === me[1] && up === high && framed === inDoor && snug === isSnug && away === isBig && (stays || (side === to.side && arm === to.arm && lens === zoom)),
  };
}

/** The way a camera looks: yaw and pitch, radians. */
export type Facing = readonly [yaw: number, pitch: number];
/**
 * The camera's way in to you, and out again: its place with you (`low`) and the one over the home (`high`), how it looks at
 * both, and how much higher than the straight way it goes, m. Where something hangs over it at your end, it is this far
 * `aside` of there, out from under it, by `by` of the way.
 */
export type Glide = { low: Vec3; high: Vec3; lowLook: Facing; highLook: Facing; lift: number; aside: Point; by: number };

/**
 * On that way the camera stays this far over what it passes, and beside it, m; it goes at most `most` higher than the
 * straight way. What is `ahead` of its place with you, m (you, seen from behind), stays in the picture: no further under
 * the middle than `under` of the way to the edge. Nearer than `near`, m, it looks down less and less, so it never turns
 * over as it passes right over you.
 */
const GLIDE = { over: 0.3, beside: 0.07, most: 10, by: 0.02, ahead: 2, under: 0.4, near: 1.2 } as const;

/** What hangs over `p` (the wall over a doorway, a cupboard, a lamp): how high, and the shortest free way out from under it, towards `to` if there is one. */
function outFromUnder(w: CameraWorld, p: Vec3, to: Vec3): { aside: Point; y: number } | null {
  for (const b of w.solid) {
    const dx = p[0] - b.c[0], dz = p[2] - b.c[1], x = dx * b.cos - dz * b.sin, z = dx * b.sin + dz * b.cos;
    const hw = b.hw + GLIDE.beside, hd = b.hd + GLIDE.beside;
    if (p[1] > b.y0 || Math.abs(x) >= hw || Math.abs(z) >= hd) continue;
    const ways = [[hw - x, 0], [-hw - x, 0], [0, hd - z], [0, -hd - z]].map(([u, v]) => {
      const q: Point = [u! * b.cos + v! * b.sin, v! * b.cos - u! * b.sin];
      return { q, long: Math.hypot(...q), back: q[0] * (to[0] - p[0]) + q[1] * (to[2] - p[2]) < 0 };
    });
    ways.sort((m, n) => Number(m.back) - Number(n.back) || m.long - n.long);
    const way = ways.find(({ q, long }) => free(w.solid, p, [q[0] / long, 0, q[1] / long], long) >= long);
    if (way) return { aside: way.q, y: b.y0 };
  }
  return null;
}

/** The way between the two that goes over everything in between: walls, tall furniture and lamps. */
export function glideBetween(w: CameraWorld, low: Vec3, lowLook: Facing, high: Vec3, highLook: Facing): Glide {
  const straight: Glide = { low, high, lowLook, highLook, lift: 0, aside: [0, 0], by: 0 };
  const out = outFromUnder(w, low, high), g = { ...straight, aside: out?.aside ?? straight.aside };
  const x0 = low[0] + g.aside[0], z0 = low[2] + g.aside[1], far = Math.hypot(high[0] - x0, high[2] - z0);
  if (far < 1e-3) return straight;
  const ux = (high[0] - x0) / far, uz = (high[2] - z0) / far;
  for (const b of w.solid) {
    const dx = x0 - b.c[0], dz = z0 - b.c[1], x = dx * b.cos - dz * b.sin, z = dx * b.sin + dz * b.cos;
    // Nearer to it than that already: half of what there is.
    const gap = Math.max(Math.abs(x) - b.hw, Math.abs(z) - b.hd), more = gap > 0 ? Math.min(GLIDE.beside, gap / 2) : GLIDE.beside;
    const s = within(x, ux * b.cos - uz * b.sin, b.hw + more, [0, far]);
    // Where it comes over the thing and where it leaves it: in between it is higher than at one of the two.
    for (const d of (s && within(z, ux * b.sin + uz * b.cos, b.hd + more, s)) ?? []) {
      const u = Math.sqrt(d / far), short = b.y1 + GLIDE.over - glideAt({ ...g, lift: 0 }, u)[1];
      if (short > 0 && u > 0 && u < 1) g.lift = Math.max(g.lift, short / (2 * u * (1 - u)));
    }
  }
  g.lift = Math.min(g.lift, GLIDE.most);
  // Out from under it before it has risen to it, `rise` = 2·lift·u + (high − low − 2·lift)·u².
  const rise = out ? Math.max(out.y - GLIDE.beside - low[1], 0.01) : 0, v = 2 * g.lift, a = high[1] - low[1] - v;
  g.by = Math.min(GLIDE.by, (2 * rise) / (v + Math.sqrt(Math.max(v * v + 4 * a * rise, 1e-9))));
  return g;
}

/**
 * Where the camera is on it, from your end (`u` 0) to the one over the home (1). At your end it goes up and comes down
 * straight, for the wall it has to get over may stand right behind it. With no lift it is the straight way.
 */
export function glideAt({ low, high, lift, aside, by }: Glide, u: number): Vec3 {
  const k = u * u, off = (1 - k) * smooth(by > 0 ? u / by : 0);
  return [
    low[0] + (high[0] - low[0]) * k + aside[0] * off,
    low[1] + (high[1] - low[1]) * k + 2 * u * (1 - u) * lift,
    low[2] + (high[2] - low[2]) * k + aside[1] * off,
  ];
}

/**
 * How it looks there, through a lens of `fov` degrees up and down. It turns evenly and never leans, and it tilts up to
 * your view only as far as keeps you in the picture: coming down it looks at you, not over you.
 */
export function glideLook(g: Glide, u: number, fov: number): Facing {
  const yaw = g.lowLook[0] + turnBetween(g.lowLook[0], g.highLook[0]) * u, even = g.lowLook[1] + (g.highLook[1] - g.lowLook[1]) * u;
  const back = backwards(...g.lowLook), you = g.low.map((v, i) => v - back[i]! * GLIDE.ahead);
  /** How far down you are, seen from `at`, and how much ahead when it looks that way: 1 straight ahead, 0 beside or right under it. */
  const seen = (at: Vec3, way: number) => {
    const x = at[0] - you[0]!, z = at[2] - you[2]!, off = Math.hypot(x, z, GLIDE.near);
    return { down: Math.atan2(you[1]! - at[1], off), ahead: (x * Math.sin(way) + z * Math.cos(way)) / off };
  };
  // At either end you may be lower in the picture than that already: then no lower than there.
  const room = ([yw, pitch]: Facing, at: Vec3) => Math.max((GLIDE.under * fov * DEG) / 2, pitch - seen(at, yw).down);
  const near = room(g.lowLook, g.low), far = room(g.highLook, g.high);
  const { down, ahead } = seen(glideAt(g, u), yaw), most = down + near + (far - near) * u, off = even - most;
  // The lower of the two, going over softly from one to the other: at both ends it is the look there.
  const lower = (even + most - Math.sqrt(off * off + (u * (1 - u)) ** 2)) / 2;
  return [yaw, even + (lower - even) * smooth((ahead - 0.3) / 0.4)];
}

/** Where the camera is. It looks along yaw and pitch, so the dot in the middle points past your shoulder. */
export function cameraAt(r: Rig, yaw: number, pitch: number): Vec3 {
  const o = beside(r.eye, yaw, r.side, r.up), d = backwards(yaw, pitch);
  return [o[0] + d[0] * r.arm, o[1] + d[1] * r.arm, o[2] + d[2] * r.arm];
}

/** The way to look so the dot, `side` metres to the right of your eye, is on `p`. For the moment you change over: what you aim at stays under it. */
export function aimAt(eye: Point, side: number, p: Vec3, up = 0): { yaw: number; pitch: number } {
  const far = Math.max(distance([p[0], p[2]], eye), Math.abs(side) + 0.05);
  const yaw = Math.atan2(eye[0] - p[0], eye[1] - p[2]) + Math.asin(side / far);
  return { yaw, pitch: Math.atan2(p[1] - WALK.eye - up, Math.sqrt(far * far - side * side)) };
}

/** The same for a camera that is turned in and tipped down: the way to look so that what it sees in the middle is `p`. */
export function aimPast(r: Rig, p: Vec3): { yaw: number; pitch: number } {
  let { yaw, pitch } = aimAt(r.eye, r.side, p, r.up);
  for (let i = 0; i < 12 && (r.toe || r.dip); i++) {
    const c = cameraAt(r, yaw, pitch), x = c[0] - p[0], z = c[2] - p[2];
    yaw += turnBetween(yaw + r.toe, Math.atan2(x, z));
    pitch += Math.atan2(p[1] - c[1], Math.hypot(x, z)) - (pitch - (r.dip && tip(pitch, r.arm, r.door, r.snug, r.aspect)));
  }
  return { yaw, pitch };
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
