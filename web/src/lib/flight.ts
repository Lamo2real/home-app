/**
 * The fly-in and the fly-out's path (docs/BUILDING.md "The fly-in"), as pure rules: the camera dollies from the whole
 * building to a point over the home (stage 1, high over the roof, the home kept in frame), then drops into the home's
 * own view (stage 2) once the floors above have faded. One eased clock (engine/index.ts) drives both stages; the path
 * through the three poses is a smooth curve that never overshoots (a monotone cubic per value), so there is no kink
 * and no stop at the point over the home, and the camera never dips below the line between two poses' heights.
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

/**
 * The pose at `e` (0..1, already eased) of a flight from `a` through `via` to `b`; without `via` a plain orbit from
 * `a` to `b`. The distance moves evenly in scale (log), so the view zooms at an even pace.
 */
export function flightPose(a: Pose, via: Pose | null, b: Pose, e: number): Pose {
  const m: Pose = via ?? {
    target: [0, 1, 2].map((i) => (a.target[i]! + b.target[i]!) / 2) as Pose['target'],
    radius: Math.sqrt(a.radius * b.radius), phi: (a.phi + b.phi) / 2, theta: a.theta + (near(b.theta, a.theta) - a.theta) / 2,
  };
  const mt = near(m.theta, a.theta), bt = near(b.theta, mt);
  return {
    target: [0, 1, 2].map((i) => through(a.target[i]!, m.target[i]!, b.target[i]!, e)) as Pose['target'],
    radius: Math.exp(through(Math.log(a.radius), Math.log(m.radius), Math.log(b.radius), e)),
    phi: through(a.phi, m.phi, b.phi, e),
    theta: through(a.theta, mt, bt, e),
  };
}

/**
 * How much of the building shows in a flight at `k` (0..1 of its time; the fade the engine gives BuildingView). Going
 * in, it fades a little ahead of the camera, so the floors above are gone (under 0.1) before the drop into the home
 * at VIA_AT. Coming out, it waits a little, so the floors above come back only once the camera is over the roof.
 */
export function flightFade(k: number, inward: boolean): number {
  const lead = 0.85;
  return inward ? 1 - easeInOutCubic(Math.min(1, k / lead)) : easeInOutCubic(Math.max(0, (k - (1 - lead)) / lead));
}
