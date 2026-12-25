/**
 * What dresses the walls (docs/MATERIALS.md "On the walls"; engine/furniture/wall-plan.ts): every thing has a free
 * place of its own, on the right side of the right wall, and nothing hangs behind or in front of what the owner put there.
 */
import { describe, expect, it } from 'vitest';
import type { Furniture, HomeLayout, Wall } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { CASING, doorSwings, dressingPlan, type Item } from '../src/engine/furniture/wall-plan';
import { furnitureParts } from '../src/lib/catalog';
import { pointInPolygon } from '../src/lib/layout-edit';
import { doorsOut } from '../src/lib/walk';

const home = demo as unknown as HomeLayout;
/** A room of 5 x 4 m: a wide window in its top wall, a door to a hall in its bottom one. */
const room = (o: Partial<HomeLayout> = {}): HomeLayout => ({
  version: 1, name: 't', placeholder: false, furniture: [], fixtures: [],
  rooms: [
    { id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [5, 0], [5, 4], [0, 4]] },
    { id: 'h', name: 'H', archetype: 'hallway', polygon: [[0, 4], [5, 4], [5, 6], [0, 6]] },
  ],
  walls: [
    { a: [0, 0], b: [5, 0], thickness: 0.3, openings: [{ kind: 'window', at: 2.5, width: 1.6, sill: 0.7, head: 2.1 }] },
    { a: [0, 4], b: [5, 4], thickness: 0.12, openings: [{ kind: 'door', at: 2.5, width: 0.9 }] },
    { a: [0, 0], b: [0, 6], thickness: 0.3 }, { a: [5, 0], b: [5, 6], thickness: 0.3 }, { a: [0, 6], b: [5, 6], thickness: 0.3 },
  ],
  ...o,
});
const put = (kind: string, x: number, z: number, size: [number, number, number], rotation = 0): Furniture => ({ id: `${kind}${x}`, kind, roomId: 'a', position: [x, 0, z], size, rotation });

type Box = { s: number; x0: number; x1: number; y0: number; y1: number; k: string };
/** The place each thing takes on its side of the wall; null for what belongs to the wall itself (skirting, frames, tiles). */
function place(i: Item): Box | null {
  switch (i.k) {
    case 'leaf': return { k: i.k, s: i.s, x0: i.x0, x1: i.x1, y0: 0, y1: i.y1 };
    case 'radiator': case 'curtain': return i;
    case 'switch': case 'socket': return { k: i.k, s: i.s, x0: i.x - 0.05, x1: i.x + 0.05, y0: i.y - 0.05, y1: i.y + 0.05 };
    case 'art': return { k: i.k, s: i.s, x0: i.x - i.w / 2, x1: i.x + i.w / 2, y0: i.y - i.h / 2, y1: i.y + i.h / 2 };
    case 'mirror': return { k: i.k, s: i.s, x0: i.x - i.w / 2, x1: i.x + i.w / 2, y0: i.y, y1: i.y + i.h };
    case 'towels': return { k: i.k, s: i.s, x0: i.x - 0.3, x1: i.x + 0.3, y0: i.y - 0.56, y1: i.y };
    case 'coats': return { k: i.k, s: i.s, x0: i.x - i.w / 2, x1: i.x + i.w / 2, y0: 0.8, y1: i.y };
    default: return null;
  }
}
const over = (a: Omit<Box, 's' | 'k'>, b: Omit<Box, 's' | 'k'>, by = 0.001) => a.x0 < b.x1 - by && a.x1 > b.x0 + by && a.y0 < b.y1 - by && a.y1 > b.y0 + by;
const all = (l: HomeLayout) => [...dressingPlan(l)].flatMap(([wall, items]) => items.map((i) => ({ wall, i })));
const kinds = (l: HomeLayout, wall?: number) => all(l).filter((x) => wall === undefined || x.wall === wall).map((x) => x.i.k);
const len = (w: Wall) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

describe('what dresses the walls', () => {
  it('gives every thing in the sample home a free place of its own, inside a room', () => {
    for (const [n, items] of dressingPlan(home)) {
      const w = home.walls[n]!, L = len(w), ux = (w.b[0] - w.a[0]) / L, uz = (w.b[1] - w.a[1]) / L, t = w.thickness ?? 0.12;
      const boxes = items.map(place).filter((b) => b !== null);
      boxes.forEach((b, i) => {
        for (const c of boxes.slice(i + 1)) expect(b.s === c.s && over(b, c), `${b.k} and ${c.k} on wall ${n}`).toBe(false);
        for (const x of [b.x0 + 0.02, b.x1 - 0.02]) {
          const p: [number, number] = [w.a[0] + ux * x - uz * b.s * (t / 2 + 0.1), w.a[1] + uz * x + ux * b.s * (t / 2 + 0.1)];
          expect(home.rooms.some((r) => pointInPolygon(p, r.polygon)), `${b.k} on wall ${n} hangs in a room`).toBe(true);
        }
        // A curtain hangs beside its window, over a hand's width of it at most; nothing else is before an opening.
        for (const o of w.openings ?? []) {
          const hole = { x0: o.at - o.width / 2 + (b.k === 'curtain' ? 0.051 : 0), x1: o.at + o.width / 2 - (b.k === 'curtain' ? 0.051 : 0), y0: o.kind === 'door' ? 0 : o.sill ?? 0.45, y1: o.head ?? 2.05 };
          expect(over(b, hole), `${b.k} before an opening of wall ${n}`).toBe(false);
        }
      });
    }
  });

  it('puts one open door in each narrow doorway, none in the front door and none in a wide passage', () => {
    const out = [...doorsOut(home).keys()], front = home.walls.findIndex((w) => w.openings?.some((o) => out.includes(o)));
    expect(front).toBeGreaterThanOrEqual(0);
    expect(kinds(home, front)).not.toContain('leaf');
    expect(kinds(home, front)).toContain('casing');
    home.walls.forEach((w, n) => {
      const narrow = (w.openings ?? []).filter((o) => o.kind === 'door' && o.width <= 1.05).length;
      expect(kinds(home, n).filter((k) => k === 'leaf').length).toBeLessThanOrEqual(narrow);
    });
    expect(kinds(room(), 1).filter((k) => k === 'leaf')).toHaveLength(1);
    const wide = room();
    wide.walls[1]!.openings![0]!.width = 1.6;
    expect(kinds(wide, 1)).not.toContain('leaf');
    expect(kinds(wide, 1).filter((k) => k === 'casing')).toHaveLength(2);
  });

  it('a living room window has a board, a radiator under it and a curtain on each side; a kitchen or bathroom one has no curtains', () => {
    expect(kinds(room(), 0).filter((k) => k === 'curtain')).toHaveLength(2);
    expect(kinds(room(), 0)).toEqual(expect.arrayContaining(['casing', 'board', 'radiator', 'rod', 'skirt']));
    for (const archetype of ['kitchen', 'bathroom'] as const) {
      const l = room();
      l.rooms[0]!.archetype = archetype;
      expect(kinds(l, 0)).not.toContain('curtain');
      expect(kinds(l, 0).includes('radiator')).toBe(archetype === 'kitchen');
      expect(kinds(l, 0).includes('tiles')).toBe(archetype === 'bathroom');
      expect(kinds(l, 0).includes('skirt')).toBe(archetype === 'kitchen');
    }
  });

  it('two windows side by side share one rod, held once where they meet', () => {
    const l = room(), o = l.walls[0]!.openings![0]!, two = { ...l, walls: l.walls.map((w, i) => (i ? w : { ...w, openings: [{ ...o, id: 'a', at: 1.2, width: 1.4 }, { ...o, id: 'b', at: 3.3, width: 1.4 }] })) };
    const rods = (dressingPlan(two).get(0) ?? []).filter((i) => i.k === 'rod');
    expect(rods).toHaveLength(1);
    expect(rods[0]!.x0).toBeLessThan(0.8); expect(rods[0]!.x1).toBeGreaterThan(4);
    expect(rods[0]!.mid).toHaveLength(1);
    expect(rods[0]!.mid![0]).toBeCloseTo(2.25, 1);
    expect(kinds(two, 0).filter((k) => k === 'curtain')).toHaveLength(4);
  });

  it('nothing is hung where something of the owner stands against the wall', () => {
    const where = (l: HomeLayout) => all(l).filter((x) => x.i.k === 'art');
    const before = where(room());
    expect(before.length).toBeGreaterThan(0);
    // A tall cupboard all along the wall that had the pictures: they go to another wall, or away.
    const { wall } = before[0]!, w = room().walls[wall]!, along = Math.abs(w.b[0] - w.a[0]) > 0.1;
    const cupboard = along ? put('wardrobe', 2.5, w.a[1] + 0.45, [4.6, 2.2, 0.6]) : put('wardrobe', w.a[0] === 0 ? 0.45 : 4.55, 2, [0.6, 2.2, 3.8]);
    expect(where(room({ furniture: [cupboard] })).some((x) => x.wall === wall)).toBe(false);
    // A desk under the window: no radiator behind it, and the curtains end on its top.
    const desk = room({ furniture: [put('desk', 2.5, 0.51, [2.6, 0.75, 0.7])] });
    expect(kinds(desk, 0)).not.toContain('radiator');
    for (const x of all(desk)) if (x.i.k === 'curtain') expect(x.i.y0).toBeGreaterThan(0.74);
    // A wardrobe beside it: no curtain through that.
    expect(kinds(room({ furniture: [put('wardrobe', 4.2, 0.46, [1.5, 2.2, 0.6])] }), 0).filter((k) => k === 'curtain')).toHaveLength(1);
  });

  it('stands clear of furniture in the sample home', () => {
    for (const { wall, i } of all(home)) {
      const b = place(i), w = home.walls[wall]!;
      if (!b || b.k === 'curtain' || b.k === 'radiator') continue;
      const L = len(w), ux = (w.b[0] - w.a[0]) / L, uz = (w.b[1] - w.a[1]) / L, t = w.thickness ?? 0.12, deep = b.k === 'leaf' ? 0.07 : 0.03;
      for (const f of home.furniture) {
        const a = ((f.rotation ?? 0) * Math.PI) / 180;
        for (const p of furnitureParts(f)) {
          const at = [-1, 1].flatMap((q) => [-1, 1].map((r) => {
            const lx = p.x + q * p.hw, lz = p.z + r * p.hd, x = f.position[0] + lx * Math.cos(a) + lz * Math.sin(a) - w.a[0], z = f.position[2] - lx * Math.sin(a) + lz * Math.cos(a) - w.a[1];
            return [x * ux + z * uz, (z * ux - x * uz) * b.s] as const;
          }));
          const near = Math.min(...at.map((v) => v[1])) - t / 2, far = Math.max(...at.map((v) => v[1])) - t / 2;
          if (near > deep || far < 0) continue;
          const y = f.position[1] || 0;
          expect(over(b, { x0: Math.min(...at.map((v) => v[0])), x1: Math.max(...at.map((v) => v[0])), y0: y + p.y0, y1: y + p.y1 }, 0.01), `${b.k} on wall ${wall} and ${f.id}`).toBe(false);
        }
      }
    }
  });

  it('is worked out from the plan alone: the same plan gives the same, and the plan is not touched', () => {
    const before = JSON.stringify(home);
    expect([...dressingPlan(home)]).toEqual([...dressingPlan(JSON.parse(before) as HomeLayout)]);
    expect(JSON.stringify(home)).toBe(before);
    // A skirting stops at a door's frame.
    const l = room(), door = l.walls[1]!.openings![0]!;
    for (const x of all(l)) if (x.wall === 1 && x.i.k === 'skirt') expect(x.i.x1 <= door.at - door.width / 2 - CASING + 0.001 || x.i.x0 >= door.at + door.width / 2 + CASING - 0.001).toBe(true);
  });

  it('survives an empty plan, half-drawn walls and broken numbers', () => {
    expect(dressingPlan({ ...home, rooms: [], walls: [], furniture: [], fixtures: [] }).size).toBe(0);
    const l = room({ furniture: [{ id: 'x', kind: 'sofa', roomId: 'a', position: [NaN, 0, 1] }, put('counter', 1, 0.4, [0, -1, Infinity])] });
    l.walls.push({ a: [1, 1], b: [1, 1] }, { a: [NaN, 0], b: [1, 0] }, { a: [0, 2], b: [5, 2], openings: [{ kind: 'door', at: NaN, width: 1 }, { kind: 'window', at: 2, width: 40, sill: 3, head: 1 }] });
    for (const { i } of all(l)) for (const v of Object.values(i)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  });
});

describe('how the doors turn on the Plan', () => {
  /** Points of the quarter a door sweeps, in metres on the plan. */
  const sweep = (l: HomeLayout, key: string) => {
    const [wi, oi] = key.split('-').map(Number) as [number, number], w = l.walls[wi]!, o = w.openings![oi]!, turn = doorSwings(l).get(key)!;
    const L = len(w), u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L] as const, n = [-u[1] * turn.s, u[0] * turn.s] as const;
    const from = turn.hinge === 'x0' ? o.at - o.width / 2 : o.at + o.width / 2, way = turn.hinge === 'x0' ? 1 : -1, out: [number, number][] = [];
    for (let r = 0.3; r <= 1; r += 0.1) for (let a = 0.15; a < 1.5; a += 0.15) {
      const x = from + way * Math.cos(a) * r * o.width, z = Math.sin(a) * r * o.width + (w.thickness ?? 0.12) / 2;
      out.push([w.a[0] + u[0] * x + n[0] * z, w.a[1] + u[1] * x + n[1] * z]);
    }
    return out;
  };
  it('shows the doors of the 3D home, and no door in a wide passage', () => {
    const swings = doorSwings(home);
    for (const { wall, i } of all(home)) if (i.k === 'leaf') expect([...swings].some(([k, v]) => k.startsWith(`${wall}-`) && v.s === i.s && v.hinge === i.hinge), `wall ${wall}`).toBe(true);
    home.walls.forEach((w, wi) => w.openings?.forEach((o, oi) => {
      if (o.kind === 'door') expect(swings.has(`${wi}-${oi}`), `door ${wi}-${oi}`).toBe(o.width <= 1.05);
      else expect(swings.has(`${wi}-${oi}`)).toBe(false);
    }));
  });
  it('turns every door of the sample home inside one room, clear of the furniture', () => {
    for (const key of doorSwings(home).keys()) {
      const pts = sweep(home, key), room = home.rooms.find((r) => pointInPolygon(pts[0]!, r.polygon));
      expect(room, key).toBeTruthy();
      for (const p of pts) {
        expect(pointInPolygon(p, room!.polygon), `${key} stays in its room`).toBe(true);
        for (const f of home.furniture) {
          if (f.kind === 'rug') continue;
          const a = ((f.rotation ?? 0) * Math.PI) / 180, dx = p[0] - f.position[0], dz = p[1] - f.position[2];
          const x = dx * Math.cos(a) - dz * Math.sin(a), z = dx * Math.sin(a) + dz * Math.cos(a);
          expect(Math.abs(x) < f.size![0] / 2 && Math.abs(z) < f.size![2] / 2, `${key} meets ${f.id}`).toBe(false);
        }
      }
    }
  });
  it('gives a wide front door two leaves, and turns a boxed-in door the way that meets the least', () => {
    const l = room();
    l.walls[4]!.openings = [{ kind: 'door', at: 2.5, width: 1.6 }];
    expect(doorSwings(l).get('4-0')).toMatchObject({ two: true, s: -1 });
    // Cupboards fill the wall on both sides of the door in both rooms: no place for it to stand open.
    const boxed = room({ furniture: [put('wardrobe', 1.2, 3.6, [1.6, 2, 0.6]), put('wardrobe', 3.6, 3.6, [1.4, 2, 0.6]), put('wardrobe', 1, 4.4, [1.9, 2, 0.6]), put('wardrobe', 4, 4.4, [1.9, 2, 0.6])] });
    expect(kinds(boxed, 1)).not.toContain('leaf');
    expect(doorSwings(boxed).get('1-0')).toMatchObject({ two: false });
  });
});
