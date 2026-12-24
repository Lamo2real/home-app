import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { sightOf } from '../src/engine/photo/ui-hooks';
import { hiddenBy, homeOutline, seeRooms, spotOf, standNames, type Name, type Sight } from '../src/lib/room-sight';
import { ceilingHeight } from '../src/lib/tour';

/** Each room's name stands on its own room, from every side and on both shapes of screen (docs/LOOK.md). */
const layout = demo as unknown as HomeLayout;
const TOP = ceilingHeight(layout);
const SCREENS = [{ name: 'computer', w: 1224, h: 982, far: 17, pill: 1 }, { name: 'phone', w: 402, h: 808, far: 24, pill: 0.85 }];

function cameraAt(w: number, h: number, azimuth: number, polar: number, far: number) {
  const c = new PerspectiveCamera(38, w / h, 0.1, 200), at = new Vector3(0, 0.6, 0);
  c.position.set(Math.sin(azimuth) * Math.sin(polar) * far, Math.cos(polar) * far, Math.cos(azimuth) * Math.sin(polar) * far).add(at);
  c.lookAt(at);
  c.updateMatrixWorld();
  return c;
}
const names = (k: number): Name[] => layout.rooms.map((r) => ({ id: r.id, w: (24 + r.name.length * 8) * k, h: 32 * k }));
const inPoly = (x: number, y: number, p: readonly (readonly number[])[]) => p.reduce((odd, a, i) => { const b = p[(i + 1) % p.length]!; return a[1]! > y !== b[1]! > y && x < ((b[0]! - a[0]!) * (y - a[1]!)) / (b[1]! - a[1]!) + a[0]! ? !odd : odd; }, false);

describe('room names stand on their own rooms', () => {
  it('turns the camera into numbers that agree with it', () => {
    const c = cameraAt(1224, 982, 0.7, 0.8, 17), s = sightOf(c, 1224, 982), p = new Vector3(2, 1, -1).project(c), [x, y] = spotOf(s, [2, 1, -1]);
    expect(x).toBeCloseTo((p.x / 2 + 0.5) * 1224, 3);
    expect(y).toBeCloseTo((0.5 - p.y / 2) * 982, 3);
  });

  for (const s of SCREENS) for (const polar of [0.35, 0.7, 0.95]) it(`${s.name}, looking down at ${polar}`, () => {
    let inside = 0, all = 0;
    for (let turn = 0; turn < 8; turn++) {
      const c = cameraAt(s.w, s.h, (turn * Math.PI) / 4 + 0.3, polar, s.far), sight = sightOf(c, s.w, s.h), map = seeRooms(layout, sight, s.w, s.h)!;
      const outline = homeOutline(layout, sight), list = names(s.pill), box = { l: 8, t: 8, r: s.w - 8, b: s.h - 8 };
      const lamps = layout.fixtures.map((f) => { const [x, y] = spotOf(sight, f.position); return { x, y, r: 10 }; });
      const placed = standNames(list, map, outline, lamps, [], box);
      for (const n of list) {
        const p = placed.get(n.id), where = `${n.id}, turn ${turn}`;
        all++;
        if (!p) continue;
        const corners = [-1, 0, 1].flatMap((i) => [-1, 1].map((j) => [p.x + (i * n.w) / 2, p.y + (j * n.h) / 2] as const));
        for (const q of lamps) expect(Math.hypot(Math.max(0, Math.abs(q.x - p.x) - n.w / 2), Math.max(0, Math.abs(q.y - p.y) - n.h / 2)), where).toBeGreaterThanOrEqual(q.r - 0.01);
        if (p.tip) { for (const [x, y] of corners) expect(inPoly(x, y, outline), `${where}: outside the home`).toBe(false); continue; }
        inside++;
        // Checked another way: a room seen from above fills its floor's shape and that of its ceiling, and what lies between.
        const room = layout.rooms.find((r) => r.id === n.id)!, own = Array.from({ length: 26 }, (_, i) => i / 25).map((k) => room.polygon.map(([x, z]) => spotOf(sight, [x, TOP * k, z])));
        for (const [x, y] of corners) expect(own.some((shape) => inPoly(x, y, shape)), `${where}: inside its room`).toBe(true);
      }
      const out = [...placed.entries()].map(([id, p]) => ({ ...p, ...list.find((n) => n.id === id)! }));
      for (const a of out) for (const b of out) if (a !== b) expect(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2).toBe(true);
      expect(placed.size, `turn ${turn}`).toBeGreaterThanOrEqual(list.length - 1);
    }
    expect(inside / all).toBeGreaterThan(0.5);
  });

  it('keeps a name where it stood while the home turns a little', () => {
    const list = names(1), at = (a: number, last: Map<string, { dx: number; dy: number }> | null) => {
      const sight = sightOf(cameraAt(1224, 982, a, 0.7, 17), 1224, 982), map = seeRooms(layout, sight, 1224, 982)!;
      return { map, placed: standNames(list, map, homeOutline(layout, sight), [], [], { l: 0, t: 0, r: 1224, b: 982 }, last) };
    };
    const a = at(0.5, null), steps = new Map([...a.placed].map(([id, p]) => { const m = a.map.mid[a.map.ids.indexOf(id)]!; return [id, { dx: p.x - m.x, dy: p.y - m.y }] as const; }));
    const b = at(0.505, steps);
    for (const [id, p] of a.placed) expect(Math.hypot(b.placed.get(id)!.x - p.x, b.placed.get(id)!.y - p.y), id).toBeLessThan(16);
  });

  it('says nothing when the camera is not above the walls', () => {
    expect(seeRooms(layout, { eye: [0, 1.6, 5], d: [0, -0.1, -1], dx: [0.001, 0, 0], dy: [0, -0.001, 0] }, 400, 800)).toBeNull();
  });
});

describe('a lamp behind a wall', () => {
  // A room 6 x 4 m, a wall across it 2.6 m high with a door; the eye looks from +z.
  const room = (id: string, z0: number, z1: number) => ({ id, name: id, polygon: [[-3, z0], [3, z0], [3, z1], [-3, z1]] });
  const wall = (a: number[], b: number[], openings?: object[]) => ({ a, b, thickness: 0.1, height: 2.6, openings });
  const two = {
    ...layout, fixtures: [], furniture: [], rooms: [room('far', -4, 0), room('near', 0, 4)],
    walls: [wall([-3, 0], [3, 0], [{ kind: 'door', at: 5, width: 0.9, head: 2.1 }]), wall([-3, 4], [3, 4])],
  } as unknown as HomeLayout;
  const c = cameraAt(1000, 800, 0, 0.75, 14), sight = sightOf(c, 1000, 800);
  const up = (p: [number, number, number]) => hiddenBy(two, sight, 1000, 800, [p])[0]!;

  it('comes out just over the wall in front of it, and not when it is seen already', () => {
    const p: [number, number, number] = [-1, 0.6, -0.5], h = up(p);
    expect(h).toBeGreaterThan(0.2);
    expect(up([p[0], p[1] + h + 0.01, p[2]])).toBe(0);
    expect(up([p[0], p[1] + h - 0.05, p[2]])).toBeGreaterThan(0);
    expect(up([-1, 0.6, -3.5])).toBe(0); // far enough back to be seen over it
    expect(up([-1, 0.6, 1])).toBe(0); // on this side of it
  });
  it('is seen through a door, over the low wall on your side, and on the wall itself', () => {
    expect(up([2, 1.2, -0.3])).toBe(0);
    expect(up([-1, 1.5, 3.5])).toBe(0);
    expect(up([-1, 1.5, 0.05])).toBe(0);
  });
});

describe('names beside the home and lamps with no button', () => {
  const sight = sightOf(cameraAt(320, 568, 0.3, 0.5, 34), 320, 568), map = seeRooms(layout, sight, 320, 568)!, outline = homeOutline(layout, sight), box = { l: 4, t: 4, r: 316, b: 564 };
  it('no line crosses another or passes a lamp', () => {
    const lamps = layout.fixtures.map((f) => { const [x, y] = spotOf(sight, f.position); return { x, y, r: 6 }; });
    const lines = [...standNames(names(0.85), map, outline, lamps, [], box).values()].filter((p) => p.tip);
    expect(lines.length).toBeGreaterThan(2);
    const side = (o: { x: number; y: number }, p: { x: number; y: number }, q: { x: number; y: number }) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x) > 0;
    lines.forEach((a, i) => {
      for (const b of lines.slice(i + 1)) expect(side(a, a.tip!, b) !== side(a, a.tip!, b.tip!) && side(b, b.tip!, a) !== side(b, b.tip!, a.tip!)).toBe(false);
      for (const q of lamps) for (let k = 0; k <= 20; k++) expect(Math.hypot(a.x + ((a.tip!.x - a.x) * k) / 20 - q.x, a.y + ((a.tip!.y - a.y) * k) / 20 - q.y)).toBeGreaterThanOrEqual(q.r - 0.01);
    });
  });
  it('would rather cover a lamp that only shines than leave its room', () => {
    const big = sightOf(cameraAt(1224, 982, 0.7, 0.7, 17), 1224, 982), seen = seeRooms(layout, big, 1224, 982)!, at = seen.mid[seen.ids.indexOf('living')]!;
    const place = (soft: boolean) => standNames([{ id: 'living', w: 110, h: 32 }], seen, homeOutline(layout, big), [{ ...at, r: 400, soft }], [], { l: 0, t: 0, r: 1224, b: 982 }).get('living');
    expect(place(true)?.tip).toBeNull();
    expect(place(false)?.tip).not.toBeNull();
  });
});

describe('the smallest phone with wide letters', () => {
  // Measured on the demo at 320 x 568 with DejaVu Sans, where the keys take one more row: 147 px are left for the home.
  const sight = {eye: [41.02502, 57.00388, 29.14732], dx: [0.0006284407, 0.0, -0.0008802813], dy: [0.0006258039, -0.0007606587, 0.000446767], d: [-0.7995367, -0.4821381, -0.3581675]} as Sight;
  const list: Name[] = ([['living', 120], ['dining', 81], ['kitchen', 74], ['hall', 75], ['bedroom', 84], ['office', 60], ['bath', 90]] as const).map(([id, w]) => ({ id, w, h: 25 }));
  const lamps = [{x: 153.6, y: 253.2, r: 13, soft: true}, {x: 158.2, y: 242.2, r: 13, soft: true}, {x: 153.5, y: 282.7, r: 13, soft: true}, {x: 140.4, y: 249.2, r: 13, soft: true}, {x: 191.9, y: 289.7, r: 13, soft: true}];
  const blocks = [{l: 8, t: 8, r: 160, b: 64}, {l: 160, t: 64, r: 312, b: 120}, {l: 8, t: 120, r: 74, b: 188}, {l: 74, t: 120, r: 140, b: 188}, {l: 140, t: 120, r: 220, b: 188}, {l: 220, t: 120, r: 312, b: 188}, {l: -4, t: 188, r: 324, b: 244}, {l: 8, t: 391, r: 312, b: 494}];
  it('at most one room goes without its name, and no name or line is on a key or on another name', () => {
    const placed = standNames(list, seeRooms(layout, sight, 320, 502)!, homeOutline(layout, sight), lamps, blocks, {l: 8, t: 8, r: 312, b: 494});
    expect(placed.size).toBeGreaterThanOrEqual(list.length - 1);
    const plates = list.filter((n) => placed.has(n.id)).map((n) => { const p = placed.get(n.id)!; return { l: p.x - n.w / 2, r: p.x + n.w / 2, t: p.y - n.h / 2, b: p.y + n.h / 2 }; });
    plates.forEach((a, i) => { for (const b of [...plates.slice(i + 1), ...blocks]) expect(a.l >= b.r || a.r <= b.l || a.t >= b.b || a.b <= b.t).toBe(true); });
    // No line goes behind a key: a name up among the keys, its line lost behind them, says nothing.
    for (const { x, y, tip } of placed.values()) if (tip) for (let k = 0; k <= 12; k++) {
      const px = x + ((tip.x - x) * k) / 12, py = y + ((tip.y - y) * k) / 12;
      expect(blocks.some((b) => px > b.l && px < b.r && py > b.t && py < b.b)).toBe(false);
    }
  });
});
