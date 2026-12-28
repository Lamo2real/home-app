/**
 * The AI's proposals (centimetres, docs/LAYOUT-IMPORT.md "## API") into the home layout (metres).
 * Pure. Every piece goes in through the editor's own operations (./layout-edit.ts), so it gets the
 * same checks as a piece the owner draws, and stays fully editable afterwards.
 */
import type { FixtureKind, HomeLayout, RoomArchetype } from '../../../shared/contract';
import { ARCHETYPES, catalogItem, fieldApplies, furnitureLabel, isFixtureKind, lampKind, lengthRange, FIXTURE_RANGES } from './catalog';
import {
  addFixture, addFurniture, addOpening, addRoomPolygon, addWall, deleteFixture, deleteFurniture, emptyLayout, newId, restand, WALL_DEFAULTS, type FixtureProps, type Point,
} from './layout-edit';
import { clashes, thingKey } from './clash';
import { tidy } from './fit';
import type { Flag, PlanResult, ProposedFurniture, ProposedLamp, RoomResult } from './layoutImport';

const m = (cm: number) => cm / 100;
const ptM = (p: readonly number[]): Point => [m(p[0]!), m(p[1]!)];

// ---------- the plan ----------

/** What the owner changed on the proposal before "Use this layout". */
export type PlanEdits = {
  /** Proposal wall ids left out. */
  removedWalls?: ReadonlySet<string>;
  /** Proposal room ids left out. */
  removedRooms?: ReadonlySet<string>;
  /** New names and types, by proposal room id. */
  rooms?: Readonly<Record<string, { name?: string; archetype?: RoomArchetype }>>;
};

export type PlanMerge = {
  layout: HomeLayout;
  /** Proposal room id → the layout room id it became. */
  roomIds: Record<string, string>;
  /** How many walls, openings and rooms could not be drawn (too short, too long, bad outline). */
  skipped: number;
};

/**
 * The home from an accepted plan: its walls, doors, windows and rooms, nothing else. Furniture and
 * lamps start empty (the photo tour proposes them; Lumen never guesses them). The name and the
 * home's place on the map stay.
 */
export function planToLayout(base: HomeLayout, plan: PlanResult, edits: PlanEdits = {}, ids: () => string = () => newId('room')): PlanMerge {
  let l: HomeLayout = { ...emptyLayout(base.name), version: base.version, ...(base.site ? { site: { ...base.site } } : {}) };
  let skipped = 0;
  for (const w of plan.walls) {
    if (edits.removedWalls?.has(w.id)) continue;
    const next = addWall(l, ptM(w.a), ptM(w.b), w.thicknessCm ? { thickness: m(w.thicknessCm) } : {});
    if (next === l) { skipped++; continue; }
    l = next;
    const index = l.walls.length - 1;
    for (const o of w.openings ?? []) {
      // The API's atCm is where the opening *starts* (from end a); the layout's `at` is its centre.
      const after = addOpening(l, index, o.kind, m(o.atCm + o.widthCm / 2), {
        width: m(o.widthCm),
        ...(o.kind === 'window' && o.sillCm !== undefined ? { sill: m(o.sillCm) } : {}),
        ...(o.headCm !== undefined ? { head: m(o.headCm) } : {}),
      });
      if (after === l) skipped++; else l = after;
    }
  }
  const roomIds: Record<string, string> = {};
  for (const r of plan.rooms) {
    if (edits.removedRooms?.has(r.id)) continue;
    const edit = edits.rooms?.[r.id] ?? {};
    const archetype = validArchetype(edit.archetype ?? r.archetype);
    const id = ids();
    const next = addRoomPolygon(l, r.polygon.map(ptM), { id, name: edit.name ?? r.name, archetype });
    if (next === l) { skipped++; continue; }
    l = next;
    roomIds[r.id] = id;
  }
  return { layout: { ...l, placeholder: false }, roomIds, skipped };
}

const ARCHETYPE_IDS = new Set<string>(ARCHETYPES.map((a) => a.id));
const validArchetype = (a: string): RoomArchetype => (ARCHETYPE_IDS.has(a) ? (a as RoomArchetype) : 'other');

// ---------- a room's furniture and lamps ----------

/** One proposed piece in the review, as the owner sees and edits it. */
export type ReviewItem =
  | { key: string; type: 'furniture'; accepted: boolean; item: ProposedFurniture; flags: Flag[] }
  | { key: string; type: 'lamp'; accepted: boolean; item: ProposedLamp; flags: Flag[] };

/** The flags that belong to `furniture[i]` / `lamps[i]` (and anything below it). */
export function flagsFor(flags: Flag[] | undefined, list: 'furniture' | 'lamps', index: number): Flag[] {
  const head = `${list}[${index}]`;
  return (flags ?? []).filter((f) => f.path === head || f.path.startsWith(`${head}.`) || f.path.startsWith(`${head}[`));
}

/** A room result as review items, every one accepted to start with. */
export function reviewItems(result: RoomResult): ReviewItem[] {
  return [
    ...result.furniture.map((item, i): ReviewItem => ({ key: `f:${item.id}:${i}`, type: 'furniture', accepted: true, item, flags: flagsFor(result.flags, 'furniture', i) })),
    ...result.lamps.map((item, i): ReviewItem => ({ key: `l:${item.id}:${i}`, type: 'lamp', accepted: true, item, flags: flagsFor(result.flags, 'lamps', i) })),
  ];
}

/** The flags that are about the whole room (not one item). An item the API left out is flagged on its
 * list (`furniture`, `lamps`, no index), so it shows here too. A flag on one wall, corner or door of the check
 * (`walls[2]`) is left out: its "Check the walls" card says which one (docs/ROOM-PHOTOS.md "Review additions"). */
export const roomFlags = (result: RoomResult) => (result.flags ?? []).filter((f) => !/^(furniture|lamps|walls|corners|features)\[/.test(f.path));

/** Name of a review item: "Bed", "Pendant light". */
export const itemLabel = (it: ReviewItem) => (it.type === 'furniture' ? furnitureLabel(it.item.kind) : lampKind(it.item.kind).label);

const MATERIAL_WORD: Record<string, string> = {
  wood: 'wood', fabric: 'fabric', leather: 'leather', metal: 'metal', glass: 'glass', stone: 'stone', plastic: 'plastic', ceramic: 'ceramic',
};
/** "180 × 210 cm · fabric": the size on the floor, then what it looks made of. */
export function itemSummary(it: ReviewItem): string {
  if (it.type === 'furniture') {
    const [w, , d] = it.item.sizeCm;
    const mat = it.item.material ? ` · ${MATERIAL_WORD[it.item.material] ?? it.item.material}` : '';
    return `${Math.round(w)} × ${Math.round(d)} cm${mat}`;
  }
  return `${Math.round(it.item.position[1])} cm up`;
}

/** The lamp's own v1.5 fields, metres, only those that apply to its kind and are in range. */
function lampProps(l: ProposedLamp): FixtureProps {
  const p: FixtureProps = {};
  const inR = (v: number | undefined, [lo, hi]: readonly [number, number]) => v !== undefined && Number.isFinite(v) && v >= lo && v <= hi;
  if (fieldApplies(l.kind, 'rotation') && inR(l.rotation, [-360, 360])) p.rotation = l.rotation;
  if (fieldApplies(l.kind, 'tilt') && inR(l.tilt, FIXTURE_RANGES.tilt)) p.tilt = l.tilt;
  const lr = lengthRange(l.kind);
  if (lr && l.lengthCm !== undefined && inR(m(l.lengthCm), lr)) p.length = m(l.lengthCm);
  if (fieldApplies(l.kind, 'arms') && inR(l.arms, FIXTURE_RANGES.arms) && Number.isInteger(l.arms)) p.arms = l.arms;
  if (fieldApplies(l.kind, 'heads') && inR(l.heads, FIXTURE_RANGES.heads) && Number.isInteger(l.heads)) p.heads = l.heads;
  return p;
}

export type FillMerge = { layout: HomeLayout; added: number; skipped: number };

/**
 * Adds the accepted furniture and lamps to `roomId`. Positions are plan centimetres, as the API sends
 * them. Things the editor would refuse (an unknown kind, a size out of range) are skipped and counted.
 */
export function applyRoomFill(base: HomeLayout, roomId: string, items: ReviewItem[], ids: { furniture?: () => string; fixture?: () => string } = {}): FillMerge {
  return clearOfEachOther(base, addAccepted(base, roomId, items, ids));
}

function addAccepted(base: HomeLayout, roomId: string, items: ReviewItem[], ids: { furniture?: () => string; fixture?: () => string }): FillMerge {
  let l = base;
  let added = 0, skipped = 0;
  // Furniture first: a table lamp among them stands on its table.
  for (const it of [...items].sort((a, b) => Number(a.type === 'lamp') - Number(b.type === 'lamp'))) {
    if (!it.accepted) continue;
    let next: HomeLayout;
    if (it.type === 'furniture') {
      const f = it.item;
      const [w, h, d] = f.sizeCm;
      next = catalogItem(f.kind)
        ? addFurniture(l, f.kind, [m(f.position[0]), m(f.position[2])], {
          id: ids.furniture?.(), roomId, rotation: f.rotation ?? 0, elevation: m(f.position[1]), size: [m(w), m(h), m(d)],
        })
        : l;
    } else {
      const f = it.item;
      next = isFixtureKind(f.kind)
        ? addFixture(l, f.kind as FixtureKind, [m(f.position[0]), m(f.position[2])], { id: ids.fixture?.(), roomId, height: m(f.position[1]), ...lampProps(f) })
        : l;
    }
    if (next === l) skipped++; else { l = next; added++; }
  }
  return { layout: l, added, skipped };
}

/** How far a thing read from photos is moved to keep it out of a wall or another thing, m. */
const NUDGE_M = 0.6;

/**
 * Nothing read from photos ends inside a wall or inside another thing (lib/clash.ts): it is moved to the nearest clear
 * spot, and left out (counted as skipped) where there is none close by.
 */
function clearOfEachOther(base: HomeLayout, fill: FillMerge): FillMerge {
  const old = new Set([...base.furniture.map((f) => `furniture:${f.id}`), ...base.fixtures.map((f) => `fixture:${f.id}`)]);
  const fresh = new Set([...fill.layout.furniture.map((f) => `furniture:${f.id}`), ...fill.layout.fixtures.map((f) => `fixture:${f.id}`)].filter((k) => !old.has(k)));
  let { layout } = tidy(fill.layout, fresh, NUDGE_M), { added, skipped } = fill;
  for (;;) {
    const c = clashes(layout).find((x) => fresh.has(thingKey(x.a)) || (x.b && fresh.has(thingKey(x.b))));
    if (!c) return { layout, added, skipped };
    const t = c.b && fresh.has(thingKey(c.b)) ? c.b : c.a;
    layout = t.type === 'furniture' ? deleteFurniture(layout, t.id) : deleteFixture(layout, t.id);
    added--;
    skipped++;
  }
}

export type ReplaceMerge = FillMerge & {
  /** Furniture and lamps taken out of the room (lamps not linked to a light). */
  removed: number;
  /** Lamps linked to a light: they stay. */
  kept: number;
  /** Proposed lamps left out because a lamp that stays is already on that spot. */
  already: number;
};

/** A proposed lamp this close (plan metres) to a lamp that stays is the same lamp, seen again. */
const SAME_LAMP_M = 0.5;

/**
 * "Retake photos of this room" (docs/LAYOUT-IMPORT.md "Retake one room"): the room's furniture and its lamps
 * that are not linked to a light are taken out, then the accepted items go in as applyRoomFill adds them.
 * A lamp linked to a light (`hueLightId`) always stays, and a proposed lamp on the same spot as one of
 * those is not added a second time. Other rooms are not touched.
 */
export function replaceRoomFill(base: HomeLayout, roomId: string, items: ReviewItem[], ids: { furniture?: () => string; fixture?: () => string } = {}): ReplaceMerge {
  let l = base;
  let removed = 0;
  for (const f of base.furniture) if (f.roomId === roomId) { l = deleteFurniture(l, f.id); removed++; }
  const linked = base.fixtures.filter((f) => f.roomId === roomId && f.hueLightId);
  for (const f of base.fixtures) if (f.roomId === roomId && !f.hueLightId) { l = deleteFixture(l, f.id); removed++; }
  let already = 0;
  const fresh = items.filter((it) => {
    if (!it.accepted || it.type !== 'lamp') return true;
    const at: Point = [m(it.item.position[0]), m(it.item.position[2])];
    const same = linked.some((f) => Math.hypot(f.position[0] - at[0], f.position[2] - at[1]) <= SAME_LAMP_M);
    if (same) already++;
    return !same;
  });
  const added = addAccepted(l, roomId, fresh, ids);
  // A kept lamp that stood on a table stands on the one read where it was; only then is anything moved clear.
  const stood = linked.reduce((out, f) => (f.standsOn === undefined ? out : restand(out, f.id)), added.layout);
  const fill = clearOfEachOther(l, { ...added, layout: stood });
  return { ...fill, removed, kept: linked.length, already };
}

/**
 * True when the room already has things a room read would replace: furniture, or lamps not linked to a light
 * (docs/ROOM-PHOTOS.md: applying such a room asks "Replace the furniture in …?" first).
 */
export function roomHasFill(l: HomeLayout, roomId: string): boolean {
  return l.furniture.some((f) => f.roomId === roomId) || l.fixtures.some((f) => f.roomId === roomId && !f.hueLightId);
}

/** An item with one field changed (the review's "tap to fix"). Pure, for the review screen. */
export function patchItem(it: ReviewItem, patch: Partial<ProposedFurniture> | Partial<ProposedLamp>): ReviewItem {
  return { ...it, item: { ...it.item, ...patch } } as ReviewItem;
}

// ---------- the room read ----------

const segDist = (p: Point, a: Point, b: Point) => {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
};

/**
 * The ceiling height to send with a room read (`ceilingCm`), so the API does not clamp lamps to its
 * 250 cm default in a taller room: the highest wall along the room's outline (any wall when none lies
 * on it, the default wall height when there are none), whole cm, 200 to 500.
 */
export function roomCeilingCm(layout: HomeLayout, roomId: string): number {
  const room = layout.rooms.find((r) => r.id === roomId);
  const poly = (room?.polygon ?? []) as Point[];
  const NEAR = 0.3; // half a thick wall: the outline runs along a wall's centre line or its face
  const onOutline = (p: Point) => poly.some((a, i) => segDist(p, a, poly[(i + 1) % poly.length]!) <= NEAR);
  const height = (w: HomeLayout['walls'][number]) => w.height ?? WALL_DEFAULTS.height;
  const own = layout.walls.filter((w) => poly.length > 2 && onOutline(w.a as Point) && onOutline(w.b as Point));
  const walls = own.length ? own : layout.walls;
  const top = walls.length ? Math.max(...walls.map(height)) : WALL_DEFAULTS.height;
  return Math.min(500, Math.max(200, Math.round(top * 100)));
}
