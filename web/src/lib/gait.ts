/**
 * How the figure you walk with moves its body (docs/WALK.md "The figure"): where its feet are in a stride, how its hips
 * rise and turn, how its arms swing. Pure, so vitest covers it; engine/avatar.ts puts these angles on the code-built
 * figure. A character from a file moves the same way with its own legs (Legs), so its feet stay put at every speed.
 *
 * Seen from the body: fwd is ahead of it, x to its right, up over the floor, metres and radians. A phase of 0 is the
 * left heel landing and 0.5 the right one (lib/third-person.ts Figure.phase), and a stride covers as much ground as the
 * body does, so a foot on the floor stays where it is.
 */
import { strideLength } from './third-person';

/** A body's legs, m. */
export type Legs = {
  thigh: number; shin: number;
  /** The ankle over a flat foot, and where its heel (behind it, so less than 0), the ball of it and its toes are from there. */
  ankle: number; heel: number; ball: number; toe: number;
  /** Half the way between the hips. */
  hip: number;
};

/** The code-built figure's: a grown-up whose eyes are WALK.eye over the floor. */
export const LEG: Legs = { thigh: 0.42, shin: 0.42, ankle: 0.08, heel: -0.055, ball: 0.125, toe: 0.185, hip: 0.09 };

/** How high the hips are when a body with these legs stands: the knees are a little bent. */
export const hipsUp = (l: Legs) => l.ankle + l.shin + l.thigh - 0.003;
export const STAND = hipsUp(LEG);

/** How much of each way of moving is in it, 0 to 1. None: it stands. */
export type Blend = { go: number; run: number; turn: number };

/** Angles from hanging straight down: swing ahead, out to the right, the knee bent back, the foot tipped up, the toes bent up from it. */
export type LegPose = { swing: number; out: number; knee: number; foot: number; toes: number; turn: number };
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

type Foot = { fwd: number; up: number; pitch: number; toes: number };

/** Tipped by `a` (toes up) round a point of the sole that stays on the floor at `at`; the ankle ends up here, and the toes stay flat. */
const tip = (l: Legs, at: number, sole: number, a: number): Foot =>
  ({ fwd: at - sole * Math.cos(a) - l.ankle * Math.sin(a), up: -sole * Math.sin(a) + l.ankle * Math.cos(a), pitch: a, toes: Math.max(0, -a) });

/**
 * One foot in its stride, `p` 0 to 1 from its heel landing: down on the heel, flat, up on the ball, then through the
 * air to the next landing. While it is down it goes back as fast as the body goes ahead.
 */
function inStride(l: Legs, p: number, stride: number, run: number): Foot {
  const k = Math.min(1, stride / 1.35);
  const down = mix(0.62, DOWN_RUNNING, run), travel = stride * down, ahead = mix(0.4, 0.36, run);
  const land = mix(20, 6, run) * DEG * k, push = mix(52, 48, run) * DEG * k;
  const stance = (s: number): Foot => {
    const flat = travel * (ahead - s);
    if (s < 0.16) return tip(l, flat + l.heel, l.heel, land * (1 - smooth(s / 0.16)));
    const q = clamp((s - 0.55) / 0.45, 0, 1);
    return tip(l, flat + l.ball, l.ball, -push * q * q);
  };
  if (p < down) return stance(p / down);
  const a = stance(1), b = stance(0), q = (p - down) / (1 - down);
  // It leaves and lands moving back with the floor, half as fast: no jerk, and it doesn't reach too far.
  const v = -stride * (1 - down) * 0.5, q2 = q * q, q3 = q2 * q;
  const fwd = (2 * q3 - 3 * q2 + 1) * a.fwd + (q3 - 2 * q2 + q) * v + (3 * q2 - 2 * q3) * b.fwd + (q3 - q2) * v;
  const lift = mix(0.06, 0.28, run) * k * Math.sin(Math.PI * Math.pow(q, mix(0.6, 0.65, run))) ** 2;
  return { fwd, up: mix(a.up, b.up, q) + lift, pitch: mix(a.pitch, b.pitch, smooth(q / mix(0.62, 0.9, run))), toes: a.toes * (1 - smooth(q / 0.55)) };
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

/**
 * The whole body at `phase` of a stride at this speed (m/s), turning this fast (radians a second, to the left), with
 * this much of standing, walking, running and turning on the spot in it, on these legs.
 */
export function bodyPose(phase: number, speed: number, turning: number, b: Blend, l: Legs = LEG): BodyPose {
  const stride = strideLength(speed), k = Math.min(1, stride / 1.35), go = b.go, run = b.run, still = 1 - Math.max(go, b.turn);
  const wave = (n: number, at = 0) => Math.cos(2 * Math.PI * n * (phase - at));
  // The hips are lowest with both feet down walking, and on one leg running; they go with the leg in front.
  const bob = mix(-0.014 - 0.0175 * k * (1 + wave(2, 0.03)), -0.047 + 0.019 * wave(2, 0.43), run);
  const hips = {
    x: 0.008 * still - 0.014 * go * k * Math.sin(2 * Math.PI * phase) * (1 - run / 2),
    up: hipsUp(l) + bob * go - 0.016 * b.turn * (1 - go),
    yaw: -mix(6, 9, run) * DEG * k * go * wave(1),
    roll: (1.2 * still - 2.2 * go * k * Math.sin(2 * Math.PI * phase)) * DEG,
  };
  const spin = Math.sign(turning) * b.turn * (1 - go);
  const legs = ([0, 1] as const).map((i) => {
    const p = (phase + i / 2) % 1, side = i ? 1 : -1, rest = AT_EASE[i], g = inStride(l, p, stride, run);
    // On the spot: one foot carries it and turns under it, the other is lifted round.
    const q = clamp((p - 0.6) / 0.4, 0, 1), swivel = p < 0.6 ? 1 - p / 0.3 : -Math.cos(Math.PI * q);
    // From a stride to standing (and back) a foot steps over the floor, it isn't pulled along it.
    const over = 4 * go * (1 - go) * Math.min(1, Math.abs(g.fwd - rest.fwd) / 0.3) * 0.05;
    return bend(l, hipJoint(hips, i, l), {
      fwd: mix(rest.fwd * (1 - b.turn), g.fwd, go),
      up: mix(l.ankle + b.turn * 0.045 * Math.sin(Math.PI * q), g.up, go) + over,
      pitch: g.pitch * go,
      toes: g.toes * go,
      x: mix(mix(rest.x, side * 0.1, b.turn), side * mix(0.065, 0.05, run), go),
      turn: mix(rest.turn * (1 - b.turn) + spin * swivel * 0.45, -side * 0.07, go),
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
