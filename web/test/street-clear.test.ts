/** Houses in the way of the home (docs/STREET.md "Seen from outside"): which go, when they come back, and how. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Clearing, lastInside } from '../src/engine/street/clear';
import { gardens } from '../src/engine/street/crowd';
import { readStreet } from '../src/lib/street-spec';

const box = (w: number, s: number, e: number, n: number) => [[w, s], [e, s], [e, n], [w, n]];
const house = (w: number, s: number, e: number, n: number) => ({ outline: box(w, s, e, n), eaves: 18, wall: { look: 'plaster' }, windows: { style: 'cross', floors: 5 } });
// The home in the middle; one house south of it, one north, one far to the side.
const spec = readStreet({ v: 1, home: { outline: box(-10, -8, 10, 8), holes: [], top: 18, yard: [] }, houses: [house(-12, -40, 12, -24), house(-12, 24, 12, 40), house(60, -40, 80, -24)] }).spec;
/** South, north, side: the reader keeps the houses in an order of its own. */
const ORDER = [[-12, -40], [-12, 24], [60, -40]].map(([e, n]) => spec.houses.findIndex((h) => h.outline.some((p) => p[0] === e && p[1] === n)));
const gone = (c: Clearing) => ORDER.map((i) => (c.texture.image.data as Uint8Array)[i]);
/** The eye 80 m south of the home, 45 m up: z is south. */
const SOUTH = new THREE.Vector3(0, 45, 80), HIGH = new THREE.Vector3(0, 200, 20);

describe('houses in the way of the home', () => {
  it('only the one between the eye and the home goes, and it comes back when the eye is elsewhere', () => {
    const c = new Clearing(spec, () => 0);
    c.set(true, true);
    expect(c.look(SOUTH, 0)).toBe(false); expect(gone(c)).toEqual([255, 0, 0]);
    c.look(HIGH, 1); expect(gone(c)).toEqual([0, 0, 0]);
    c.look(SOUTH, 2); c.set(false, true); c.look(SOUTH, 3); expect(gone(c)).toEqual([0, 0, 0]);
  });
  it('a low house that hides no wall but the pavement before it goes too: a building stands on its street', () => {
    const low = readStreet({ v: 1, home: { outline: box(-10, -8, 10, 8), holes: [], top: 18, yard: [] }, houses: [{ ...house(-14, -34, 14, -19), eaves: 9 }] }).spec, c = new Clearing(low, () => 0);
    c.set(true, true);
    c.look(new THREE.Vector3(0, 62, 80), 0); expect((c.texture.image.data as Uint8Array)[0]).toBe(255);
    c.look(HIGH, 1); expect((c.texture.image.data as Uint8Array)[0]).toBe(0);
  });
  it('fades in a quarter of a second and then asks for no more pictures; before it is asked for, nothing goes', () => {
    const c = new Clearing(spec, () => 0);
    expect(c.look(SOUTH, 0)).toBe(false); expect(gone(c)).toEqual([0, 0, 0]);
    c.set(true, false);
    let t = 16, frames = 0; while (c.look(SOUTH, (t += 16))) frames++;
    expect(frames).toBeGreaterThan(8); expect(frames).toBeLessThan(25); expect(gone(c)[0]).toBe(255); expect(c.look(SOUTH, t + 16)).toBe(false);
  });
  it('once the eye rests only where it is counts, not the way it came', () => {
    const at = (from: THREE.Vector3, to: THREE.Vector3) => { const c = new Clearing(spec, () => 0); c.set(true, false); let t = 16; for (let k = 0; k <= 40; k++) c.look(from.clone().lerp(to, k / 40), (t += 16)); let n = 0; while (c.look(to, (t += 16))) expect(n++).toBeLessThan(40); return gone(c); };
    // From straight above to low in the south, in steps: somewhere on the way the house begins to hide the home.
    for (let k = 0; k <= 30; k++) { const to = HIGH.clone().lerp(SOUTH, k / 30); expect(at(SOUTH, to)).toEqual(at(HIGH, to)); }
  });
  it('a house right before the eye goes though it hides nothing: only a piece of it would be in the picture', () => {
    const c = new Clearing(readStreet({ v: 1, home: { outline: box(-10, -8, 10, 8), holes: [], top: 18, yard: [] }, houses: [house(26, -62, 44, -46)] }).spec, () => 0), one = () => (c.texture.image.data as Uint8Array)[0];
    c.set(true, true);
    c.look(new THREE.Vector3(8, 45, 80), 0); expect(one()).toBe(255);
    c.look(new THREE.Vector3(8, 90, 150), 1); expect(one()).toBe(0); // from far off it is whole, and stays
  });
  it('on a computer the one right before the home goes from where the whole building fits too, one to the side stays', () => {
    const c = new Clearing(readStreet({ v: 1, home: { outline: box(-10, -8, 10, 8), holes: [], top: 18, yard: [] }, houses: [house(-9, -40, 9, -27), house(60, -40, 80, -24)] }).spec, () => 0);
    c.set(true, true);
    c.look(new THREE.Vector3(0, 72, 72), 0); expect([...(c.texture.image.data as Uint8Array)].sort()).toEqual([0, 255]);
  });
  it('on a phone, which stands further off, a house before the home goes from there too, though it hides nothing; those behind it and to the side stay', () => {
    const near = readStreet({ v: 1, home: { outline: box(-10, -8, 10, 8), holes: [], top: 18, yard: [] }, houses: [house(26, -62, 44, -46)] }).spec, one = new Clearing(near, () => 0), all = new Clearing(spec, () => 0), FAR = new THREE.Vector3(8, 90, 150);
    const first = () => (one.texture.image.data as Uint8Array)[0];
    one.set(true, true); all.set(true, true);
    one.look(FAR, 0); expect(first()).toBe(0);
    one.look(FAR, 1, true); expect(first()).toBe(255); // the same place, a tall picture
    one.look(FAR, 2, false); expect(first()).toBe(0);
    all.look(FAR, 1, true); expect(gone(all)).toEqual([255, 0, 0]);
  });
  it('a photograph that wants every house for a moment leaves the same ones gone after it', () => {
    // Every place the eye can rest, the verges too: come in from the south, where houses are held a little longer.
    for (const eye of Array.from({ length: 200 }, (_, i) => new THREE.Vector3(i * 0.7, 60 + (i % 5) * 6, 80))) {
      const c = new Clearing(spec, () => 0);
      c.set(true, true); c.look(SOUTH, 0); c.look(eye, 1); const before = gone(c);
      c.set(false, true); c.look(HIGH, 2); expect(gone(c)).toEqual([0, 0, 0]);
      c.set(true, true); c.look(eye, 3); expect(gone(c)).toEqual(before);
    }
  });
  it('with the home open, a house that stands before its rooms goes, also the part built against it; walking in them nothing does', () => {
    // Built against the home's south wall and north wall, both taller than the home's floor.
    const joined = readStreet({ v: 1, home: { outline: box(-10, -8, 10, 8), holes: [], top: 18, yard: [] }, houses: [house(-10, -26, 10, -8), house(-10, 8, 10, 26)] }).spec, c = new Clearing(joined, () => 0);
    const rooms: [number, number, number][] = [];
    for (const e of [-6, 0, 6]) for (const n of [-5, 0, 5]) rooms.push([e, n, 7]);
    const data = () => [...(c.texture.image.data as Uint8Array)], south = joined.houses.findIndex((h) => h.outline.every((p) => p[1] <= -8));
    c.set(false, true, rooms);
    c.look(SOUTH, 0); expect(data()).toEqual(south === 0 ? [255, 0] : [0, 255]); expect(c.away(south)).toBe(true);
    c.look(HIGH, 1); expect(data()).toEqual([0, 0]);
    c.look(new THREE.Vector3(3, 8, -2), 2); expect(data()).toEqual([0, 0]); // in a room, walking
    // Without the rooms (no building, or a picture out of a window) every house stands.
    c.look(SOUTH, 3); c.set(false, true); c.look(SOUTH, 4); expect(data()).toEqual([0, 0]);
  });
  it('knows where a line leaves an outline', () => {
    const r = box(4, -1, 6, 1) as [number, number][];
    expect(lastInside(r, [0, 0], [10, 0])).toBeCloseTo(0.6); expect(lastInside(r, [0, 5], [10, 5])).toBe(-1);
  });
});

describe('the garden on the plot of a house that steps aside', () => {
  it('stands within the plot, bushes and all, the same on every visit; a house too far to step aside has none', () => {
    const all = gardens(spec);
    expect(new Set(all.map((g) => g.kind))).toContain('bush');
    expect(all.some((g) => g.kind === 'cherry' || g.kind === 'lime')).toBe(true);
    for (const g of all) { const o = spec.houses[g.plot]!.outline, x = o.map((p) => p[0]), y = o.map((p) => p[1]); expect(g.at[0]).toBeGreaterThan(Math.min(...x)); expect(g.at[0]).toBeLessThan(Math.max(...x)); expect(g.at[1]).toBeGreaterThan(Math.min(...y)); expect(g.at[1]).toBeLessThan(Math.max(...y)); }
    expect(gardens(spec)).toEqual(all);
    const tall = all.filter((g) => g.kind === 'bush').map((g) => ('height' in g ? g.height : 0)); // cushions and grown shrubs, never a row of one size
    expect(Math.min(...tall)).toBeLessThan(0.7); expect(Math.max(...tall)).toBeGreaterThan(1.6);
    expect(gardens(readStreet({ v: 1, houses: [house(140, -8, 170, 8)] }).spec)).toEqual([]);
  });
  it('is only there while the house is away, and comes and goes with it', () => {
    const c = new Clearing(spec, () => 0);
    c.set(true, true);
    c.look(SOUTH, 0); expect(ORDER.map((i) => c.away(i))).toEqual([true, false, false]); expect(c.turns).toBe(1);
    c.look(SOUTH, 1); expect(c.turns).toBe(1);
    c.look(HIGH, 2); expect(ORDER.map((i) => c.away(i))).toEqual([false, false, false]); expect(c.turns).toBe(2);
  });
});
