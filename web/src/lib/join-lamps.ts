/**
 * Lamps joined as one (docs/HUE.md "One lamp, several bulbs", CONTRACT.md v1.36): which can be joined, what to call
 * them, and the plan with them joined or apart again. The plan's own edits are in lib/layout-edit.ts. Pure.
 */
import type { Fixture, FixtureKind, HomeLayout, HomeState, Light } from '../../../shared/contract';
import { bulbsOf, joinedName, lampOf, MAX_BULBS, NAME_MAX } from './bulbs';
import { fit, newClashes, REACH } from './fit';
import { addFixture, joinLamps, partLamps, pointInPolygon } from './layout-edit';
import { fixtureKindFor, placeable, placeLights } from './placement';

const lightsOf = (home: HomeState, ids: readonly string[]): Light[] => {
  const byId = new Map(home.lights.map((l) => [l.id, l]));
  return [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
};

/** How a light is drawn: as its lamp on the plan, else as Hue says it looks. */
const kindOf = (layout: HomeLayout, light: Light): FixtureKind => lampOf(layout.fixtures, light.id)?.kind ?? fixtureKindFor(light.archetype);

/** `plan`: what is missing is a room on the plan. */
export type WhyNot = { why: string; plan: boolean };

/** Why these lights can't be joined, in plain words; null when they can. */
export function whyNotJoin(layout: HomeLayout, home: HomeState, ids: readonly string[]): WhyNot | null {
  const no = (why: string, plan = false): WhyNot => ({ why, plan });
  const lights = lightsOf(home, ids);
  if (lights.length < 2) return no('Tick at least 2 lamps.');
  if (lights.length > MAX_BULBS) return no(`One lamp can hold ${MAX_BULBS} at most.`);
  if (new Set(lights.map((l) => l.roomId)).size > 1) return no('These lamps are in different rooms. Tick lamps in one room.');
  if (lights.some((l) => lampOf(layout.fixtures, l.id)) || placeable(layout, home, lights).length) return null;
  const room = home.rooms.find((r) => r.id === lights[0]!.roomId)?.name;
  return no(room ? `${room} is not on your plan yet. Draw it there first.` : 'Draw a room on your plan first.', true);
}

const ON_CEILING: ReadonlySet<FixtureKind> = new Set(['ceiling', 'recessed', 'spot', 'track']);

/** Can these be one rail with a spot for each? Only ceiling lamps and spots, and none that is locked where it is. */
export function canBeRail(layout: HomeLayout, home: HomeState, ids: readonly string[]): boolean {
  const lights = lightsOf(home, ids);
  return lights.length > 1 && lights.every((l) => ON_CEILING.has(kindOf(layout, l)) && !lampOf(layout.fixtures, l.id)?.locked);
}

const TOGETHER: Partial<Record<FixtureKind, string>> = {
  ceiling: 'Ceiling lamps', recessed: 'Ceiling spots', spot: 'Ceiling spots', track: 'Ceiling spots', pendant: 'Hanging lamps',
  chandelier: 'Hanging lamps', wall: 'Wall lamps', floor_lamp: 'Floor lamps', table_lamp: 'Table lamps', strip: 'Light strips',
};

/** A good name for these lights together, that no other joined lamp has: the one they had, else what they are. */
export function offeredName(layout: HomeLayout, home: HomeState, ids: readonly string[]): string {
  const lights = lightsOf(home, ids);
  const own = lights.map((l) => joinedName(lampOf(layout.fixtures, l.id))).find((n) => !!n);
  if (own) return own;
  const room = home.rooms.find((r) => r.id === lights[0]?.roomId)?.name;
  const words = new Set(lights.map((l) => TOGETHER[kindOf(layout, l)]));
  const ceiling = lights.every((l) => ON_CEILING.has(kindOf(layout, l)));
  const what = (words.size === 1 ? [...words][0] : ceiling ? 'Ceiling spots' : undefined) ?? (room ? `${room} lamps` : 'My lamps');
  const taken = new Set([...layout.fixtures.map(joinedName), ...home.lights.map((l) => l.name)]);
  const full = room && !what.startsWith(room) ? `${room} ${what[0]!.toLowerCase()}${what.slice(1)}` : what;
  const free = [what, full, ...Array.from({ length: 9 }, (_, i) => `${full} ${i + 2}`)].find((n) => !taken.has(n)) ?? full;
  return free.slice(0, NAME_MAX);
}

/**
 * The plan with these lights as one lamp. With none of them on it, the first goes into the room that shows its Hue room
 * (lib/placement.ts: never guessed into another). A rail that would hang in something is moved clear where it can be.
 * The same plan when they can't be joined.
 */
export function joinInPlan(layout: HomeLayout, home: HomeState, ids: readonly string[], opts: { name: string; kind?: FixtureKind }): HomeLayout {
  if (whyNotJoin(layout, home, ids)) return layout;
  const lights = lightsOf(home, ids);
  let from = layout;
  if (!lights.some((l) => lampOf(layout.fixtures, l.id))) {
    from = placeLights(layout, home, new Set([placeable(layout, home, lights)[0]!.id])).layout;
  }
  const joined = joinLamps(from, lights.map((l) => l.id), { ...opts, kind: opts.kind === 'track' && !canBeRail(layout, home, ids) ? undefined : opts.kind });
  if (joined === from) return layout;
  if (!newClashes(from, joined).length) return joined;
  const clear = fit(from, joined, REACH);
  return clear.ok ? clear.layout : joined;
}

/** The plan with a joined lamp taken apart: each light is a lamp of its own again, in its room where the plan has it. */
export function partInPlan(layout: HomeLayout, home: HomeState, fixtureId: string): HomeLayout {
  const lamp = layout.fixtures.find((f) => f.id === fixtureId), ids = lamp ? bulbsOf(lamp) : [];
  const byId = new Map(home.lights.map((l) => [l.id, l]));
  const apart = partLamps(layout, fixtureId, (id) => fixtureKindFor(byId.get(id)?.archetype ?? ''));
  return apart === layout ? layout : backInRoom(apart, home, lamp!, ids);
}

/**
 * Lights let go of by `lamp`, lamps of their own on the plan: each in the room that shows its Hue room, and where the plan
 * has none, beside where the lamp hung. None goes from the plan by being let go of.
 */
export function backInRoom(layout: HomeLayout, home: HomeState, lamp: Fixture, ids: readonly string[]): HomeLayout {
  let l = placeLights(layout, home, new Set(ids)).layout;
  const byId = new Map(home.lights.map((x) => [x.id, x]));
  ids.filter((id) => byId.has(id) && !lampOf(l.fixtures, id)).forEach((id, i) => {
    const near = beside(l, lamp, i + 1);
    l = addFixture(l, fixtureKindFor(byId.get(id)!.archetype ?? ''), near, { hueLightId: id, roomId: lamp.roomId });
  });
  return l;
}

/** A spot of the lamp's own room, 40 cm further from it each time; the lamp's own spot where the room has none. */
function beside(l: HomeLayout, lamp: Fixture, n: number): [number, number] {
  const [x, , z] = lamp.position, room = l.rooms.find((r) => r.id === lamp.roomId);
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]] as const) {
    const p: [number, number] = [x + dx * 0.4 * n, z + dz * 0.4 * n];
    if (!room || pointInPolygon(p, room.polygon)) return p;
  }
  return [x, z];
}
