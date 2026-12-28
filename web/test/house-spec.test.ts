/** What a house looks like as data: the checks, and where it stands on the plan (docs/BUILDING.md "The HouseSpec"). */
import { describe, expect, it } from 'vitest';
import { DEMO_HOUSE, demoHouse } from '../src/engine/house/demo-house';
import { autoHouse } from '../src/engine/house/auto';
import { roofRoom } from '../src/engine/house/build';
import { buildingHeights } from '../src/lib/building';
import { bayLine, bayWalls, cleanHouse, HOUSE_LIMITS, houseArea2, houseBlock, houseEdges, houseHeights, houseHoles, housePlace, housePoint, seatHouse, type HouseBay, type HousePoint, type HouseSpec } from '../src/lib/house-spec';
import { DEMO_BUILDING } from '../src/providers/demo';

/** A plain house of 10 x 8 m on two floors, with one window in its first wall. */
const plain = (): HouseSpec => ({
  version: 1,
  frame: { on: 'plan', at: [0, 0], turn: 0 },
  ground: 0,
  materials: { wall: { kind: 'brick', colour: '#885544', joint: '#aaa099' }, roof: { kind: 'tiles', colour: '#774433' } },
  windows: { w: { kind: 'window', width: 1.2, height: 1.4 } },
  bodies: [{
    name: 'house', outline: [[0, 0], [10, 0], [10, 8], [0, 8]], foot: -0.5, top: 6, floors: [0.3, 3.3],
    fronts: [{ edges: [0], walls: [{ material: 'wall' }], windows: [{ window: 'w', x: [2], z: [1, 4] }] }, { edges: [1, 2, 3], walls: [{ material: 'wall' }] }],
    roof: { material: 'roof' },
  }],
  home: { body: 0, floor: 1 },
});
/** A part of a file somebody wrote by hand: anything may be in it. */
type Loose = any;
/** What is said about the plain house after `change`. */
const said = (change: (s: Loose) => unknown): string | null => { const s = structuredClone(plain()) as unknown as Loose; change(s); return cleanHouse(s).error; };
const front = (s: Loose) => s.bodies![0]!.fronts![0]!;
const set = (o: Loose, v: object) => Object.assign(o, v);

describe('checking a HouseSpec', () => {
  it('takes the demo house and every house worked out from an outline as they are', () => {
    expect(cleanHouse(structuredClone(DEMO_HOUSE))).toEqual({ spec: DEMO_HOUSE, error: null });
    for (const b of [DEMO_BUILDING, { ...DEMO_BUILDING, holes: undefined, levels: 2, floor: 1, roof: 'pitched' as const, footprint: [[0, 0], [9, 0], [9, 7], [0, 7]] as HousePoint[] }, { ...DEMO_BUILDING, levels: 14, holes: [] }]) {
      const auto = autoHouse(b), out = cleanHouse(structuredClone(auto));
      expect(out.error).toBeNull();
      expect(out.spec).toEqual(auto);
    }
  });

  it('needs no floor for the home: the one saved in the app counts, the ground floor stands in', () => {
    const s = plain(); delete s.home.floor;
    expect(cleanHouse(structuredClone(s))).toEqual({ spec: s, error: null });
    expect(houseHeights(s).zero).toBe(0.3);
    expect(houseHeights(plain()).zero).toBe(3.3);
  });

  it('leaves out what it does not know, wherever it is', () => {
    const s = structuredClone(plain()) as unknown as Loose;
    set(s, { address: 'no', script: '<b>' }); set(s.bodies![0]!, { owner: 1 }); set(front(s), { note: 'x' }); set(s.materials!.wall!, { url: 'https://example.com/a.png' });
    expect(cleanHouse(s)).toEqual({ spec: plain(), error: null });
  });

  it('never throws, whatever it is given', () => {
    const loop: Record<string, unknown> = { version: 1 }; loop.frame = loop; loop.bodies = [loop];
    for (const v of [null, undefined, 3, 'house', [], {}, { version: 2 }, { version: 1 }, loop, { version: 1, frame: { on: 'plan', at: [0, 0], turn: 0 }, materials: { __proto__: null } }]) {
      const r = cleanHouse(v);
      expect(r.spec).toBeNull();
      expect(r.error).toMatch(/\S/);
    }
  });

  it.each<[string, (s: Loose) => unknown, RegExp]>([
    ['another version', (s) => set(s, { version: 9 }), /version: should be 1/],
    ['a colour that is none', (s) => set(s.materials!.wall!, { colour: 'red' }), /materials\.wall\.colour: should be a colour/],
    ['a kind of wall it does not know', (s) => set(s.materials!.wall!, { kind: 'gold' }), /materials\.wall\.kind: should be one of/],
    ['a number that is none', (s) => set(s.windows!.w!, { width: Number.NaN }), /windows\.w\.width: should be a number/],
    ['a window type that is not there', (s) => set(front(s).windows![0]!, { window: 'x' }), /there is no window called x/],
    ['a material that is not there', (s) => set(front(s).walls![0]!, { material: 'toString' }), /there is no material called toString/],
    ['an outline drawn the wrong way round', (s) => (s.bodies![0]!.outline as unknown as unknown[]).reverse(), /outline: should go round counter-clockwise/],
    ['a courtyard drawn the wrong way round', (s) => set(s.bodies![0]!, { holes: [[[2, 2], [6, 2], [6, 6], [2, 6]]] }), /holes\[0\]: should go round clockwise/],
    ['the same corner twice', (s) => (s.bodies![0]!.outline as unknown as unknown[]).splice(1, 0, [0, 0]), /is the same point twice/],
    ['a wall without a front', (s) => set(s.bodies![0]!.fronts![1]!, { edges: [1, 2] }), /edge 3 has no front/],
    ['a wall with two fronts', (s) => set(s.bodies![0]!.fronts![1]!, { edges: [0, 1, 2, 3] }), /edge 0 already has a front/],
    ['a window outside its wall', (s) => set(front(s).windows![0]!, { x: [9.8] }), /window w at x 9\.20 sticks out of a wall 10\.00 m wide/],
    ['a window over the walls\' top', (s) => set(front(s).windows![0]!, { z: [5] }), /window w at z 5\.00 sticks out/],
    ['two windows on each other', (s) => set(front(s).windows![0]!, { x: [2, 2.6] }), /are on top of each other/],
    ['a window under a bay', (s) => set(front(s), { bays: [{ x: [1, 4], z: [3, 6], out: 0.8, shape: 'box', faces: [{ walls: [{ material: 'wall' }] }] }] }), /a bay.*on top of each other|on top of each other/],
    ['a window too big for its bay', (s) => set(front(s), { windows: [], bays: [{ x: [1, 4], z: [3, 6], out: 0.8, shape: 'box', faces: [{ walls: [{ material: 'wall' }], windows: [{ window: 'w', x: [0.4], z: [3.5] }] }] }] }), /bays\[0\]\.faces\[0\]: window w .* sticks out/],
    ['an arch higher than its window', (s) => set(s.windows!.w!, { head: 'segment', rise: 1.5 }), /the arch is higher than the window/],
    ['floors out of order', (s) => set(s.bodies![0]!, { floors: [3, 1] }), /floors\[1\]: should be above the floor before it/],
    ['a balcony with an end or a handrail of nothing', (s) => set(front(s), { balconies: [{ x: [4, 6], z: [3.3], out: 1, slab: { material: 'wall', thick: 0.15 }, rail: { kind: 'sheet', material: 'wall', height: 1, sides: 'wall', grip: 'gold' } }] }), /rail\.grip: there is no material called gold/],
    ['half a floor', (s) => set(s.home!, { floor: 0.5 }), /home: body and floor should be whole numbers/],
    ['a floor the house does not have', (s) => set(s.home!, { floor: 5 }), /home\.floor: should be a number from 0 to 1/],
    ['a home wall that is not there', (s) => set(s.home!, { windows: [{ edge: 7, x: [1, 2] }] }), /home\.windows\[0\]\.edge/],
    ['far too many windows', (s) => { set(s.windows!.w!, { width: 0.1, height: 0.1 }); set(s.bodies![0]!, { top: 100 }); set(front(s), { windows: [{ window: 'w', x: Array.from({ length: 60 }, (_, i) => 0.2 + i * 0.16), z: Array.from({ length: 60 }, (_, i) => i * 1.5) }] }); }, new RegExp(`too many windows \\(at most ${HOUSE_LIMITS.openings}\\)`)],
  ])('says in plain words what is wrong: %s', (_, change, what) => { expect(said(change)).toMatch(what); });
});

describe('signs and door panels of the file\'s own', () => {
  const sign = { text: 'Puddle & Crumb', x: 6, z: 2.6, size: 0.3, board: 'wall', letters: 'roof' };
  const panel = { how: 'both', x: 3.5, z: 1.4, body: 'wall', keys: 'roof' };
  const fitted = (): HouseSpec => { const s = plain(); Object.assign(s.bodies[0]!.fronts[0]!, { signs: [{ ...sign }], access: [{ ...panel }] }); s.materials.roof!.glow = 0.4; return s; };

  it('keeps them as they are, and cleaning twice changes nothing', () => {
    const s = fitted();
    expect(cleanHouse(structuredClone(s))).toEqual({ spec: s, error: null });
    // Without a board a sign has none, and its words are cleaned like every sign's.
    const bare = plain();
    Object.assign(bare.bodies[0]!.fronts[0]!, { signs: [{ ...sign, board: null, text: '  Tinder\u202eleaf\n Books ' }] });
    const { board: _, ...rest } = sign;
    const out = cleanHouse(bare).spec!;
    expect(out.bodies[0]!.fronts[0]!.signs).toEqual([{ ...rest, text: 'Tinderleaf Books' }]);
    expect(cleanHouse(structuredClone(out))).toEqual({ spec: out, error: null });
    // A long one is cut.
    Object.assign(bare.bodies[0]!.fronts[0]!, { signs: [{ ...sign, size: 0.1, text: 'a'.repeat(10_000) }] });
    expect(cleanHouse(bare).spec!.bodies[0]!.fronts[0]!.signs![0]!.text).toHaveLength(28);
  });

  const signs = (l: unknown) => (s: Loose) => set(front(s), { signs: l });
  const access = (l: unknown) => (s: Loose) => set(front(s), { access: l });
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ text: 'A', x: 0.5 + (i % 12) * 0.7, z: 2.6, size: 0.2, letters: 'roof' }));
  const panels = (n: number) => Array.from({ length: n }, (_, i) => ({ ...panel, x: 0.3 + i * 0.3, z: 2.6 }));

  it.each<[string, (s: Loose) => unknown, RegExp]>([
    ['signs that are no list', signs({}), /fronts\[0\]\.signs: should be a list/],
    ['a sign that is no group', signs([3]), /signs\[0\]: should be a group of named values/],
    ['a sign without words', signs([{ ...sign, text: undefined }]), /signs\[0\]\.text: should be a few words/],
    ['a sign with only unseen ones', signs([{ ...sign, text: '\u200b \u202e' }]), /signs\[0\]\.text: should be a few words/],
    ['a sign nowhere along', signs([{ ...sign, x: 'left' }]), /signs\[0\]\.x: should be a number/],
    ['a sign nowhere up', signs([{ ...sign, z: Number.POSITIVE_INFINITY }]), /signs\[0\]\.z: should be a number/],
    ['letters too small', signs([{ ...sign, size: 0.04 }]), /signs\[0\]\.size: should be a number from 0\.05 to 1/],
    ['letters too big', signs([{ ...sign, size: 1.2 }]), /signs\[0\]\.size: should be a number from 0\.05 to 1/],
    ['a board of no material', signs([{ ...sign, board: 'gold' }]), /signs\[0\]\.board: there is no material called gold/],
    ['letters of no material', signs([{ ...sign, letters: undefined }]), /signs\[0\]\.letters: there is no material called/],
    ['a sign past the wall\'s end', signs([{ ...sign, x: 9.5 }]), /a sign at x [\d.]+ sticks out of a wall 10\.00 m wide/],
    ['a sign over the walls\' top', signs([{ ...sign, z: 5.8 }]), /a sign at z [\d.]+ sticks out of a wall from -0\.50 to 6\.00/],
    ['two signs on each other', signs([sign, sign]), /a sign and a sign are on top of each other/],
    ['more signs than a house has', signs(many(13)), /signs: is too long \(at most 12\)/],
    ['more signs on all its walls together', (s) => set(s.bodies![0]!.fronts![1]!, { signs: many(5).map((g, i) => ({ ...g, x: 0.5 + i })) }), /has too many signs \(at most 12 a house\)/],
    ['door panels that are no list', access('x'), /fronts\[0\]\.access: should be a list/],
    ['a panel of no kind', access([{ ...panel, how: 'voice' }]), /access\[0\]\.how: should be one of code, tag, both/],
    ['a panel nowhere along', access([{ ...panel, x: undefined }]), /access\[0\]\.x: should be a number/],
    ['a panel nowhere up', access([{ ...panel, z: '1' }]), /access\[0\]\.z: should be a number/],
    ['a body of no material', access([{ ...panel, body: 'gold' }]), /access\[0\]\.body: there is no material called gold/],
    ['keys of no material', access([{ ...panel, keys: 7 }]), /access\[0\]\.keys: there is no material called 7/],
    ['a panel past the wall\'s end', access([{ ...panel, x: 0 }]), /a door panel at x -0\.10 sticks out of a wall/],
    ['a panel under the walls\' foot', access([{ ...panel, z: -0.45 }]), /a door panel at z -0\.61 sticks out/],
    ['a panel on a sign', (s) => set(front(s), { signs: [sign], access: [{ ...panel, x: 6, z: 2.7 }] }), /a sign and a door panel are on top of each other|a door panel and a sign are on top of each other/],
    ['more panels than a house has', (s) => set(s.bodies![0]!.fronts![1]!, { access: panels(5) }), /has too many door panels \(at most 12 a house\)/],
    ['a light that is no share', (s) => set(s.materials!.wall!, { glow: 1.5 }), /materials\.wall\.glow: should be a number from 0 to 1/],
  ])('says in plain words what is wrong: %s', (_, change, what) => { expect(said(change)).toMatch(what); });

  it('never puts a sign\'s words into what it says', () => {
    expect(said(signs([{ ...sign, text: 'Zibblewick', x: 9.9 }]))).not.toMatch(/Zibblewick/);
  });
});

describe('a house\'s parts', () => {
  it('counts the outline\'s walls first, then the courtyard\'s, each with its outside on the right', () => {
    const e = houseEdges({ outline: [[-12, -22], [22, -22], [22, 4], [-12, 4]], holes: [[[0, -8], [12, -8], [12, -16], [0, -16]]] });
    expect(e.map((x) => x.ring)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    // Two metres to the right of an outline's wall is outside the outline; of a courtyard's wall inside the courtyard.
    for (const { a, b, length, ring } of e) {
      const m: HousePoint = [(a[0] + b[0]) / 2 + (2 * (b[1] - a[1])) / length, (a[1] + b[1]) / 2 - (2 * (b[0] - a[0])) / length];
      const inBox = m[0] > -12 && m[0] < 22 && m[1] > -22 && m[1] < 4, inYard = m[0] > 0 && m[0] < 12 && m[1] > -16 && m[1] < -8;
      expect(ring ? inYard : !inBox).toBe(true);
    }
  });

  it('stops a roof before a yard\'s corner runs through the wing behind it', () => {
    // An L-shaped yard's end, 3.6 m from the back street: the slopes meet half way, not where the sides turn round.
    const wing = DEMO_HOUSE.bodies[0]!.outline;
    expect(roofRoom([wing], () => true)).toBeCloseTo(1.8, 2);
    expect(roofRoom([[[0, 0], [10, 0], [10, 6], [0, 6]]], () => true)).toBeCloseTo(3, 2);
  });

  it('draws every shape of bay from the wall out and back to it', () => {
    for (const shape of ['box', 'canted', 'pointed', 'round'] as const) {
      const b: Pick<HouseBay, 'shape' | 'x' | 'out'> = { shape, x: [2, 5], out: 0.9 }, line = bayLine(b);
      expect(line.length - 1).toBe(bayWalls(b));
      expect(line[0]).toEqual([2, 0]);
      expect(line.at(-1)![0]).toBeCloseTo(5, 6);
      expect(line.at(-1)![1]).toBe(0);
      expect(Math.max(...line.map((p) => p[1]))).toBeCloseTo(0.9, 6);
      line.slice(1).forEach((p, i) => expect(p[0]).toBeGreaterThanOrEqual(line[i]![0] - 1e-9));
    }
  });

  it('puts a window at every x on every z', () => {
    expect(houseHoles({ walls: [{ material: 'wall' }], windows: [{ window: 'w', x: [2, 4], z: [1, 4] }] }, plain().windows)).toHaveLength(4);
  });
});

describe('where a house stands', () => {
  const at = (s: HouseSpec, b: { footprint: HousePoint[]; origin?: HousePoint }, north = 0) => { const p = seatHouse(s, b, north); return p && s.bodies[0]!.outline.map((q) => housePoint(p, q).map((v) => Math.round(v * 100) / 100 + 0)); };

  it('has the demo\'s house on the demo\'s building, floor for floor', () => {
    // The demo's north lies down its plan.
    expect(at(DEMO_HOUSE, DEMO_BUILDING, 180)).toEqual([[-5.4, 4], [16.8, 4], [16.8, -14], [8.8, -14], [8.8, 0.4], [5.4, 0.4], [5.4, -4], [-5.4, -4]]);
    // All of it together fills the building's outline, and leaves its yard free.
    const place = seatHouse(DEMO_HOUSE, DEMO_BUILDING, 180)!, all = DEMO_HOUSE.bodies.flatMap((q) => q.outline.map((p) => housePoint(place, p))), box = (r: readonly (readonly number[])[]) => [0, 1].flatMap((k) => [Math.min(...r.map((p) => p[k]!)), Math.max(...r.map((p) => p[k]!))]);
    box(all).forEach((v, i) => expect(v).toBeCloseTo(box(DEMO_BUILDING.footprint)[i]!, 6));
    const area = (r: readonly (readonly number[])[]) => Math.abs(houseArea2(r as HousePoint[])) / 2;
    expect(DEMO_HOUSE.bodies.reduce((n, q) => n + area(q.outline), 0) + area(DEMO_BUILDING.holes![0]!)).toBeCloseTo(area(DEMO_BUILDING.footprint), 4);
    expect(houseBlock(DEMO_HOUSE)).toHaveLength(3);
    const h = houseHeights(DEMO_HOUSE), b = buildingHeights(DEMO_BUILDING);
    expect(h.ground).toBeCloseTo(b.ground, 6);
    expect(h.home[1] - h.home[0]).toBeCloseTo(b.home[1] - b.home[0], 6);
    expect(h.eaves).toBeLessThan(b.top);
  });

  it('is only used for the building it was made for', () => {
    expect(seatHouse(DEMO_HOUSE, DEMO_BUILDING, 180)).not.toBeNull();
    expect(seatHouse(DEMO_HOUSE, { footprint: [[26, -4], [44, -4], [44, 14], [26, 14]], origin: [0, 0] }, 180)).toBeNull();
    expect(seatHouse(DEMO_HOUSE, { footprint: DEMO_BUILDING.footprint.map(([x, z]): HousePoint => [x + 90, z]), origin: [0, 0] }, 180)).toBeNull();
    expect(demoHouse(DEMO_BUILDING)).toBe(DEMO_HOUSE);
    expect(demoHouse({ ...DEMO_BUILDING, levels: 9 })).toBeNull();
    expect(demoHouse(undefined)).toBeNull();
  });

  it('moves a house from the map onto the outline when the pin is a few metres off, and turns with north', () => {
    const house: HouseSpec = { ...plain(), frame: { on: 'map', at: [100, 50], turn: 0 } };
    // The same outline on the plan with north up, but 6 m further east and 3 m further south than the pin says.
    const b = { footprint: [[106, -47], [116, -47], [116, -55], [106, -55]] as HousePoint[], origin: [0, 0] as HousePoint };
    expect(at(house, b)).toEqual([[106, -47], [116, -47], [116, -55], [106, -55]]);
    // Turned: the plan's up is west, so north lies to the right.
    const p = housePlace(house, 90);
    expect(p.at.map((v) => Math.round(v))).toEqual([50, 100]);
    // One drawn on the plan itself stays where it was drawn.
    expect(at(plain(), { footprint: [[0.5, 0], [10.5, 0], [10.5, -8], [0.5, -8]] })).toEqual([[0, 0], [10, 0], [10, -8], [0, -8]]);
  });

  it('knows two halves built wall to wall as the one building they are on the map', () => {
    const s = plain(), half = s.bodies[0]!;
    s.frame = { on: 'map', at: [0, 0], turn: 0 };
    s.bodies = [half, { ...half, name: 'north', outline: half.outline.map(([x, y]): HousePoint => [x, y + 8]) }, { ...half, name: 'yard', outline: half.outline.map(([x, y]): HousePoint => [x - 30, y]) }];
    expect(houseBlock(s).map((b) => b.name)).toEqual(['house', 'north']);
    // The map's outline covers both halves, 2 m to the west of the pin's idea of it.
    expect(at(s, { footprint: [[-2, 0], [8, 0], [8, -16], [-2, -16]] })![0]).toEqual([-2, 0]);
  });
});
