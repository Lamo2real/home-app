/**
 * A home made from the Hue rooms (docs/LAYOUT-EDITOR.md "A home from your Hue rooms"): one box for each Hue room with
 * lamps, named and linked as in Hue, sharing walls, with doors so walking reaches every room, a window in each room and
 * the lamps in their places. Also: is the plan still the untouched sample home? Pure.
 */
import type { HomeLayout, HomeState, LayoutRoom } from '../../../shared/contract';
import demoLayout from '../engine/demo-layout.json';
import {
  addOpening, addRoomPolygon, addWall, emptyLayout, r6, wallLength, withWindowIds, type Point,
} from './layout-edit';
import { OTHER_ROOM, placeLights } from './placement';

/** A room's size along the row, and across it, metres. */
const ALONG = 4;
const ACROSS = 3.6;
const OUTER = 0.2;
const INNER = 0.12;

/**
 * The home drawn from the Hue rooms, or null when there is no lamp to draw it from. Two rows of rooms at most, so every
 * room has an outer wall for its window. `tall`: the rows run down the screen (a phone held upright), else across.
 */
export function roomsFromHue(home: HomeState, opts: { tall?: boolean; name?: string } = {}): HomeLayout | null {
  const lit = new Set(home.lights.map((l) => l.roomId));
  const rooms: { name: string; archetype: LayoutRoom['archetype']; hueRoomId?: string }[] = home.rooms
    .filter((r) => lit.has(r.id))
    .map((r) => ({ name: r.name, archetype: r.archetype, hueRoomId: r.id }));
  if (home.lights.some((l) => !home.rooms.some((r) => r.id === l.roomId))) rooms.push({ name: OTHER_ROOM, archetype: 'other' });
  if (!rooms.length) return null;

  const lanes = rooms.length === 1 ? [rooms] : [rooms.slice(0, Math.ceil(rooms.length / 2)), rooms.slice(Math.ceil(rooms.length / 2))];
  const length = lanes[0]!.length * ALONG;
  // Where each lane stands, across the home: one lane in the middle, two on either side of the middle line.
  const across = lanes.length === 1 ? [[-ACROSS / 2, ACROSS / 2]] : [[-ACROSS, 0], [0, ACROSS]];
  /** `u` along the lanes, `v` across them. */
  const at = (u: number, v: number): Point => (opts.tall ? [r6(v), r6(u)] : [r6(u), r6(v)]);
  /** Where a lane's rooms start and end along it. */
  const cuts = lanes.map((lane) => Array.from({ length: lane.length + 1 }, (_, i) => r6(-length / 2 + (i * length) / lane.length)));

  let layout = emptyLayout(opts.name || 'My home');
  const wall = (a: Point, b: Point, thickness: number, opening?: 'door' | 'window') => {
    layout = addWall(layout, a, b, { thickness });
    if (!opening) return;
    const i = layout.walls.length - 1;
    layout = addOpening(layout, i, opening, wallLength(layout.walls[i]!) / 2);
  };

  lanes.forEach((lane, n) => {
    const [v0, v1] = across[n]! as [number, number];
    // The side of the lane that faces out: it has the windows. The other side of a single lane is a plain wall.
    const out = n === 0 ? v0 : v1;
    lane.forEach((room, i) => {
      const u0 = cuts[n]![i]!, u1 = cuts[n]![i + 1]!;
      layout = addRoomPolygon(layout, [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)], room);
      wall(at(u0, out), at(u1, out), OUTER, 'window');
      if (i > 0) wall(at(u0, v0), at(u0, v1), INNER, 'door');
    });
    wall(at(-length / 2, v0), at(-length / 2, v1), OUTER);
    wall(at(length / 2, v0), at(length / 2, v1), OUTER);
  });

  if (lanes.length === 1) {
    wall(at(-length / 2, ACROSS / 2), at(length / 2, ACROSS / 2), OUTER);
  } else {
    // The middle wall, cut where a room of either lane ends. The door between the two rows is in its longest piece.
    const stops = [...new Set(cuts.flat())].sort((a, b) => a - b);
    const pieces = stops.slice(1).map((u1, i) => [stops[i]!, u1] as const);
    const longest = pieces.reduce((best, p) => (p[1] - p[0] > best[1] - best[0] + 1e-6 ? p : best));
    for (const piece of pieces) wall(at(piece[0], 0), at(piece[1], 0), INNER, piece === longest ? 'door' : undefined);
  }

  return withWindowIds(placeLights(layout, home).layout);
}

/** The box round the walls, metres: [left, top, right, bottom]. Null with no wall. */
export type Footprint = [number, number, number, number];
export function footprint(layout: HomeLayout): Footprint | null {
  if (!layout.walls.length) return null;
  const xs = layout.walls.flatMap((w) => [w.a[0], w.b[0]]), zs = layout.walls.flatMap((w) => [w.a[1], w.b[1]]);
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}

/** So much bigger, smaller or elsewhere that a camera framed for the one home cuts the other off. */
export function otherHome(was: Footprint, now: Footprint): boolean {
  const size = (f: Footprint) => [f[2] - f[0], f[3] - f[1]] as const;
  const [w, h] = size(was), [w2, h2] = size(now);
  const limit = 0.25 * Math.max(w, h, w2, h2);
  return Math.abs(w - w2) > limit || Math.abs(h - h2) > limit
    || Math.hypot(was[0] + was[2] - now[0] - now[2], was[1] + was[3] - now[1] - now[3]) / 2 > limit;
}

const sample = demoLayout as unknown as HomeLayout;
const shape = (l: HomeLayout) => JSON.stringify([
  l.walls.map((w) => [w.a, w.b, w.thickness ?? null, (w.openings ?? []).map((o) => [o.kind, o.at, o.width])]),
  l.rooms.map((r) => [r.id, r.name, r.archetype, r.floor ?? null, r.polygon]),
  l.furniture.map((f) => [f.id, f.kind, f.position, f.rotation ?? 0, f.size ?? null]),
]);
const sampleShape = shape(sample);
const sampleLamps = sample.fixtures.map((f) => ({ id: f.id, at: f.position.join() }));

/**
 * Is the plan still the example home, with nothing of the owner's drawn on it? Its name, the place, a building and
 * which Hue lamps and rooms are linked may differ: none of that draws anything. A wall, a room, a piece or a lamp of
 * the sample moved or gone, or a lamp the owner added by hand, makes it theirs.
 */
export function isSampleHome(layout: HomeLayout): boolean {
  if (layout.placeholder) return true;
  if (shape(layout) !== sampleShape) return false;
  const mine = new Map(layout.fixtures.map((f) => [f.id, f.position.join()]));
  return sampleLamps.every((f) => mine.get(f.id) === f.at) && !layout.fixtures.some((f) => f.id.startsWith('fx-'));
}
