/** The open house's rooms (src/engine/house/section.ts, docs/BUILDING.md "The fly-in"). */
import { describe, expect, it } from 'vitest';
import { ROOM_DEEP, SECTION_Y, sectionGeometry } from '../src/engine/house/section';
import { outsideBy } from '../src/lib/facade';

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
