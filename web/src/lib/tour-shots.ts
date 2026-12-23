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
  | { kind: 'whole' }
  /** Home's own view (docs/BUILDING.md "Opening Home"): every room real, framed as Home frames it, no ring. */
  | { kind: 'home' };

export type TourPhase = 'moving' | 'filling' | 'still';

/** The 'tour' event: which shot, where it is, and how far (0..1) through that part. */
export type TourEvent = { shot: TourShot; phase: TourPhase; progress: number };

/**
 * Space the tour's HUD and card take on each side of the view, in CSS pixels. The home is framed inside the rest.
 * `planLeft`: where the HUD's words end on the plan step (its short words leave the HUD column's right part free), so
 * the flat plan may come that close; `left` when left out.
 */
export type TourInsets = { top: number; right: number; bottom: number; left: number; planLeft?: number };

/**
 * How the tour starts (docs/BUILDING.md "Opening Home"). `from: 'building'`: the first shot (the plan) flies in from
 * the building view, the building fading on the fly-in's own clock, so the glowing blueprint home is what is left.
 * `fill: false`: the sky's own light stays (Home's real look), no tour fill light. `endAt: 'home'`: end() lands on
 * Home's own view, not where the camera was when the tour started.
 */
export type TourStartOptions = { from?: 'building'; fill?: boolean; endAt?: 'home' };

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
  /** Back to Home's own view (the opening's last beat, and Back from a room on Home). */
  home: 1800,
  /** A room (or, on the whole-home shot, the rest of the home) fills in as the camera lands (from FILL_AT of the move). */
  fill: 800,
  /** A room that was real goes back to blueprint at the start of the next flight. */
  unfill: 500,
} as const;

/** How tall the walls are on the plan, metres (docs/TOUR.md "The walls rise"). */
export const PLAN_WALL = 0.02;

/** How long each shot moves before it may fill, ms. */
export const moveMs = (kind: TourShot['kind']): number => TOUR_MS[kind];

/** Whether a shot ends with parts filling in (a room; the rest of the home on the whole-home shot). */
export const shotFills = (kind: TourShot['kind']): boolean => kind === 'room' || kind === 'whole' || kind === 'home';

export type ShotTime = {
  phase: TourPhase;
  /** How far through the move, 0..1, linear in time. */
  move: number;
  /** How far through the fill, 0..1, linear (0 until the fill starts, at FILL_AT of the move). */
  fill: number;
  /** How far the room that was real has gone back to blueprint, 0..1 (the first `unfill` ms of the move). */
  unfill: number;
};

const clamp01 = (n: number) => (n > 0 ? (n < 1 ? n : 1) : 0);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * The part of a filling shot's move at which the fill starts (docs/TOUR.md "Motion"): the room fills in as the camera
 * arrives, not after it has stopped.
 */
export const FILL_AT = 0.85;

/** When the fill starts, ms into the shot (the end of the move for a shot that does not fill). */
export const fillStartMs = (kind: TourShot['kind']): number => (shotFills(kind) ? FILL_AT * moveMs(kind) : moveMs(kind));

/** The whole shot, ms: until the camera has landed and the fill is done. */
export const shotMs = (kind: TourShot['kind']): number =>
  shotFills(kind) ? Math.max(moveMs(kind), fillStartMs(kind) + TOUR_MS.fill) : moveMs(kind);

/**
 * Where a shot is `elapsed` ms after it was asked for. 'moving' until the fill starts (at FILL_AT of the move), then
 * 'filling' while the camera lands and the room fills in, then 'still'. Instant: already still.
 */
export function shotTime(kind: TourShot['kind'], elapsed: number, instant = false): ShotTime {
  if (instant || !Number.isFinite(elapsed)) return { phase: 'still', move: 1, fill: 1, unfill: 1 };
  const t = Math.max(0, elapsed);
  const mv = moveMs(kind);
  const move = clamp01(t / mv);
  const unfill = clamp01(t / TOUR_MS.unfill);
  const at = fillStartMs(kind);
  if (t < at) return { phase: 'moving', move, fill: 0, unfill };
  if (t >= shotMs(kind)) return { phase: 'still', move: 1, fill: 1, unfill: 1 };
  return { phase: 'filling', move, fill: clamp01((t - at) / TOUR_MS.fill), unfill };
}

/** A frame longer than this many typical frames (and 50 ms) is a stall: the move's clock skips it (stallSkip). */
export const STALL_RATIO = 3;

/**
 * How much of a frame's time the move's clock leaves out, ms: on a stall (a frame over STALL_RATIO typical ones, the
 * renderer busy with something), all but one typical frame, so the camera goes on from where it was and never jumps;
 * otherwise nothing. `typical`: the move's frame time so far (typicalFrame).
 */
export function stallSkip(dt: number, typical: number): number {
  if (!(dt > 0) || !(typical > 0)) return 0;
  return dt > Math.max(50, STALL_RATIO * typical) ? dt - typical : 0;
}

/**
 * The typical frame time after one more frame of `dt` ms: a running mean, a fifth of the new frame and half of a
 * stall, so a slow renderer's own pace (CI's software GL takes up to 3 s a frame) is its typical one from its second
 * frame on, and ordinary frames bring it back down after a stall.
 */
export function typicalFrame(typical: number, dt: number): number {
  if (!(dt > 0)) return typical;
  if (!(typical > 0)) return dt;
  return typical + (dt - typical) * (stallSkip(dt, typical) > 0 ? 0.5 : 0.2);
}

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
export const fillGlow = (fill: number): number => FILL_PEAK * (1 - easeOutCubic(clamp01(fill)));
export const unfillGlow = (unfill: number): number => FILL_PEAK * clamp01(unfill);

/**
 * The wash's strength at its peak, and the part of the flight it holds there (docs/TOUR.md "Motion"): light, only round
 * the camera's top speed (an ease-in-out move is fastest at its middle), so the move itself stays easy to follow.
 */
export const WASH_PEAK = 0.25;
export const WASH_HOLD: readonly [number, number] = [0.35, 0.55];
/** The wash is gone by this part of the flight, just before the room starts to fill (FILL_AT). */
export const WASH_END = 0.8;

/**
 * The blue wash over the view during a flight (docs/TOUR.md "Motion"): rises to WASH_PEAK by 35 %, holds it to 55 %,
 * gone by 80 %, with an ease-out on each side. `move` is linear time 0..1. The engine does not draw it; the tour UI does,
 * in CSS (the keyframes "tour-wash" in app.css follow these numbers).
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

/** The soft blur's most, px (high quality only), and where it starts, is full, and is gone, as parts of the flight. */
export const BLUR_PX = 2.5;
export const BLUR_AT: readonly [number, number, number, number] = [0.2, 0.35, 0.55, 0.7];

/**
 * The soft blur during a flight, px (the keyframes "tour-soft" in app.css follow these numbers): none for the first
 * fifth, up to BLUR_PX at 35 %, held to 55 % (round the top speed), gone by 70 %. The start and the landing are sharp.
 */
export function blurAt(move: number): number {
  const t = clamp01(move);
  const [a, b, c, d] = BLUR_AT;
  const smooth = (k: number) => k * k * (3 - 2 * k);
  if (t <= a || t >= d) return 0;
  if (t < b) return BLUR_PX * smooth((t - a) / (b - a));
  if (t <= c) return BLUR_PX;
  return BLUR_PX * (1 - smooth((t - c) / (d - c)));
}

/**
 * The wash and the blur as Web Animations keyframes (the tour UI plays them on layers that stay on screen, so a flight
 * mounts nothing): opacity of the wash layer (washAt) and of the blur layer (blurAt over BLUR_PX), every 5 %.
 */
export function flightFrames(): { wash: { offset: number; opacity: number }[]; blur: { offset: number; opacity: number }[] } {
  const wash: { offset: number; opacity: number }[] = [];
  const blur: { offset: number; opacity: number }[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    wash.push({ offset: t, opacity: Number(washAt(t).toFixed(4)) });
    blur.push({ offset: t, opacity: Number((blurAt(t) / BLUR_PX).toFixed(4)) });
  }
  return { wash, blur };
}

/**
 * How far the camera has gone in distance at `t` (0..1, linear time) of a flight in or out: a sine ease in and out,
 * gentler than the cubic the target and angles use, so the home grows (or shrinks) evenly and the arrival is not
 * crammed into the last moments. Used in log space (distance = d0 · (d1 / d0)^k), where equal steps look equal.
 */
export const radiusEase = (t: number): number => (1 - Math.cos(Math.PI * clamp01(t))) / 2;

/** The camera's distance at `t` (linear time) of a flight from `r0` to `r1`: even in log space (radiusEase). */
export function radiusAt(r0: number, r1: number, t: number): number {
  const k = radiusEase(t);
  if (!(r0 > 0) || !(r1 > 0)) return r0 + (r1 - r0) * k;
  return r0 * Math.pow(r1 / r0, k);
}

// ---------- the flight: a dolly, and the screen mask (docs/TOUR.md "Motion") ----------

/** How far a short flight pulls back at its middle: 30 % further than the straight path. */
export const DOLLY_BACK = 0.3;
/** How much higher it looks down at its middle, rad (less from straight down). */
export const DOLLY_UP = 0.12;

/**
 * How much of the dolly a flight gets, 0..1: all of it between two shots at about the same distance (room to room, a
 * short pan otherwise), none when the camera already flies a long way in or out (the risen walls to the first room).
 */
export function dollyAmount(r0: number, r1: number): number {
  if (!(r0 > 0) || !(r1 > 0)) return 0;
  return clamp01(1 - Math.abs(Math.log(r1 / r0)) / Math.log(2));
}

/**
 * The camera's distance and angle down at `e` (0..1, eased) of a flight from (r0, phi0) to (r1, phi1): a geometric path
 * in distance with a rise of DOLLY_BACK × `amount` at the middle (sin-shaped, so it starts and lands on the straight
 * path with no kink), and DOLLY_UP less from straight down: it pulls back and up, then pushes into the new room.
 */
export function dollyAt(r0: number, r1: number, phi0: number, phi1: number, e: number, amount = dollyAmount(r0, r1)): { radius: number; phi: number } {
  const k = clamp01(e);
  const hump = Math.sin(Math.PI * k) * clamp01(amount);
  const base = r0 > 0 && r1 > 0 ? r0 * Math.pow(r1 / r0, k) : r0 + (r1 - r0) * k;
  const phi = phi0 + (phi1 - phi0) * k - DOLLY_UP * hump;
  return { radius: base * (1 + DOLLY_BACK * hump), phi: Math.max(0.002, phi) };
}

/** The screen mask fades out over this long at the start of a move, and in over this long once the words come in, ms. */
export const MASK_OUT_MS = 240;
export const MASK_IN_MS = 300;
/** The words come in this long after the fill starts (Tour.tsx IN_DELAY_MS). */
export const WORDS_IN_MS = 120;

/**
 * How strong the screen mask is `elapsed` ms into a shot (0 none, 1 full): it follows the words. From `from`, it fades
 * out at the start of the move (the words have left), stays out while the camera flies, and comes up to `to` over
 * MASK_IN_MS as the words come back in, WORDS_IN_MS after the fill starts. So no cut edge shows while the home moves.
 */
export function maskStrength(kind: TourShot['kind'], elapsed: number, from: number, to: number, instant = false): number {
  if (instant || !Number.isFinite(elapsed)) return to;
  const t = Math.max(0, elapsed);
  const back = fillStartMs(kind) + (shotFills(kind) ? WORDS_IN_MS : 0);
  if (t < back) return from * (1 - easeOutCubic(clamp01(t / MASK_OUT_MS)));
  return to * easeOutCubic(clamp01((t - back) / MASK_IN_MS));
}

/**
 * A rounded rectangle's signed distance (negative inside): the mask's shape, so its corners are round, not cut. `x`, `y`
 * from the rectangle's middle; `hw`, `hh` its half sizes; `r` the corner radius.
 */
export function roundedRectSdf(x: number, y: number, hw: number, hh: number, r: number): number {
  const rr = Math.max(0, Math.min(r, hw, hh));
  const qx = Math.abs(x) - hw + rr, qy = Math.abs(y) - hh + rr;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
}

/** A box on screen the blueprint fades away from (the HUD, the card, the controls), CSS px from the top left. */
export type MaskRect = { x: number; y: number; w: number; h: number };
/** At most this many boxes in the mask (the shader's array). */
export const MAX_MASK_RECTS = 6;
/** Each box's corner radius in the mask, px: the fade round it is round, never a straight cut at a corner. */
export const MASK_CORNER = 24;

/** The mask's feather, px: how far past a box the blueprint takes to come back (a quarter of the free space's short side, 96 to 160). */
export const maskFeather = (freeShort: number): number => Math.max(96, Math.min(160, (Number.isFinite(freeShort) ? freeShort : 0) / 4));

/**
 * The boxes to fade from when the UI has sent none: the insets as strips along the edges of a `w` × `h` view (only the
 * sides that have one).
 */
export function insetRects(w: number, h: number, i: { top: number; right: number; bottom: number; left: number }): MaskRect[] {
  const n = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0);
  const out: MaskRect[] = [];
  if (n(i.left)) out.push({ x: -MASK_CORNER, y: -MASK_CORNER, w: n(i.left) + MASK_CORNER, h: h + 2 * MASK_CORNER });
  if (n(i.right)) out.push({ x: w - n(i.right), y: -MASK_CORNER, w: n(i.right) + MASK_CORNER, h: h + 2 * MASK_CORNER });
  if (n(i.top)) out.push({ x: -MASK_CORNER, y: -MASK_CORNER, w: w + 2 * MASK_CORNER, h: n(i.top) + MASK_CORNER });
  if (n(i.bottom)) out.push({ x: -MASK_CORNER, y: h - n(i.bottom), w: w + 2 * MASK_CORNER, h: n(i.bottom) + MASK_CORNER });
  return out;
}

/** Distance from a point to a box (rounded by MASK_CORNER), px: negative inside, 0 on its edge. */
export const rectSdf = (x: number, y: number, r: MaskRect, corner = MASK_CORNER): number =>
  roundedRectSdf(x - (r.x + r.w / 2), y - (r.y + r.h / 2), Math.max(0, r.w / 2), Math.max(0, r.h / 2), corner);

/**
 * The mask for a distance `d` from the nearest box, 0 (blueprint gone) to 1 (full): 0 on and inside the box,
 * smoothstep back to full over the feather. `k` how much of it shows (0: none).
 */
export function maskFade(d: number, feather: number, k = 1): number {
  const t = clamp01(d / Math.max(1, feather));
  return 1 - clamp01(k) * (1 - t * t * (3 - 2 * t));
}

/**
 * The mask at a point (CSS px from the top left): a union of the boxes, each grown by the feather, so the blueprint
 * fades only round the HUD, the card and the controls, and runs to the screen's edges everywhere else (no blob round
 * the room). No boxes: 1.
 */
export function maskAtPoint(x: number, y: number, rects: readonly MaskRect[], feather: number, k = 1): number {
  if (!rects.length) return 1;
  let d = Infinity;
  for (const r of rects) d = Math.min(d, rectSdf(x, y, r));
  return maskFade(d, feather, k);
}

// ---------- framing a room (docs/TOUR.md "Framing") ----------

/** Room shot: a thin ring of the home round the room on a computer, metres; none on a phone, where the room alone fills the space. */
export const ROOM_CONTEXT = { wide: 0.5, docked: 0 } as const;
/** A room under this many m² is framed with a thinner ring of the home on a computer, so it fills more of the space. */
export const SNUG_ROOM_M2 = 12;
/** The ring of the home round a room on a computer for a room under SNUG_ROOM_M2, metres. */
export const SNUG_CONTEXT = 0.15;
/** The ring of the home kept round a room on its shot, metres: none on a phone; on a computer a thinner one for a
 *  small room (a dining nook, a bathroom), so it is not left a third of the free space. Pure. */
export function roomContext(area: number, docked: boolean): number {
  if (docked) return ROOM_CONTEXT.docked;
  return area < SNUG_ROOM_M2 ? SNUG_CONTEXT : ROOM_CONTEXT.wide;
}
/** Room shot: px of air round the room beyond the tour's margin; on a phone a little less than none (the cut walls' tops may touch the margin). */
export const ROOM_PAD = { wide: 32, docked: -12 } as const;
/** A wall cut by the dollhouse stands at this part of its height. */
export const CUT = 0.4;

/**
 * The points a room shot (or the whole home, with `context` 0) is framed on, metres (x, y, z): the outline on the floor
 * and the wall tops over it, a corner only CUT high where both walls meeting there face the camera (the dollhouse cuts
 * them), and on a computer the corners of a ring of the home `context` round its box, clamped to `home` (min x, min z,
 * max x, max z). `azimuth`: where the camera is.
 */
export function roomFramePoints(
  poly: readonly (readonly [number, number])[], top: number, azimuth: number, context: number,
  home?: readonly [number, number, number, number],
): [number, number, number][] {
  const n = poly.length;
  if (!n) return [];
  const [dx, dz] = azimuthDir(azimuth);
  let area2 = 0;
  for (let i = 0; i < n; i++) { const [x0, z0] = poly[i]!, [x1, z1] = poly[(i + 1) % n]!; area2 += x0 * z1 - x1 * z0; }
  const sgn = area2 >= 0 ? 1 : -1;
  // Whether edge i (from point i to i + 1) faces the camera.
  const faces = poly.map((p, i) => {
    const q = poly[(i + 1) % n]!;
    const ex = q[0] - p[0], ez = q[1] - p[1];
    const len = Math.hypot(ex, ez) || 1;
    return (sgn * (ez * dx - ex * dz)) / len > OWN_CUT_DOT;
  });
  const out: [number, number, number][] = [];
  poly.forEach(([x, z], i) => {
    const low = faces[i]! && faces[(i - 1 + n) % n]!;
    out.push([x, 0, z], [x, (low ? CUT : 1) * top, z]);
  });
  if (context > 0) {
    const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
    const lo = (v: number, m: number | undefined) => (m === undefined ? v : Math.max(m, v));
    const hi = (v: number, m: number | undefined) => (m === undefined ? v : Math.min(m, v));
    const x0 = lo(Math.min(...xs) - context, home?.[0]), x1 = hi(Math.max(...xs) + context, home?.[2]);
    const z0 = lo(Math.min(...zs) - context, home?.[1]), z1 = hi(Math.max(...zs) + context, home?.[3]);
    out.push([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], [x0, 0, z1]);
  }
  return out;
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

/** A room seen low (nearer the 3/4 view) must still show at least this share of the floor it shows from higher up. */
export const LOW_KEEP = 0.85;

/**
 * How steeply a room is seen (rad from straight down): the first of `polars` (lowest first) that sees at least LOW_KEEP
 * of the floor the last (the steepest) sees, by `share` (visibleShare at the shot's angle); else the last. So a room is
 * seen low and close, as a presentation pushes in, unless its walls or furniture would hide its floor. Pure.
 */
export function pickPolar(polars: readonly number[], share: (polar: number) => number): number {
  if (!polars.length) return 0.76;
  const steep = polars[polars.length - 1]!;
  const best = share(steep);
  for (const p of polars.slice(0, -1)) if (share(p) >= best * LOW_KEEP - 1e-9) return p;
  return steep;
}

/** A little preference for the tour's own angle, so a room that is seen just as well either way keeps it. */
export const KEEP_ANGLE = 0.06;

/** A move to the next room turns the camera round the home by at most this much, radians (60°). */
export const MAX_SWING = Math.PI / 3;
/** Another angle is taken over the nearest one only when it sees at least this much more of the floor (15 %). */
export const SWING_GAIN = 0.15;
/** In a small room (under SMALL_ROOM_M2) less is enough (5 %): its walls and furniture hide more of the floor. */
export const SWING_GAIN_SMALL = 0.05;
export const SMALL_ROOM_M2 = 8;
export const swingGain = (area: number): number => (area < SMALL_ROOM_M2 ? SWING_GAIN_SMALL : SWING_GAIN);

/** A piece of furniture on the plan: its middle, its size along its own axes, how tall, its turn (degrees, as the layout). */
export interface Block { x: number; z: number; w: number; d: number; h: number; rotation?: number }

/**
 * Furniture as walls in the way (visibleShare): the four sides of each piece's footprint, at its height. Low pieces (a
 * rug, under 0.3 m) hide nothing worth counting and are left out.
 */
export function blockOccluders(blocks: readonly Block[]): Occluder[] {
  const out: Occluder[] = [];
  for (const b of blocks) {
    if (!(b.h >= 0.3) || !(b.w > 0) || !(b.d > 0)) continue;
    const a = ((b.rotation ?? 0) * Math.PI) / 180;
    const c = Math.cos(a), s = Math.sin(a);
    // three.js turns about +y: x' = x cos + z sin, z' = -x sin + z cos.
    const at = (u: number, v: number): [number, number] => [b.x + u * c + v * s, b.z - u * s + v * c];
    const p = [at(-b.w / 2, -b.d / 2), at(b.w / 2, -b.d / 2), at(b.w / 2, b.d / 2), at(-b.w / 2, b.d / 2)];
    for (let i = 0; i < 4; i++) out.push({ a: p[i]!, b: p[(i + 1) % 4]!, height: b.h });
  }
  return out;
}

/**
 * Whether a room's own wall is cut on a room shot seen from `dir` (the way to the camera on the plan): when its outside
 * turns at all toward the camera, or when it stands between the camera and the room's middle (the inner leg of an
 * L-shaped room, whose outside faces away). `mid`: the middle of its stretch along the room; `centre`: the room's.
 */
export function ownWallCut(outward: readonly [number, number], mid: readonly [number, number], centre: readonly [number, number], dir: readonly [number, number]): boolean {
  if (outward[0] * dir[0] + outward[1] * dir[1] > OWN_CUT_DOT) return true;
  return (mid[0] - centre[0]) * dir[0] + (mid[1] - centre[1]) * dir[1] > OWN_CUT_BETWEEN;
}
/** A wall of the room is on the camera's side when its outward side turns at all toward it. */
export const OWN_CUT_DOT = 0.05;
/** Or when its middle lies this far (m) past the room's middle toward the camera. */
export const OWN_CUT_BETWEEN = 0.3;

/** How far (m) from the room a wall of another room may stand and still be cut on its shot, when it is on the
 *  camera's side: a 2.5 m wall seen about 0.9 rad from straight down hides about this much ground behind it. */
export const FRONT_CUT_REACH = 3;

/** Distance on the plan from a point to a polygon: 0 inside it. */
function distToPolygon(p: readonly [number, number], poly: readonly (readonly [number, number])[]): number {
  let inside = false, best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!, [xj, zj] = poly[j]!;
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi || 1e-12) + xi) inside = !inside;
    const ex = xj - xi, ez = zj - zi;
    const t = Math.max(0, Math.min(1, ((p[0] - xi) * ex + (p[1] - zi) * ez) / (ex * ex + ez * ez || 1)));
    best = Math.min(best, Math.hypot(p[0] - (xi + ex * t), p[1] - (zi + ez * t)));
  }
  return inside ? 0 : best;
}

/**
 * Whether a wall that is not the room's own is cut on a room shot seen from `dir` (the way to the camera on the plan):
 * when some of it stands within FRONT_CUT_REACH of the room on the camera's side of the room's middle. So the next
 * room's walls that butt onto the room's cut front wall, or the blueprint rest of a split wall past the room's corner,
 * never stand full height in front of the real room (docs/TOUR.md "01 … R, one room"). Pure.
 */
export function frontWallCut(
  a: readonly [number, number], b: readonly [number, number], poly: readonly (readonly [number, number])[],
  centre: readonly [number, number], dir: readonly [number, number],
): boolean {
  if (poly.length < 3) return false;
  const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if ((p[0] - centre[0]) * dir[0] + (p[1] - centre[1]) * dir[1] <= OWN_CUT_BETWEEN) continue;
    if (distToPolygon(p, poly) <= FRONT_CUT_REACH) return true;
  }
  return false;
}

/** A polygon's centre of area on the plan (the mean of its points when it has none). */
export function polygonCentre(poly: readonly (readonly [number, number])[]): [number, number] {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i]!, [x1, z1] = poly[(i + 1) % poly.length]!;
    const k = x0 * z1 - x1 * z0;
    a += k; cx += (x0 + x1) * k; cz += (z0 + z1) * k;
  }
  if (Math.abs(a) < 1e-9) {
    const n = Math.max(1, poly.length);
    return [poly.reduce((s, p) => s + p[0], 0) / n, poly.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The best of `candidates` by `score` (visible floor share), less KEEP_ANGLE for each turn of π away from the first.
 * `current`: where the camera is now. Then the current angle (or the candidate nearest it) is kept unless another one
 * no more than MAX_SWING away sees `gain` (SWING_GAIN, or SWING_GAIN_SMALL in a small room) more of the floor, and the turn is never more than MAX_SWING, so the
 * flight to a neighbouring room is a short push, not a swing round the home.
 */
export function bestAzimuth(candidates: readonly number[], score: (azimuth: number) => number, current?: number, gain = SWING_GAIN): number {
  if (current !== undefined && Number.isFinite(current) && candidates.length) {
    const turn = (a: number) => Math.abs(wrapAngle(a - current));
    const near = [current, ...candidates].filter((a) => turn(a) <= MAX_SWING + 1e-9).sort((p, q) => turn(p) - turn(q));
    const scored = new Map(near.map((a) => [a, score(a)] as const));
    let best = near[0]!, bestScore = scored.get(best)!;
    const keep = bestScore;
    for (const a of near) {
      const v = scored.get(a)!;
      if (v >= keep * (1 + gain) + 1e-9 && v > bestScore + 1e-9) { best = a; bestScore = v; }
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
