import type { ReactNode } from 'react';
import type { Fixture, FixtureKind, HomeLayout } from '../../../../shared/contract';
import { chandelierRadius, resolveFixture } from '../../lib/catalog';
import { distance, pointOnWall, projectOnWall, r6, wallLength, WALL_DEFAULTS, type Point } from '../../lib/layout-edit';

/*
 * Plan geometry of the light types (docs/LIGHT-TYPES.md). `rotation` turns a lamp about the
 * vertical axis the way the engine turns furniture (three.js `rotation.y`): the model's local +x
 * runs along a strip or track rail, and its local +z is the way a wall light faces or a spot and
 * a track's heads aim (the engine's `directionOf` and `facingOf` in engine/build.ts give the same
 * two directions). On the plan (x right, layout z down) that is:
 *   along(θ)  = ( cos θ, −sin θ)   rotation 0 runs to the right
 *   facing(θ) = ( sin θ,  cos θ)   rotation 0 faces down the plan
 */

const DEG = Math.PI / 180;

export const along = (deg: number): Point => [Math.cos(deg * DEG), -Math.sin(deg * DEG)];
export const facing = (deg: number): Point => [Math.sin(deg * DEG), Math.cos(deg * DEG)];

/** Rotation (one decimal) whose `along` is the direction from `a` to `b`. */
export const rotationAlong = (a: Point, b: Point) => round1(Math.atan2(-(b[1] - a[1]), b[0] - a[0]) / DEG);
/** Rotation (one decimal) whose `facing` is the direction `n`. */
export const rotationFacing = (n: Point) => round1(Math.atan2(n[0], n[1]) / DEG);

const round1 = (deg: number) => {
  const v = Math.round(deg * 10) / 10;
  return v <= -180 ? v + 360 : v > 180 ? v - 360 : Object.is(v, -0) ? 0 : v;
};

/** Kinds placed by a click-drag from start to end. */
export const isLineKind = (k: FixtureKind): k is 'strip' | 'track' => k === 'strip' || k === 'track';

/** Plan ends of a strip (position is its start) or a track (position is its centre). */
export function lineEnds(f: Fixture): [Point, Point] {
  const r = resolveFixture(f);
  const d = along(r.rotation);
  const p: Point = [f.position[0], f.position[2]];
  if (f.kind === 'strip') return [p, [p[0] + d[0] * r.length, p[1] + d[1] * r.length]];
  const h = r.length / 2;
  return [[p[0] - d[0] * h, p[1] - d[1] * h], [p[0] + d[0] * h, p[1] + d[1] * h]];
}

/** Reach of a chandelier's arms from its centre, in metres: the same as the 3D model's. */
export const chandelierReach = (f: Fixture) => chandelierRadius(resolveFixture(f).arms);
/** Radius of a wall light's back plate on the plan, in metres, when it has no shade. */
export const WALL_PLATE = 0.08;

/** Plan box [minX, minY, maxX, maxY] of a lamp as drawn: lines their full length, shades their diameter. */
export function fixtureBounds(f: Fixture): [number, number, number, number] {
  const x = f.position[0], y = f.position[2];
  if (isLineKind(f.kind)) {
    const [a, b] = lineEnds(f);
    return [Math.min(a[0], b[0]) - 0.05, Math.min(a[1], b[1]) - 0.05, Math.max(a[0], b[0]) + 0.05, Math.max(a[1], b[1]) + 0.05];
  }
  const r = resolveFixture(f);
  let rad = 0.15;
  if (r.shade) rad = Math.max(rad, r.shade.diameter / 2);
  if (f.kind === 'chandelier') rad = Math.max(rad, chandelierRadius(r.arms) + (r.shade?.diameter ?? 0.04) / 2);
  return [x - rad, y - rad, x + rad, y + rad];
}

/**
 * Where a wall light near `p` mounts: on the face of the nearest wall that is on `p`'s side,
 * facing into the room (away from the wall). `snapAlong` rounds the distance along the wall.
 * Null when there are no walls.
 */
export function wallMount(l: HomeLayout, p: Point, snapAlong: (m: number) => number = (m) => m): { at: Point; rotation: number; wall: number } | null {
  let best: { wall: number; along: number; foot: Point; d: number } | null = null;
  l.walls.forEach((w, i) => {
    const len = wallLength(w);
    if (len < 0.1) return;
    const t = Math.min(len, Math.max(0, projectOnWall(w, p)));
    const foot = pointOnWall(w, t);
    const d = distance(p, foot);
    if (!best || d < best.d) best = { wall: i, along: t, foot, d };
  });
  if (!best) return null;
  const { wall, along: t0 } = best as { wall: number; along: number; foot: Point; d: number };
  const w = l.walls[wall]!;
  const len = wallLength(w);
  const t = Math.min(len, Math.max(0, snapAlong(t0)));
  const foot = pointOnWall(w, t);
  const n: Point = [-(w.b[1] - w.a[1]) / len, (w.b[0] - w.a[0]) / len];
  const side = (p[0] - foot[0]) * n[0] + (p[1] - foot[1]) * n[1] < 0 ? -1 : 1;
  const out: Point = [n[0] * side, n[1] * side];
  const half = (w.thickness ?? WALL_DEFAULTS.thickness) / 2;
  return { at: [r6(foot[0] + out[0] * half), r6(foot[1] + out[1] * half)], rotation: rotationFacing(out), wall };
}

// ---------- icons ----------

type IconProps = { kind: FixtureKind; size?: number; strokeWidth?: number };

/** A small line icon per light type, drawn like the app's lucide icons (24 grid, round strokes). */
export function LampIcon({ kind, size = 22, strokeWidth = 1.8 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-lamp-icon={kind}>
      {ICONS[kind]}
    </svg>
  );
}

const ICONS: Record<FixtureKind, ReactNode> = {
  // A flush disc under the ceiling line, light below.
  ceiling: <><path d="M3 4h18" /><path d="M6 4c0 3.3 2.7 5 6 5s6-1.7 6-5" /><path d="M12 13v2M7 12l-1 1.5M17 12l1 1.5" /></>,
  // A cord and a dome shade.
  pendant: <><path d="M12 2v7" /><path d="M5 16a7 7 0 0 1 14 0z" /><path d="M10.5 19.5h3" /></>,
  // A stem with arms and a bulb on each.
  chandelier: <><path d="M12 2v6" /><path d="M4 12c0 2.5 3.5 3.5 8 3.5s8-1 8-3.5" /><path d="M12 8v7.5" /><circle cx="4" cy="10" r="1.5" /><circle cx="20" cy="10" r="1.5" /><circle cx="12" cy="19" r="1.5" /></>,
  // Flush in the ceiling: a trim ring and a cone of light straight down.
  recessed: <><path d="M2 6h20" /><path d="M8 6v2h8V6" /><path d="M9 11l-2 9M15 11l2 9" strokeDasharray="2 2.5" /></>,
  // A can on a swivel, aimed.
  spot: <><path d="M5 3v4" /><path d="M3 7h4" /><path d="M8.5 9.5l7-4 4 7-7 4z" /><path d="M14 17l3 4M19 15l3 2" /></>,
  // A rail with heads along it.
  track: <><path d="M2 5h20" /><path d="M6 5v3M12 5v3M18 5v3" /><path d="M4.5 8h3l-.5 4h-2zM10.5 8h3l-.5 4h-2zM16.5 8h3l-.5 4h-2z" /></>,
  // A back plate on the wall with a half shade facing out.
  wall: <><path d="M4 3v18" /><path d="M4 9h3v6H4" /><path d="M7 12h3" /><path d="M10 7h4l3 10h-10z" /></>,
  // Base, pole and drum shade.
  floor_lamp: <><path d="M8 3h8l2 6H6z" /><path d="M12 9v12" /><path d="M8 21h8" /></>,
  // Short body on a table, empire shade.
  table_lamp: <><path d="M8 4h8l2.5 7h-13z" /><path d="M12 11v5" /><path d="M9 16h6l-1 3h-4z" /><path d="M3 21h18" /></>,
  // A thin bright line with its LEDs.
  strip: <><rect x="2" y="10" width="20" height="4" rx="2" /><path d="M6 12h.01M10 12h.01M14 12h.01M18 12h.01" strokeWidth={2.6} /></>,
  // A bare bulb.
  bulb: <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" /></>,
};
