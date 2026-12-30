/**
 * Many things at once on the Plan (docs/LAYOUT-EDITOR.md "Many at once"): pick by box, all, or all
 * of a kind; move, delete, copy, cut and paste many; "Line these up" and "Space these evenly". Pure:
 * every op takes a layout and returns a new one (the same object when nothing changed).
 */
import type { Fixture, Furniture, HomeLayout, LayoutRoom, Wall } from '../../../shared/contract';
import {
  deleteElement, elementBounds, elementExists, LIMITS, moveFixture, moveFurniture, newId, r6, restand, sameRef, translate,
  withWindowIds, type ElementRef, type Point,
} from './layout-edit';
import { fixtureLineEnds } from './snap';

export type Box = [number, number, number, number];

const touch = (l: HomeLayout, patch: Partial<HomeLayout>): HomeLayout => ({ ...l, ...patch, placeholder: false });

/** A stable key for a ref, for sets and React keys. */
export const refKey = (r: ElementRef) => JSON.stringify(r);

/** The plan box of one thing as it is drawn (a strip or track its full length). */
export function boundsOf(l: HomeLayout, ref: ElementRef): Box | null {
  if (ref.type === 'fixture') {
    const f = l.fixtures.find((x) => x.id === ref.id);
    if (f && (f.kind === 'strip' || f.kind === 'track')) {
      const [a, b] = fixtureLineEnds(f);
      return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    }
  }
  return elementBounds(l, ref);
}

/** The box round all of them, or null when none exists. */
export function unionBounds(l: HomeLayout, refs: ElementRef[]): Box | null {
  let out: Box | null = null;
  for (const r of refs) {
    const b = boundsOf(l, r);
    if (!b) continue;
    out = out ? [Math.min(out[0], b[0]), Math.min(out[1], b[1]), Math.max(out[2], b[2]), Math.max(out[3], b[3])] : b;
  }
  return out;
}

/** Adds `ref` when it is not there, takes it away when it is (Shift or Cmd click). */
export function toggleRef(refs: ElementRef[], ref: ElementRef): ElementRef[] {
  return refs.some((r) => sameRef(r, ref)) ? refs.filter((r) => !sameRef(r, ref)) : [...refs, ref];
}

/** Every ref in the layout that can be picked. Doors and windows go with their walls, so they are left out. */
export function allRefs(l: HomeLayout): ElementRef[] {
  return [
    ...l.walls.map((_, index): ElementRef => ({ type: 'wall', index })),
    ...l.rooms.map((r): ElementRef => ({ type: 'room', id: r.id })),
    ...l.furniture.map((f): ElementRef => ({ type: 'furniture', id: f.id })),
    ...l.fixtures.map((f): ElementRef => ({ type: 'fixture', id: f.id })),
  ];
}

/**
 * What a box drawn on the plan picks: everything wholly inside it, like draw.io. Rooms only when
 * `rooms` is set (a box drawn over furniture should not also pick the floor it stands on).
 */
export function refsInBox(l: HomeLayout, box: Box, opts: { rooms?: boolean } = {}): ElementRef[] {
  const [x0, y0, x1, y1] = [Math.min(box[0], box[2]), Math.min(box[1], box[3]), Math.max(box[0], box[2]), Math.max(box[1], box[3])];
  const inside = (b: Box | null) => !!b && b[0] >= x0 - 1e-9 && b[1] >= y0 - 1e-9 && b[2] <= x1 + 1e-9 && b[3] <= y1 + 1e-9;
  return allRefs(l).filter((r) => (r.type !== 'room' || opts.rooms) && inside(boundsOf(l, r)));
}

/** Everything of the same kind as `ref`: every wall, every room, every sofa, every ceiling light. */
export function similarRefs(l: HomeLayout, ref: ElementRef): ElementRef[] {
  switch (ref.type) {
    case 'wall': case 'opening': return l.walls.map((_, index) => ({ type: 'wall', index }));
    case 'room': return l.rooms.map((r) => ({ type: 'room', id: r.id }));
    case 'furniture': {
      const kind = l.furniture.find((f) => f.id === ref.id)?.kind;
      return l.furniture.filter((f) => f.kind === kind).map((f) => ({ type: 'furniture', id: f.id }));
    }
    case 'fixture': {
      const kind = l.fixtures.find((f) => f.id === ref.id)?.kind;
      return l.fixtures.filter((f) => f.kind === kind).map((f) => ({ type: 'fixture', id: f.id }));
    }
  }
}

/** Only refs that still exist, once each. A door or window whose wall is also picked goes with the wall. */
export function cleanRefs(l: HomeLayout, refs: ElementRef[]): ElementRef[] {
  const out: ElementRef[] = [];
  for (const r of refs) {
    if (!elementExists(l, r) || out.some((x) => sameRef(x, r))) continue;
    if (r.type === 'opening' && refs.some((x) => x.type === 'wall' && x.index === r.wall)) continue;
    out.push(r);
  }
  return out;
}

/** Without the lamps standing on a piece that is among them: they go with it, and are not moved a second time. */
function withoutRiders(l: HomeLayout, refs: ElementRef[]): ElementRef[] {
  const pieces = new Set(refs.flatMap((r) => (r.type === 'furniture' ? [r.id] : [])));
  return refs.filter((r) => r.type !== 'fixture' || !pieces.has(l.fixtures.find((f) => f.id === r.id)?.standsOn ?? ''));
}

/** Moves them all by the same amount (metres). Walls move on their own: a joint to a wall left behind opens. */
export function translateMany(l: HomeLayout, refs: ElementRef[], dx: number, dz: number): HomeLayout {
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || (dx === 0 && dz === 0)) return l;
  let out = l;
  // Furniture first: a lamp moved with them stands on what is under it once that is in its new place.
  const list = withoutRiders(l, cleanRefs(l, refs)).sort((a, b) => Number(a.type === 'fixture') - Number(b.type === 'fixture'));
  for (const r of list) out = translate(out, r, dx, dz);
  return out;
}

/** Deletes them all. Walls and their doors go from the highest index down, so the others keep theirs. */
export function deleteMany(l: HomeLayout, refs: ElementRef[]): HomeLayout {
  const list = cleanRefs(l, refs);
  const rank = (r: ElementRef) => (r.type === 'opening' ? 0 : r.type === 'wall' ? 1 : 2);
  // Openings first (highest index first), then walls (highest first), then the rest.
  list.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (a.type === 'opening' && b.type === 'opening') return b.wall - a.wall || b.index - a.index;
    if (a.type === 'wall' && b.type === 'wall') return b.index - a.index;
    return 0;
  });
  let out = l;
  for (const r of list) out = deleteElement(out, r);
  return out;
}

// ---------- the clipboard ----------

/** What Copy keeps: deep copies, so later edits never change it. `riders`: lamps that came along with their table. */
export type Clip = { walls: Wall[]; rooms: LayoutRoom[]; furniture: Furniture[]; fixtures: Fixture[]; riders?: string[] };

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * A piece of furniture is copied with the lamps standing on it. `riders: false` (Cut) leaves the unpicked ones: cutting
 * a table leaves its lamps on the floor, as deleting it does, so they are not there twice after Paste.
 */
export function copyRefs(l: HomeLayout, refs: ElementRef[], opts: { riders?: boolean } = {}): Clip | null {
  const list = cleanRefs(l, refs);
  const clip: Clip = { walls: [], rooms: [], furniture: [], fixtures: [] };
  for (const r of list) {
    if (r.type === 'wall') clip.walls.push(clone(l.walls[r.index]!));
    else if (r.type === 'room') clip.rooms.push(clone(l.rooms.find((x) => x.id === r.id)!));
    else if (r.type === 'furniture') clip.furniture.push(clone(l.furniture.find((x) => x.id === r.id)!));
    else if (r.type === 'fixture') clip.fixtures.push(clone(l.fixtures.find((x) => x.id === r.id)!));
  }
  if (opts.riders !== false) {
    const picked = new Set(clip.fixtures.map((f) => f.id)), pieces = new Set(clip.furniture.map((f) => f.id));
    const riders = l.fixtures.filter((f) => f.standsOn !== undefined && pieces.has(f.standsOn) && !picked.has(f.id));
    if (riders.length) { clip.fixtures.push(...riders.map(clone)); clip.riders = riders.map((f) => f.id); }
  }
  return clip.walls.length + clip.rooms.length + clip.furniture.length + clip.fixtures.length ? clip : null;
}

/** How many things a clip holds. */
export const clipSize = (c: Clip | null) => (c ? c.walls.length + c.rooms.length + c.furniture.length + c.fixtures.length : 0);

/**
 * Puts a copy of the clip on the plan, moved by `offset` (metres), with new ids. Returns the new
 * layout and what was added, so the page can pick it. Nothing is added (same layout) when it would
 * go past the plan's limits.
 */
export function pasteClip(l: HomeLayout, clip: Clip, offset: Point, makeId: (prefix: string) => string = newId): { layout: HomeLayout; refs: ElementRef[] } {
  if (
    l.walls.length + clip.walls.length > LIMITS.walls || l.rooms.length + clip.rooms.length > LIMITS.rooms ||
    l.furniture.length + clip.furniture.length > LIMITS.furniture || l.fixtures.length + clip.fixtures.length > LIMITS.fixtures
  ) return { layout: l, refs: [] };
  const [dx, dz] = offset;
  const sh = (p: [number, number]): [number, number] => [r6(p[0] + dx), r6(p[1] + dz)];
  const refs: ElementRef[] = [];
  const walls = clip.walls.map((w, i) => {
    refs.push({ type: 'wall', index: l.walls.length + i });
    const c = clone(w);
    c.a = sh(c.a); c.b = sh(c.b);
    // A window's id is its own (its views are kept under it): the copy gets a new one below.
    if (c.openings) c.openings = c.openings.map((o) => { const n = { ...o }; delete n.id; return n; });
    return c;
  });
  const roomIds = new Map<string, string>();
  const rooms = clip.rooms.map((r) => {
    const id = makeId('room');
    roomIds.set(r.id, id);
    refs.push({ type: 'room', id });
    const c = clone(r);
    delete c.hueRoomId; // one Hue room belongs to one room on the plan
    return { ...c, id, name: `${r.name} (copy)`.slice(0, LIMITS.name), polygon: c.polygon.map(sh) };
  });
  let out = touch(l, { walls: [...l.walls, ...walls], rooms: [...l.rooms, ...rooms] });
  if (walls.some((w) => w.openings?.some((o) => o.kind === 'window'))) out = withWindowIds(out);
  const pieceIds = new Map<string, string>();
  const furniture = clip.furniture.map((f) => { const id = makeId('fu'); pieceIds.set(f.id, id); return { ...clone(f), id, roomId: roomIds.get(f.roomId) ?? f.roomId }; });
  // A lamp on the plan shows one Hue light: the copy starts unlinked. One on a copied table stands on the copy.
  const fixtures = clip.fixtures.map((f) => {
    const c = { ...clone(f), id: makeId('fx'), roomId: roomIds.get(f.roomId) ?? f.roomId };
    delete c.hueLightId; delete c.bulbs;
    const on = f.standsOn === undefined ? undefined : pieceIds.get(f.standsOn);
    if (on) c.standsOn = on;
    return { lamp: c, along: !!on, rider: !!clip.riders?.includes(f.id) };
  });
  out = touch(out, { furniture: [...out.furniture, ...furniture], fixtures: [...out.fixtures, ...fixtures.map((f) => f.lamp)] });
  // Moved with the ops that also work out which room each one now stands in. A table takes its lamps with it.
  for (const f of furniture) { out = moveFurniture(out, f.id, sh([f.position[0], f.position[2]])); refs.push({ type: 'furniture', id: f.id }); }
  for (const { lamp: f, along, rider } of fixtures) {
    // What was not asked for is not picked: it comes with its table.
    if (!rider) refs.push({ type: 'fixture', id: f.id });
    if (along) continue;
    out = moveFixture(out, f.id, sh([f.position[0], f.position[2]]));
    // Its table was not copied: it stands on what is under it now.
    if (f.standsOn !== undefined) out = restand(out, f.id);
  }
  return { layout: out, refs };
}

/**
 * Where a paste may go, best first: a little to the side; and for walls, which would land on what stands inside the ones
 * copied, beside them.
 */
export function pasteOffsets(clip: Clip, step: number): Point[] {
  const near: Point = [0.3 * step, 0.3 * step];
  if (!clip.walls.length) return [near];
  const ends = clip.walls.flatMap((w) => [w.a, w.b]), span = (i: 0 | 1) => (Math.max(...ends.map((p) => p[i])) - Math.min(...ends.map((p) => p[i])) + 0.3) * Math.max(1, step);
  return [near, [span(0), 0], [0, span(1)], [-span(0), 0], [0, -span(1)]];
}

// ---------- line up, space evenly ----------

type Move = [ElementRef, number, number];

/** Each by its own way (worked out on the plan as it was). Lamps last: each stands on what is under it once that is there. */
function moveEach(l: HomeLayout, moves: Move[]): HomeLayout {
  return [...moves].sort((a, b) => Number(a[0].type === 'fixture') - Number(b[0].type === 'fixture'))
    .reduce((out, [r, dx, dz]) => translate(out, r, dx, dz), l);
}

export type AlignMode = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

/**
 * "Line these up": moves each so its left edges (or centres, or right edges; top, middle, bottom on
 * the other axis) line up with the box round them all, like draw.io's Align. Doors and windows stay on
 * their walls, so they are left out.
 */
export function alignMany(l: HomeLayout, refs: ElementRef[], mode: AlignMode): HomeLayout {
  const list = withoutRiders(l, cleanRefs(l, refs)).filter((r) => r.type !== 'opening');
  const all = unionBounds(l, list);
  if (!all || list.length < 2) return l;
  const moves: Move[] = [];
  for (const r of list) {
    const b = boundsOf(l, r)!;
    let dx = 0, dz = 0;
    if (mode === 'left') dx = all[0] - b[0];
    else if (mode === 'right') dx = all[2] - b[2];
    else if (mode === 'centre') dx = (all[0] + all[2]) / 2 - (b[0] + b[2]) / 2;
    else if (mode === 'top') dz = all[1] - b[1];
    else if (mode === 'bottom') dz = all[3] - b[3];
    else dz = (all[1] + all[3]) / 2 - (b[1] + b[3]) / 2;
    moves.push([r, r6(dx), r6(dz)]);
  }
  return moveEach(l, moves);
}

/**
 * "Space these evenly": keeps the first and the last where they are (left to right, or top to
 * bottom) and moves the others so the gaps between them are the same, like draw.io's Distribute.
 * Needs three or more.
 */
export function distributeMany(l: HomeLayout, refs: ElementRef[], axis: 'x' | 'y'): HomeLayout {
  const list = withoutRiders(l, cleanRefs(l, refs)).filter((r) => r.type !== 'opening');
  if (list.length < 3) return l;
  const i0 = axis === 'x' ? 0 : 1, i1 = axis === 'x' ? 2 : 3;
  const items = list.map((r) => ({ r, b: boundsOf(l, r)! })).filter((x) => x.b);
  items.sort((a, b) => (a.b[i0] + a.b[i1]) - (b.b[i0] + b.b[i1]));
  const first = items[0]!, last = items[items.length - 1]!;
  const sizes = items.reduce((s, x) => s + (x.b[i1] - x.b[i0]), 0);
  const gap = (last.b[i1] - first.b[i0] - sizes) / (items.length - 1);
  let at = first.b[i1] + gap;
  const moves: Move[] = [];
  for (const x of items.slice(1, -1)) {
    const d = r6(at - x.b[i0]);
    moves.push([x.r, axis === 'x' ? d : 0, axis === 'y' ? d : 0]);
    at += x.b[i1] - x.b[i0] + gap;
  }
  return moveEach(l, moves);
}

/** "3 things" in plain words: "2 walls and a sofa" is too long for the sheet's title; this counts them. */
export function countWords(refs: ElementRef[]): string {
  return `${refs.length} ${refs.length === 1 ? 'thing' : 'things'}`;
}
