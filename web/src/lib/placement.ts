import type { Fixture, FixtureKind, HomeLayout, HomeState, LayoutRoom, Room } from '../../../shared/contract';

/** Hue light archetype → how the lamp is drawn. */
export function fixtureKindFor(archetype: string): FixtureKind {
  const a = archetype.toLowerCase();
  if (a.includes('pendant')) return 'pendant';
  if (a.startsWith('floor')) return 'floor_lamp';
  if (a.startsWith('table') || a.includes('desk')) return 'table_lamp';
  if (a.includes('strip') || a.includes('play') || a.includes('bar')) return 'strip';
  if (a.includes('spot') || a.includes('recessed')) return 'spot';
  if (a.includes('ceiling') || a.includes('flush')) return 'ceiling';
  return 'bulb';
}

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

export function centroid(poly: [number, number][]): [number, number] {
  let x = 0, z = 0;
  for (const [px, pz] of poly) { x += px; z += pz; }
  return [x / poly.length, z / poly.length];
}

const HEIGHT: Record<FixtureKind, number> = {
  ceiling: 2.45, pendant: 1.7, spot: 2.45, floor_lamp: 0, table_lamp: 0.75, strip: 0.9, bulb: 2.2,
};

/**
 * Make sure every Hue light has a lamp in the model. Reuses unlinked fixtures of the same
 * kind in the matched room first, then adds new ones in a ring around the room's centre.
 * Returns a new layout and whether anything changed. Never moves a lamp the owner placed.
 * `only` limits which lights may be placed or linked (null: every light); links to lights that
 * left the bridge are forgotten either way.
 */
export function placeLights(
  layout: HomeLayout, home: HomeState, only: ReadonlySet<string> | null = null,
): { layout: HomeLayout; changed: boolean } {
  const next: HomeLayout = structuredClone(layout);
  const rooms = matchRooms(next, home);
  const linked = new Set(next.fixtures.map((f) => f.hueLightId).filter(Boolean));
  const known = new Set(home.lights.map((l) => l.id));
  let changed = false;

  // Forget links to lights that no longer exist on the bridge.
  for (const f of next.fixtures) {
    if (f.hueLightId && !known.has(f.hueLightId) && !f.hueLightId.startsWith('demo-')) {
      delete f.hueLightId; changed = true;
    }
  }

  const fallbackRoom = next.rooms[0];
  const ringCount = new Map<string, number>();
  for (const light of home.lights) {
    if (linked.has(light.id) || (only && !only.has(light.id))) continue;
    const hueRoom = home.rooms.find((r) => r.id === light.roomId);
    const room = (hueRoom && rooms.get(hueRoom.id)) ?? fallbackRoom;
    if (!room) continue;
    const kind = fixtureKindFor(light.archetype);
    const spare = next.fixtures.find((f) => f.roomId === room.id && !f.hueLightId && f.kind === kind)
      ?? next.fixtures.find((f) => f.roomId === room.id && !f.hueLightId);
    if (spare) {
      spare.hueLightId = light.id; linked.add(light.id); changed = true; continue;
    }
    const [cx, cz] = centroid(room.polygon);
    const n = ringCount.get(room.id) ?? 0;
    ringCount.set(room.id, n + 1);
    const angle = n * 2.399963; // golden angle keeps new lamps apart
    const r = n === 0 ? 0 : 0.55 + 0.25 * Math.sqrt(n);
    const fixture: Fixture = {
      id: `f-${light.id.slice(0, 8)}-${Math.random().toString(36).slice(2, 6)}`,
      kind, roomId: room.id,
      position: [round(cx + Math.cos(angle) * r), HEIGHT[kind], round(cz + Math.sin(angle) * r)],
      hueLightId: light.id,
    };
    next.fixtures.push(fixture); linked.add(light.id); changed = true;
  }
  return { layout: next, changed };
}

/** Starting point for a real home: the demo geometry with every demo link removed. */
export function unlinkedCopy(layout: HomeLayout): HomeLayout {
  const next = structuredClone(layout);
  next.version = 0;
  next.name = 'My apartment';
  for (const f of next.fixtures) delete f.hueLightId;
  for (const r of next.rooms) delete r.hueRoomId;
  return next;
}

const round = (n: number) => Math.round(n * 100) / 100;
