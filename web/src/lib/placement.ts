/** Matches Hue rooms and lights to the layout's rooms and lamps (docs/LIGHT-TYPES.md "Hue", CONTRACT.md §5). */
import { bulbsOf } from './bulbs';
import { furnitureBody, inWall, lampBody, together, wallSolids } from './clash';
import type { Fixture, FixtureKind, HomeLayout, HomeState, LayoutRoom, Light, Room } from '../../../shared/contract';
import { fixtureKindForArchetype, furnitureSize, lampKind } from './catalog';
import { fromPiece, pointInPolygon, polygonCentroid, roomAt, setFixtureKind, standLamp, topAt, wallMount, type Point } from './layout-edit';

/** Hue light archetype → how the lamp is drawn (docs/LIGHT-TYPES.md "Hue"). */
export function fixtureKindFor(archetype: string): FixtureKind {
  return fixtureKindForArchetype(archetype);
}

/** The room a home made from the Hue rooms keeps for lamps with no Hue room (lib/rooms-from-hue). */
export const OTHER_ROOM = 'Other lamps';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Which layout room shows each Hue room. Explicit link, then same name, then same archetype. Two rooms of type "other" have
 * nothing in common, so that is no match. A link to a Hue room that is gone (made anew, another bridge) counts as none.
 */
export function matchRooms(layout: HomeLayout, home: HomeState): Map<string, LayoutRoom> {
  const out = new Map<string, LayoutRoom>();
  const there = new Set(home.rooms.map((r) => r.id));
  const linked = (lr: LayoutRoom) => !!lr.hueRoomId && there.has(lr.hueRoomId);
  const used = new Set<string>();
  const take = (hue: Room, lr: LayoutRoom | undefined) => {
    if (lr && !used.has(lr.id)) { out.set(hue.id, lr); used.add(lr.id); }
  };
  for (const r of home.rooms) take(r, layout.rooms.find((lr) => lr.hueRoomId === r.id));
  for (const r of home.rooms) if (!out.has(r.id)) take(r, layout.rooms.find((lr) => !used.has(lr.id) && !linked(lr) && norm(lr.name) === norm(r.name)));
  for (const r of home.rooms) if (!out.has(r.id) && r.archetype !== 'other') take(r, layout.rooms.find((lr) => !used.has(lr.id) && !linked(lr) && lr.archetype === r.archetype));
  return out;
}

const PASSING: ReadonlySet<string> = new Set(['bathroom', 'toilet', 'hallway', 'closet', 'storage', 'balcony']);
/** A bathroom, toilet, hall or closet, by its type or, where nobody chose one, by its name: no lamp is guessed into it. */
const passing = (r: Pick<Room, 'archetype' | 'name'>) => PASSING.has(r.archetype)
  || (r.archetype === 'other' && /\b(toilet|wc|bath(room)?|hall(way)?|closet|storage|balcony)\b/i.test(r.name));

/** The room on the plan a Hue light goes into by itself. Null: the plan has none for it, and nobody guesses. */
function roomFor(light: Light, layout: HomeLayout, home: HomeState, matched: ReadonlyMap<string, LayoutRoom>): LayoutRoom | null {
  if (home.rooms.some((r) => r.id === light.roomId)) return matched.get(light.roomId!) ?? null;
  // In no Hue room, so any room is as good: never one you only pass through.
  return layout.rooms.find((r) => r.name === OTHER_ROOM) ?? layout.rooms.find((r) => !passing(r)) ?? null;
}

/** Of these lights, those the plan has a room for (`placeLights` would place them). */
export function placeable(layout: HomeLayout, home: HomeState, lights: readonly Light[]): Light[] {
  const matched = matchRooms(layout, home);
  return lights.filter((l) => roomFor(l, layout, home, matched));
}

/** The Hue lights no lamp on the plan shows, room by room in the Hue app's order, lamps with no room last. */
export function unplacedLights(layout: HomeLayout, home: HomeState): Light[] {
  const placed = new Set(layout.fixtures.flatMap(bulbsOf));
  const at = (l: Light) => { const i = home.rooms.findIndex((r) => r.id === l.roomId); return i < 0 ? home.rooms.length : i; };
  return home.lights.filter((l) => !placed.has(l.id)).sort((a, b) => at(a) - at(b));
}

/** Two lamps closer than this on the plan look like one: one hides the other. */
const TOO_CLOSE = 0.35;

/** The spots a new lamp can take, best first: the middle, then round it (the golden angle keeps them apart). */
function* spiral(room: LayoutRoom, radius: (n: number) => number): Generator<Point> {
  const [cx, cz] = polygonCentroid(room.polygon);
  for (let n = 0; n < 600; n++) {
    const r = n === 0 ? 0 : radius(n);
    const p: Point = [round(cx + Math.cos(n * 2.399963) * r), round(cz + Math.sin(n * 2.399963) * r)];
    if (pointInPolygon(p, room.polygon)) yield p;
  }
}
const wide = (n: number) => 0.55 + 0.25 * Math.sqrt(n);
/** For a room too small or too full for the wide one, so two lamps still never share a spot. */
const tight = (n: number) => 0.08 * Math.sqrt(n);

/** Somewhere in the room with no lamp yet, where `clear` says the lamp is in no wall and no piece. */
function freeSpot(layout: HomeLayout, room: LayoutRoom, taken: readonly Fixture[], clear: (p: Point) => boolean): Point {
  // A small room drawn over a corner of a big one: a spot there is in the small one.
  const own = (p: Point) => roomAt(layout, p)?.id === room.id;
  const free = (gap: number, radius: (n: number) => number, ok: (p: Point) => boolean): Point | null => {
    for (const p of spiral(room, radius)) {
      if (own(p) && taken.every((f) => Math.hypot(f.position[0] - p[0], f.position[2] - p[1]) >= gap) && ok(p)) return p;
    }
    return null;
  };
  const any = () => true;
  const [cx, cz] = polygonCentroid(room.polygon);
  return free(TOO_CLOSE, wide, clear) ?? free(0.05, tight, clear) ?? free(TOO_CLOSE, wide, any) ?? free(0.05, tight, any)
    ?? [round(cx + 0.06 * taken.length), round(cz)];
}

/**
 * Is this lamp one `placeLights` made, still as it left it: where automatic placing puts lamps, with nothing set on it?
 * A lamp the owner dragged, raised or changed is not (lib/rooms-from-hue `isSampleHome`).
 */
export function asPlaced(layout: HomeLayout, f: Fixture): boolean {
  const room = layout.rooms.find((r) => r.id === f.roomId);
  const set = [f.bulbs, f.tilt, f.length, f.arms, f.heads, f.shade, f.group].some((v) => v !== undefined) || f.locked;
  if (!room || !f.id.startsWith('f-') || set || f.position[1] !== lampKind(f.kind).height) return false;
  const is = (at: Point, rotation = 0) => f.position[0] === at[0] && f.position[2] === at[1] && (f.rotation ?? 0) === rotation;
  for (const radius of [wide, tight]) {
    for (const spot of spiral(room, radius)) {
      if (is(spot)) return true;
      const mount = f.kind === 'wall' ? wallMount(layout, spot) : null;
      if (mount && is(mount.at, mount.rotation)) return true;
    }
  }
  return false;
}

/** The lamp set down in this room: on a free spot, clear of walls, pieces and other lamps; a wall light on the nearest wall. */
function putIn(l: HomeLayout, room: LayoutRoom, lamp: Fixture): Fixture {
  const lamps = l.fixtures.filter((f) => f.id !== lamp.id);
  const walls = wallSolids(l.walls);
  const others = [...l.furniture.map((f) => furnitureBody(f, l)), ...lamps.map(lampBody)];
  const make = (spot: Point): Fixture => {
    // A wall light goes on the nearest wall face, facing into the room, unless a lamp is there already.
    const mount = lamp.kind === 'wall' ? wallMount(l, spot) : null;
    const onWall = mount && lamps.every((f) => Math.hypot(f.position[0] - mount.at[0], f.position[2] - mount.at[1]) >= TOO_CLOSE)
      ? mount : null;
    const at = onWall?.at ?? spot;
    // A table lamp stands on the table it landed on, else on the floor.
    return standLamp(l, { ...lamp, roomId: room.id, position: [at[0], lamp.position[1], at[1]], ...(onWall ? { rotation: onWall.rotation } : {}) });
  };
  const clear = (spot: Point) => {
    const body = lampBody(make(spot));
    return !inWall(body, walls) && others.every((o) => !together(body, o));
  };
  return make(freeSpot(l, room, lamps, clear));
}

/**
 * Give the Hue lights a lamp in the model, each in the room that shows its Hue room. A light whose Hue room is not on the
 * plan gets none: it stays "not on your plan" (ui/LampsNote.tsx) and is never guessed into another room. Reuses unlinked fixtures of the same
 * kind in the matched room first, then adds new ones round the room's centre, never on top of another lamp.
 * Returns a new layout and whether anything changed. Never moves a lamp the owner placed.
 * `only` limits which lights may be placed or linked (null: every light); links to lights that
 * left the bridge are forgotten either way.
 */
export function placeLights(
  layout: HomeLayout, home: HomeState, only: ReadonlySet<string> | null = null,
): { layout: HomeLayout; changed: boolean } {
  const next: HomeLayout = structuredClone(layout);
  const rooms = matchRooms(next, home);
  const linked = new Set(next.fixtures.flatMap(bulbsOf));
  const known = new Set(home.lights.map((l) => l.id));
  let changed = false;

  // Forget links to lights that no longer exist on the bridge.
  for (const f of next.fixtures) {
    const ids = bulbsOf(f);
    const left = ids.filter((id) => known.has(id) || id.startsWith('demo-'));
    if (left.length === ids.length) continue;
    delete f.hueLightId; delete f.bulbs; changed = true;
    if (left.length) f.hueLightId = left[0];
    if (left.length > 1) f.bulbs = left.slice(1);
  }

  for (const light of home.lights) {
    if (linked.has(light.id) || (only && !only.has(light.id))) continue;
    const room = roomFor(light, next, home, rooms);
    if (!room) continue;
    const kind = fixtureKindFor(light.archetype);
    const spare = next.fixtures.find((f) => f.roomId === room.id && !f.hueLightId && f.kind === kind)
      ?? next.fixtures.find((f) => f.roomId === room.id && !f.hueLightId);
    if (spare) {
      spare.hueLightId = light.id; linked.add(light.id); changed = true; continue;
    }
    const id = `f-${light.id.slice(0, 8)}-${Math.random().toString(36).slice(2, 6)}`;
    next.fixtures.push(putIn(next, room, { id, kind, roomId: room.id, position: [0, lampKind(kind).height, 0], hueLightId: light.id })); linked.add(light.id); changed = true;
  }
  return { layout: next, changed };
}

/** A lamp drawn in another room than the one Hue has it in. `there`: that room on the plan, null when it is not drawn. */
export type Misplaced = { fixtureId: string; lightId: string; here: LayoutRoom; hue: Room; there: LayoutRoom | null };

/**
 * The lamps whose room on the plan and Hue room disagree. Where the Hue room is not on the plan only a lamp in a bathroom, a
 * hall or the like counts: anywhere else the owner may well have put it. A lamp with several bulbs counts when all of them do.
 */
export function misplaced(layout: HomeLayout, home: HomeState): Misplaced[] {
  const matched = matchRooms(layout, home), lights = new Map(home.lights.map((l) => [l.id, l]));
  return layout.fixtures.flatMap((f) => {
    const ids = bulbsOf(f).filter((id) => lights.has(id));
    const here = roomAt(layout, [f.position[0], f.position[2]]) ?? layout.rooms.find((r) => r.id === f.roomId);
    const hues = ids.map((id) => home.rooms.find((r) => r.id === lights.get(id)!.roomId));
    const hue = hues[0];
    if (!here || !hue || hues.some((r) => !r || matched.get(r.id)?.id === here.id)) return [];
    const there = matched.get(hue.id) ?? null;
    if (!there && (!passing(here) || hue.archetype === here.archetype || norm(hue.name) === norm(here.name))) return [];
    return [{ fixtureId: f.id, lightId: ids[0]!, here, hue, there }];
  });
}

/** Where on a desk a lamp stands best, as shares of half its width and depth: at an end, towards the back, then nearer the middle. */
const ON_DESK = [[0.78, 0.4], [-0.78, 0.4], [0.78, -0.4], [-0.78, -0.4], [0.78, 0], [-0.78, 0], [0.4, 0], [-0.4, 0], [0, 0]] as const;

/**
 * Moves a lamp into a room: a table lamp, or a bare bulb nobody chose a shape for (it becomes a table lamp), onto a desk
 * with no lamp on it yet; every other lamp, or with no such desk, onto a free spot. The same layout when there is no such lamp or room.
 */
export function moveToRoom(l: HomeLayout, fixtureId: string, roomId: string): HomeLayout {
  const lamp = l.fixtures.find((f) => f.id === fixtureId), room = l.rooms.find((r) => r.id === roomId);
  if (!lamp || !room) return l;
  const put = (f: Fixture): HomeLayout => ({ ...l, placeholder: false, fixtures: l.fixtures.map((x) => (x.id === f.id ? f : x)) });
  if (lamp.kind === 'table_lamp' || lamp.kind === 'bulb') {
    const table = setFixtureKind(l, lamp.id, 'table_lamp').fixtures.find((f) => f.id === lamp.id)!;
    const walls = wallSolids(l.walls), others = [...l.furniture.map((f) => furnitureBody(f, l)), ...l.fixtures.filter((f) => f !== lamp).map(lampBody)];
    for (const desk of l.furniture) {
      if (desk.kind !== 'desk' || roomAt(l, [desk.position[0], desk.position[2]])?.id !== room.id) continue;
      if (l.fixtures.some((f) => f !== lamp && f.standsOn === desk.id)) continue;
      const [w, , d] = furnitureSize(desk);
      for (const [x, z] of ON_DESK) {
        const at = fromPiece(desk, [(x * Math.abs(w)) / 2, (z * Math.abs(d)) / 2]);
        if (topAt(l, at)?.id !== desk.id) continue;
        const stood = standLamp(l, { ...table, roomId: room.id, position: [at[0], 0, at[1]] }), body = lampBody(stood);
        if (!inWall(body, walls) && others.every((o) => !together(body, o))) return put(stood);
      }
    }
  }
  const { standsOn: _off, ...free } = lamp;
  return put(putIn(l, room, free));
}

/** Starting point for a real home: the demo geometry with every demo link removed. */
export function unlinkedCopy(layout: HomeLayout): HomeLayout {
  const next = structuredClone(layout);
  next.version = 0;
  next.name = 'My apartment';
  for (const f of next.fixtures) { delete f.hueLightId; delete f.bulbs; }
  for (const r of next.rooms) delete r.hueRoomId;
  return next;
}

const round = (n: number) => Math.round(n * 100) / 100;
