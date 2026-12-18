/**
 * The home tour's camera shots, as time (docs/TOUR.md "Motion", "Engine API (CONTRACT v1.18)"). Pure, so vitest
 * covers it: the engine (engine/index.ts) asks where a shot is at a moment, the tour UI uses the same times for
 * autoplay and the blue wash. No three.js, no clock of its own: the caller passes the time.
 */

/** What the engine is asked to show. The engine knows nothing about steps or cards. */
export type TourShot =
  | { kind: 'plan' }
  | { kind: 'rise' }
  | { kind: 'room'; roomId: string }
  | { kind: 'whole' };

export type TourPhase = 'moving' | 'filling' | 'still';

/** The 'tour' event: which shot, where it is, and how far (0..1) through that part. */
export type TourEvent = { shot: TourShot; phase: TourPhase; progress: number };

/**
 * Space the tour's HUD and card take on each side of the view, in CSS pixels. The home is framed inside the rest.
 * `planLeft`: where the HUD's words end on the plan step (its short words leave the HUD column's right part free), so
 * the flat plan may come that close; `left` when left out.
 */
export type TourInsets = { top: number; right: number; bottom: number; left: number; planLeft?: number };

/** Times, ms (docs/TOUR.md "Motion" and "Controls"). */
export const TOUR_MS = {
  /** Into the plan: walls lower and the camera turns to straight above. */
  plan: 1400,
  /** The walls rise while the camera tilts into the 3/4 view. */
  rise: 2400,
  /** Fly to a room. */
  room: 2000,
  /** Fly out to the whole home. */
  whole: 2400,
  /** A room (or, on the whole-home shot, the rest of the home) fills in after landing (the wash eases out). */
  fill: 800,
  /** A room that was real goes back to blueprint at the start of the next flight. */
  unfill: 500,
} as const;

/** How tall the walls are on the plan, metres (docs/TOUR.md "The walls rise"). */
export const PLAN_WALL = 0.02;

/** How long each shot moves before it may fill, ms. */
export const moveMs = (kind: TourShot['kind']): number => TOUR_MS[kind];

/** Whether a shot ends with parts filling in (a room; the rest of the home on the whole-home shot). */
export const shotFills = (kind: TourShot['kind']): boolean => kind === 'room' || kind === 'whole';

export type ShotTime = {
  phase: TourPhase;
  /** How far through the move, 0..1, linear in time. */
  move: number;
  /** How far through the fill, 0..1, linear (0 until the move ends). */
  fill: number;
  /** How far the room that was real has gone back to blueprint, 0..1 (the first `unfill` ms of the move). */
  unfill: number;
};

const clamp01 = (n: number) => (n > 0 ? (n < 1 ? n : 1) : 0);

/** Where a shot is `elapsed` ms after it was asked for. Instant: already still. */
export function shotTime(kind: TourShot['kind'], elapsed: number, instant = false): ShotTime {
  if (instant || !Number.isFinite(elapsed)) return { phase: 'still', move: 1, fill: 1, unfill: 1 };
  const t = Math.max(0, elapsed);
  const mv = moveMs(kind);
  const move = clamp01(t / mv);
  const unfill = clamp01(t / TOUR_MS.unfill);
  if (t < mv) return { phase: 'moving', move, fill: 0, unfill };
  if (!shotFills(kind)) return { phase: 'still', move: 1, fill: 1, unfill: 1 };
  const fill = clamp01((t - mv) / TOUR_MS.fill);
  return { phase: fill < 1 ? 'filling' : 'still', move: 1, fill, unfill: 1 };
}

/** The whole shot, ms: move plus fill. */
export const shotMs = (kind: TourShot['kind']): number => moveMs(kind) + (shotFills(kind) ? TOUR_MS.fill : 0);

/** Cubic ease in and out: camera moves and the wall rise. */
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** The progress the 'tour' event carries: eased while moving (the walls and camera move eased), linear while filling. */
export function eventProgress(s: ShotTime): number {
  if (s.phase === 'moving') return easeInOut(s.move);
  if (s.phase === 'filling') return s.fill;
  return 1;
}

/** How tall the walls stand on a shot, 0 (the plan's 2 cm) .. 1 (full height, before the dollhouse cut). */
export const shotLevel = (kind: TourShot['kind']): number => (kind === 'plan' ? 0 : 1);

/**
 * A wall's vertical scale for a wall level (0..1) and its dollhouse cut (1 whole, 0.4 cut): from 2 cm at level 0 to the
 * cut height at level 1. Never below 2 cm, so the plan always has its outlines.
 */
export function wallScale(level: number, cut: number, height: number): number {
  const lo = height > 0 ? Math.min(1, PLAN_WALL / height) : 1;
  const hi = Math.max(lo, cut);
  return lo + (hi - lo) * clamp01(level);
}

/** Time constant of the tour's dollhouse cut, ms: a wall that faces the camera lowers smoothly, not in one frame. */
export const CUT_MS = 180;

/** One frame of the cut easing toward its target; snaps when it is within 0.001. */
export function approach(current: number, target: number, dtMs: number, tau = CUT_MS): number {
  if (!(dtMs > 0) || !(tau > 0)) return target;
  const next = target + (current - target) * Math.exp(-dtMs / tau);
  return Math.abs(next - target) < 1e-3 ? target : next;
}

/**
 * The strength of the blue wash on parts filling in (peak → 0, eased out) or going back to blueprint (0 → peak). Soft:
 * a tint toward blueprint blue, never a flash (docs/TOUR.md "Motion").
 */
export const FILL_PEAK = 0.35;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
export const fillGlow = (fill: number): number => FILL_PEAK * (1 - easeOutCubic(clamp01(fill)));
export const unfillGlow = (unfill: number): number => FILL_PEAK * clamp01(unfill);

/** The wash's strength at its peak, and the part of the flight it holds there (docs/TOUR.md "Motion"). */
export const WASH_PEAK = 0.42;
export const WASH_HOLD: readonly [number, number] = [0.3, 0.7];
/** The wash is gone by this part of the flight. */
export const WASH_END = 0.9;

/**
 * The blue wash over the view during a flight (docs/TOUR.md "Motion"): rises to WASH_PEAK by 30 %, holds it over the
 * middle 40 % of the move, gone by 90 %, with an ease-out on each side. `move` is linear time 0..1. The engine does not
 * draw it; the tour UI does, in CSS (the keyframes "tour-wash" in app.css follow these numbers).
 */
export function washAt(move: number): number {
  const t = clamp01(move);
  const out = (k: number) => 1 - Math.pow(1 - k, 3);
  const [a, b] = WASH_HOLD;
  if (t <= a) return WASH_PEAK * out(t / a);
  if (t <= b) return WASH_PEAK;
  if (t >= WASH_END) return 0;
  return WASH_PEAK * (1 - out((t - b) / (WASH_END - b)));
}

/** Rooms take turns being seen a little from the left, a little from the right: the camera swings between them. */
export const ROOM_SWING = 0.18;
export const roomAzimuth = (base: number, index: number): number => base + (index % 2 === 0 ? -ROOM_SWING : ROOM_SWING);

// ---------- which way to look into a room (docs/TOUR.md "01 … R, one room") ----------

/** A wall as the camera sees it on a room shot: its centre line on the plan and how tall it stands (cut or not). */
export interface Occluder { a: readonly [number, number]; b: readonly [number, number]; height: number }

/** The camera's way out from the room on the plan for an azimuth (three.js spherical: x = sin, z = cos). */
export const azimuthDir = (azimuth: number): [number, number] => [Math.sin(azimuth), Math.cos(azimuth)];

function inside(x: number, z: number, poly: readonly (readonly [number, number])[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!, [xj, zj] = poly[j]!;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/** How far along the ray `p + s·u` (s > 0) it meets the segment `a`–`b`, or null. */
function rayHit(p: readonly [number, number], u: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number | null {
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const den = u[0] * ez - u[1] * ex;
  if (Math.abs(den) < 1e-9) return null;
  const wx = a[0] - p[0], wz = a[1] - p[1];
  const s = (wx * ez - wz * ex) / den;
  const t = (wx * u[1] - wz * u[0]) / den;
  return s > 0.05 && t >= 0 && t <= 1 ? s : null;
}

/**
 * How much of a room's floor the camera sees from `polar` and `azimuth`, 0..1: points on a grid over the floor, each
 * seen unless a wall between it and the camera stands taller than the line of sight where they cross. The camera is
 * taken as far away (parallel lines of sight), which is close enough to compare angles.
 */
export function visibleShare(poly: readonly (readonly [number, number])[], walls: readonly Occluder[], polar: number, azimuth: number, n = 10): number {
  if (poly.length < 3) return 0;
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const u = azimuthDir(azimuth);
  const rise = 1 / Math.tan(Math.max(0.05, polar));
  let seen = 0, all = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const p: [number, number] = [x0 + ((i + 0.5) / n) * (x1 - x0), z0 + ((j + 0.5) / n) * (z1 - z0)];
      if (!inside(p[0], p[1], poly)) continue;
      all++;
      const blocked = walls.some((w) => {
        const s = rayHit(p, u, w.a, w.b);
        return s !== null && s * rise < w.height;
      });
      if (!blocked) seen++;
    }
  }
  return all ? seen / all : 0;
}

/** The angles tried for a room shot: the tour's own swing for that room, then the four diagonals. */
export function roomAzimuths(base: number, index: number): number[] {
  const q = Math.PI / 4;
  return [roomAzimuth(base, index), q, 3 * q, -q, -3 * q];
}

/** A little preference for the tour's own angle, so a room that is seen just as well either way keeps it. */
export const KEEP_ANGLE = 0.06;

/** A move to the next room turns the camera round the home by at most this much, radians (60°). */
export const MAX_SWING = Math.PI / 3;
/** Another angle is taken over the nearest one only when it sees at least this much more of the floor (15 %). */
export const SWING_GAIN = 0.15;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The best of `candidates` by `score` (visible floor share), less KEEP_ANGLE for each turn of π away from the first.
 * `current`: where the camera is now. Then the current angle (or the candidate nearest it) is kept unless another one
 * no more than MAX_SWING away sees SWING_GAIN more of the floor, and the turn is never more than MAX_SWING, so the
 * flight to a neighbouring room is a short push, not a swing round the home.
 */
export function bestAzimuth(candidates: readonly number[], score: (azimuth: number) => number, current?: number): number {
  if (current !== undefined && Number.isFinite(current) && candidates.length) {
    const turn = (a: number) => Math.abs(wrapAngle(a - current));
    const near = [current, ...candidates].filter((a) => turn(a) <= MAX_SWING + 1e-9).sort((p, q) => turn(p) - turn(q));
    const scored = new Map(near.map((a) => [a, score(a)] as const));
    let best = near[0]!, bestScore = scored.get(best)!;
    const keep = bestScore;
    for (const a of near) {
      const v = scored.get(a)!;
      if (v >= keep * (1 + SWING_GAIN) + 1e-9 && v > bestScore + 1e-9) { best = a; bestScore = v; }
    }
    return current + Math.max(-MAX_SWING, Math.min(MAX_SWING, wrapAngle(best - current)));
  }
  const first = candidates[0]!;
  let best = first, bestScore = -Infinity;
  for (const a of candidates) {
    const turn = Math.abs(Math.atan2(Math.sin(a - first), Math.cos(a - first))) / Math.PI;
    const v = score(a) - KEEP_ANGLE * turn;
    if (v > bestScore + 1e-9) { best = a; bestScore = v; }
  }
  return best;
}
