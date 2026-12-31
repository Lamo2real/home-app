/**
 * A home made from the Hue rooms (docs/LAYOUT-EDITOR.md "A home from your Hue rooms"): one box for each Hue room with
 * lamps, named and linked as in Hue, sharing walls, with doors so walking reaches every room, a window in each room and
 * the lamps in their places. Also: is the plan still the untouched sample home, and may this take its place? Pure.
 */
import type { Fixture, HomeLayout, HomeState, LayoutRoom } from '../../../shared/contract';
import demoLayout from '../engine/demo-layout.json';
import {
  addOpening, addRoomPolygon, addWall, emptyLayout, r6, wallLength, withWindowIds, type Point,
} from './layout-edit';
import { OTHER_ROOM, asPlaced, fixtureKindFor, placeable, placeLights, unplacedLights } from './placement';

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
/** How some of the example home's things were before they were moved clear of its walls: a copy saved then is still the example. */
const WAS: Record<string, { position: [number, number, number]; size?: [number, number, number] }> = {
  'living-shelf': { position: [-3.6, 0, 0.6] },
  'kitchen-counter-n': { position: [4.44, 0, -3.45], size: [1.52, 0.9, 0.62] },
  'kitchen-counter-e': { position: [4.86, 0, -2.04], size: [2.18, 0.9, 0.62] },
  'kitchen-fridge': { position: [3.35, 0, -3.42] },
  'bedroom-bed': { position: [-3.2, 0, 2.7], size: [1.8, 0.55, 2.1] },
  'bedroom-wardrobe': { position: [-4.88, 0, 1.55], size: [1.4, 2.1, 0.6] },
  'office-desk': { position: [0.3, 0, 3.42] },
  'office-shelf': { position: [-1, 0, 2] },
  'bath-toilet': { position: [2.2, 0, 1.15] },
  'f-office-desk': { position: [0.9, 0.75, 3.45] },
};
const nowAt = <T extends { id: string; position: number[]; size?: number[] }>(x: T): T => {
  const was = WAS[x.id];
  if (!was || String(x.position) !== String(was.position) || (was.size && String(x.size) !== String(was.size))) return x;
  const is = [...sample.furniture, ...sample.fixtures].find((y) => y.id === x.id) as T | undefined;
  return is ? { ...x, position: is.position, ...(was.size ? { size: is.size } : {}) } : x;
};
/** Everything the owner can change. Not window ids and links to Hue: the app fills those in by itself. */
const shape = (l: HomeLayout) => JSON.stringify([
  l.walls.map((w) => [w.a, w.b, w.thickness, w.height, !!w.locked, (w.openings ?? []).map((o) => [o.kind, o.at, o.width, o.sill, o.head])]),
  l.rooms.map((r) => [r.id, r.name, r.archetype, r.floor, r.polygon, !!r.locked]),
  l.furniture.map(nowAt).map((f) => [f.id, f.kind, f.position, f.rotation ?? 0, f.size, !!f.locked, f.group]),
]);
const sampleShape = shape(sample);
const lamp = (f: Fixture) => JSON.stringify([
  f.kind, f.roomId, f.position, f.rotation ?? 0, f.tilt, f.length, f.arms, f.heads, f.shade, !!f.locked, f.group,
]);
const sampleLamps = new Map(sample.fixtures.map((f) => [f.id, lamp(f)]));

/**
 * Is the plan still the example home, with nothing of the owner's drawn on it? Its name, the place, a building and
 * which Hue lamps and rooms are linked may differ: none of that draws anything. A wall, a room, a piece or a lamp
 * changed, moved or gone, or a lamp the owner added, makes it theirs. Lamps automatic placing added may be there, as
 * it left them. With `home`, a plan some of whose lamps were taken off is theirs too.
 */
export function isSampleHome(layout: HomeLayout, home?: HomeState): boolean {
  if (layout.placeholder) return true;
  if (shape(layout) !== sampleShape) return false;
  if (layout.fixtures.filter((f) => sampleLamps.get(f.id) === lamp(nowAt(f))).length !== sampleLamps.size) return false;
  const lights = new Map(home?.lights.map((l) => [l.id, l]));
  const added = layout.fixtures.filter((f) => !sampleLamps.has(f.id));
  const theirs = added.some((f) => {
    const light = f.hueLightId ? lights.get(f.hueLightId) : undefined;
    return !asPlaced(layout, f) || (!!light && f.kind !== fixtureKindFor(light.archetype));
  });
  if (theirs) return false;
  if (!home) return true;
  // None placed at all is a plan no lamp was ever put on, not one a lamp was taken off. Lamps of a Hue room the example has
  // no room for are never placed, so they say nothing.
  const missing = placeable(layout, home, unplacedLights(layout, home)).length;
  return !missing || missing === placeable(layout, home, home.lights).length;
}

/** A plan with nothing on it. */
export const isBlank = (l: HomeLayout) => !l.walls.length && !l.rooms.length && !l.furniture.length && !l.fixtures.length;

/** May a home from the Hue rooms take this plan's place? Only where it has nothing of the owner's to lose. */
export const replaceable = (layout: HomeLayout, home?: HomeState) => isBlank(layout) || isSampleHome(layout, home);

/** A home `roomsFromHue` drew: every room is one of Hue's (or holds the lamps that have none), none the example's. */
const fromHue = (l: HomeLayout) => l.rooms.length > 0
  && l.rooms.every((r) => (!!r.hueRoomId || r.name === OTHER_ROOM) && !sample.rooms.some((s) => s.id === r.id));

/** `to` is `from` swapped whole: the example (or empty) home for one from the Hue rooms, or back again with Undo. */
export const swapsHome = (from: HomeLayout, to: HomeLayout) =>
  (replaceable(from) && fromHue(to)) || (fromHue(from) && replaceable(to));
