/** Matches Hue rooms and lights to the layout's rooms and lamps (docs/LIGHT-TYPES.md "Hue", CONTRACT.md §5). */
import { bulbsOf } from './bulbs';
import { furnitureBody, inWall, lampBody, together, wallSolids } from './clash';
import type { Fixture, FixtureKind, HomeLayout, HomeState, LayoutRoom, Light, Room } from '../../../shared/contract';
import { fixtureKindForArchetype, lampKind } from './catalog';
import { pointInPolygon, polygonCentroid, standLamp, wallMount, type Point } from './layout-edit';

/** Hue light archetype → how the lamp is drawn (docs/LIGHT-TYPES.md "Hue"). */
export function fixtureKindFor(archetype: string): FixtureKind {
  return fixtureKindForArchetype(archetype);
}

/** The room a home made from the Hue rooms keeps for lamps with no Hue room (lib/rooms-from-hue). */
export const OTHER_ROOM = 'Other lamps';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Which layout room shows each Hue room. Explicit link, then same name, then same archetype. */
export function matchRooms(layout: HomeLayout, home: HomeState): Map<string, LayoutRoom> {
  const out = new Map<string, LayoutRoom>();
  const used = new Set<string>();
  const take = (hue: Room, lr: LayoutRoom | undefined) => {
    if (lr && !used.has(lr.id)) { out.set(hue.id, lr); used.add(lr.id); }
  };
  for (const r of home.rooms) take(r, layout.rooms.find((lr) => lr.hueRoomId === r.id));
  for (const r of home.rooms) if (!out.has(r.id)) take(r, layout.rooms.find((lr) => !used.has(lr.id) && !lr.hueRoomId && norm(lr.name) === norm(r.name)));
  for (const r of home.rooms) if (!out.has(r.id)) take(r, layout.rooms.find((lr) => !used.has(lr.id) && !lr.hueRoomId && lr.archetype === r.archetype));
  return out;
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
function freeSpot(room: LayoutRoom, taken: readonly Fixture[], clear: (p: Point) => boolean): Point {
  const free = (gap: number, radius: (n: number) => number, ok: (p: Point) => boolean): Point | null => {
    for (const p of spiral(room, radius)) {
      if (taken.every((f) => Math.hypot(f.position[0] - p[0], f.position[2] - p[1]) >= gap) && ok(p)) return p;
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

/**
 * Make sure every Hue light has a lamp in the model. Reuses unlinked fixtures of the same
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
    const hueRoom = home.rooms.find((r) => r.id === light.roomId);
    const room = (hueRoom ? rooms.get(hueRoom.id) : next.rooms.find((r) => r.name === OTHER_ROOM)) ?? next.rooms[0];
    if (!room) continue;
    const kind = fixtureKindFor(light.archetype);
    const spare = next.fixtures.find((f) => f.roomId === room.id && !f.hueLightId && f.kind === kind)
      ?? next.fixtures.find((f) => f.roomId === room.id && !f.hueLightId);
    if (spare) {
      spare.hueLightId = light.id; linked.add(light.id); changed = true; continue;
    }
    const id = `f-${light.id.slice(0, 8)}-${Math.random().toString(36).slice(2, 6)}`;
    // Worked out afresh each time: `next` is still being added to, so nothing kept for it would do (lib/clash.ts `bodies`).
    const walls = wallSolids(next.walls);
    const others = [...next.furniture.map((f) => furnitureBody(f, next)), ...next.fixtures.map(lampBody)];
    const make = (spot: Point): Fixture => {
      // A wall light goes on the nearest wall face, facing into the room, unless a lamp is there already.
      const mount = kind === 'wall' ? wallMount(next, spot) : null;
      const onWall = mount && next.fixtures.every((f) => Math.hypot(f.position[0] - mount.at[0], f.position[2] - mount.at[1]) >= TOO_CLOSE)
        ? mount : null;
      const at = onWall?.at ?? spot;
      // A table lamp stands on the table it landed on, else on the floor.
      return standLamp(next, {
        id, kind, roomId: room.id, position: [at[0], lampKind(kind).height, at[1]], ...(onWall ? { rotation: onWall.rotation } : {}), hueLightId: light.id,
      });
    };
    const clear = (spot: Point) => {
      const lamp = lampBody(make(spot));
      return !inWall(lamp, walls) && others.every((o) => !together(lamp, o));
    };
    next.fixtures.push(make(freeSpot(room, next.fixtures, clear))); linked.add(light.id); changed = true;
  }
  return { layout: next, changed };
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
