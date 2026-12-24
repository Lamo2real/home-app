/** The open house's rooms (src/engine/house/section.ts, docs/BUILDING.md "The fly-in"). */
import { describe, expect, it } from 'vitest';
import { KIND, ROOM_DEEP, SECTION_Y, sectionGeometry, type SectionWindow } from '../src/engine/house/section';
import { buildHouse } from '../src/engine/house/build';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { FRONTS, frontTops, homeFront } from '../src/engine/house/front';
import { outsideBy } from '../src/lib/facade';
import { seatHouse } from '../src/lib/house-spec';
import { DEMO_BUILDING, DEMO_SITE } from '../src/providers/demo';

type P2 = [number, number];
const outline: P2[] = [[0, 0], [30, 0], [30, 24], [0, 24]], hole: P2[] = [[9, 8], [21, 8], [21, 16], [9, 16]], home: P2[] = [[1, 1], [8, 1], [8, 7], [1, 7]];

describe('the open house from above', () => {
  it('keeps to the house: nothing over the yard or past the walls, nothing on the home, nothing that hides it', () => {
    const g = sectionGeometry([{ outline, holes: [hole], top: 9 }], [home])!, p = g.getAttribute('position'), index = g.getIndex()!;
    expect(index.count / 3).toBeLessThan(6000);
    for (let i = 0; i < index.count; i += 3) {
      const at = [0, 1, 2].map((k) => index.getX(i + k)), x = at.reduce((t, k) => t + p.getX(k), 0) / 3, y = Math.max(...at.map((k) => p.getY(k))), z = at.reduce((t, k) => t + p.getZ(k), 0) / 3;
      expect(outsideBy([x, z], outline, [hole]), `${x},${z}`).toBeLessThan(0.01);
      expect(y).toBeLessThan(SECTION_Y - ROOM_DEEP + 0.8);
      // Under the home only its own floor and what lies lower.
      if (outsideBy([x, z], home) === 0) expect(y).toBeLessThanOrEqual(SECTION_Y);
    }
  });
  it('is the same every time, and a house lower than the home\'s floor keeps its roof', () => {
    const one = () => [...sectionGeometry([{ outline, holes: [], top: 9 }], [home])!.getAttribute('position').array];
    expect(one()).toEqual(one());
    expect(sectionGeometry([{ outline, holes: [], top: -2 }], [home])).toBeNull();
  });
});

describe('the rooms next door', () => {
  const cut = (windows: SectionWindow[] = [], rooms = true) => sectionGeometry([{ outline, holes: [hole], top: 9 }], [home], windows, rooms)!;
  const kinds = (g: ReturnType<typeof cut>) => new Set([...g.getAttribute('hsKind').array]);
  it('have floors of boards and tiles; without a graphics card there are only the walls between flats', () => {
    expect([...kinds(cut())].sort()).toEqual(Object.values(KIND).sort());
    expect([...kinds(cut([], false))].sort()).toEqual([KIND.plain, KIND.cap]);
    expect(cut([], false).getIndex()!.count).toBeLessThan(cut().getIndex()!.count / 2);
  });
  it('draws the storey\'s windows in the wall they are in, and none that has no room there', () => {
    const n = cut().getAttribute('position').count, more = (w: SectionWindow) => cut([w]).getAttribute('position').count - n;
    expect(more([[12, 0], [13.2, 0]])).toBeGreaterThan(0);
    expect(more([[12, 0.2], [13.2, 0.2]])).toBeGreaterThan(0); // sunk into it
    expect(more([[0.1, 0], [1.3, 0]])).toBe(0); // over a corner
    expect(more([[12, 4], [13.2, 4]])).toBe(0); // in the middle of the house
  });
});

describe('the home\'s own front', () => {
  const room: P2[] = [[-5.2, -3.8], [5.2, -3.8], [5.2, 3.8], [-5.2, 3.8]];
  const built = buildHouse(DEMO_HOUSE, seatHouse(DEMO_HOUSE, DEMO_BUILDING, DEMO_SITE.northDeg)!, (x, z) => outsideBy([x, z], room) < 1.05);
  const front = homeFront(built.solid.home, built.panes.home, built.walls, [room])!;

  it('stands before the home\'s walls and nowhere else, with the home\'s windows in it', () => {
    expect(front.ways).toHaveLength(4);
    for (let i = 0; i < front.solid.pos.length; i += 3) expect(outsideBy([front.solid.pos[i]!, front.solid.pos[i + 2]!], room)).toBeLessThan(1);
    expect(front.panes.triangles).toBeGreaterThan(8);
    expect(front.solid.triangles + front.panes.triangles).toBeLessThan(3000);
    // No lamp shines in them: the open home shows its own.
    for (let i = 2; i < front.panes.info.length; i += 4) expect(front.panes.info[i]).toBe(255);
  });
  it('is cut low towards you and whole on the far side; a house without rooms near a wall has none', () => {
    const tops = new Float32Array(FRONTS * 2), low = front.ways.map(([x, z]) => z > 0.9 || x > 0.9);
    frontTops(front.ways, Math.SQRT1_2, Math.SQRT1_2, 2.5, tops);
    front.ways.forEach((_, k) => { expect(tops[k]).toBeCloseTo(low[k] ? 0.99 : 2.49, 3); expect(tops[k + FRONTS]! > 0).toBe(low[k]); });
    expect(homeFront(built.solid.home, built.panes.home, built.walls, [])).toBeNull();
  });
});
