/** The open house's roof (src/engine/house/section.ts, docs/BUILDING.md "The fly-in"). */
import { describe, expect, it } from 'vitest';
import { KIND, ROOF_DEEP, SECTION_Y, sectionGeometry } from '../src/engine/house/section';
import { buildHouse, lowRoof } from '../src/engine/house/build';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { FRONTS, frontTops, homeFront, MARK, TOPS } from '../src/engine/house/front';
import { LOW_RISE } from '../src/engine/house/low-roof';
import { insideBy, outsideBy } from '../src/lib/facade';
import { seatHouse } from '../src/lib/house-spec';
import { DEMO_BUILDING, DEMO_SITE } from '../src/providers/demo';

import { demoHomeLayout } from '../src/providers/demo';

type P2 = [number, number];
const outline: P2[] = [[0, 0], [30, 0], [30, 24], [0, 24]], hole: P2[] = [[9, 8], [21, 8], [21, 16], [9, 16]], home: P2[] = [[1, 1], [8, 1], [8, 7], [1, 7]];

describe('the open house from above', () => {
  it('keeps to the house: nothing over the yard or past the walls, nothing on the home, nothing that hides it', () => {
    const g = sectionGeometry([{ outline, holes: [hole], top: 9 }], [home])!, p = g.getAttribute('position'), index = g.getIndex()!;
    expect(index.count / 3).toBeLessThan(400);
    for (let i = 0; i < index.count; i += 3) {
      const at = [0, 1, 2].map((k) => index.getX(i + k)), x = at.reduce((t, k) => t + p.getX(k), 0) / 3, y = Math.max(...at.map((k) => p.getY(k))), z = at.reduce((t, k) => t + p.getZ(k), 0) / 3;
      expect(outsideBy([x, z], outline, [hole]), `${x},${z}`).toBeLessThan(0.01);
      expect(y).toBeLessThanOrEqual(SECTION_Y + 1e-6); // nothing stands up from it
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

describe('the roof next door', () => {
  const g = sectionGeometry([{ outline, holes: [hole], top: 9 }], [home])!, p = g.getAttribute('position'), n = g.getAttribute('normal'), k = g.getAttribute('hsKind');
  it('is closed: no wall stands on it, only the stone edge, the home\'s own floor and a few low rooflights under the edge\'s height', () => {
    expect([...new Set(k.array)].sort()).toEqual(Object.values(KIND).sort());
    let small = 0;
    for (let i = 0; i < p.count; i += 4) {
      const at = [0, 1, 2, 3].map((q): P2 => [p.getX(i + q), p.getZ(i + q)]);
      if (n.getY(i) !== 0 || at.some((q) => outsideBy(q, home) < 0.5 || insideBy(q, outline, [hole]) < 0.52)) continue;
      small++;
      expect(Math.max(...[0, 1, 2, 3].map((q) => p.getY(i + q)))).toBeLessThan(SECTION_Y);
      expect(Math.hypot(at[1]![0] - at[0]![0], at[1]![1] - at[0]![1])).toBeLessThan(1.6);
    }
    expect(small % 4).toBe(0);
    expect(small).toBeLessThan(120);
  });
  it('has fine lines where walls run, each from edge to edge or to the home, none loose', () => {
    let lines = 0;
    for (let i = 0; i < p.count; i += 4) {
      if (k.getX(i) !== KIND.line) continue;
      lines++;
      const c = [0, 1, 2, 3].map((q): P2 => [p.getX(i + q), p.getZ(i + q)]), wide = Math.hypot(c[3]![0] - c[0]![0], c[3]![1] - c[0]![1]);
      expect(p.getY(i)).toBeCloseTo(SECTION_Y - ROOF_DEEP + 0.02, 5);
      expect(wide).toBeLessThan(0.2);
      expect(Math.hypot(c[1]![0] - c[0]![0], c[1]![1] - c[0]![1])).toBeGreaterThan(3);
      for (const end of [c[0]!, c[1]!]) expect(insideBy(end, outline, [hole]) < 0.5 || outsideBy(end, home) < 0.5, String(end)).toBe(true);
    }
    expect(lines).toBeGreaterThan(2);
  });
});

describe('the house\'s own roof round the open home', () => {
  const layout = demoHomeLayout(), rooms = layout.rooms.map((r) => r.polygon as P2[]), place = seatHouse(DEMO_HOUSE, DEMO_BUILDING, DEMO_SITE.northDeg)!;
  const low = { ...lowRoof(DEMO_HOUSE, place, rooms)!, home: buildHouse(DEMO_HOUSE, place).rings[0]! }, { pos, index, mat } = low.solid;
  it('is the same metal, top and chimneys, let down low, and nothing of it lies over the rooms', () => {
    const names = Object.keys(DEMO_HOUSE.materials), used = new Set(Array.from({ length: mat.length / 4 }, (_, i) => names[mat[i * 4]!]));
    for (const m of ['roof', 'sheet', 'lid', 'brick']) expect(used, m).toContain(m);
    for (let t = 0; t < index.length; t += 3) {
      const at = [0, 1, 2].map((k) => index[t + k]! * 3), x = at.reduce((s, i) => s + pos[i]!, 0) / 3, z = at.reduce((s, i) => s + pos[i + 2]!, 0) / 3;
      expect(rooms.every((r) => outsideBy([x, z], r) > 0.2), `${x},${z}`).toBe(true);
      // Nor before their fronts, where the roof's edge reached out over the wall: the home ends clean.
      expect(rooms.some((r) => outsideBy([x, z], r) < 0.55) && insideBy([x, z], low.home.outline, low.home.holes) === 0, `${x},${z}`).toBe(false);
      // Next to the home only the low roof itself: no chimney hides a room.
      if (rooms.some((r) => outsideBy([x, z], r) < 1.2)) expect(Math.max(...at.map((i) => pos[i + 1]!))).toBeLessThan(LOW_RISE + 0.25);
    }
    // The house's own round pots, vents and rolled hips (docs/BUILDING.md) are on the low roof too.
    expect(index.length / 3).toBeLessThan(7000);
  });
  it('takes the place of the plain one; a house with a flat roof keeps that', () => {
    const rings = buildHouse(DEMO_HOUSE, place).rings, all = sectionGeometry(rings, rooms)!, own = sectionGeometry(rings, rooms, low.wears)!;
    expect(own.getIndex()!.count).toBeLessThan(all.getIndex()!.count / 3);
    expect([...own.getAttribute('hsKind').array]).not.toContain(KIND.roof);
    const flat = { ...DEMO_HOUSE, bodies: DEMO_HOUSE.bodies.map((b) => ({ ...b, roof: { material: 'lid' } })) };
    expect(lowRoof(flat, place, rooms)).toBeNull();
  });
});

describe('the home\'s own front', () => {
  const room: P2[] = [[-5.2, -3.8], [5.2, -3.8], [5.2, 3.8], [-5.2, 3.8]];
  const built = buildHouse(DEMO_HOUSE, seatHouse(DEMO_HOUSE, DEMO_BUILDING, DEMO_SITE.northDeg)!, (x, z) => outsideBy([x, z], room) < 1.05);
  const front = homeFront(built.solid.home, built.panes.home, built.walls, [room])!;

  it('stands before the home\'s walls and nowhere else, with the home\'s windows in it', () => {
    // Four fronts, and the coping alone on the wall where the rest of the house stands against the home: one stone round the whole top.
    expect(front.ways).toHaveLength(5);
    for (let i = 0; i < front.solid.pos.length; i += 3) expect(outsideBy([front.solid.pos[i]!, front.solid.pos[i + 2]!], room)).toBeLessThan(1);
    expect(front.panes.triangles).toBeGreaterThan(8);
    expect(front.solid.triangles + front.panes.triangles).toBeLessThan(3000);
    // No lamp shines in them: the open home shows its own.
    for (let i = 2; i < front.panes.info.length; i += 4) expect(front.panes.info[i]).toBe(255);
  });
  it('its cut ends inside the home\'s own wall: past it, it was a black line along the room', () => {
    const inner = (x: number, z: number) => Math.min(5.2 - Math.abs(x), 3.8 - Math.abs(z));
    let deepest = -Infinity;
    for (let i = 0; i < front.solid.pos.length; i += 3) if (front.solid.pos[i + 1] === 1000) deepest = Math.max(deepest, inner(front.solid.pos[i]!, front.solid.pos[i + 2]!));
    expect(deepest).toBeLessThan(0.09); // the wall is 0.2 thick, its middle on the rooms' line
    expect(deepest).toBeGreaterThan(-0.09); // and no gap before it
  });
  it('wears one stone coping round the whole cut: over the plaster outside, over the home\'s bricks, its long edges broken', () => {
    const { pos, nor, mat } = front.solid, d: number[] = [], ups = new Set<number>(), walls = new Set<number>();
    for (let i = 0; i < pos.length / 3; i++) {
      if (mat[i * 4 + 2] !== MARK.coping) continue;
      walls.add(mat[i * 4 + 3]!); ups.add(Math.round(nor[i * 3 + 1]! * 100));
      d.push(pos[i * 3 + 1]! - 1000);
    }
    expect(walls.size).toBe(front.ways.length); // one stone on each wall, none in between
    expect(Math.min(...d)).toBeLessThan(-0.02); // it hangs down before the plaster
    expect(Math.max(...d)).toBeGreaterThan(0.03); // and lies over the bricks (build.ts capOf: at most 0.025 over the cut)
    expect([...ups].sort((a, b) => a - b)).toEqual([-100, 0, 71, 100]);
    expect(mat.some((m, i) => i % 4 === 2 && m === MARK.sawn)).toBe(true);
  });
  it('is cut low towards you and whole on the far side; a house without rooms near a wall has none', () => {
    const tops = new Float32Array(TOPS), low = front.ways.map(([x, z]) => z > 0.9 || x > 0.9);
    frontTops(front, Math.SQRT1_2, Math.SQRT1_2, 2.5, tops);
    // Its two ends stand as high as the wall itself: beside a low one you see it end.
    front.ways.forEach((_, k) => { expect(tops[k]).toBeCloseTo(low[k] ? 0.29 : 2.49, 3); expect(tops[k + FRONTS]).toBe(tops[k]); });
    // Where a low one meets a whole one nothing stands in between: the whole one ends in one straight cut, plastered from its foot to its stone.
    const { pos, mat } = front.solid, ends = new Map<number, number[]>();
    for (let i = 0; i < pos.length / 3; i++) {
      const k = mat[i * 4 + 3]!;
      expect(k).toBeLessThan(FRONTS + front.ways.length);
      if (k >= FRONTS) ends.set(k - FRONTS, [...(ends.get(k - FRONTS) ?? []), pos[i * 3 + 1]!]);
    }
    expect([...ends.keys()].sort()).toEqual(front.ways.map((_, k) => k));
    // At a corner of the home the plaster goes on over the end of the home's own wall, from under the low one's stone (0.25 m) up.
    for (const y of ends.values()) expect([...new Set(y)].filter((h) => h !== 0.25).sort((a, b) => a - b)).toEqual([-0.12, 1000]);
    expect(homeFront(built.solid.home, built.panes.home, built.walls, [])).toBeNull();
  });
});
