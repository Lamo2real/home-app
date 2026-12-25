/**
 * What dresses the walls, worked out from the plan (docs/MATERIALS.md "On the walls"): skirting, door frames and
 * leaves, window boards, radiators, curtains, switches, sockets, tiles and a few pictures, each only where nothing is
 * in its way. Pure: numbers in, numbers out (web/test/wall-plan.test.ts); wall-dressing.ts draws it.
 *
 * Everything is in a wall's own frame, as buildWalls has it: x along it from its first end, `s` the side (1 is its own
 * +z), heights from the floor. It dresses the drawing only: nothing here is in the plan, picked, measured or walked into.
 */
import type { HomeLayout, LayoutRoom, Opening, Wall } from '../../../../shared/contract';
import { furnitureParts } from '../../lib/catalog';
import type { Scene, Seen } from './mirror';
import { DOOR_DEFAULTS, pointInPolygon, WALL_DEFAULTS } from '../../lib/layout-edit';
import { doorsOut, OUTSIDE_WALL } from '../../lib/walk';
import { without, type Span } from './context';

export type Side = 1 | -1;
/** Something close to a wall: the piece of the wall behind it, m. */
export type Near = { x0: number; x1: number; y0: number; y1: number };
export type Item =
  | { k: 'skirt'; s: Side; x0: number; x1: number }
  /** Boards round an opening on one side of the wall. */
  | { k: 'casing'; s: Side; x0: number; x1: number; y0: number; y1: number }
  /** The inside of a doorway: its two posts and head, and the strip on the floor. */
  | { k: 'lining'; x0: number; x1: number; y1: number; sill: boolean }
  /** A door standing open, flat along the wall. `hinge`: the end it hangs at. */
  | { k: 'leaf'; s: Side; x0: number; x1: number; y1: number; hinge: 'x0' | 'x1' }
  | { k: 'board'; s: Side; x0: number; x1: number; y: number }
  | { k: 'radiator'; s: Side; x0: number; x1: number; y0: number; y1: number }
  /** `mid`: where it is held between its two ends, over the wall between two windows. */
  | { k: 'rod'; s: Side; x0: number; x1: number; y: number; mid?: number[] }
  | { k: 'curtain'; s: Side; x0: number; x1: number; y0: number; y1: number }
  | { k: 'switch'; s: Side; x: number; y: number }
  | { k: 'socket'; s: Side; x: number; y: number }
  /** Tiles; `by`: what stands close to them, so that less light gets in there. */
  | { k: 'tiles'; s: Side; x0: number; x1: number; y0: number; y1: number; by?: Near[] }
  /** A shelf in a bathroom, `w` wide, its foot at `y`, with a towel on the rail under it. */
  | { k: 'ledge'; s: Side; x: number; y: number; w: number }
  | { k: 'art'; s: Side; x: number; y: number; w: number; h: number; n: number }
  | { k: 'mirror'; s: Side; x: number; y: number; w: number; h: number; room: Scene }
  | { k: 'towels'; s: Side; x: number; y: number }
  | { k: 'coats'; s: Side; x: number; w: number; y: number };

const DEG = Math.PI / 180;
const cm = (n: number) => Math.round(n * 1000) / 1000;
/** A casing's board is this wide; a skirting stops at it. */
export const CASING = 0.066;
/** The widest doorway with a door in it; a wider one is an open passage. */
const LEAF_MAX = 1.05;
const WET = new Set<LayoutRoom['archetype']>(['bathroom', 'toilet']);
/** Two rods nearer to each other than this are one, metres. */
const ONE_ROD = 0.25;
const CURTAINS = new Set<LayoutRoom['archetype']>(['living_room', 'dining', 'bedroom', 'kids_bedroom', 'office']);
/** Rooms you sit in: more than one wall of theirs has a picture. */
const SITTING = new Set<LayoutRoom['archetype']>(['living_room', 'dining']);
/** Rooms a door opens into, before the ones it opens out to. */
const PRIVATE = new Set<LayoutRoom['archetype']>(['bedroom', 'kids_bedroom', 'office', 'closet', 'storage']);

type Way = { x0: number; x1: number; y0: number; y1: number; near: number; kind: string };
type Face = {
  s: Side;
  rooms: { x0: number; x1: number; room: LayoutRoom }[];
  /** What stands or hangs along it, and how far from the wall's face its nearest part is. */
  ways: Way[];
};
type Frame = { w: Wall; index: number; len: number; t: number; h: number; ux: number; uz: number; outer: boolean; openings: (Opening & { x0: number; x1: number; y0: number; y1: number })[]; faces: [Face, Face] };

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const point = (p: unknown): p is [number, number] => Array.isArray(p) && fin(p[0]) && fin(p[1]);

function frameOf(w: Wall, index: number, layout: HomeLayout): Frame | null {
  if (!point(w.a) || !point(w.b)) return null;
  const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  if (!(len > 0.05)) return null;
  const ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len, t = fin(w.thickness) && w.thickness > 0 ? w.thickness : WALL_DEFAULTS.thickness;
  const h = fin(w.height) && w.height > 0 ? w.height : WALL_DEFAULTS.height;
  const to = (p: readonly [number, number]) => { const dx = p[0] - w.a[0], dz = p[1] - w.a[1]; return [dx * ux + dz * uz, dz * ux - dx * uz] as const; };
  const openings = (w.openings ?? []).filter((o) => fin(o.at) && fin(o.width) && o.width > 0.05).map((o) => ({
    ...o, x0: o.at - o.width / 2, x1: o.at + o.width / 2, y0: o.kind === 'window' ? o.sill ?? 0.45 : 0, y1: Math.min(h, o.head ?? (o.kind === 'door' ? DOOR_DEFAULTS.head : 2.15)),
  }));
  const face = (s: Side): Face => {
    // Where rooms begin and end along it: at their corners.
    const cuts = [0, len], ways: Way[] = [];
    for (const r of layout.rooms) for (const p of r.polygon ?? []) if (point(p)) { const [x, z] = to(p); if (x > 0.01 && x < len - 0.01 && Math.abs(z) < t / 2 + 0.4) cuts.push(x); }
    cuts.sort((a, b) => a - b);
    const rooms: Face['rooms'] = [];
    for (let i = 1; i < cuts.length; i++) {
      const x0 = cuts[i - 1]!, x1 = cuts[i]!, mid = (x0 + x1) / 2, off = s * (t / 2 + 0.12);
      if (x1 - x0 < 0.02) continue;
      const room = layout.rooms.find((r) => r.polygon?.length >= 3 && pointInPolygon([w.a[0] + ux * mid - uz * off, w.a[1] + uz * mid + ux * off], r.polygon));
      if (!room) continue;
      const last = rooms[rooms.length - 1];
      if (last && last.room === room && x0 - last.x1 < 0.03) last.x1 = x1;
      else rooms.push({ x0, x1, room });
    }
    for (const f of layout.furniture) {
      if (!f.position || ![f.position[0], f.position[2]].every(fin) || f.kind === 'rug') continue;
      const a = (fin(f.rotation) ? f.rotation : 0) * DEG, c = Math.cos(a), q = Math.sin(a), base = fin(f.position[1]) ? f.position[1] : 0;
      for (const p of furnitureParts(f)) {
        const at = [-1, 1].flatMap((i) => [-1, 1].map((j) => { const lx = p.x + i * p.hw, lz = p.z + j * p.hd; return to([f.position[0] + lx * c + lz * q, f.position[2] - lx * q + lz * c]); }));
        const xs = at.map((v) => v[0]), zs = at.map((v) => v[1] * s);
        // On this side: its middle is. Something let into the wall a little (a cupboard against its middle line) counts.
        if (Math.max(...zs) + Math.min(...zs) <= 0) continue;
        ways.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: base + p.y0, y1: base + p.y1, near: Math.min(...zs) - t / 2, kind: f.kind });
      }
    }
    for (const l of layout.fixtures) {
      if (l.kind !== 'wall') continue;
      const [x, z] = to([l.position[0], l.position[2]]);
      if (Math.abs(z * s - t / 2) < 0.25) ways.push({ x0: x - 0.2, x1: x + 0.2, y0: l.position[1] - 0.3, y1: l.position[1] + 0.3, near: 0, kind: 'lamp' });
    }
    // Walls that meet this one here.
    for (const [i, o] of layout.walls.entries()) {
      if (i === index || !point(o.a) || !point(o.b)) continue;
      const [ax, az] = to(o.a), [bx, bz] = to(o.b), half = (fin(o.thickness) && o.thickness > 0 ? o.thickness : WALL_DEFAULTS.thickness) / 2;
      if (Math.abs(bz - az) < 0.05 || Math.min(az * s, bz * s) > t / 2 + 0.1 || Math.max(az * s, bz * s) < t / 2 + 0.1) continue;
      const k = (s * (t / 2) - az) / (bz - az), x = ax + (bx - ax) * Math.min(1, Math.max(0, k));
      ways.push({ x0: x - half, x1: x + half, y0: 0, y1: h, near: 0, kind: 'wall' });
    }
    return { s, rooms, ways };
  };
  return { w, index, len, t, h, ux, uz, outer: t >= OUTSIDE_WALL, openings, faces: [face(1), face(-1)] };
}

/** The free stretches of a face between two heights: rooms' spans without openings and without what is nearer than `reach`. */
function free(f: Frame, face: Face, y0: number, y1: number, reach: number, least: number, room?: LayoutRoom): Span[] {
  const cuts: Span[] = [
    ...f.openings.filter((o) => o.y0 < y1 && o.y1 > y0).map((o): Span => [o.x0 - CASING - 0.02, o.x1 + CASING + 0.02]),
    ...face.ways.filter((b) => b.near < reach && b.y0 < y1 && b.y1 > y0).map((b): Span => [b.x0, b.x1]),
  ];
  return face.rooms.filter((r) => !room || r.room === room).flatMap((r) => without([r.x0, r.x1], cuts, least));
}

const inside = (spans: readonly Span[], x0: number, x1: number) => spans.some(([a, b]) => a <= x0 + 1e-6 && b >= x1 - 1e-6);

const roomAt = (c: Face, at: number) => c.rooms.find((r) => r.x0 < at && r.x1 > at)?.room;
/** Bedrooms and the like first: a door opens into those. */
const inwards = (sides: readonly Face[], at: number) => {
  const own = (c: Face) => Number(PRIVATE.has(roomAt(c, at)!.archetype));
  return [...sides].sort((a, b) => own(b) - own(a));
};

/** The door of a doorway, standing open against the wall beside it, on the side where there is room; null: there is none. */
function hang(f: Frame, sides: readonly Face[], o: Frame['openings'][number]) {
  const wide = o.width - 0.02;
  for (const c of inwards(sides, o.at)) {
    const spots = free(f, c, 0.02, o.y1, 0.12, wide), left: Span = [o.x0 - CASING - 0.02 - (wide - CASING), o.x0 - CASING - 0.02], right: Span = [o.x1 + CASING + 0.02, o.x1 + CASING + 0.02 + (wide - CASING)];
    const at = inside(spots, ...right) ? 'x0' : inside(spots, ...left) ? 'x1' : null;
    if (!at) continue;
    const x0 = at === 'x0' ? o.x1 + 0.012 : o.x0 - 0.012 - wide, item: Item = { k: 'leaf', s: c.s, x0: cm(x0), x1: cm(x0 + wide), y1: cm(o.y1 - 0.012), hinge: at };
    return { item, takes: { x0, x1: x0 + wide, y0: 0, y1: o.y1 }, face: c };
  }
  return null;
}

/** How a door turns, for the Plan. `s`: 1 to the left of a→b, -1 to the right. `hinge`: the end it hangs at ('x0' is nearer a). `two`: a pair, one at each end. */
export type DoorSwing = { s: Side; hinge: 'x0' | 'x1'; two: boolean };
/**
 * The way every door turns, by `wall-opening`: the doors of the 3D home, so the Plan shows the same ones
 * (docs/LAYOUT-EDITOR.md "How it looks"). Not in it: a wide doorway inside the home, which is an open passage. Where the
 * 3D home has no room for a door to stand open, and for the ones that lead out, the way that meets the least.
 */
export function doorSwings(layout: HomeLayout): Map<string, DoorSwing> {
  const out = new Map<string, DoorSwing>(), shut = doorsOut(layout);
  layout.walls.forEach((w, index) => {
    if (!w.openings?.some((o) => o.kind === 'door')) return;
    const f = frameOf(w, index, layout);
    if (!f) return;
    w.openings.forEach((raw, i) => {
      const o = f.openings.find((q) => q.kind === 'door' && q.at === raw.at && q.width === raw.width);
      if (raw.kind !== 'door' || !o) return;
      const inner = !f.outer && !shut.has(raw), sides = f.faces.filter((c) => roomAt(c, o.at));
      if (inner && o.width > LEAF_MAX) return;
      const leaf = inner ? hang(f, sides, o) : null;
      if (leaf) {
        const { item, takes, face } = leaf;
        face.ways.push({ ...takes, near: 0, kind: 'leaf' });
        if (item.k === 'leaf') out.set(`${index}-${i}`, { s: item.s, hinge: item.hinge, two: false });
        return;
      }
      const two = o.width > 1.3, deep = two ? o.width / 2 : o.width;
      // What a turning door meets on that side: how much of its way things take, the more the nearer they are to its hinge.
      const meets = (c: Face, hinge: 'x0' | 'x1') => c.ways.filter((b) => b.y0 < 2 && b.y1 > 0.02 && b.near < deep).reduce((sum, b) => {
        const wide = Math.min(b.x1, o.x1) - Math.max(b.x0, o.x0), from = hinge === 'x0' ? Math.max(b.x0, o.x0) - o.x0 : o.x1 - Math.min(b.x1, o.x1);
        return wide > 0 ? sum + wide * (deep - Math.max(0, b.near)) * (1.5 - from / o.width) : sum;
      }, 0);
      const ways = inwards(sides, o.at).flatMap((c) => (['x0', 'x1'] as const).map((hinge) => ({ s: c.s, hinge, two, k: meets(c, hinge) })));
      const best = ways.length ? ways.reduce((a, b) => (b.k < a.k - 1e-6 ? b : a)) : { s: 1 as Side, hinge: 'x0' as const, two };
      out.set(`${index}-${i}`, { s: best.s, hinge: best.hinge, two });
    });
  });
  return out;
}

/** Everything on every wall, by the wall's index in the layout. */
export function dressingPlan(layout: HomeLayout): Map<number, Item[]> {
  const out = new Map<number, Item[]>(), frames = layout.walls.map((w, i) => frameOf(w, i, layout)).filter((f) => f !== null);
  const shut = doorsOut(layout);
  for (const f of frames) out.set(f.index, []);
  /** Puts something up, and keeps its place from what comes later. */
  const put = (f: Frame, item: Item, taken?: Omit<Way, 'near' | 'kind'>) => {
    out.get(f.index)!.push(item);
    if (taken && 's' in item) f.faces[item.s === 1 ? 0 : 1].ways.push({ ...taken, near: 0, kind: item.k });
  };
  const doors = (f: Frame) => f.openings.filter((o) => o.kind === 'door');

  for (const f of frames) {
    // ---------- doorways ----------
    for (const o of doors(f)) {
      const sides = f.faces.filter((c) => c.rooms.some((r) => r.x0 < o.at && r.x1 > o.at)), y1 = cm(o.y1);
      if (!sides.length || o.y1 < 1.5) continue;
      const roomOf = (c: Face) => roomAt(c, o.at)!;
      put(f, { k: 'lining', x0: cm(o.x0), x1: cm(o.x1), y1, sill: sides.length < 2 || roomOf(sides[0]!).floor !== roomOf(sides[1]!).floor });
      for (const c of sides) put(f, { k: 'casing', s: c.s, x0: cm(o.x0), x1: cm(o.x1), y0: 0, y1 });
      if (o.width > LEAF_MAX || f.outer || [...shut.keys()].some((q) => q.at === o.at && f.w.openings!.includes(q))) continue;
      const leaf = hang(f, sides, o);
      if (leaf) put(f, leaf.item, leaf.takes);
    }

    // ---------- windows ----------
    for (const o of f.openings) if (o.kind === 'window' && o.y1 - o.y0 > 0.2) for (const c of f.faces) {
      const here = c.rooms.find((r) => r.x0 < o.at && r.x1 > o.at);
      if (!here) continue;
      const { room } = here, x0 = Math.max(o.x0, here.x0), x1 = Math.min(o.x1, here.x1);
      put(f, { k: 'casing', s: c.s, x0: cm(o.x0), x1: cm(o.x1), y0: cm(o.y0), y1: cm(o.y1) });
      put(f, { k: 'board', s: c.s, x0: cm(o.x0), x1: cm(o.x1), y: cm(o.y0) });
      if (!f.outer) continue;
      const wet = WET.has(room.archetype), top = o.y0 - 0.12, bottom = 0.09;
      if (!wet && top - bottom >= 0.16 && room.archetype !== 'balcony') {
        const w = Math.min(1.8, (o.x1 - o.x0) * 0.86), high = Math.min(0.6, top - bottom);
        const spot: Span = [o.at - w / 2, o.at + w / 2];
        if (w >= 0.4 && inside(free(f, c, 0, top, 0.13, w), ...spot)) put(f, { k: 'radiator', s: c.s, x0: cm(spot[0]), x1: cm(spot[1]), y0: cm(top - high), y1: cm(top) }, { x0: spot[0], x1: spot[1], y0: 0, y1: top });
      }
      if (CURTAINS.has(room.archetype) && o.y1 > 1.6) {
        const rod = Math.min(f.h - 0.06, o.y1 + 0.13), w = Math.min(0.36, Math.max(0.2, (o.x1 - o.x0) * 0.2)), hung: Span[] = [];
        for (const side of [-1, 1] as const) {
          const edge = side < 0 ? o.x0 : o.x1, near = edge - side * 0.05;
          let far = edge + side * (w - 0.05);
          // Not into the corner, nor through a wall that meets this one there.
          for (const b of [{ x0: -9, x1: here.x0 + 0.02 }, { x0: here.x1 - 0.02, x1: f.len + 9 }, ...c.ways.filter((q) => q.kind === 'wall')]) {
            if (side < 0 && b.x1 <= edge + 0.001) far = Math.max(far, b.x1 + 0.012);
            if (side > 0 && b.x0 >= edge - 0.001) far = Math.min(far, b.x0 - 0.012);
          }
          const a = Math.min(near, far), b = Math.max(near, far);
          if (b - a < 0.13) continue;
          const by = c.ways.filter((q) => q.kind !== 'wall' && q.near < 0.12 && q.x0 < b - 0.03 && q.x1 > a + 0.03 && q.kind !== 'radiator');
          if (by.some((q) => q.y1 > 1.5)) continue;
          // Behind a bed or a bedside table it hangs to the floor; where a desk or a worktop meets the wall it ends on it.
          const tops = by.filter((q) => q.near < 0.05 && q.y1 > 0.6 && q.kind !== 'bed').map((q) => q.y1 + 0.012);
          put(f, { k: 'curtain', s: c.s, x0: cm(a), x1: cm(b), y0: cm(Math.max(0.012, ...tops)), y1: cm(rod - 0.015) }, { x0: a, x1: b, y0: 0, y1: rod });
          hung.push([a, b]);
        }
        if (hung.length) {
          // The rod runs over the whole window, but never into a wardrobe or a corner.
          let a = Math.min(x0 - 0.04, ...hung.map((q) => q[0] - 0.03)), b = Math.max(x1 + 0.04, ...hung.map((q) => q[1] + 0.03));
          for (const q of c.ways) if (q.kind !== 'curtain' && q.near < 0.12 && q.y1 > rod - 0.05 && q.y0 < rod) { if (q.x1 < o.at) a = Math.max(a, q.x1); if (q.x0 > o.at) b = Math.min(b, q.x0); }
          put(f, { k: 'rod', s: c.s, x0: cm(Math.max(a, here.x0 + 0.01)), x1: cm(Math.min(b, here.x1 - 0.01)), y: cm(rod) });
        }
      }
    }
  }

  // Two windows side by side share one rod, held once more where they meet: never two ends and two brackets in one place.
  for (const list of out.values()) {
    const rods = list.filter((i) => i.k === 'rod').sort((a, b) => a.s - b.s || a.x0 - b.x0);
    for (let i = 1, last = rods[0]; i < rods.length; i++) {
      const next = rods[i]!;
      if (!last || last.s !== next.s || Math.abs(last.y - next.y) > 0.02 || next.x0 - last.x1 > ONE_ROD) { last = next; continue; }
      last.mid = [...(last.mid ?? []), cm((last.x1 + next.x0) / 2)];
      last.x1 = Math.max(last.x1, next.x1);
      list.splice(list.indexOf(next), 1);
    }
  }

  // ---------- the wet rooms ----------
  for (const f of frames) for (const c of f.faces) for (const r of c.rooms) {
    if (WET.has(r.room.archetype)) tile(f, c.s, r.x0, r.x1, 0, f.h, put);
  }
  // ---------- a kitchen's worktops: tiles from the top to the cupboards ----------
  for (const f of frames) for (const c of f.faces) for (const b of [...c.ways]) {
    if (b.kind !== 'counter' || b.y0 > 0.3 || b.near > 0.12) continue;
    const r = c.rooms.find((q) => q.x0 < (b.x0 + b.x1) / 2 && q.x1 > (b.x0 + b.x1) / 2);
    // Two runs that meet in a corner have one row of tiles: a finger's breadth between them would be a black slit.
    const next = c.ways.find((q) => q !== b && q.kind === 'counter' && q.x0 > b.x1 && q.x0 - b.x1 < 0.06 && Math.abs(q.y1 - b.y1) < 0.02);
    if (r && !WET.has(r.room.archetype) && b.y1 < 1.3) tile(f, c.s, Math.max(b.x0, r.x0), Math.min(next?.x0 ?? b.x1, r.x1), b.y1, 1.53, put);
  }

  for (const f of frames) for (const c of f.faces) for (const r of c.rooms) {
    if (r.room.archetype === 'balcony') continue;
    // ---------- skirting: everywhere but at doorways and on tiled walls ----------
    if (!WET.has(r.room.archetype)) for (const [x0, x1] of without([r.x0, r.x1], doors(f).map((o): Span => [o.x0 - CASING, o.x1 + CASING]), 0.03)) put(f, { k: 'skirt', s: c.s, x0: cm(x0), x1: cm(x1) });
    // ---------- a switch beside each door, a socket low on a long wall ----------
    for (const o of doors(f)) {
      if (o.at < r.x0 || o.at > r.x1) continue;
      const spots = free(f, c, 0.9, 1.2, 0.1, 0.1, r.room), at = [o.x1 + CASING + 0.09, o.x0 - CASING - 0.09].find((x) => inside(spots, x - 0.045, x + 0.045));
      if (at !== undefined) put(f, { k: 'switch', s: c.s, x: cm(at), y: 1.05 }, { x0: at - 0.08, x1: at + 0.08, y0: 0.9, y1: 1.2 });
    }
    if (r.x1 - r.x0 > 1.8 && !WET.has(r.room.archetype)) {
      const spot = free(f, c, 0.12, 0.35, 0.03, 0.4, r.room)[0];
      if (spot) put(f, { k: 'socket', s: c.s, x: cm(spot[0] + 0.22), y: 0.24 });
    }
  }

  // ---------- one or two things of each room's own ----------
  for (const room of layout.rooms) {
    const faces = frames.flatMap((f) => f.faces.filter((c) => c.rooms.some((r) => r.room === room)).map((c) => ({ f, c })));
    const best = (y0: number, y1: number, reach: number, least: number, near?: (f: Frame, x: number, s: Side) => number) => {
      let found: { f: Frame; c: Face; span: Span; score: number } | null = null;
      for (const { f, c } of faces) for (const span of free(f, c, y0, y1, reach, least, room)) {
        const score = Math.min(3, span[1] - span[0]) - (near?.(f, (span[0] + span[1]) / 2, c.s) ?? 0);
        if (!found || score > found.score + 1e-6) found = { f, c, span, score };
      }
      return found;
    };
    const place = (f: Frame, x: number): [number, number] => [f.w.a[0] + f.ux * x, f.w.a[1] + f.uz * x];
    const away = (kind: string) => {
      const them = layout.furniture.filter((q) => q.kind === kind && q.roomId === room.id && q.position);
      return them.length ? (f: Frame, x: number) => Math.min(...them.map((q) => { const p = place(f, x); return Math.hypot(p[0] - q.position[0], p[1] - q.position[2]); })) : null;
    };
    if (WET.has(room.archetype)) {
      // A mirror over the basin, unless one is on the plan; a rail with towels where there is room.
      const has = layout.furniture.some((q) => q.kind === 'mirror' && q.roomId === room.id);
      for (const { f, c } of has ? [] : faces) for (const b of [...c.ways]) {
        if (b.kind !== 'sink' || b.near > 0.12) continue;
        const w = Math.min(0.6, b.x1 - b.x0), x = (b.x0 + b.x1) / 2, y = b.y1 + 0.32, h = 0.8; // so high that there is clear glass over the head of who stands before it
        if (inside(free(f, c, y, y + h, 0.1, w), x - w / 2, x + w / 2)) put(f, { k: 'mirror', s: c.s, x: cm(x), y: cm(y), w: cm(w), h, room: sceneOf(f, c.s, x, y + h / 2, room, layout) }, { x0: x - w / 2, x1: x + w / 2, y0: y, y1: y + h });
      }
      const rail = best(0.7, 1.5, 0.3, 0.62);
      if (rail) put(rail.f, { k: 'towels', s: rail.c.s, x: cm((rail.span[0] + rail.span[1]) / 2), y: 1.35 }, { x0: rail.span[0], x1: rail.span[1], y0: 0.7, y1: 1.5 });
      const ledge = best(0.95, 1.75, 0.3, 0.75);
      if (ledge) { const x = (ledge.span[0] + ledge.span[1]) / 2, w = Math.min(0.72, ledge.span[1] - ledge.span[0] - 0.1); put(ledge.f, { k: 'ledge', s: ledge.c.s, x: cm(x), y: 1.42, w: cm(w) }, { x0: x - w / 2, x1: x + w / 2, y0: 0.9, y1: 1.75 }); }
      continue;
    }
    if (room.archetype === 'hallway') {
      // Coats over the bench, or near the door that leads out.
      const bench = away('bench'), out0 = frames.flatMap((f) => doors(f).filter((o) => [...shut.keys()].some((q) => q.at === o.at && f.w.openings!.includes(q))).map((o) => place(f, o.at)));
      const spot = best(0.6, 1.95, 0.45, 0.8, (f, x) => { const p = place(f, x); return bench ? bench(f, x) * 2 : out0.length ? Math.min(...out0.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1]))) : 0; });
      if (spot) { const w = Math.min(1.1, spot.span[1] - spot.span[0] - 0.1), x = (spot.span[0] + spot.span[1]) / 2; put(spot.f, { k: 'coats', s: spot.c.s, x: cm(x), w: cm(w), y: 1.72 }, { x0: x - w / 2, x1: x + w / 2, y0: 0.6, y1: 1.95 }); }
    }
    if (room.archetype === 'kitchen' || room.archetype === 'balcony' || room.archetype === 'storage' || room.archetype === 'closet') continue;
    const wall = best(1.05, 1.95, 0.3, 0.8);
    if (!wall) continue;
    const len = wall.span[1] - wall.span[0], x = (wall.span[0] + wall.span[1]) / 2, n = len > 2.3 ? 3 : len > 1.5 ? 2 : 1;
    const [w, h] = n === 3 ? [0.42, 0.56] : n === 2 ? [0.5, 0.7] : len > 1.1 ? [0.6, 0.8] : [0.42, 0.56], gap = 0.12;
    for (let i = 0; i < n; i++) {
      const at = x + (i - (n - 1) / 2) * (w + gap);
      put(wall.f, { k: 'art', s: wall.c.s, x: cm(at), y: 1.52, w, h, n: (room.id.length * 7 + room.id.charCodeAt(0) + i) % 6 }, { x0: at - w / 2, x1: at + w / 2, y0: 1, y1: 2 });
    }
    // A big room has more walls than one: smaller pictures on up to two other stretches, over what stands there, away from
    // the first and each other. Two side by side where the stretch is long.
    const floor = Math.abs(room.polygon.reduce((sum, p, i) => { const q = room.polygon[(i + 1) % room.polygon.length]!; return sum + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    if (!SITTING.has(room.archetype) || floor < 22) continue;
    const hung = [place(wall.f, x)], first = (room.id.length * 7 + room.id.charCodeAt(0) + n) % 6;
    let more = 0;
    for (let i = 0; i < 2; i++) {
      const spot = best(1.56, 2.1, 0.3, 0.62, (f, at) => { const p = place(f, at); return 4 * Math.max(0, 1.5 - Math.min(...hung.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])))); });
      if (!spot || spot.score < 0.5) break;
      const mid = (spot.span[0] + spot.span[1]) / 2, two = spot.span[1] - spot.span[0] > 1.15;
      hung.push(place(spot.f, mid));
      for (const at of two ? [mid - 0.27, mid + 0.27] : [mid]) put(spot.f, { k: 'art', s: spot.c.s, x: cm(at), y: 1.83, w: 0.4, h: 0.5, n: (first + more++) % 6 }, { x0: at - 0.2, x1: at + 0.2, y0: 1.5, y1: 2.15 });
    }
  }
  return out;
}

/** Colours the mirror's small picture gives what stands in the room. */
const SEEN: Record<string, string> = { bathtub: '#f1efea', toilet: '#f1efea', shower: '#c9d6da', washing_machine: '#eeede9', cabinet: '#d6cdbf', shelf: '#e0dcd4', plant: '#4f6b3a' };

/** The room as a mirror at `x`, `y` on a face sees it: the far wall, the openings, and what stands in between. */
function sceneOf(f: Frame, s: Side, x: number, y: number, room: LayoutRoom, layout: HomeLayout): Scene {
  // Into the mirror's own frame: x to the right as it faces the room, z from the wall's face into the room.
  const to = (p: readonly number[]): [number, number] => { const dx = p[0]! - f.w.a[0], dz = p[1]! - f.w.a[1]; return [s * (dx * f.ux + dz * f.uz - x), s * (dz * f.ux - dx * f.uz) - f.t / 2]; };
  const corners = room.polygon.filter(point).map(to), xs = corners.map((p) => p[0]), things: Seen[] = [], wet = WET.has(room.archetype);
  const add = (at: [number, number][], y0: number, y1: number, colour: string) => {
    const [x0, x1, z0, z1] = [Math.min(...at.map((p) => p[0])), Math.max(...at.map((p) => p[0])), Math.max(0.15, Math.min(...at.map((p) => p[1]))), Math.max(...at.map((p) => p[1]))];
    if (z1 > z0) things.push({ x0: cm(x0), x1: cm(x1), y0: cm(y0 - y), y1: cm(y1 - y), z0: cm(z0), z1: cm(z1), colour });
  };
  /** Whether a place is in one of this room's own walls. */
  const own = (m: readonly [number, number]) => corners.some((p, i) => {
    const q = corners[(i + 1) % corners.length]!, dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1, u = ((m[0] - p[0]) * dx + (m[1] - p[1]) * dz) / l;
    return u > 0 && u < l && Math.abs((m[0] - p[0]) * dz - (m[1] - p[1]) * dx) / l < 0.2;
  });
  for (const w of layout.walls) for (const o of w.openings ?? []) {
    const len = point(w.a) && point(w.b) ? Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) : 0;
    if (!(len > 0.05) || !fin(o.at) || !fin(o.width)) continue;
    const ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len;
    if (!own(to([w.a[0] + ux * o.at, w.a[1] + uz * o.at]))) continue;
    const door = o.kind === 'door', y0 = door ? 0 : o.sill ?? 0.45, y1 = o.head ?? (door ? DOOR_DEFAULTS.head : 2.15);
    const box = (more: number, off: number) => [-1, 1].flatMap((i) => [-1, 1].map((j) => { const a = o.at + i * (o.width / 2 + more); return to([w.a[0] + ux * a - uz * j * off, w.a[1] + uz * a + ux * j * off]); }));
    add(box(CASING, 0.11), door ? 0 : y0 - CASING, y1 + CASING, '#f3f0ea');
    add(box(0, 0.12), y0, y1, door ? '#a39a8d' : '#cfdbe2');
  }
  for (const q of layout.furniture) {
    if (q.roomId !== room.id || !q.position || !fin(q.position[0]) || !fin(q.position[2]) || q.kind === 'sink' || q.kind === 'rug' || q.kind === 'mirror') continue;
    const a = (fin(q.rotation) ? q.rotation : 0) * DEG, c = Math.cos(a), r = Math.sin(a), base = fin(q.position[1]) ? q.position[1] : 0;
    for (const p of furnitureParts(q)) add([-1, 1].flatMap((i) => [-1, 1].map((j) => { const lx = p.x + i * p.hw, lz = p.z + j * p.hd; return to([q.position[0] + lx * c + lz * r, q.position[2] - lx * r + lz * c]); })), base + p.y0, base + p.y1, SEEN[q.kind] ?? '#b79b7c');
  }
  return {
    x0: cm(Math.min(-0.1, ...xs.map((v) => v + 0.06))), x1: cm(Math.max(0.1, ...xs.map((v) => v - 0.06))), floor: cm(-y), top: cm(Math.max(0.2, f.h - y)), deep: cm(Math.max(0.6, ...corners.map((p) => p[1] - 0.06))),
    wall: wet ? '#dedcd7' : '#ebe4da', ground: wet ? '#9a9b96' : '#9a7b5e', tiled: wet, things,
  };
}

/** Tiles over a stretch of wall, cut round its openings: whole columns between them, and what is over and under each. */
function tile(f: Frame, s: Side, x0: number, x1: number, y0: number, y1: number, put: (f: Frame, i: Item) => void) {
  const by = f.faces[s === 1 ? 0 : 1].ways.filter((b) => b.kind !== 'wall' && b.kind !== 'lamp' && b.near < 0.15 && b.x1 > x0 && b.x0 < x1 && b.y1 > y0 && b.y0 < y1).map((b): Near => ({ x0: cm(b.x0), x1: cm(b.x1), y0: cm(b.y0), y1: cm(b.y1) }));
  const holes = f.openings.filter((o) => o.x1 > x0 && o.x0 < x1 && o.y1 > y0 && o.y0 < y1), add = (a: number, b: number, c: number, d: number) => { if (b - a > 0.01 && d - c > 0.01) put(f, { k: 'tiles', s, x0: cm(a), x1: cm(b), y0: cm(c), y1: cm(d), ...(by.length ? { by } : {}) }); };
  for (const [a, b] of without([x0, x1], holes.map((o): Span => [o.x0, o.x1]), 0.01)) add(a, b, y0, y1);
  for (const o of holes) { const a = Math.max(x0, o.x0), b = Math.min(x1, o.x1); add(a, b, y0, Math.min(y1, o.y0)); add(a, b, Math.max(y0, o.y1), y1); }
}
