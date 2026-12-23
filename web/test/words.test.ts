import { describe, expect, it } from 'vitest';
import { BEADS, isBead, lightWord, nearestBead } from '../src/ui/look/words';

/** What a light is called (docs/LOOK.md "Words"). */
describe('light words', () => {
  it('whites have three plain names', () => {
    expect(lightWord({ mirek: 454 })).toBe('warm white');
    expect(lightWord({ mirek: 270 })).toBe('soft white');
    expect(lightWord({ mirek: 153 })).toBe('cool white');
    expect(lightWord({})).toBeNull();
  });
  it('every bead is called by its own name, also when the lamp answers a hair away', () => {
    for (const b of BEADS) {
      expect(lightWord({ xy: b.xy })).toBe(b.name.toLowerCase());
      expect(nearestBead({ x: b.xy.x + 0.01, y: b.xy.y - 0.01 }).name).toBe(b.name);
      expect(isBead({ x: b.xy.x + 0.01, y: b.xy.y }, b.xy)).toBe(true);
    }
    expect(isBead(null, BEADS[0]!.xy)).toBe(false);
    expect(isBead({ x: 0.4, y: 0.4 }, BEADS[0]!.xy)).toBe(false);
  });
});
