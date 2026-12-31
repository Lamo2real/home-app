import { describe, expect, it } from 'vitest';
import { KEY_TAP, keysFit, keySides, LAMP_CLEAR, placeNames, QUIET_CLEAR, TAG_OFF, tagLamps, type NameSize, type Placed } from '../src/ui/look/places';

/** Names never cover a lamp (docs/LOOK.md "Names never cover a lamp"). */
const BOX = { l: 8, t: 8, r: 394, b: 700 };
const name = (id: string, x: number, y: number, w = 90, h = 48): NameSize => ({ id, x, y, w, h });
const gap = (p: Placed, q: { x: number; y: number }) => Math.hypot(Math.max(0, Math.abs(q.x - p.x) - p.w / 2), Math.max(0, Math.abs(q.y - p.y) - p.h / 2));
const dice = (seed: number) => { let q = seed; return () => ((q = (q * 16807) % 2147483647) - 1) / 2147483646; };

describe('placeNames', () => {
  it('leaves a name in the middle of its room when nothing is there', () => {
    expect(placeNames([name('a', 200, 300)], [], [], BOX).get('a')).toMatchObject({ x: 200, y: 300, clear: true });
  });
  it('steps off a lamp, and stays by its own room', () => {
    const p = placeNames([name('a', 200, 300)], [{ x: 200, y: 300 }], [], BOX).get('a')!;
    expect(gap(p, { x: 200, y: 300 })).toBeGreaterThanOrEqual(LAMP_CLEAR);
    expect(Math.hypot(p.x - 200, p.y - 300)).toBeLessThan(80);
  });
  it('never on a lamp, on another name or under a panel, in 200 made-up homes', () => {
    const r = dice(42);
    for (let n = 0; n < 200; n++) {
      const names = Array.from({ length: 5 }, (_, i) => name(`r${i}`, 60 + (i % 2) * 200 + r() * 60, 120 + Math.floor(i / 2) * 170 + r() * 60, 70 + r() * 50));
      const lamps = names.flatMap((m) => [0, 1].map(() => ({ x: m.x + (r() - 0.5) * 130, y: m.y + (r() - 0.5) * 110 })));
      const panel = { l: 0, r: 402, t: 600, b: 700 };
      const out = placeNames(names, lamps, [panel], BOX), all = [...out.values()];
      for (const p of all.filter((q) => q.clear)) {
        for (const l of lamps) expect(gap(p, l), `home ${n}`).toBeGreaterThanOrEqual(LAMP_CLEAR - 0.01);
        expect(p.y + p.h / 2).toBeLessThanOrEqual(panel.t);
        for (const q of all) if (q !== p) expect(Math.abs(q.x - p.x) >= (q.w + p.w) / 2 || Math.abs(q.y - p.y) >= (q.h + p.h) / 2, `home ${n}`).toBe(true);
      }
      expect(all.filter((p) => p.clear).length, `home ${n}`).toBeGreaterThanOrEqual(4);
    }
  });
  it('stands nearer to its own room than to any other', () => {
    const rooms = [name('a', 120, 300), name('b', 230, 300)];
    const out = placeNames(rooms, [{ x: 120, y: 300 }, { x: 150, y: 330 }, { x: 95, y: 330 }], [], BOX);
    for (const m of rooms) {
      const p = out.get(m.id)!, own = Math.hypot(p.x - m.x, p.y - m.y);
      for (const o of rooms) if (o !== m) expect(own).toBeLessThanOrEqual(Math.hypot(p.x - o.x, p.y - o.y));
    }
  });
  it('keeps its step while the home turns, as long as that place is free', () => {
    const lamps = [{ x: 200, y: 300 }], a = placeNames([name('a', 200, 300)], lamps, [], BOX).get('a')!;
    const last = new Map([['a', { dx: a.x - 200, dy: a.y - 300 }]]);
    const b = placeNames([name('a', 203, 302)], [{ x: 203, y: 302 }], [], BOX, undefined, last).get('a')!;
    expect(b.x - 203).toBeCloseTo(a.x - 200);
    expect(b.y - 302).toBeCloseTo(a.y - 300);
  });
});

describe('tagLamps', () => {
  const lamp = (id: string, x: number, y: number) => ({ id, x, y, w: 90, h: 26 });
  it('puts a name beside its lamp, never over it', () => {
    const t = tagLamps([lamp('a', 200, 300)], [{ id: 'a', x: 200, y: 300 }], [], BOX).get('a')!;
    expect(t).toMatchObject({ side: 'right', clear: true, dy: 0 });
    expect(t.dx - 45).toBe(TAG_OFF);
  });
  it('takes the other side at the edge, by another lamp or by a panel, and keeps names off each other', () => {
    expect(tagLamps([lamp('a', 350, 300)], [], [], BOX).get('a')!.side).toBe('left');
    expect(tagLamps([lamp('a', 200, 300)], [{ id: 'b', x: 260, y: 305 }], [], BOX).get('a')!.side).toBe('left');
    expect(tagLamps([lamp('a', 200, 300)], [], [{ l: 230, r: 402, t: 0, b: 700 }], BOX).get('a')!.side).toBe('left');
    const two = tagLamps([lamp('a', 200, 300), lamp('b', 200, 320)], [], [], BOX);
    expect([two.get('a')!.side, two.get('b')!.side]).toEqual(['right', 'left']);
    expect(QUIET_CLEAR).toBeLessThan(TAG_OFF);
  });
  it('says when no side is free', () => {
    expect(tagLamps([lamp('a', 200, 300)], [], [{ l: 0, r: 402, t: 0, b: 700 }], BOX).get('a')!.clear).toBe(false);
  });
});

describe('keySides', () => {
  const at = (id: string, x: number, y: number, w = 90) => ({ id, x, y, w, h: 20, key: true });
  const wide = { l: 8, t: 8, r: 392, b: 792 };

  it('stands right of the name, and left where a lamp, a panel or the edge is in the way', () => {
    expect(keySides([at('a', 200, 300)], [], [], wide).get('a')?.side).toBe('right');
    expect(keySides([at('a', 200, 300)], [{ x: 262, y: 310 }], [], wide).get('a')?.side).toBe('left');
    expect(keySides([at('a', 200, 300)], [], [{ l: 250, r: 392, t: 0, b: 800 }], wide).get('a')?.side).toBe('left');
    expect(keySides([at('a', 350, 300)], [], [], wide).get('a')?.side).toBe('left');
    expect(keySides([{ ...at('a', 200, 300), key: false }], [], [], wide).size).toBe(0);
  });

  it('two names closer than a finger have their keys at different ends, and none lies on another', () => {
    const names = [at('a', 200, 300), at('b', 200, 336), at('c', 200, 390)], got = keySides(names, [], [], wide);
    expect(got.size).toBe(3);
    expect(got.get('a')!.side).not.toBe(got.get('b')!.side);
    for (const m of names) for (const n of names) if (m !== n) expect(Math.abs(got.get(m.id)!.x - got.get(n.id)!.x) >= KEY_TAP - 0.5 || Math.abs(m.y - n.y) >= KEY_TAP - 0.5).toBe(true);
  });

  it('a name does not take the last free end from one that stands already', () => {
    const first = { l: 151, r: 249, t: 286, b: 314 }, lamp = [{ x: 138, y: 300 }]; // its left end has a lamp
    expect(keysFit({ l: 262, r: 352, t: 300, b: 320 }, lamp, [], [first], wide)).toBe(false);
    expect(keysFit({ l: 262, r: 352, t: 360, b: 380 }, lamp, [], [first], wide)).toBe(true);
  });

  it('leaves a room without one rather than lay it on a lamp', () => {
    expect(keySides([at('a', 200, 300)], [{ x: 262, y: 300 }, { x: 138, y: 300 }], [], wide).size).toBe(0);
  });
});
