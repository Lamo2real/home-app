import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { sightOf } from '../src/engine/photo/ui-hooks';
import { hiddenBy, homeOutline, seeRooms, spotOf, standNames, type Name } from '../src/lib/room-sight';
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
        // Its edge may lie over the top of an outer wall and past it, where no other room is seen.
        const other = (x: number, y: number) => { const i = Math.floor((x - map.l) / map.cell), j = Math.floor((y - map.t) / map.cell); return i >= 0 && j >= 0 && i < map.cols && j < map.rows && map.at[j * map.cols + i]! >= 0 && map.ids[map.at[j * map.cols + i]!] !== n.id; };
        expect(own.some((shape) => inPoly(p.x, p.y, shape)), `${where}: its middle in its room`).toBe(true);
        for (const [x, y] of corners) expect(own.some((shape) => inPoly(x, y, shape)) || !other(x, y), `${where}: never on another room`).toBe(true);
      }
      const out = [...placed.entries()].map(([id, p]) => ({ ...p, ...list.find((n) => n.id === id)! }));
      for (const a of out) for (const b of out) if (a !== b) expect(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2).toBe(true);
      expect(placed.size, `turn ${turn}`).toBeGreaterThanOrEqual(list.length - 1);
    }
    expect(inside / all).toBeGreaterThan(0.5);
  });

  it('takes the same place when the camera comes back a rounding error away: a name whose edge lies on a line of the grid', () => {
    for (const s of SCREENS) for (let turn = 0; turn < 8; turn++) {
      const sight = sightOf(cameraAt(s.w, s.h, (turn * Math.PI) / 4 + 0.3, 0.7, s.far), s.w, s.h), map = seeRooms(layout, sight, s.w, s.h)!;
      const outline = homeOutline(layout, sight), box = { l: 8, t: 8, r: s.w - 8, b: s.h - 8 };
      // As wide and high as whole cells of the grid, and a lamp in the middle of each room: every name has to look for a place.
      const list: Name[] = layout.rooms.map((r) => ({ id: r.id, w: 8 * map.cell, h: 3 * map.cell }));
      const lamps = map.mid.filter(Boolean).map((m) => ({ x: m!.x, y: m!.y, r: 10 }));
      const stands = (shift: number) => [...standNames(list, { ...map, l: map.l + shift, t: map.t + shift }, outline, lamps, [], box)].map(([id, p]) => `${id} ${p.x.toFixed(6)} ${p.y.toFixed(6)}`);
      const first = stands(0);
      for (const shift of [1e-13, -1e-13, 7e-13, -3e-12]) expect(stands(shift), `${s.name}, turn ${turn}, ${shift}`).toEqual(first);
    }
  });

  it('stands wholly on its own room where the room has the space: never out over the street', () => {
    let whole = 0, all = 0;
    const s = SCREENS[0]!, spots = (map: ReturnType<typeof seeRooms> & object, p: { x: number; y: number }, n: { w: number; h: number }) => {
      const got = new Set<number>();
      for (let x = p.x - n.w / 2; x <= p.x + n.w / 2; x += 2) for (let y = p.y - n.h / 2; y <= p.y + n.h / 2; y += 2) got.add(map.at[Math.floor((y - map.t) / map.cell) * map.cols + Math.floor((x - map.l) / map.cell)]!);
      return got;
    };
    for (let turn = 0; turn < 8; turn++) {
      const sight = sightOf(cameraAt(s.w, s.h, (turn * Math.PI) / 4 + 0.3, 0.7, s.far), s.w, s.h), map = seeRooms(layout, sight, s.w, s.h)!, list = names(s.pill);
      const placed = standNames(list, map, homeOutline(layout, sight), [], [], { l: 8, t: 8, r: s.w - 8, b: s.h - 8 });
      for (const n of list) { const p = placed.get(n.id); if (!p || p.tip) continue; all++; const on = spots(map, p, n); if (on.size === 1 && on.has(map.ids.indexOf(n.id))) whole++; }
    }
    expect(whole / all).toBeGreaterThan(0.85);
  });

  it('on a phone stands wholly inside its own room, in smaller letters where that takes it', () => {
    let all = 0, whole = 0, less = 0;
    const s = SCREENS[1]!;
    for (let turn = 0; turn < 8; turn++) {
      const sight = sightOf(cameraAt(s.w, s.h, (turn * Math.PI) / 4 + 0.3, 0.7, s.far), s.w, s.h), map = seeRooms(layout, sight, s.w, s.h)!;
      const list = layout.rooms.map((r) => ({ id: r.id, w: 12 + r.name.length * 8, h: 19, less: { w: 6 + r.name.length * 7.4, h: 16 } }));
      const placed = standNames(list, map, homeOutline(layout, sight), [], [], { l: 8, t: 8, r: s.w - 8, b: s.h - 8 });
      for (const n of list) {
        const p = placed.get(n.id), { w, h } = p?.less ? n.less : n;
        all++;
        if (!p || p.tip) continue;
        if (p.less) less++;
        const at = (x: number, y: number) => map.at[Math.floor((y - map.t) / map.cell) * map.cols + Math.floor((x - map.l) / map.cell)];
        if ([-1, 0, 1].every((i) => [-1, 0, 1].every((j) => at(p.x + (i * w) / 2, p.y + (j * h) / 2) === map.ids.indexOf(n.id)))) whole++;
      }
    }
    expect(less).toBeGreaterThan(0);
    expect(whole / all, `${whole} of ${all}`).toBeGreaterThan(0.85);
  });

  it('stands off the furniture where the room has a free spot', () => {
    const sight = sightOf(cameraAt(1224, 982, 0.7, 0.7, 17), 1224, 982), map = seeRooms(layout, sight, 1224, 982)!, list = names(0.8);
    const covered = (m: typeof map) => {
      let n = 0;
      for (const [id, p] of standNames(list, m, homeOutline(layout, sight), [], [], { l: 0, t: 0, r: 1224, b: 982 })) {
        const k = list.find((q) => q.id === id)!;
        if (!p.tip) for (let j = 0; j < map.rows; j++) for (let i = 0; i < map.cols; i++) if (map.busy![j * map.cols + i] && Math.abs(map.l + (i + 0.5) * map.cell - p.x) < k.w / 2 && Math.abs(map.t + (j + 0.5) * map.cell - p.y) < k.h / 2) n++;
      }
      return n;
    };
    const { busy: _, ...plain } = map;
    expect(covered(map)).toBeLessThan(0.6 * covered(plain));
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
  it('names nearly every room on the smallest phone, from every side, and none lies on another', () => {
    const missed: string[] = [];
    let all = 0;
    for (let turn = 0; turn < 24; turn++) {
      const s = sightOf(cameraAt(320, 568, (turn / 24) * Math.PI * 2, 0.6, 54), 320, 568), seen = seeRooms(layout, s, 320, 568)!, list = names(0.85);
      // The keys at the top and the shelf below; the home stands between them, as the app frames it.
      const bars = [{ l: 0, t: 0, r: 320, b: 185 }, { l: 0, t: 395, r: 320, b: 568 }];
      const placed = standNames(list, seen, homeOutline(layout, s), [], bars, box);
      const left = list.filter((n) => !placed.has(n.id)).map((n) => `${turn}: ${n.id}`);
      expect(left.length, left.join()).toBeLessThanOrEqual(1);
      missed.push(...left);
      all += list.length;
      const out = [...placed].map(([id, p]) => ({ ...p, ...list.find((n) => n.id === id)! }));
      for (const a of out) for (const b of out) if (a !== b) expect(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2, `${turn}: ${a.id} on ${b.id}`).toBe(true);
    }
    // From a few sides there is truly no place left for one of them.
    expect(missed.length / all, missed.join()).toBeLessThan(0.08);
  });
  it('would rather cover a lamp that only shines than leave its room', () => {
    const big = sightOf(cameraAt(1224, 982, 0.7, 0.7, 17), 1224, 982), seen = seeRooms(layout, big, 1224, 982)!, at = seen.mid[seen.ids.indexOf('living')]!;
    const place = (soft: boolean) => standNames([{ id: 'living', w: 110, h: 32 }], seen, homeOutline(layout, big), [{ ...at, r: 400, soft }], [], { l: 0, t: 0, r: 1224, b: 982 }).get('living');
    expect(place(true)?.tip).toBeNull();
    expect(place(false)?.tip).not.toBeNull();
  });
});
