/**
 * Colours placed by where the lamps are (docs/MODES.md "Spread by place", CONTRACT.md v1.29 D21): two colours, mixed
 * from the left of the plan to the right, or from a window to the wall. Lamps and windows come from the floor plan. Pure.
 */
import type { HomeLayout, LightTarget, XY } from '../../../shared/contract';
import { bulbsOf } from './bulbs';

export type Spread = 'across' | 'window';
export const SPREAD_BRIGHTNESS = 70;
/** A window this near a room's outline is one of its windows, metres. */
const ON_EDGE = 0.4;

type Point = [number, number];
type Spot = { x: number; z: number; roomId: string };

/** Where each Hue light stands on the plan: every bulb of a lamp where the lamp is. */
export function lampSpots(layout: HomeLayout): Map<string, Spot> {
  return new Map(layout.fixtures.flatMap((f) => bulbsOf(f).map((id) => [id, { x: f.position[0], z: f.position[2], roomId: f.roomId }] as const)));
}

/** The middle of every window. */
export function windowSpots(layout: HomeLayout): Point[] {
  return layout.walls.flatMap((w) => {
    const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], long = Math.hypot(dx, dz) || 1;
    return (w.openings ?? []).filter((o) => o.kind === 'window').map((o): Point => [w.a[0] + (dx * o.at) / long, w.a[1] + (dz * o.at) / long]);
  });
}

/** How far a point is from the nearest edge of an outline. */
function fromOutline([x, z]: Point, outline: Point[]): number {
  return Math.min(...outline.map(([ax, az], i) => {
    const [bx, bz] = outline[(i + 1) % outline.length]!;
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (((bx - ax) ** 2 + (bz - az) ** 2) || 1)));
    return Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t);
  }));
}

/** 0 (the first colour) to 1 (the second) for each lamp that is on the plan. */
function places(ids: string[], layout: HomeLayout, by: Spread): Map<string, number> {
  const spots = lampSpots(layout);
  const windows = windowSpots(layout);
  const raw = new Map(ids.flatMap((id) => {
    const p = spots.get(id);
    if (!p) return [];
    if (by === 'across') return [[id, p.x] as const];
    if (!windows.length) return [];
    const outline = layout.rooms.find((r) => r.id === p.roomId)?.polygon ?? [];
    const own = outline.length > 2 ? windows.filter((w) => fromOutline(w, outline) <= ON_EDGE) : [];
    return [[id, Math.min(...(own.length ? own : windows).map(([x, z]) => Math.hypot(x - p.x, z - p.z)))] as const];
  }));
  const low = Math.min(...raw.values()), high = Math.max(...raw.values());
  return new Map([...raw].map(([id, v]) => [id, high - low > 0.05 ? (v - low) / (high - low) : 0.5]));
}

/** Why this way can't be used here, in words for the key; null when it can. */
export function spreadWhy(ids: string[], layout: HomeLayout, by: Spread): string | null {
  if (by === 'window' && !windowSpots(layout).length) return 'There is no window on your plan.';
  const spots = lampSpots(layout);
  return ids.filter((id) => spots.has(id)).length < 2 ? 'Put at least two of these lamps on the plan first.' : null;
}

/** Each lamp's setting: its place between colour `a` and colour `b`. A lamp that is not on the plan gets the middle. */
export function spreadLights(ids: string[], layout: HomeLayout, [a, b]: [XY, XY], by: Spread): Record<string, LightTarget> {
  const at = places(ids, layout, by);
  const mix = (t: number): XY => ({ x: Math.round((a.x + (b.x - a.x) * t) * 1e4) / 1e4, y: Math.round((a.y + (b.y - a.y) * t) * 1e4) / 1e4 });
  return Object.fromEntries(ids.map((id) => [id, { on: true, brightness: SPREAD_BRIGHTNESS, xy: mix(at.get(id) ?? 0.5) }]));
}
