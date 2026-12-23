/**
 * How the figure you walk with moves its body (docs/WALK.md "The figure"): where its feet are in a stride, how its hips
 * rise and turn, how its arms swing. Pure, so vitest covers it; engine/avatar.ts puts these angles on the code-built
 * figure. A character from a file moves the same way with its own legs (Legs), so its feet stay put at every speed.
 *
 * Seen from the body: fwd is ahead of it, x to its right, up over the floor, metres and radians. A phase of 0 is the
 * left heel landing and 0.5 the right one (lib/third-person.ts Figure.phase), and a stride covers as much ground as the
 * body does, so a foot on the floor stays where it is.
 */
import type { Point } from './layout-edit';
import { spring, strideLength, TURN_STRIDE, turnBetween, type Figure, type Vec3 } from './third-person';

/** A body's legs, m. */
export type Legs = {
  thigh: number; shin: number;
  /** The ankle over a flat foot, and where its heel (behind it, so less than 0), the ball of it and its toes are from there. */
  ankle: number; heel: number; ball: number; toe: number;
  /** Half the way between the hips. */
  hip: number;
  /** How high over the sole the joint of its toes is: the foot rolls over it. Left out, it is on the floor. */
  joint?: number;
};

/** The code-built figure's: a grown-up whose eyes are WALK.eye over the floor. */
export const LEG: Legs = { thigh: 0.42, shin: 0.42, ankle: 0.08, heel: -0.055, ball: 0.125, toe: 0.185, hip: 0.09 };

/** How high the hips are when a body with these legs stands: the knees are a little bent. */
export const hipsUp = (l: Legs) => l.ankle + l.shin + l.thigh - 0.003;
export const STAND = hipsUp(LEG);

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

/** Tipped by `a` (toes up) round a point of the sole, `high` over the floor, that stays where it is at `at`; the ankle ends up here, and the toes stay flat. */
const tip = (l: Legs, at: number, sole: number, a: number, high = 0): Foot =>
  ({ fwd: at - sole * Math.cos(a) - (l.ankle - high) * Math.sin(a), up: high - sole * Math.sin(a) + (l.ankle - high) * Math.cos(a), pitch: a, toes: Math.max(0, -a) });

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

/** Standing: the weight a little on the right leg, the left one eased forward, toes a little out. */
const AT_EASE = [{ fwd: 0.035, x: -0.105, turn: 0.17 }, { fwd: -0.015, x: 0.09, turn: -0.14 }] as const;
/** Turning on the spot: how much of a stride a foot carries the body, and how far it turns under it (radians: a stride turns the body by TURN_STRIDE). */
const ROUND = { down: 0.6, by: (TURN_STRIDE * 0.6) / 2 } as const;

/** Where a foot is put: ahead of the body, to its right, turned to the left. Moved from there: Shift. */
type FootAt = { fwd: number; x: number; turn: number };
/** One foot now: where the gait puts it, whether it is down and carries the body, and how far through the air it is when not. */
export type FootNow = FootAt & { down: boolean; air: number };
export type Shift = Readonly<FootAt>;
const UNMOVED: Shift = { fwd: 0, x: 0, turn: 0 };

/** Both feet, as the gait puts them (0 left, 1 right). */
export function feetAt(phase: number, speed: number, turning: number, b: Blend, l: Legs = LEG): [FootNow, FootNow] {
  return ([0, 1] as const).map((i) => { const { at, down, air } = footOf(i, phase, strideLength(speed), turning, b, l); return { ...at, down, air }; }) as [FootNow, FootNow];
}

function footOf(i: 0 | 1, phase: number, stride: number, turning: number, b: Blend, l: Legs) {
  const p = (phase + i / 2) % 1, side = i ? 1 : -1, rest = AT_EASE[i], g = inStride(l, p, stride, b.run), { go } = b;
  // On the spot: one foot carries it and turns under it, the other is lifted round.
  const q = clamp((p - ROUND.down) / (1 - ROUND.down), 0, 1), swivel = p < ROUND.down ? 1 - (2 * p) / ROUND.down : -Math.cos(Math.PI * q);
  const spin = Math.sign(turning) * b.turn * (1 - go), round = spin * swivel * ROUND.by, side0 = side * 0.1;
  const stand = { fwd: rest.fwd * (1 - b.turn) + side0 * Math.sin(round), x: mix(rest.x, side0 * Math.cos(round), b.turn), turn: rest.turn * (1 - b.turn) + round };
  const walks = go > 0.5;
  return {
    g, q, rest,
    at: { fwd: mix(stand.fwd, g.flat, go), x: mix(stand.x, side * mix(0.065, 0.05, b.run), go), turn: mix(stand.turn, -side * 0.07, go) },
    /** From its flat place to where the tipped foot's ankle is. */
    tipped: (g.fwd - g.flat) * go,
    down: walks ? g.down : p < ROUND.down, air: walks ? g.air : q,
  };
}

/**
 * The whole body at `phase` of a stride at this speed (m/s), turning this fast (radians a second, to the left), with
 * this much of standing, walking, running and turning on the spot in it, on these legs.
 */
export function bodyPose(phase: number, speed: number, turning: number, b: Blend, l: Legs = LEG, moved: readonly [Shift, Shift] = [UNMOVED, UNMOVED]): BodyPose {
  const stride = strideLength(speed), k = Math.min(1, stride / 1.35), go = b.go, run = b.run, still = 1 - Math.max(go, b.turn);
  const wave = (n: number, at = 0) => Math.cos(2 * Math.PI * n * (phase - at));
  // The hips are lowest with both feet down walking, and on one leg running; they go with the leg in front.
  const bob = mix(-0.014 - 0.0175 * k * (1 + wave(2, 0.03)), -0.047 + 0.019 * wave(2, 0.43), run);
  const hips = {
    x: 0.008 * still - 0.014 * go * k * Math.sin(2 * Math.PI * phase) * (1 - run / 2),
    up: hipsUp(l) + bob * go - 0.006 * b.turn * (1 - go),
    yaw: -mix(6, 9, run) * DEG * k * go * wave(1),
    roll: (1.2 * still - 2.2 * go * k * Math.sin(2 * Math.PI * phase)) * DEG,
  };
  const legs = ([0, 1] as const).map((i) => {
    const { g, q, rest, at, tipped } = footOf(i, phase, stride, turning, b, l), by = moved[i];
    // From a stride to standing (and back) a foot steps over the floor, it isn't pulled along it.
    const over = 4 * go * (1 - go) * Math.min(1, Math.abs(g.fwd - rest.fwd) / 0.3) * 0.05;
    // It tips along itself, whichever way it points.
    const turn = at.turn + by.turn;
    return bend(l, hipJoint(hips, i, l), {
      fwd: at.fwd + by.fwd + tipped * Math.cos(turn),
      up: mix(l.ankle + b.turn * 0.045 * Math.sin(Math.PI * q), g.up, go) + over,
      pitch: g.pitch * go,
      toes: g.toes * go,
      x: at.x + by.x - tipped * Math.sin(turn),
      turn,
    });
  }) as [LegPose, LegPose];
  const arms = ([0, 1] as const).map((i) => {
    // Each arm goes with the leg of the other side.
    const w = (i ? 1 : -1) * wave(1), side = i ? 1 : -1;
    const walk = { swing: (1 + 21 * k * w) * DEG, elbow: (15 + 9 * k * w) * DEG, out: 2 * DEG, inward: 8 * DEG };
    const jog = { swing: (-4 + 36 * w) * DEG, elbow: (92 + 12 * w) * DEG, out: 11 * DEG, inward: (13 + 13 * w) * DEG };
    const hang = { swing: (i ? 1 : 4) * DEG, elbow: (i ? 13 : 17) * DEG, out: 2 * DEG, inward: 10 * DEG };
    const at = (n: keyof typeof hang) => mix(hang[n], mix(walk[n], jog[n], run), go);
    return { swing: at('swing'), elbow: at('elbow'), out: side * at('out'), inward: side * at('inward') };
  }) as [ArmPose, ArmPose];
  return {
    hips, legs, arms,
    lean: mix(0.5, mix(2.5, 9, run), go) * DEG,
    twist: mix(5, 9, run) * DEG * k * go * wave(1),
    bank: clamp(turning * speed * 0.022, -0.1, 0.1) * go,
  };
}

// ---------- from one moment to the next ----------

/** What a figure does now, and where it looks: from the way its body faces, radians. */
export type Doing = Pick<Figure, 'pos' | 'heading' | 'turn' | 'speed' | 'phase' | 'anim'> & {
  look: { yaw: number; pitch: number };
  /** The right hand on its way to a place in the room (or pointing at it): 0 hangs, 1 is there. */
  reach?: { at: Vec3; k: number } | null;
};
/** A number on its way somewhere, and how fast. */
type Eased = readonly [value: number, speed: number];
/** A foot on the floor stays at this place in the room, turned this way; one in the air is this far from where the gait has it. */
type Planted = { at: Point; way: number; down: boolean; from: Shift };
/** A body between two poses: how much it walks, runs and turns, where its head looks, and its feet. */
export type Moving = Record<'go' | 'run' | 'turn' | 'yaw' | 'pitch', Eased> & { feet: readonly [Planted, Planted] | null; was: Doing | null };
export const AT_REST: Moving = { go: [0, 0], run: [0, 0], turn: [0, 0], yaw: [0, 0], pitch: [0, 0], feet: null, was: null };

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
 * A foot is held where it landed until the body pulls it this far away (m, radians): then it gives way. A body that went
 * this much further or less far than its stride says (m) did not walk there: it was put there, and its feet with it.
 */
const HELD = { by: 0.2, turn: 0.6, off: 0.03 } as const;
const walkedThere = (a: Doing, b: Doing) => {
  const strides = b.phase - a.phase - Math.round(b.phase - a.phase);
  return Math.abs(Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1]) - Math.abs(strides) * strideLength(b.speed)) < HELD.off + 0.5 * Math.abs(turnBetween(a.heading, b.heading));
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

/**
 * `dt` seconds on: how a body with these legs is now. A foot that carries it stays exactly where it landed, also round
 * a bend and turning on the spot; it finds its place in the stride again through the air. `busy`: it is not at rest yet.
 */
export function moveOn(m: Moving, d: Doing, dt: number, l: Legs = LEG): { moving: Moving; body: BodyPose; busy: boolean } {
  let busy = false;
  const ease = ([v, s]: Eased, to: number, rate: number): Eased => {
    const [x, vx] = spring(v, s, to, rate, dt), there = Math.abs(x - to) < 0.002 && Math.abs(vx) < 0.02;
    if (!there) busy = true;
    return there ? [to, 0] : [x, vx];
  };
  const goes = d.anim === 'walk' || d.anim === 'run';
  const go = ease(m.go, goes ? 1 : 0, 14), run = ease(m.run, goes ? smooth((d.speed - 1.6) / 0.9) : 0, 10), turn = ease(m.turn, d.anim === 'turn' ? 1 : 0, 14);
  const yaw = ease(m.yaw, d.look.yaw, 12), pitch = ease(m.pitch, d.look.pitch, 12);
  const blend = { go: go[0], run: run[0], turn: turn[0] }, holds = Math.max(blend.go, blend.turn) > 0.9;
  const before = m.was && walkedThere(m.was, d) ? m.feet : null;
  const feet = feetAt(d.phase, d.speed, d.turn, blend, l).map((f, i): Planted & { by: Shift } => {
    const was = before?.[i];
    if (f.down && holds && was?.down) {
      const b = onBody(d, was.at), far = Math.hypot(b.fwd - f.fwd, b.x - f.x), k = far > HELD.by ? HELD.by / far : 1;
      const by = { fwd: (b.fwd - f.fwd) * k, x: (b.x - f.x) * k, turn: clamp(turnBetween(d.heading + f.turn, was.way), -HELD.turn, HELD.turn) };
      const at = { fwd: f.fwd + by.fwd, x: f.x + by.x, turn: f.turn + by.turn };
      return { at: inRoom(d, at), way: d.heading + at.turn, down: true, from: by, by };
    }
    // Through the air (or standing up) it goes back to its place in the stride.
    const from = was?.from ?? UNMOVED, left = holds ? 1 - smooth(f.air / 0.8) : Math.exp(-14 * dt);
    const by = f.down && holds ? UNMOVED : { fwd: from.fwd * left, x: from.x * left, turn: from.turn * left };
    const at = { fwd: f.fwd + by.fwd, x: f.x + by.x, turn: f.turn + by.turn };
    return { at: inRoom(d, at), way: d.heading + at.turn, down: f.down && holds, from: holds && !f.down ? from : by, by };
  }) as [Planted & { by: Shift }, Planted & { by: Shift }];
  const body = bodyPose(d.phase, d.speed, d.turn, blend, l, [feet[0].by, feet[1].by]);
  if (d.reach) {
    // The right shoulder goes along with the hand, and the body leans in when an arm is not enough; not to point at something.
    const { fwd, x } = onBody(d, [d.reach.at[0], d.reach.at[2]]), { k } = d.reach, away = Math.hypot(fwd, x);
    body.twist += k * clamp(0.3 - 0.4 * Math.atan2(x, fwd), -0.35, 0.6);
    if (away < REACH.within) body.lean += k * 0.4 * smooth((Math.hypot(away, d.reach.at[1] - REACH.shoulder) - 0.6) / 0.45);
  }
  return { moving: { go, run, turn, yaw, pitch, feet, was: d }, body, busy };
}
