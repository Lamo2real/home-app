/**
 * The fly-in and the fly-out's path (docs/BUILDING.md "The fly-in"), as pure rules: one eased move from the whole
 * building to the home's own view. The camera starts moving at once and slows into the end (flightEase), turns and
 * tilts evenly over the whole flight (never top-down on the way, never a late turn), and zooms in at an even pace in
 * scale, keeping high over the roof until halfway (the point over the home, `via`) while the floors above fade first.
 * The distance and the target run through the point over the home on a monotone cubic, so nothing overshoots.
 */

/** A camera pose round its target: distance, angle from straight up (phi) and round the up axis (theta), radians. */
export type Pose = { target: [number, number, number]; radius: number; phi: number; theta: number };

/** How long a fly-in or fly-out takes, ms: an eased move like the recording's 1.5 to 2.5 s ones. */
export const FLIGHT_MS = 2000;
/** The point over the home is this far along the eased clock. */
export const VIA_AT = 0.5;
/** Over the home the camera looks down this steeply (rad from straight down) and stands this high, as a share of the
 *  building's height over the ground, and at least this many metres over its top. */
export const HOVER = { phi: 0.62, height: 1.3, clear: 6 } as const;

/** Cubic ease in and out, 0..1. */
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** The flight's ease: CSS's cubic-bezier(0.25, 0.1, 0.25, 1). It moves from the first frame and slows gently into the end. */
const EASE = [0.25, 0.1, 0.25, 1] as const;
export function flightEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const [x1, y1, x2, y2] = EASE;
  const bez = (u: number, p1: number, p2: number) => 3 * (1 - u) * (1 - u) * u * p1 + 3 * (1 - u) * u * u * p2 + u * u * u;
  // Solve x(u) = t by bisection (x is monotone on 0..1), then y(u).
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 30; i++) {
    u = (lo + hi) / 2;
    if (bez(u, x1, x2) < t) lo = u; else hi = u;
  }
  return bez(u, y1, y2);
}

/**
 * The pose over the home that both flights pass through: the camera at about 1.3 times the building's height (never
 * less than `HOVER.clear` over its top), looking down at the middle of the home at `HOVER.phi`, from the side the
 * flight comes from (`theta`), far enough that the whole home (`homeSpan` metres across) is in the picture.
 */
export function hoverPose(home: [number, number], homeY: number, ground: number, top: number, homeSpan: number, theta: number): Pose {
  const height = Math.max(ground + HOVER.height * (top - ground), top + HOVER.clear);
  let radius = (height - homeY) / Math.cos(HOVER.phi);
  radius = Math.max(radius, homeSpan * 1.2);
  return { target: [home[0], homeY, home[1]], radius, phi: HOVER.phi, theta };
}

/** The camera's height over its target's height in a pose. */
export const poseHeight = (p: Pose) => p.target[1] + p.radius * Math.cos(p.phi);

/** theta moved by whole turns so it is within half a turn of `ref`: the flight turns the short way. */
const near = (theta: number, ref: number) => ref + Math.atan2(Math.sin(theta - ref), Math.cos(theta - ref));

/**
 * One value along three knots at 0, VIA_AT and 1 (`a`, `m`, `b`), at `e`: a cubic Hermite curve. The ends take their
 * segment's own slope and the middle slope is the two segments' blend, held to at most twice the smaller one and flat
 * at a turning point (Fritsch-Carlson: alpha + beta <= 3), so the curve never overshoots its knots.
 */
export function through(a: number, m: number, b: number, e: number): number {
  const h0 = VIA_AT, h1 = 1 - VIA_AT;
  const s0 = (m - a) / h0, s1 = (b - m) / h1;
  let dm = 0;
  if (s0 * s1 > 0) dm = Math.sign(s0) * Math.min((h1 * Math.abs(s0) + h0 * Math.abs(s1)), 2 * Math.abs(s0), 2 * Math.abs(s1));
  const hermite = (p0: number, p1: number, t0: number, t1: number, h: number, t: number) => {
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * h * t0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * h * t1;
  };
  if (e <= VIA_AT) return hermite(a, m, s0, dm, h0, Math.max(0, e) / h0);
  return hermite(m, b, dm, s1, h1, (Math.min(1, e) - VIA_AT) / h1);
}

/** How far to the side an upright screen looks in the middle of a flight, as a share of the distance. */
const ASIDE = 0.028;
/**
 * The pose at `e` (0..1, already eased) of a flight from `a` to `b`, high over the home at halfway (`via`, only its
 * target and its height count). The angles move evenly from `a`'s to `b`'s, the short way round, so the turn is spread
 * over the whole flight and the camera never dips to straight down. The distance moves evenly in scale (log), so the
 * view zooms at an even pace, through the distance that keeps the camera at `via`'s height at halfway. `tall`: on an upright
 * screen, where a slanting home is a third of the picture between roofs and road, it turns and looks down sooner.
 */
export function flightPose(a: Pose, via: Pose | null, b: Pose, e: number, tall = false): Pose {
  const bt = near(b.theta, a.theta);
  const phi = a.phi + (b.phi - a.phi) * e;
  const phiM = a.phi + (b.phi - a.phi) * VIA_AT;
  const lo = Math.min(a.radius, b.radius), hi = Math.max(a.radius, b.radius);
  if (!via) {
    e = Math.min(1, Math.max(0, e));
    // Straight for the home (or away from it): it is what you look at all the way. The look is on it well before halfway and the
    // zoom runs a little ahead, while the camera stays at the building view's slant for longer, so walls stand upright.
    const inward = a.radius >= b.radius, k = inward ? e : 1 - e, lead = (v: number) => (inward ? v : 1 - v);
    // (On an upright screen it turns and looks down a little sooner: enough for the home to fill the width, not so far that the fronts look skewed.)
    const look = lead(1 - (1 - k) ** 7), near_ = lead(1 - (1 - k) ** (tall ? 3.9 : 3.7)), tilt = lead(k ** (tall ? 1.08 : 1.58));
    const theta = a.theta + (bt - a.theta) * lead(tall ? 1 - (1 - k) ** 1.2 : k ** 1.27);
    const radius = Math.exp(Math.log(a.radius) + (Math.log(b.radius) - Math.log(a.radius)) * near_);
    // Seen cornerwise the home reaches further to the left than to the right of what you look at: on a narrow screen half a room to the side, on the way only.
    const aside = tall ? 4 * k * (1 - k) * ASIDE * radius : 0;
    return {
      target: [0, 1, 2].map((i) => a.target[i]! + (b.target[i]! - a.target[i]!) * look - aside * (i === 0 ? Math.cos(theta) : i === 2 ? -Math.sin(theta) : 0)) as Pose['target'],
      radius,
      phi: a.phi + (b.phi - a.phi) * tilt,
      theta,
    };
  }
  const mid: { target: Pose['target']; radius: number } = { target: via.target, radius: Math.min(hi, Math.max(lo, (poseHeight(via) - via.target[1]) / Math.max(0.05, Math.cos(phiM)))) };
  return {
    target: [0, 1, 2].map((i) => through(a.target[i]!, mid.target[i]!, b.target[i]!, e)) as Pose['target'],
    radius: Math.exp(through(Math.log(a.radius), Math.log(mid.radius), Math.log(b.radius), e)),
    phi,
    theta: a.theta + (bt - a.theta) * e,
  };
}

/** How many times as far off the camera is in the middle of a flight, its lens as much longer. */
export const LENS = 1.7;
/**
 * How many times as far off the camera stands at `e` (0..1, eased) of a flight, 1 at both ends: looking down from near by,
 * the open home's walls lean outward; from further off, seen as large, they stand. `inward`: from the building to the home.
 */
export function flightLens(e: number, inward: boolean): number {
  const x = Math.min(1, Math.max(0, inward ? e : 1 - e)), s = (a: number, b: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  return LENS ** (s(0, 0.4) * (1 - s(0.72, 1)));
}

/**
 * How much of the building shows in a flight at `e` (0..1, the same eased clock as the camera; the fade the engine
 * gives BuildingView). Going in it falls from the first frame, fastest at the start, so the floors above and the roof
 * (gone below FADE_PARTS.above[0]) have gone well before the camera drops in at VIA_AT. Coming out it is the same
 * curve backwards: the floors above come back only once the camera is over the roof.
 */
export function flightFade(e: number, inward: boolean): number {
  const x = Math.min(1, Math.max(0, inward ? e : 1 - e));
  return 1 - x ** 0.8;
}

/**
 * What still stands of the building at fade `s` (1: the whole building, 0: none), each part from 0 at its first number
 * to 1 at its second. The house is cut from the top down: `above` is how much of what is over the home still stands,
 * `home` how much of the home's own floor. Once the home stands open the rest fades out under it: first the photo from
 * above, into the plain ground, then the floors below and the ground together.
 */
export const FADE_PARTS = {
  above: [0.45, 1],
  home: [0.2, 0.6],
  photo: [0.16, 0.24],
  rest: [0, 0.16],
  plate: [0, 0.16],
} as const;

const smoothstep = (a: number, b: number, s: number) => {
  const t = Math.min(1, Math.max(0, (s - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** The parts at fade `s` (FADE_PARTS). */
export function fadeParts(s: number): { above: number; home: number; photo: number; rest: number; plate: number } {
  const p = FADE_PARTS;
  return { above: smoothstep(p.above[0], p.above[1], s), home: smoothstep(p.home[0], p.home[1], s), photo: smoothstep(p.photo[0], p.photo[1], s), rest: smoothstep(p.rest[0], p.rest[1], s), plate: smoothstep(p.plate[0], p.plate[1], s) };
}
