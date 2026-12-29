/** Signs and door panels on the home's own house, and the letters they are made of (docs/BUILDING.md "Shops"). Numbers only, no WebGL. */
import { KEY_LINES } from '../src/lib/keypad';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildHouse, materialList, PIECES, type HouseMesh, type Piece } from '../src/engine/house/build';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { houseUniforms } from '../src/engine/house/material';
import type { HousePictures } from '../src/engine/house/pictures';
import { houseMaterials, shopGlows, SHOPS, wordStrokes } from '../src/engine/house/shops';
import { drawPlain } from '../src/engine/light/no-card';
import { cleanHouse, housePlace, signBox, type HouseAccess, type HouseSign, type HouseSpec } from '../src/lib/house-spec';
import { lettersWide, strokeLetters } from '../src/lib/stroke-letters';

/** A house of 10 x 8 m on two floors, a shop with two windows in its first wall and the home upstairs. */
const house = (more: { signs?: HouseSign[]; access?: HouseAccess[] } = {}): HouseSpec => ({
  version: 1,
  frame: { on: 'plan', at: [0, 0], turn: 0 },
  ground: 0,
  materials: {
    wall: { kind: 'brick', colour: '#885544' }, roof: { kind: 'tiles', colour: '#774433' },
    board: { kind: 'plain', colour: '#223344' }, ink: { kind: 'plain', colour: '#eeddaa', glow: 0.6 }, steel: { kind: 'plain', colour: '#99a0a6' }, key: { kind: 'plain', colour: '#222222' },
  },
  windows: { shop: { kind: 'shop', width: 2, height: 1.9 } },
  bodies: [{
    name: 'house', outline: [[0, 0], [10, 0], [10, 8], [0, 8]], foot: 0, top: 6, floors: [0, 3],
    fronts: [{ edges: [0], walls: [{ material: 'wall' }], windows: [{ window: 'shop', x: [3, 6], z: [0.5] }], ...more }, { edges: [1, 2, 3], walls: [{ material: 'wall' }] }],
    roof: { material: 'roof' },
  }],
  home: { body: 0, floor: 1 },
});
const SIGN: HouseSign = { text: 'Puddle & Crumb', x: 4.5, z: 2.5, size: 0.25, board: 'board', letters: 'ink' };
const PANEL: HouseAccess = { how: 'both', x: 8.5, z: 1.4, body: 'steel', keys: 'key' };

const build = (s: HouseSpec, mine?: (x: number, z: number) => boolean): HouseMesh => {
  expect(cleanHouse(structuredClone(s)).error).toBeNull();
  return buildHouse(s, housePlace(s), mine);
};
/** Every corner of one material in one piece: [x, y, z, marks]. */
function corners(s: HouseSpec, m: HouseMesh, material: string, piece: Piece): [number, number, number, number][] {
  const n = Object.keys(houseMaterials(s)).indexOf(material), of = m.solid[piece];
  return of.pos.flatMap((_, i) => (i % 3 === 0 && of.mat[(i / 3) * 4] === n ? [[of.pos[i]!, of.pos[i + 1]!, of.pos[i + 2]!, of.mat[(i / 3) * 4 + 2]!] as [number, number, number, number]] : []));
}
const span = (v: number[]): [number, number] => [Math.min(...v), Math.max(...v)];

describe('the letters', () => {
  it('has strokes for the whole alphabet and every digit, inside its own box', () => {
    for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789&\'-.,:!?+/()') {
      const [l] = strokeLetters(c);
      expect(l!.lines.length, c).toBeGreaterThan(0);
      for (const line of l!.lines) {
        expect(line.length % 2, c).toBe(0);
        line.forEach((v, i) => { expect(v, c).toBeGreaterThanOrEqual(0); expect(v, c).toBeLessThanOrEqual(i % 2 ? 1 : l!.wide); });
        // No line of no length: it would have no way to run.
        for (let i = 0; i + 3 < line.length; i += 2) expect(Math.hypot(line[i + 2]! - line[i]!, line[i + 3]! - line[i + 1]!), c).toBeGreaterThan(0.01);
      }
      const w = wordStrokes(c, 1);
      expect(w.strokes.flat().every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)), c).toBe(true);
    }
  });

  it('keeps the ring and the dots of Å, Ä and Ö, on a lower letter inside the same box', () => {
    for (const [marked, plain, marks] of [['Å', 'A', 1], ['Ä', 'A', 2], ['Ö', 'O', 2]] as const) {
      for (const text of [marked, marked.toLowerCase(), marked.normalize('NFD')]) {
        const [l] = strokeLetters(text), [under] = strokeLetters(plain);
        expect(l!.wide, text).toBe(under!.wide);
        expect(l!.lines.length, text).toBe(under!.lines.length + marks);
        const high = (lines: number[][]) => lines.flatMap((line) => line.filter((_, i) => i % 2));
        // The letter itself ends well under its mark, and nothing leaves the box.
        const own = Math.max(...high(l!.lines.slice(0, -marks))), mark = Math.min(...high(l!.lines.slice(-marks)));
        expect(mark - own, text).toBeGreaterThan(0.1);
        for (const line of l!.lines) line.forEach((v, i) => { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(i % 2 ? 1 : l!.wide); });
      }
    }
    expect(strokeLetters('smörgåsen')).toHaveLength(9);
  });

  it('leaves other accents off, and leaves a gap for what it does not have', () => {
    expect(wordStrokes('Ép’–É', 0.3)).toEqual(wordStrokes('EP\'-E', 0.3));
    const [gap] = strokeLetters('☕');
    expect(gap!.lines).toEqual([]);
    expect(gap!.wide).toBeGreaterThan(0);
    expect(wordStrokes('A☕B', 1).wide).toBeGreaterThan(wordStrokes('AB', 1).wide);
    expect(wordStrokes('', 1)).toEqual({ strokes: [], wide: 0 });
    expect(lettersWide(strokeLetters('\u0301'))).toBe(0);
  });

  it('keeps the shops\' own words as they were', () => {
    for (const { word } of SHOPS) expect(wordStrokes(word, 0.42).wide).toBeCloseTo(0.42 * (lettersWide(strokeLetters(word))), 9);
    // A letter is as wide as before: BOOKS is its five letters and the four gaps between.
    expect(wordStrokes('BOOKS', 1).wide).toBeCloseTo(0.55 + 0.58 + 0.58 + 0.56 + 0.55 + 4 * 0.24, 9);
  });
});

describe('a sign with no letter that can be drawn', () => {
  it('refuses the file, and says so without its words', () => {
    const out = cleanHouse(house({ signs: [{ ...SIGN, text: 'Кафе Ø' }] }));
    expect(out.spec).toBeNull();
    expect(out.error).toMatch(/signs\[0\]\.text: has no letter that can be drawn/);
    expect(out.error).not.toMatch(/Кафе/);
  });
});

describe('a sign on the house', () => {
  const s = house({ signs: [SIGN] });

  it('stands its board out of the wall with the words raised on it', () => {
    const m = build(s), box = signBox(SIGN), h = m.heights;
    const board = corners(s, m, 'board', 'below'), ink = corners(s, m, 'ink', 'below');
    expect(span(board.map((p) => p[0]))[0]).toBeCloseTo(box.x[0], 6);
    expect(span(board.map((p) => p[0]))[1]).toBeCloseTo(box.x[1], 6);
    expect(span(board.map((p) => p[1]))[0]).toBeCloseTo(box.z[0] - h.zero, 6);
    expect(span(board.map((p) => p[1]))[1]).toBeCloseTo(box.z[1] - h.zero, 6);
    // The words are on the board, centred, and their faces the furthest out of all.
    const [a, b] = span(ink.map((p) => p[0]));
    expect((a + b) / 2).toBeCloseTo(SIGN.x, 1);
    expect(a).toBeGreaterThan(box.x[0]);
    expect(b).toBeLessThan(box.x[1]);
    // The wall faces the other way from the plan's rooms, along -z or +z: how far out is how far from the wall's line.
    const out = (p: [number, number, number, number]) => Math.abs(p[2]);
    expect(Math.max(...ink.map(out))).toBeGreaterThan(Math.max(...board.map(out)) + 0.02);
  });

  it('turns every triangle the way it says it faces', () => {
    const m = build(house({ signs: [SIGN, { ...SIGN, text: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', z: 4.5, size: 0.3, board: undefined }, { ...SIGN, text: '0123456789', z: 0.2, x: 8.5, size: 0.15 }], access: [PANEL, { ...PANEL, how: 'code', x: 0.5 }, { ...PANEL, how: 'tag', x: 9.6 }] }));
    for (const piece of PIECES) {
      const q = m.solid[piece];
      for (let i = 0; i < q.index.length; i += 3) {
        const [a, b, c] = q.index.slice(i, i + 3).map((k) => new THREE.Vector3().fromArray(q.pos, k * 3)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
        const way = b.sub(a).cross(c.sub(a));
        if (way.length() / 2 < 1e-6) continue;
        expect(way.normalize().dot(new THREE.Vector3().fromArray(q.nor, q.index[i]! * 3))).toBeGreaterThan(0.95);
      }
    }
  });

  it('takes the place of the shop\'s own word, and leaves its awning', () => {
    const word = (spec: HouseSpec) => corners(spec, build(spec), '~letters', 'below').length;
    expect(word(house())).toBeGreaterThan(0);
    expect(word(house({ signs: [SIGN] }))).toBe(0);
    expect(word(house({ signs: [] }))).toBeGreaterThan(0);
    // A cafe (the house's second shop sells what has an awning).
    const two = house({ signs: [SIGN] });
    two.bodies[0]!.fronts[0]!.windows = [{ window: 'shop', x: [1.5, 8], z: [0.5] }];
    expect(corners(two, build(two), '~green', 'below').length).toBeGreaterThan(0);
  });

  it('is left out where it would reach over the home\'s floor or ceiling', () => {
    for (const z of [2.8, 2.99]) {
      const across = house({ signs: [{ ...SIGN, z }] }), m = build(across);
      for (const piece of PIECES) for (const material of ['board', 'ink']) expect(corners(across, m, material, piece), `${piece} ${z}`).toEqual([]);
    }
    for (const [z, piece] of [[2, 'below'], [3.5, 'home']] as const) {
      const one = house({ signs: [{ ...SIGN, z }] });
      expect(corners(one, build(one), 'ink', piece).length).toBeGreaterThan(0);
    }
  });

  it('is out of the way while you look out of the home\'s windows beside it', () => {
    const up = house({ signs: [{ ...SIGN, z: 3.5 }] });
    const marks = (mine?: () => boolean) => new Set(corners(up, build(up, mine), 'ink', 'home').map((p) => p[3] & 2));
    expect([...marks(() => true)]).toEqual([2]);
    expect([...marks()]).toEqual([0]);
  });

  it('is flat, without sides, when there is no graphics card', () => {
    const full = corners(s, build(s), 'ink', 'below').length;
    drawPlain(true);
    try {
      const flat = corners(s, build(s), 'ink', 'below').length;
      expect(flat).toBeGreaterThan(0);
      expect(flat * 4).toBeLessThan(full);
    } finally { drawPlain(false); }
  });
});

describe('a door panel', () => {
  it('is a box with a light, and twelve keys, a round field for a tag with a pale mark, or both', () => {
    const faces = (how: HouseAccess['how']) => {
      const s = house({ access: [{ ...PANEL, how }] }), m = build(s);
      const body = corners(s, m, 'steel', 'below'), keys = corners(s, m, 'key', 'below'), led = corners(s, m, '~led', 'below'), mark = corners(s, m, '~wave', 'below');
      // Larger than a real one, or nobody would make it out.
      expect(span(body.map((p) => p[0]))).toEqual([expect.closeTo(8.4, 6), expect.closeTo(8.6, 6)]);
      // Heights in the engine count from the home's floor.
      const zero = m.heights.zero;
      expect(span(body.map((p) => p[1] + zero))).toEqual([expect.closeTo(1.24, 6), expect.closeTo(1.56, 6)]);
      for (const [x, y] of [...keys, ...led, ...mark]) { expect(x).toBeGreaterThan(8.4); expect(x).toBeLessThan(8.6); expect(y + zero).toBeGreaterThan(1.24); expect(y + zero).toBeLessThan(1.56); }
      expect(led).toHaveLength(4);
      return { keys: keys.length, mark: mark.length / 4 };
    };
    // Twelve keys of four corners; a disc of sixteen; three arcs of three pieces.
    expect(faces('code')).toEqual({ keys: 48, mark: 0 });
    expect(faces('tag')).toEqual({ keys: 16, mark: 9 });
    expect(faces('both')).toEqual({ keys: 64, mark: 9 });
  });

  it('writes 1 to 9, a star, 0 and a hash on its keys, each mark on its own key and just before it', () => {
    const s = house({ access: [PANEL] }), m = build(s), keys = corners(s, m, 'key', 'below'), ink = corners(s, m, '~digit', 'below');
    // Four corners a line of a mark.
    expect(ink).toHaveLength(4 * KEY_LINES.flat().length);
    const boxes = Array.from({ length: 12 }, (_, i) => { const q = keys.slice(i * 4, i * 4 + 4); return { x: span(q.map((p) => p[0])), y: span(q.map((p) => p[1])), z: q[0]![2] }; });
    let at = 0;
    for (let row = 0; row < 4; row++) for (let col = 0; col < 3; col++) {
      // The keys are built from the bottom row up; the top row reads 1 2 3.
      const n = KEY_LINES[(3 - row) * 3 + col]!.length * 4, mine = ink.slice(at, (at += n)), k = boxes[row * 3 + col]!;
      for (const [x, y, z] of mine) {
        expect(x).toBeGreaterThan(k.x[0]!); expect(x).toBeLessThan(k.x[1]!); expect(y).toBeGreaterThan(k.y[0]!); expect(y).toBeLessThan(k.y[1]!);
        expect(Math.abs(z - k.z)).toBeGreaterThan(0.0005);
      }
    }
  });

  it('has its light shine at night, and does without its own colours in a house that has no room for them', () => {
    const s = house({ access: [PANEL] }), names = Object.keys(houseMaterials(s));
    expect(shopGlows(names)[names.indexOf('~led')]).toBe(1);
    for (let i = 0; Object.keys(s.materials).length < 32; i++) s.materials[`spare${i}`] = { kind: 'plain', colour: '#101010' };
    expect(Object.keys(houseMaterials(s))).not.toContain('~led');
    // The light is in the keys' material then.
    expect(corners(s, build(s), 'key', 'below')).toHaveLength(68);
  });
});

describe('without a sign', () => {
  it('builds the same house as before', () => {
    const none = build(house()), empty = build(house({ signs: [], access: [] }));
    for (const piece of PIECES) expect(empty.solid[piece]).toEqual(none.solid[piece]);
    expect(build(DEMO_HOUSE).triangles).toBe(build(structuredClone(DEMO_HOUSE)).triangles);
  });
});

describe('a material lit at night', () => {
  const pictures = { layer: (k: string) => (k === 'plain' ? -1 : 2), tone: { value: null }, relief: { value: null }, ready: { value: [0] } } as unknown as HousePictures;

  it('tells the shader how softly, whether it has a picture or not', () => {
    const s = house({ signs: [SIGN] });
    s.materials.wall!.glow = 0.5;
    const names = Object.keys(houseMaterials(s)), a = houseUniforms(materialList(s), Object.values(s.windows), pictures, 0).hsMatA.value;
    const lit = (w: number) => (w < 0 ? Math.max(-1 - w, 0) : (w - Math.floor(w)) * 2.5);
    expect(lit(a[names.indexOf('ink')]!.w)).toBeCloseTo(0.6, 6);
    expect(lit(a[names.indexOf('board')]!.w)).toBe(0);
    expect(lit(a[names.indexOf('wall')]!.w)).toBeCloseTo(0.5, 6);
    // Its picture is still the same one.
    expect(Math.floor(a[names.indexOf('wall')]!.w + 0.5)).toBe(2);
    expect(a[names.indexOf('roof')]!.w).toBe(2);
  });
});
