/**
 * The home tour's camera shots, as time (docs/TOUR.md "Motion", "Engine API (CONTRACT v1.17)"). Pure, so vitest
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

/** Space the tour's HUD and card take on each side of the view, in CSS pixels. The home is framed inside the rest. */
export type TourInsets = { top: number; right: number; bottom: number; left: number };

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
  /** A room (or, on the whole-home shot, the rest of the home) fills in after landing. Linear. */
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

/** The strength of the blue overlay on parts filling in (1 → 0) or going back to blueprint (0 → 1). */
export const FILL_PEAK = 0.7;
export const fillGlow = (fill: number): number => FILL_PEAK * (1 - clamp01(fill));
export const unfillGlow = (unfill: number): number => FILL_PEAK * clamp01(unfill);

/**
 * The blue wash over the view during a flight (docs/TOUR.md "Motion"): rises to 0.22 in the first 35 %, gone by 85 %,
 * with an ease-out on each side. `move` is linear time 0..1. The engine does not draw it; the tour UI does, in CSS.
 */
export function washAt(move: number): number {
  const t = clamp01(move);
  const out = (k: number) => 1 - Math.pow(1 - k, 3);
  if (t <= 0.35) return 0.22 * out(t / 0.35);
  if (t >= 0.85) return 0;
  return 0.22 * (1 - out((t - 0.35) / 0.5));
}

/** Rooms take turns being seen a little from the left, a little from the right: the camera swings between them. */
export const ROOM_SWING = 0.18;
export const roomAzimuth = (base: number, index: number): number => base + (index % 2 === 0 ? -ROOM_SWING : ROOM_SWING);
