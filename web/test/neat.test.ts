import { describe, expect, it } from 'vitest';
import type { HomeLayout, Wall } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { polygonArea, type Point } from '../src/lib/layout-edit';
import { neatLayout } from '../src/lib/neat';
import { neatWords } from '../src/ui/plan/NeatPlan';

const wall = (a: Point, b: Point): Wall => ({ a, b, thickness: 0.12, height: 2.5 });
const flat = (walls: Wall[], polygon: Point[]): HomeLayout => ({
  version: 1, name: 'Made up', placeholder: false, furniture: [], fixtures: [], walls,
  rooms: [{ id: 'r', name: 'Room', archetype: 'living_room', floor: 'wood', polygon }],
});

describe('neatLayout', () => {
  const crooked = flat(
    [wall([0, 0], [4.02, 0.03]), wall([4, 0], [4.01, 3]), wall([4, 3.05], [0.02, 3]), wall([0, 2.98], [0.03, 0.02])],
    [[0.04, 0.02], [3.97, 0.01], [4.03, 2.96], [0.01, 3.02]],
  );

  it('makes a crooked flat exact', () => {
    const out = neatLayout(crooked);
    const { walls, rooms } = out.layout;
    expect(walls).toHaveLength(4);
    walls.forEach((w, i) => {
      expect(w.a[0] === w.b[0] || w.a[1] === w.b[1]).toBe(true);
      expect(w.b).toEqual(walls[(i + 1) % 4]!.a);
    });
    expect(new Set(rooms[0]!.polygon.map((p) => p[0])).size).toBe(2);
    expect(new Set(rooms[0]!.polygon.map((p) => p[1])).size).toBe(2);
    expect(out.most).toBeGreaterThan(0);
    expect(out.most).toBeLessThanOrEqual(0.15);
    expect(out.rooms).toBe(1);
    expect(out.joined).toBe(4); // corners, not wall ends
  });

  it('changes nothing the second time', () => {
    const once = neatLayout(crooked).layout;
    const twice = neatLayout(once);
    expect(twice.layout).toBe(once);
    expect(twice.most).toBe(0);
  });

  it('keeps the demo home whole', () => {
    const home = demo as unknown as HomeLayout;
    const { layout } = neatLayout(home);
    expect(layout.walls).toHaveLength(home.walls.length);
    expect(layout.furniture).toHaveLength(home.furniture.length);
    expect(layout.fixtures).toHaveLength(home.fixtures.length);
    layout.rooms.forEach((r, i) => {
      const was = polygonArea(home.rooms[i]!.polygon);
      expect(Math.abs(polygonArea(r.polygon) - was)).toBeLessThanOrEqual(was * 0.01);
    });
    expect(neatLayout(layout).layout).toBe(layout);
  });

  it('never moves a locked wall or a locked room', () => {
    const [first, ...rest] = crooked.walls;
    const home: HomeLayout = { ...crooked, walls: [{ ...first!, locked: true }, ...rest], rooms: [{ ...crooked.rooms[0]!, locked: true }] };
    const { layout, most } = neatLayout(home);
    expect(most).toBeGreaterThan(0); // the others did move
    expect(layout.walls[0]).toEqual(home.walls[0]);
    expect(layout.rooms).toEqual(home.rooms);
    expect(layout.walls.slice(1)).not.toEqual(rest);
    // What meets the locked wall comes to it.
    expect(layout.walls[1]!.a).toEqual(first!.b);
    // All of it locked: the very same plan.
    const all = { ...home, walls: home.walls.map((w) => ({ ...w, locked: true })) };
    expect(neatLayout(all).layout).toBe(all);
  });

  it('leaves a slanted wall slanted', () => {
    const home = flat([wall([0, 0], [4, 0]), wall([4, 0], [5, 2])], [[0, 0], [4, 0], [5, 2]]);
    expect(neatLayout(home).layout).toBe(home);
  });

  it('keeps a wall lamp on the face of its wall', () => {
    const square: Point[] = [[0, 0], [4, 0], [4, 3], [0, 3]];
    const home = flat([wall([0, 0], [4, 0]), wall([4, 0], [4.01, 3]), wall([4.01, 3], [0, 3]), wall([0, 3], [0, 0])], square);
    home.fixtures = [{ id: 'w', kind: 'wall', roomId: 'r', position: [3.945, 1.8, 1.5], rotation: 270 }];
    const { layout } = neatLayout(home), right = layout.walls[1]!;
    expect(right.a[0]).toBe(right.b[0]);
    expect(layout.fixtures[0]!.position[0]).toBeCloseTo(right.a[0] - 0.06, 3);
  });

  it('brings a free wall to the locked wall it is in line with', () => {
    const home = flat([{ ...wall([0, 0], [2, 0]), locked: true }, wall([2.115, 0.04], [4, 0.04])], [[0, 0], [4, 0], [4, 3], [0, 3]]);
    const out = neatLayout(home);
    expect(out.layout.walls[0]).toBe(home.walls[0]);
    expect([out.layout.walls[1]!.a[1], out.layout.walls[1]!.b[1]]).toEqual([0, 0]);
    expect(out.linedUp).toBe(1);
  });

  it('straightens the wall beside a locked slanted one, also off the whole centimetre', () => {
    const home = flat([{ ...wall([0, 0], [4.003, 0.1]), locked: true }, wall([4.003, 0.1], [4.03, 3])], [[0, 0], [4, 0], [4, 3], [0, 3]]);
    const { layout } = neatLayout(home);
    expect(layout.walls[0]).toBe(home.walls[0]);
    expect(layout.walls[1]!.a).toEqual([4.003, 0.1]);
    expect(layout.walls[1]!.b[0]).toBe(4.003);
    expect(neatLayout(layout).layout).toBe(layout);
  });

  it('leaves a desk under the locked lamp that stands on it', () => {
    const home = structuredClone(crooked);
    home.furniture = [{ id: 'desk', kind: 'desk', roomId: 'r', position: [3.6, 0, 1.5], rotation: 0, size: [0.7, 0.75, 1.2] }];
    home.fixtures = [{ id: 't', kind: 'table_lamp', roomId: 'r', position: [3.6, 0.75, 1.5], standsOn: 'desk' }];
    expect(neatLayout(home).layout.furniture).not.toEqual(home.furniture);
    home.fixtures[0]!.locked = true;
    const { layout, most } = neatLayout(home);
    expect(most).toBeGreaterThan(0);
    expect(layout.furniture).toEqual(home.furniture);
    expect(layout.fixtures).toEqual(home.fixtures);
  });

  it('never says less than what moved', () => {
    const say = (most: number) => neatWords({ layout: crooked, joined: 1, straightened: 0, linedUp: 0, rooms: 0, most });
    expect(say(0.144)).toBe('1 corner joined. Nothing moved more than 15 cm.');
    expect(say(0.14)).toContain('more than 14 cm.');
  });
});
