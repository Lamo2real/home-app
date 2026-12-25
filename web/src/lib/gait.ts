/**
 * How the figure you walk with moves its body (docs/WALK.md "The figure"): where its feet are in a stride, how its hips
 * rise and turn, how its arms swing. Pure, so vitest covers it; engine/avatar.ts puts these angles on the code-built
 * figure. A character from a file moves the same way with its own legs (Legs), so its feet stay put at every speed.
 *
 * Seen from the body: fwd is ahead of it, x to its right, up over the floor, metres and radians. A phase of 0 is the
 * left heel landing and 0.5 the right one (lib/third-person.ts Figure.phase), and a stride covers as much ground as the
 * body does, so a foot on the floor stays where it is.
 */
import { distance, type Point } from './layout-edit';
import { setsOff, spring, strideLength, THIRD, TURN_STRIDE, turnBetween, type Figure, type Vec3 } from './third-person';

/** A body's legs, m. */
export type Legs = {
  thigh: number; shin: number;
  /** The ankle over a flat foot, and where its heel (behind it, so less than 0), the ball of it and its toes are from there. */
  ankle: number; heel: number; ball: number; toe: number;
  /** Half the way between the hips. */
  hip: number;
  /** How high over the sole the joint of its toes is: the foot rolls over it. Left out, it is on the floor. */
  joint?: number;
  /** It stands loosely, its weight on one leg, in this one of its ways (`LOOSE`); `moveOn` chooses it by where it stops. Left out, straighter. */
  loose?: number;
};

/** The code-built figure's: a grown-up whose eyes are WALK.eye over the floor. */
export const LEG: Legs = { thigh: 0.42, shin: 0.42, ankle: 0.08, heel: -0.055, ball: 0.125, toe: 0.185, hip: 0.09 };

/** How high the hips are when a body with these legs stands: the knees are a little bent. */
export const hipsUp = (l: Legs) => l.ankle + l.shin + l.thigh - 0.003;
export const STAND = hipsUp(LEG);
/** How high they are when it stands at ease: on one leg, the other knee loose. */
export const hipsAtEase = (l: Legs) => hipsUp(l) - atEase(l).lower;

/** How much of each way of moving is in it, 0 to 1. None: it stands. */
export type Blend = { go: number; run: number; turn: number };

/** Angles from hanging straight down: swing ahead, out to the right, the knee bent back, the foot tipped up, the toes bent up from it; and which way the foot points, to the left. */
export type LegPose = { swing: number; out: number; knee: number; foot: number; toes: number; turn: number };
/** How far the foot itself is tipped up from flat. */
export const tipOf = (l: LegPose) => l.foot + l.swing - l.knee;
/** Swing ahead, out from the body, the elbow bent, the forearm in front of the body. */
export type ArmPose = { swing: number; out: number; elbow: number; inward: number };
export type BodyPose = {
  hips: { x: number; up: number; yaw: number; roll: number };
  /** The upper body: bent forward, turned (from straight ahead), and leaning into a turn. */
  lean: number; twist: number; bank: number;
  /** Left, right. */
  legs: [LegPose, LegPose]; arms: [ArmPose, ArmPose];
  /** Standing, the head is turned this much to the left of where it looks, and tipped to that side. */
  head: { turn: number; tilt: number };
};

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const smooth = (k: number) => { const t = clamp(k, 0, 1); return t * t * (3 - 2 * t); };

/** How much of a stride each foot is on the floor when it runs: less than half, so for a moment neither is. */
const DOWN_RUNNING = 0.36;

/** `flat`: where its ankle would be with the foot flat on the floor, ahead of the body; it is `down` there, or this far through the air (0..1). */
type Foot = { fwd: number; up: number; pitch: number; toes: number };
type Stride = Foot & { flat: number; down: boolean; air: number };
/** A foot as it is held: its ankle this far along the foot from where it would be flat, this high, and how it is tipped. */
type Shape = { along: number; up: number; pitch: number; toes: number };

/** Tipped by `a` (toes up) round a point of the sole, `high` over the floor, that stays where it is at `at`; the ankle ends up here, and the toes stay flat. */
const tip = (l: Legs, at: number, sole: number, a: number, high = 0): Foot =>
  ({ fwd: at - sole * Math.cos(a) - (l.ankle - high) * Math.sin(a), up: high - sole * Math.sin(a) + (l.ankle - high) * Math.cos(a), pitch: a, toes: Math.max(0, -a) });

/** On the floor, tipped by `a`: over its heel with the toes up, over its ball with the heel up. That part stays where it is. */
const onFloor = (l: Legs, a: number): Shape => {
  const f = a > 0 ? tip(l, l.heel, l.heel, a) : tip(l, l.ball, l.ball, a, l.joint);
  return { along: f.fwd, up: f.up, pitch: a, toes: f.toes };
};

/**
 * One foot in its stride, `p` 0 to 1 from its heel landing: down on the heel, flat, up on the ball, then through the
 * air to the next landing. While it is down it goes back as fast as the body goes ahead.
 */
function inStride(l: Legs, p: number, stride: number, run: number): Stride {
  const k = Math.min(1, stride / 1.35);
  const down = mix(0.62, DOWN_RUNNING, run), travel = stride * down, ahead = mix(0.4, 0.36, run);
  const land = mix(20, 6, run) * DEG * k, push = mix(52, 48, run) * DEG * k;
  const stance = (s: number): Foot => {
    const flat = travel * (ahead - s);
    if (s < 0.16) return tip(l, flat + l.heel, l.heel, land * (1 - smooth(s / 0.16)));
    const q = clamp((s - 0.55) / 0.45, 0, 1);
    return tip(l, flat + l.ball, l.ball, -push * q * q, l.joint);
  };
  if (p < down) return { ...stance(p / down), flat: travel * (ahead - p / down), down: true, air: 0 };
  const a = stance(1), b = stance(0), q = (p - down) / (1 - down);
  // It leaves and lands moving back as fast as the floor does, up at once and down at the end: it never skims over it.
  const v = -stride * (1 - down), q2 = q * q, q3 = q2 * q;
  const fwd = (2 * q3 - 3 * q2 + 1) * a.fwd + (q3 - 2 * q2 + q) * v + (3 * q2 - 2 * q3) * b.fwd + (q3 - q2) * v;
  const lift = mix(0.06, 0.28, run) * k * Math.sin(Math.PI * Math.pow(q, mix(0.6, 0.65, run))) ** (1 + run * (1 - q));
  return {
    fwd, up: mix(a.up, b.up, q) + lift, pitch: mix(a.pitch, b.pitch, smooth(q / mix(0.62, 0.9, run))), toes: a.toes * (1 - smooth(q / 0.55)),
    flat: mix(travel * (ahead - 1), travel * ahead, q), down: false, air: q,
  };
}

/** The knee and hip that put the ankle there; a foot too far to reach is reached for. */
function bend({ thigh: T, shin: S }: Legs, hip: { x: number; fwd: number; up: number }, f: Foot & { x: number; turn: number }): LegPose {
  const ahead = f.fwd - hip.fwd, side = f.x - hip.x, below = hip.up - f.up, down = Math.hypot(below, side);
  const d = clamp(Math.hypot(ahead, down), 0.2, T + S - 1e-4);
  const knee = Math.PI - Math.acos(clamp((T * T + S * S - d * d) / (2 * T * S), -1, 1));
  const swing = Math.atan2(ahead, down) + Math.acos(clamp((T * T + d * d - S * S) / (2 * T * d), -1, 1));
  return { swing, out: Math.atan2(side, below), knee, foot: f.pitch - swing + knee, toes: f.toes, turn: f.turn };
}

/** Where a hip joint is (0 left, 1 right) with the hips turned and tilted. */
export function hipJoint(h: BodyPose['hips'], i: 0 | 1, l: Legs = LEG): { x: number; fwd: number; up: number } {
  const a = (i ? 1 : -1) * l.hip;
  return { x: h.x + a * Math.cos(h.yaw), fwd: a * Math.sin(h.yaw), up: h.up + a * Math.sin(h.roll) };
}

/**
 * Standing: the weight on one leg, the other one eased out, its toes a little further. The hips go `over` the leg it stands
 * on, tip (`roll`), turn (`yaw`) and are this much `lower`, the shoulders tip the other way (`bank`): m, degrees. The arms, left and
 * right, degrees (ArmPose, both out to their own side), and the head (degrees to the left).
 */
type Standing = {
  feet: readonly [FootAt, FootAt]; over: number; roll: number; yaw: number; lower: number; twist: number; bank: number;
  arms: readonly [ArmPose, ArmPose]; head: { turn: number; tilt: number };
};
const STIFF: Standing = {
  feet: [{ fwd: 0.06, x: -0.115, turn: 0.36 }, { fwd: -0.012, x: 0.088, turn: -0.12 }], over: 0.01, roll: 1.5, yaw: 0, lower: 0, twist: 1.5, bank: 2.4,
  arms: [{ swing: -1, elbow: 24, out: 1.5, inward: 24 }, { swing: -3, elbow: 13, out: 0.7, inward: 9 }], head: { turn: 0, tilt: 0 },
};
/** A person's own ways to stand (docs/WALK.md "The figure"). */
const LOOSE: readonly Standing[] = [
  // On the right leg, the right elbow bent and its hand before the thigh, the left arm loose. (A hand at the hip bent the sleeve like a hose.)
  {
    feet: [{ fwd: 0.07, x: -0.142, turn: 0.3 }, { fwd: -0.02, x: 0.07, turn: -0.14 }], over: 0.046, roll: 6.5, yaw: 5, lower: 0.016, twist: -6, bank: 5.5,
    arms: [{ swing: 1, elbow: 15, out: 3, inward: 14 }, { swing: -10, elbow: 38, out: 9, inward: 18 }], head: { turn: 26, tilt: 3.4 },
  },
  // On the left leg, both arms hanging, the right elbow bent and a little out.
  {
    feet: [{ fwd: -0.015, x: -0.072, turn: 0.14 }, { fwd: 0.06, x: 0.132, turn: -0.26 }], over: -0.036, roll: -5, yaw: -3, lower: 0.012, twist: -4, bank: -3.6,
    arms: [{ swing: -3, elbow: 13, out: 7.5, inward: 8 }, { swing: -4, elbow: 20, out: 5.5, inward: 14 }], head: { turn: 24, tilt: 1.5 },
  },
  // On the right leg, both arms hanging, the right elbow bent, looking about.
  {
    feet: [{ fwd: 0.05, x: -0.125, turn: 0.2 }, { fwd: -0.015, x: 0.074, turn: -0.1 }], over: 0.034, roll: 5, yaw: 3, lower: 0.012, twist: -6, bank: 4.2,
    arms: [{ swing: 0, elbow: 27, out: 2, inward: 30 }, { swing: -6, elbow: 24, out: 7, inward: 14 }], head: { turn: 38, tilt: 2.5 },
  },
];
const atEase = (l: Legs) => (l.loose === undefined ? STIFF : LOOSE[l.loose]!);
/** Which way he stands here: places a step or two apart have their own. */
export const wayToStand = ([x, z]: Point) => (((Math.floor(x / 0.9) + Math.round(z / 1.2) + 2) % 3) + 3) % 3;
/** Turning on the spot: how much of a stride a foot carries the body, and how far it turns under it (radians: a stride turns the body by TURN_STRIDE). */
const ROUND = { down: 0.6, by: (TURN_STRIDE * 0.6) / 2 } as const;

/** Where a foot is put: ahead of the body, to its right, turned to the left. Moved from there: Shift. */
type FootAt = { fwd: number; x: number; turn: number };
export type Shift = Readonly<FootAt & { shape?: Shape }>;
const UNMOVED: Shift = { fwd: 0, x: 0, turn: 0 };

/** Where the gait puts a foot (0 left, 1 right) and how it holds it, whether it is down and carries the body, and how far through the air it is when not. */
function footOf(i: 0 | 1, phase: number, stride: number, turning: number, b: Blend, l: Legs) {
  const p = (phase + i / 2) % 1, side = i ? 1 : -1, rest = atEase(l).feet[i], g = inStride(l, p, stride, b.run), { go } = b;
  // On the spot: one foot carries it and turns under it, the other is lifted round.
  const q = clamp((p - ROUND.down) / (1 - ROUND.down), 0, 1), swivel = p < ROUND.down ? 1 - (2 * p) / ROUND.down : -Math.cos(Math.PI * q);
  const spin = Math.sign(turning) * b.turn * (1 - go), round = spin * swivel * ROUND.by, side0 = side * 0.1;
  const stand = { fwd: rest.fwd * (1 - b.turn) + side0 * Math.sin(round), x: mix(rest.x, side0 * Math.cos(round), b.turn), turn: rest.turn * (1 - b.turn) + round };
  const walks = go > 0.5;
  return {
    pitch: g.pitch * go,
    at: { fwd: mix(stand.fwd, g.flat, go), x: mix(stand.x, side * mix(0.065, 0.05, b.run), go), turn: mix(stand.turn, -side * 0.07, go) },
    shape: {
      along: (g.fwd - g.flat) * go, pitch: g.pitch * go, toes: g.toes * go,
      // From a stride to standing (and back) a foot steps over the floor, it isn't pulled along it.
      up: mix(l.ankle + b.turn * 0.045 * Math.sin(Math.PI * q), g.up, go) + 4 * go * (1 - go) * Math.min(1, Math.abs(g.fwd - rest.fwd) / 0.3) * 0.05,
    } satisfies Shape,
    down: walks ? g.down : p < ROUND.down, air: walks ? g.air : q,
  };
}

function hipsAt(phase: number, stride: number, { go, run, turn }: Blend, l: Legs): BodyPose['hips'] {
  const k = Math.min(1, stride / 1.35), still = 1 - Math.max(go, turn), ease = atEase(l), wave = (n: number, at = 0) => Math.cos(2 * Math.PI * n * (phase - at));
  // The hips are lowest with both feet down walking, and on one leg running; they go with the leg in front.
  const bob = mix(-0.014 - 0.0175 * k * (1 + wave(2, 0.03)), -0.047 + 0.019 * wave(2, 0.43), run);
  return {
    x: ease.over * still - 0.014 * go * k * Math.sin(2 * Math.PI * phase) * (1 - run / 2),
    up: hipsUp(l) + bob * go - 0.006 * turn * (1 - go) - ease.lower * still,
    yaw: -mix(6, 9, run) * DEG * k * go * wave(1) - ease.yaw * DEG * still,
    roll: (ease.roll * still - 2.2 * go * k * Math.sin(2 * Math.PI * phase)) * DEG,
  };
}

/** How high the lowest part of a sole is over the floor. */
const clearance = (l: Legs, { up, pitch: a, toes }: Shape): number => {
  const joint = l.joint ?? 0, ball = up + l.ball * Math.sin(a) - (l.ankle - joint) * Math.cos(a) - joint;
  return Math.min(up + l.heel * Math.sin(a) - l.ankle * Math.cos(a), ball, ball + (l.toe - l.ball) * Math.sin(a + toes));
};

/** How much lower the hips have to be for this foot, on the floor, to be reached: a body with its feet far apart is a little lower. */
function lowerFor(l: Legs, hips: BodyPose['hips'], i: 0 | 1, at: FootAt, { along, up }: Shape): number {
  const h = hipJoint(hips, i, l), far = Math.hypot(at.fwd + along * Math.cos(at.turn) - h.fwd, at.x - along * Math.sin(at.turn) - h.x);
  return Math.max(0, h.up - up - 0.002 - Math.sqrt(Math.max(0, (l.thigh + l.shin) ** 2 - far ** 2)));
}

/**
 * The whole body at `phase` of a stride at this speed (m/s), turning this fast (radians a second, to the left), with
 * this much of standing, walking, running and turning on the spot in it, on these legs. `moved`: its feet are elsewhere;
 * `lower`: its hips are this much lower for them.
 */
export function bodyPose(phase: number, speed: number, turning: number, b: Blend, l: Legs = LEG, moved: readonly [Shift, Shift] = [UNMOVED, UNMOVED], lower = 0): BodyPose {
  const stride = strideLength(speed), k = Math.min(1, stride / 1.35), go = b.go, run = b.run, still = 1 - Math.max(go, b.turn), ease = atEase(l);
  const wave = (n: number, at = 0) => Math.cos(2 * Math.PI * n * (phase - at));
  const hips = hipsAt(phase, stride, b, l);
  hips.up -= lower;
  const legs = ([0, 1] as const).map((i) => {
    const { at, shape } = footOf(i, phase, stride, turning, b, l), by = moved[i], { along, up, pitch, toes } = by.shape ?? shape;
    // It tips along itself, whichever way it points.
    const turn = at.turn + by.turn;
    return bend(l, hipJoint(hips, i, l), { fwd: at.fwd + by.fwd + along * Math.cos(turn), x: at.x + by.x - along * Math.sin(turn), up, pitch, toes, turn });
  }) as [LegPose, LegPose];
  const arms = ([0, 1] as const).map((i) => {
    // Each arm goes with the leg of the other side.
    const w = (i ? 1 : -1) * wave(1), side = i ? 1 : -1;
    const walk = { swing: (1 + 21 * k * w) * DEG, elbow: (15 + 9 * k * w) * DEG, out: 2 * DEG, inward: 8 * DEG };
    const jog = { swing: (-4 + 36 * w) * DEG, elbow: (92 + 12 * w) * DEG, out: 11 * DEG, inward: (13 + 13 * w) * DEG };
    // Both hang at his sides, clear of the body, a little bent; no two arms hang quite alike.
    const hang = ease.arms[i]!;
    const at = (n: keyof ArmPose) => mix(hang[n] * DEG, mix(walk[n], jog[n], run), go);
    return { swing: at('swing'), elbow: at('elbow'), out: side * at('out'), inward: side * at('inward') };
  }) as [ArmPose, ArmPose];
  return {
    hips, legs, arms,
    lean: mix(0.5, mix(2.5, 9, run), go) * DEG,
    twist: mix(5, 9, run) * DEG * k * go * wave(1) - ease.twist * DEG * still,
    // At ease the shoulders tip the other way from the hips.
    bank: clamp(turning * speed * 0.022, -0.1, 0.1) * go - ease.bank * DEG * still,
    head: { turn: ease.head.turn * DEG * still, tilt: ease.head.tilt * DEG * still },
  };
}

// ---------- from one moment to the next ----------

/** What a figure does now, and where it looks: from the way its body faces, radians. */
/** A calm breath takes this long, s, and tips the chest this far back, radians. */
const BREATH = { long: 4, by: 0.013 } as const;
export type Doing = Pick<Figure, 'pos' | 'heading' | 'turn' | 'speed' | 'phase' | 'anim'> & {
  /** How long it has been breathing, s. */
  breath?: number;
  look: { yaw: number; pitch: number };
  /** The right hand on its way to a place in the room (or pointing at it): 0 hangs, 1 is there. */
  reach?: { at: Vec3; k: number } | null;
};
/** A number on its way somewhere, and how fast. */
type Eased = readonly [value: number, speed: number];
/**
 * A foot on the floor stays at this place in the room, turned this way. In the air it left the gait's place by `from`, when
 * the gait had it `off` of the way through the air. Or it takes a `step` of its own: `k` of the way from where it was.
 */
type Planted = {
  at: Point; way: number; down: boolean; shape: Shape;
  /** Put down in the middle of a stride, with nothing known of before: it goes with the gait until that is a whole one. */
  loose: boolean;
  /** Down before its stride says so: it stays. */
  early: boolean;
  /** Where its ball was when it left the floor. */
  left: Point | null;
  from: Required<Shift>; off: number;
  step: { k: number; at: Point; way: number; shape: Shape; long: number; lift: number; /** Where it goes in the room, when that is not its place under the body. */ to: Point | null } | null;
};
/** A body between two poses: how much it walks, runs and turns, where its head looks, and its feet. */
export type Moving = Record<'go' | 'run' | 'turn' | 'yaw' | 'pitch', Eased> & { feet: readonly [Planted, Planted] | null; /** How much lower its hips are for its feet, m. */ lower: number; was: Doing | null; /** Which way it stands, or will when it stops. */ stand: number };
export const AT_REST: Moving = { go: [0, 0], run: [0, 0], turn: [0, 0], yaw: [0, 0], pitch: [0, 0], feet: null, lower: 0, was: null, stand: 0 };

/**
 * The hand touches what is this near, m, and between these heights; its shoulder is about this high. Anything else it
 * points at, not quite so far. Then: on its way, there, and back again, s.
 */
export const REACH = { within: 0.95, low: 0.35, high: 1.95, shoulder: 1.37, points: 0.8, out: 0.22, there: 0.1, back: 0.34 } as const;
export const canTouch = (pos: Point, at: Vec3) => Math.hypot(at[0] - pos[0], at[2] - pos[1]) <= REACH.within && at[1] >= REACH.low && at[1] <= REACH.high;
/** How far the hand is on its way (0 hangs, 1 is there) this long after it set out, s; null when it is back. */
export function handAt(t: number): number | null {
  const { out, there, back } = REACH;
  if (t < out) return 1 - (1 - t / out) ** 3;
  return t < out + there ? 1 : t < out + there + back ? 1 - smooth((t - out - there) / back) : null;
}

/**
 * A foot is held where it landed until the body pulls it this far away (m, radians), or `alone` times that when no other
 * one can carry it: then it steps after it. Is that other one this far through the air, it `lands` first. A body that went
 * this much further or less far than its stride says (m) did not walk there: it was put there, and its feet with it.
 */
const HELD = { by: 0.32, turn: 0.9, alone: 1.55, lands: 0.8, off: 0.004 } as const;
/**
 * Standing, a foot further than `near` from where it stands at ease (m; a radian counts as `turned`) steps there, one after
 * the other, in `long` s and `lift` m high; one that was in the air comes down in `down` s. How fast a foot tips, radians a
 * second; how much lower the hips go at most for feet far apart, m; a foot turned further than `twist` under the body goes
 * round on its ball, heel up; a foot in the air is this `clear` of the floor, m; one comes down in `brakes` s when you stop
 * running; and none goes faster than this `quick` and the body together, m/s: in a quick turn it comes down where it got to, and steps again.
 */
const STEPS = { near: 0.03, turned: 0.15, long: 0.24, lift: 0.045, down: 0.16, tips: 14, tipsRunning: 20, lowest: 0.1, twist: 0.5, clear: 0.012, brakes: 0.1, quick: 5.5 } as const;
/** The heel of a foot left behind (or to the side, `i` 0 left, 1 right) comes up, as far as it does in a stride: a leg is only so long. */
const heelUp = ({ fwd, x }: FootAt, i: number) => (fwd > 0.1 ? 0 : -52 * DEG * clamp((Math.hypot(fwd, x - (i ? 0.08 : -0.08)) / (1.35 * 0.62) - 0.15) / 0.45, 0, 1) ** 2);
const walkedThere = (a: Doing, b: Doing) => {
  const from = a.speed || a.turn ? a.phase : b.phase === a.phase ? a.phase : setsOff(a.phase), strides = b.phase - from - Math.round(b.phase - from);
  const far = Math.abs(strides) * strideLength(b.speed);
  return Math.abs(Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1]) - far) < HELD.off + far / 4 + 0.5 * Math.abs(turnBetween(a.heading, b.heading));
};

/** A foot of a body here, facing this way: from its frame to the room, and back. */
const inRoom = (d: Doing, f: FootAt): Point => {
  const s = Math.sin(d.heading), c = Math.cos(d.heading);
  return [d.pos[0] + c * f.x - s * f.fwd, d.pos[1] - s * f.x - c * f.fwd];
};
const onBody = (d: Doing, p: Point): { fwd: number; x: number } => {
  const s = Math.sin(d.heading), c = Math.cos(d.heading), x = p[0] - d.pos[0], z = p[1] - d.pos[1];
  return { fwd: -s * x - c * z, x: c * x - s * z };
};

const mixShape = (a: Shape, b: Shape, k: number): Shape => ({ along: mix(a.along, b.along, k), up: mix(a.up, b.up, k), pitch: mix(a.pitch, b.pitch, k), toes: mix(a.toes, b.toes, k) });

/**
 * `dt` seconds on: how a body with these legs is now. A foot that carries it stays exactly where it landed, also round
 * a bend and turning on the spot; it finds its place in the stride again through the air. When the body stops, each foot
 * steps to where it stands at ease. `busy`: it is not at rest yet.
 */
export function moveOn(m: Moving, d: Doing, dt: number, legs: Legs = LEG): { moving: Moving; body: BodyPose; busy: boolean } {
  // Chosen while he walks, when nothing of it is seen yet, or as he is put down somewhere: standing, he never changes over.
  const stand = !m.was || dt >= 1 || m.go[0] > 0.98 ? wayToStand(d.pos) : m.stand, l = legs.loose === undefined ? legs : { ...legs, loose: stand };
  let busy = false;
  const ease = ([v, s]: Eased, to: number, rate: number): Eased => {
    const [x, vx] = spring(v, s, to, rate, dt), there = Math.abs(x - to) < 0.002 && Math.abs(vx) < 0.02;
    if (!there) busy = true;
    return there ? [to, 0] : [x, vx];
  };
  const goes = d.anim === 'walk' || d.anim === 'run', stands = !goes && d.anim !== 'turn';
  const go = ease(m.go, goes ? 1 : 0, 14), run = ease(m.run, goes ? smooth((d.speed - 1.6) / 0.9) : 0, 10), turn = ease(m.turn, d.anim === 'turn' ? 1 : 0, 14);
  const yaw = ease(m.yaw, d.look.yaw, 12), pitch = ease(m.pitch, d.look.pitch, 12);
  const rest = atEase(l).feet, blend = { go: go[0], run: run[0], turn: turn[0] }, whole = Math.max(blend.go, blend.turn) > 0.9;
  const before = dt < 1 && m.was && walkedThere(m.was, d) ? m.feet : null, both = !!before && before.every((f) => f.down);
  const gait = ([0, 1] as const).map((i) => footOf(i, d.phase, strideLength(d.speed), d.turn, blend, l));
  /** Where a foot is from the body, and the one that is furthest from its place while the body stands: it steps next. */
  const from = (at: Point, way: number): FootAt => ({ ...onBody(d, at), turn: turnBetween(d.heading, way) });
  const astray = (i: number) => { const f = from(before![i]!.at, before![i]!.way), r = rest[i]!; return Math.hypot(f.fwd - r.fwd, f.x - r.x) + STEPS.turned * Math.abs(f.turn - r.turn); };
  const next = stands && both ? (astray(0) > astray(1) ? 0 : 1) : -1, steps = next >= 0 && astray(next) > STEPS.near ? next : -1;
  /** The way from an ankle to the ball of its foot, in the room. */
  const ballOf = (at: Point, way: number): Point => [at[0] - Math.sin(way) * l.ball, at[1] - Math.cos(way) * l.ball];
  // You stop running in mid-air: the foot that would land next does so at once.
  const drops = before && !stands && d.speed < m.was!.speed - 0.02 && !before.some((f) => f.down || f.step) && !gait.some((f) => f.down) ? (gait[0]!.air > gait[1]!.air ? 0 : 1) : -1;
  const feet = gait.map((f, i): Planted & { by: Shift } => {
    const was = before?.[i], still = { from: { ...UNMOVED, shape: { along: 0, up: 0, pitch: 0, toes: 0 } }, off: 0, step: null, loose: false, early: false, left: null };
    const put = (at: FootAt, shape: Shape, rest: Partial<Planted> & { down: boolean }): Planted & { by: Shift } =>
      ({ ...still, at: inRoom(d, at), way: d.heading + at.turn, shape, ...rest, by: { fwd: at.fwd - f.at.fwd, x: at.x - f.at.x, turn: at.turn - f.at.turn, shape } });
    if (!was || (was.loose && f.down && !whole)) return { ...put(f.at, f.shape, { down: stands || (f.down && whole), loose: f.down && !stands && !whole }), by: UNMOVED };
    const here = from(was.at, was.way), far = Math.hypot(here.fwd - f.at.fwd, here.x - f.at.x), twist = turnBetween(f.at.turn, here.turn);
    const sets = (long: number, lift: number, to: Point | null = null) => ({ k: 0, at: was.at, way: was.way, shape: was.shape, long, lift, to });
    /** It has to stay for now: the other foot takes a step of its own, or this one came down early. */
    const stays = !stands && was.down && !f.down && (was.early || !!before![1 - i]!.step);
    let step = stands || f.down || was.step?.long === STEPS.brakes ? was.step : i === drops ? sets(STEPS.brakes, 0.012, inRoom(d, { ...f.at, fwd: 0.05 + d.speed ** 2 / (2 * THIRD.brake) })) : null; // where the body comes to a stop
    if (!step && stands) step = !was.down ? sets(STEPS.down, 0.01 + 0.15 * Math.min(0.2, Math.hypot(here.fwd - rest[i]!.fwd, here.x - rest[i]!.x))) : steps === i ? sets(STEPS.long, STEPS.lift) : null;
    if (!step && !stands && f.down && !was.down && !was.loose && far > 0.03 + (STEPS.quick + d.speed) * dt) step = sets(STEPS.down, 0.01 + 0.15 * Math.min(0.2, far)); // it did not get there in time
    const other = gait[1 - i]!, more = both && other.down ? 1 : other.air > HELD.lands ? Infinity : HELD.alone, away = HELD.by * more, round = HELD.turn * more;
    // Pulled too far by a body that goes on, or turned too far under it: it steps after it, it is not dragged. In the
    // quickest turns that is before the other foot is down: a little hop.
    if (!step && !stands && f.down && was.down && (far > away || Math.abs(twist) > round)) step = sets(STEPS.down, STEPS.lift);
    if (step) {
      const k = Math.min(1, step.k + dt / step.long), s = smooth((k - 0.05) / 0.7), a = from(step.at, step.way), to = step.to ? { ...f.at, ...onBody(d, step.to) } : stands ? rest[i]! : f.at;
      busy = true;
      const at = { fwd: mix(a.fwd, to.fwd, s), x: mix(a.x, to.x, s), turn: a.turn + turnBetween(a.turn, to.turn) * s };
      const shape = mixShape(step.shape, onFloor(l, 0), smooth(k)); // over its place before it is down
      shape.up += step.lift * Math.sin(Math.PI * k);
      return put(at, k < 1 ? shape : onFloor(l, 0), k < 1 ? { down: false, step: { ...step, k } } : { down: true, early: !stands && !f.down });
    }
    if (stands || stays || (f.down && was.down)) {
      if (stands && far < 1e-9 && Math.abs(twist) < 1e-9 && !f.shape.pitch && !was.shape.pitch && !blend.go && !blend.turn) return { ...put(f.at, f.shape, { down: true }), by: UNMOVED }; // at ease
      const k = !stands && far > away ? away / far : 1, by = stands ? twist : clamp(twist, -round, round);
      const at = { fwd: f.at.fwd + (here.fwd - f.at.fwd) * k, x: f.at.x + (here.x - f.at.x) * k, turn: f.at.turn + by };
      if (by !== twist) { // round on its ball
        const [p, q] = [ballOf([0, 0], was.way), ballOf([0, 0], d.heading + at.turn)], on = onBody(d, [d.pos[0] + p[0] - q[0], d.pos[1] + p[1] - q[1]]);
        at.fwd += on.fwd; at.x += on.x;
      }
      const lifted = Math.min(heelUp(at, i), -0.5 * Math.max(0, Math.abs(by) - STEPS.twist)), want = stands || stays ? lifted : lifted < 0 ? Math.min(f.pitch, lifted) : f.pitch, most = mix(STEPS.tips, STEPS.tipsRunning, blend.run) * dt, a = was.shape.pitch + clamp(want - was.shape.pitch, -most, most);
      if (stands && a !== want) busy = true;
      return put(at, onFloor(l, a), { down: true, early: was.early && !f.down });
    }
    if (f.down) return put(f.at, onFloor(l, f.pitch), { down: true });
    // Through the air it goes back to its place in the stride.
    const lifts = was.down || !!was.step, off = lifts ? f.air : was.off, g = f.shape, w = was.shape;
    const gone = lifts ? { fwd: here.fwd - f.at.fwd, x: here.x - f.at.x, turn: twist, shape: { along: w.along - g.along, up: w.up - g.up, pitch: w.pitch - g.pitch, toes: w.toes - g.toes } } : was.from;
    const left = 1 - smooth((f.air - off) / Math.max(0.2, 0.8 - off)), { shape: h } = gone;
    // Setting off it leaves the floor half-way through the air: up first, then on.
    const hop = off > 0.1 ? STEPS.lift * (1 - blend.run) * Math.sin(Math.PI * clamp((f.air - off) / (1 - off), 0, 1)) : 0;
    const at = { fwd: f.at.fwd + gone.fwd * left, x: f.at.x + gone.x * left, turn: f.at.turn + gone.turn * left };
    const shape = { along: g.along + h.along * left, up: g.up + h.up * left + hop, pitch: g.pitch + h.pitch * left, toes: g.toes + h.toes * left };
    const went = distance(inRoom(d, at), was.at), most = (STEPS.quick + d.speed) * dt;
    if (went > most) { at.fwd = mix(here.fwd, at.fwd, most / went); at.x = mix(here.x, at.x, most / went); }
    // Its toes don't drag, however slowly it goes on.
    const ball = lifts ? ballOf(was.at, was.way) : was.left, gap = ball ? Math.min(STEPS.clear, distance(ballOf(inRoom(d, at), d.heading + at.turn), ball)) * smooth((1 - f.air) / 0.3) : 0;
    shape.up += Math.max(0, gap - clearance(l, shape));
    return put(at, shape, { down: false, from: gone, off, left: ball });
  }) as [Planted & { by: Shift }, Planted & { by: Shift }];
  const hips = hipsAt(d.phase, strideLength(d.speed), blend, l);
  const needs = before ? Math.min(STEPS.lowest, Math.max(...feet.map((f, i) => (f.down ? lowerFor(l, hips, i as 0 | 1, from(f.at, f.way), f.shape) : 0)))) : 0;
  // Down as far as it has to, up again in its own time.
  const lower = Math.max(needs, before && m.lower > 5e-4 ? m.lower * Math.exp(-12 * dt) : 0);
  if (stands && lower > needs) busy = true;
  const body = bodyPose(d.phase, d.speed, d.turn, blend, l, [feet[0].by, feet[1].by], lower);
  if (d.breath) body.lean -= (1 - Math.cos((2 * Math.PI * d.breath) / BREATH.long)) * 0.5 * BREATH.by * (1 - go[0]);
  if (d.reach) {
    // The right shoulder goes along with the hand, and the body leans in when an arm is not enough; not to point at something.
    const { fwd, x } = onBody(d, [d.reach.at[0], d.reach.at[2]]), { k } = d.reach, away = Math.hypot(fwd, x);
    body.twist += k * clamp(0.3 - 0.4 * Math.atan2(x, fwd), -0.35, 0.6);
    if (away < REACH.within) body.lean += k * 0.4 * smooth((Math.hypot(away, d.reach.at[1] - REACH.shoulder) - 0.6) / 0.45);
  }
  return { moving: { go, run, turn, yaw, pitch, feet, lower, was: d, stand }, body, busy };
}
