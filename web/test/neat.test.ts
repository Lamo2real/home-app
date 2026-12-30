import { describe, expect, it } from 'vitest';
import type { HomeLayout, Wall } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { polygonArea, type Point } from '../src/lib/layout-edit';
import { neatLayout } from '../src/lib/neat';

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
});
