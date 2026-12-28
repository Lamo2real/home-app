/** Shop fronts and signs in the 3D street (docs/STREET.md "Shop fronts and signs"). Every name here is made up. */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawPlain } from '../src/engine/light/no-card';
import { createStreet, type Quality, type Street, type StreetSky } from '../src/engine/street';
import { Clearing } from '../src/engine/street/clear';
import { FRONT_ROOM, Fronts, ONE_FRONT, TRADES, type FrontWall } from '../src/engine/street/fronts';
import { buildHouses } from '../src/engine/street/houses';
import { StreetLight } from '../src/engine/street/light';
import { areaOf, groundMap, heightMap, lampMap } from '../src/engine/street/maps';
import type { SignSheet } from '../src/engine/street/sign-sheet';
import { Solid } from '../src/engine/street/solid';
import { readStreet, type StreetFront, type StreetSpec } from '../src/lib/street-spec';
import { serveShipped } from './street-files';

const SKY: StreetSky = { direction: { x: 0.3, y: 0.8, z: 0.5 }, sunColor: '#fff3e2', sunIntensity: 2.8, hemiSky: '#dde6ec', hemiGround: '#5c4b3c', hemiIntensity: 1.1, lampGain: 0.55, exposure: 0.95 };

beforeEach(() => { serveShipped(); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); drawPlain(false); });

/** A house from x0 to x0 + wide, its south wall 12 m north of the origin, facing a street along north = 6. */
const house = (x0: number, wide: number, fronts: object[], more: object = {}) => ({
  outline: [[x0, 12], [x0 + wide, 12], [x0 + wide, 22], [x0, 22]], holes: [], base: 0, eaves: 12, roof: { kind: 'flat', top: 12, look: 'felt', color: '#666a6e', ridge: null },
  wall: { look: 'plaster', color: '#d8c4a0' }, windows: { style: 'two', floors: 3, ground: 3.8, bay: 3, width: 1.2, height: 1.6, frame: '#eeeae0' }, shops: false, fronts, ...more,
});
const read = (houses: object[]): StreetSpec => readStreet({ v: 1, latitude: 50, streets: [{ line: [[-200, 6], [200, 6]], width: 7, pavement: [3, 2.5], paving: 'asphalt' }], houses }).spec;
const front = (x: number, more: object = {}) => ({ at: [x, 12], kind: 'shop', trade: 'books', width: 2.4, ...more });

const mesh = (s: Street | THREE.Group, name: string) => ('group' in s ? (s as Street).group : (s as THREE.Group)).getObjectByName(name) as THREE.Mesh | undefined;
const made = (spec: StreetSpec, quality: Quality = 'high') => createStreet({ spec, sky: SKY, quality });
/** Every corner of a mesh, with what an attribute of it says. */
function corners(m: THREE.Mesh, attribute: string): { x: number; y: number; z: number; at: number[] }[] {
  const p = m.geometry.getAttribute('position'), a = m.geometry.getAttribute(attribute);
  return Array.from({ length: p.count }, (_, i) => ({ x: p.getX(i), y: p.getY(i), z: p.getZ(i), at: Array.from({ length: a.itemSize }, (_, k) => a.array[i * a.itemSize + k]!) }));
}
/** A material's shaders as the street makes them. */
function compiled(m: THREE.Mesh) {
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  (m.material as THREE.Material).onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  return shader;
}

describe('a wall with fronts', () => {
  const spec = read([house(-6, 12, [front(-3), { at: [2, 22], kind: 'garage', width: 2.6 }]), house(10, 12, [])]);

  it('owns its ground floor: the wall draws no window of its own in that row', () => {
    const s = made(spec), all = corners(mesh(s, 'street-walls-plaster')!, 'door');
    const kinds = (test: (c: { x: number; z: number }) => boolean) => [...new Set(all.filter(test).map((c) => c.at[1]))].sort();
    expect(kinds((c) => c.x > -5.9 && c.x < 5.9 && Math.abs(c.z + 12) < 0.01)).toEqual([]); // only its ends stand on the wall
    expect(kinds((c) => c.x <= 6.01 && Math.abs(c.z + 12) < 0.01)).toContain(2); // on the street
    expect(kinds((c) => c.x <= 6.01 && Math.abs(c.z + 22) < 0.01)).toContain(3); // on a yard
    expect(all.filter((c) => c.x > 9).every((c) => c.at[1]! < 1.5)).toBe(true);
    const shader = compiled(mesh(s, 'street-walls-plaster')!).fragmentShader;
    expect(shader).toContain('vDoor.y > 0.5 && vDoor.y < 2.5');
    expect(shader).toContain('!(owned && row < 0.5)');
    s.dispose();
  });

  it('has no sill, awning or rain pipe where the fronts stand', () => {
    // A window with its sill on the ground adds nothing of its own to `bits`: what is left there is the house's.
    const low = (fronts: object[]) => {
      const s = made(read([house(-6, 12, fronts, { shops: false })]));
      const found = corners(mesh(s, 'street-bits')!, 'who').filter((c) => c.y > 0.6 && c.y < 3 && c.z > -11.99 && c.z < -10.5);
      s.dispose();
      return found;
    };
    const span = { kind: 'window', width: 2.8, sill: 0 };
    const bare = low([]), covered = low([front(-4.5, span)]);
    expect(bare.some((c) => c.x < -5), 'a pipe at the left end').toBe(true);
    expect(bare.some((c) => c.x > -4 && c.x < 4), 'sills between the ends').toBe(true);
    expect(covered.some((c) => c.x < -5), 'no pipe through the front').toBe(false);
    expect(covered.some((c) => c.x > -5.9 && c.x < 5), 'no sill on the owned floor').toBe(false);
    expect(covered.some((c) => c.x > 5), 'the other pipe stays').toBe(true);
  });

  it('keeps the random shop awnings of its house away', () => {
    const cloth = (fronts: object[]) => {
      const s = made(read(Array.from({ length: 8 }, (_, i) => house(-52 + i * 13, 12, fronts.map((f) => ({ ...f, at: [-46 + i * 13, 12] })), { shops: true }))));
      const n = corners(mesh(s, 'street-bits')!, 'who').filter((c) => c.y > 2 && c.y < 3.6 && c.z > -11.5 && c.z < -10.5).length;
      s.dispose();
      return n;
    };
    expect(cloth([])).toBeGreaterThan(0);
    expect(cloth([{ kind: 'window', width: 2, sill: 0 }])).toBe(0);
  });

  it('has no bay window hanging over a front: it would hide the name over the door', () => {
    const bays = (fronts: object[]) => {
      const s = made(read(Array.from({ length: 8 }, (_, i) => house(-90 + i * 23, 20, fronts.map((f) => ({ ...f, at: [-80 + i * 23, 12] })), { eaves: 17, windows: { style: 'two', floors: 5, ground: 3.8, bay: 3, width: 1.2, height: 1.6, frame: '#eeeae0' } }))));
      // A bay's own front stands 80 cm out of the wall, from the first floor up.
      const n = corners(mesh(s, 'street-walls-plaster')!, 'door').filter((c) => Math.abs(c.z + 11.2) < 0.01 && c.y > 3.6).length;
      s.dispose();
      return n;
    };
    expect(bays([])).toBeGreaterThan(0);
    expect(bays([{ kind: 'shop', width: 19 }])).toBe(0);
  });

  it('keeps a name under the floor above where the pavement stands high on a slope', () => {
    // The house's foot is 2 m under the pavement, so a sign at its usual height would lie over the first floor's windows.
    const sign = { text: 'Tinderleaf Books', how: 'board', font: 'sans', color: '#eeeeee', back: '#222222', size: 0.28, z: 3.02 };
    const s = made(read([house(-6, 12, [front(0, { signs: [sign] })], { base: -2, eaves: 14 })]));
    const top = Math.max(...corners(mesh(s, 'street-fronts')!, 'frontId').map((c) => c.y));
    expect(top).toBeLessThanOrEqual(-2 + 3.8 + 0.6 + 0.01);
    s.dispose();
  });

  it('goes with its house when that steps aside', () => {
    const s = made(read([house(-6, 12, [front(-3)]), house(10, 12, [front(16)])])), fronts = mesh(s, 'street-fronts')!;
    const houses = new Map(corners(mesh(s, 'street-walls-plaster')!, 'wallAt').map((c) => [c.at[3], c.x > 8]));
    for (const c of corners(fronts, 'frontId')) expect(houses.get(c.at[2]!), 'the number of the house it stands on').toBe(c.x > 8);
    const shader = compiled(fronts), wall = compiled(mesh(s, 'street-walls-plaster')!);
    expect(shader.uniforms.stGone!.value).toBe(wall.uniforms.stGone!.value);
    expect(shader.vertexShader).toContain('frontId.z');
    s.dispose();
  });

  it('is not drawn on a house that is a plain block', () => {
    const spec = read([house(-6, 12, [front(-3)])]), build = (room: number) => buildHouses(spec, new StreetLight('high'), 'high', room, new Clearing(spec, () => 0));
    const whole = build(10_000), plain = build(20);
    expect(mesh(whole.group, 'street-fronts')).toBeDefined();
    expect(mesh(plain.group, 'street-fronts')).toBeUndefined();
    whole.dispose(); plain.dispose();
  });
});

describe('the mesh of the fronts', () => {
  const sign = { text: 'Tinderleaf Books', how: 'box', glow: 'face', font: 'bold', color: '#f2e8cf', back: '#213a33', size: 0.3, z: 3.1 };
  const spec = read([house(-20, 40, [front(-12, { signs: [sign], access: { how: 'both' } }), front(-6, { trade: 'gym', kind: 'gym' }), front(0, { kind: 'garage' }), front(6, { kind: 'door', width: 1.1 }), front(12, { kind: 'gate' })])]);

  it('is one mesh and one material, left out inside the home, with few textures to read', () => {
    const s = made(spec), found: THREE.Object3D[] = [];
    s.group.traverse((o) => { if (o.name === 'street-fronts') found.push(o); });
    expect(found).toHaveLength(1);
    const { fragmentShader } = compiled(found[0] as THREE.Mesh);
    expect(fragmentShader).toContain('if (stInHome(vStW)) discard;');
    const samplers = new Set([...fragmentShader.matchAll(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?sampler\w+\s+(\w+)/g)].map((m) => m[1]));
    expect(samplers).toContain('stFronts');
    expect(samplers).toContain('stSigns');
    // What three adds itself (the sky to mirror) still fits under the sixteen a graphics card promises.
    expect(samplers.size).toBeLessThanOrEqual(12);
    s.dispose();
  });

  it('draws no gym hall and nothing that stands out without a graphics card', () => {
    const full = made(spec), bits = mesh(full, 'street-bits')!.geometry.index!.count;
    full.dispose();
    drawPlain(true);
    const s = made(spec);
    expect(mesh(s, 'street-bits')!.geometry.index!.count).toBeLessThan(bits);
    expect(compiled(mesh(s, 'street-fronts')!).fragmentShader).not.toContain('stGym');
    s.dispose();
  });

  it('draws an office with a room behind its frosted glass, not a shop\'s shelves', () => {
    const s = made(read([house(-6, 12, [front(0, { trade: 'office' })])]));
    expect(TRADES[4]).toBe('office');
    expect(compiled(mesh(s, 'street-fronts')!).fragmentShader).toContain('trade > 3.5 && trade < 4.5');
    s.dispose();
  });

  it('knows every trade, each at the place its shader expects', () => {
    expect(TRADES).toEqual(['clothes', 'books', 'flowers', 'bread', 'office', 'grocery', 'cafe', 'salon', 'gym', 'empty']);
  });
});

describe('the room fronts may take', () => {
  const sheet: SignSheet = { texture: new THREE.Texture(), place: () => ({ x: 0, y: 0, w: 0.1, h: 0.05, wide: 6 }), load: async () => {}, dispose: () => {} };
  const full = read([house(-6, 12, [front(0, {
    width: 4, door: 0.5, panes: 4, transom: 0.5, clad: '#27443a', access: { how: 'code' }, awning: { color: '#8c3b32', stripe: '#e9dfc8', out: 1.2, drop: 0.4 },
    signs: ['board', 'box', 'blade', 'glass'].map((how) => ({ text: 'Puddle & Crumb', how, size: 0.3, z: 3.1 })),
  })])]).houses[0]!.fronts![0]!;
  const wall = (z: number): FrontWall => ({ house: 0, base: 0, a: [-6, z], dir: [1, 0], out: [0, -1], length: 12, eaves: 12, ground: 3.8, ledge: 3.7, pavement: () => 0.12 });
  /** `n` fronts, every one as rich as one may be, this far north of the home. */
  function fill(quality: Quality, n: number, z: number) {
    const fronts = new Fronts(quality, FRONT_ROOM[quality], n, sheet), bits = new Solid({ tone: 4, who: 1 });
    bits.always = [0];
    let drawn = 0;
    for (let i = 0; i < n; i++) drawn += fronts.wall(wall(z), [{ ...full, at: [0, z] } satisfies StreetFront], bits).length;
    return { fronts, bits, drawn };
  }

  for (const quality of ['high', 'low'] as Quality[]) it(`holds with two hundred and forty rich ones on ${quality}, and every one is still there`, () => {
    const { fronts, bits, drawn } = fill(quality, 240, 12);
    expect(drawn).toBe(240);
    expect(fronts.triangles).toBeLessThanOrEqual(FRONT_ROOM[quality]);
    expect(fronts.triangles, 'its own count is honest').toBe(fronts.own + bits.triangles);
  });

  it('gives a front less the farther it stands', () => {
    for (const [z, most] of [[12, ONE_FRONT.near], [100, ONE_FRONT.mid], [300, ONE_FRONT.far]] as const) {
      const { fronts } = fill('high', 1, z);
      expect(fronts.most, `${z} m away`).toBeLessThanOrEqual(most);
      expect(fronts.most).toBeGreaterThan(0);
    }
    expect(fill('high', 1, 12).fronts.most, 'near: awning, boxes and handles').toBeGreaterThan(ONE_FRONT.mid);
  });
});

describe('a striped awning', () => {
  const sheet: SignSheet = { texture: new THREE.Texture(), place: () => ({ x: 0, y: 0, w: 0.1, h: 0.05, wide: 6 }), load: async () => {}, dispose: () => {} };

  it('keeps its stripes, wider ones, when there is not room for as many as its width asks', () => {
    const spec = read([house(-6, 12, [front(0, { width: 4.5, awning: { color: '#ff0000', stripe: '#0000ff', out: 1.2, drop: 0.3 } })])]);
    const fronts = new Fronts('high', 150, 1, sheet), bits = new Solid({ tone: 4, who: 1 });
    bits.always = [0];
    fronts.wall({ house: 0, base: 0, a: [-6, 12], dir: [1, 0], out: [0, -1], length: 12, eaves: 12, ground: 3.8, ledge: null, pavement: () => 0.12 }, spec.houses[0]!.fronts!, bits);
    const g = new THREE.Group().add(new THREE.Mesh(bits.geometry(), new THREE.MeshBasicMaterial()));
    const tones = (g.children[0] as THREE.Mesh).geometry.getAttribute('tone');
    const seen = new Set(Array.from({ length: tones.count }, (_, i) => (tones.getX(i) > tones.getZ(i) ? 'red' : tones.getZ(i) > tones.getX(i) ? 'blue' : 'other')));
    expect(seen).toContain('red');
    expect(seen).toContain('blue');
    expect(fronts.triangles).toBeLessThanOrEqual(150);
  });
});

describe('the light on the pavement', () => {
  const a = areaOf(50, 100);
  const lit = (houses: object[]) => {
    const spec = read(houses), ground = groundMap(spec, a), m = lampMap(spec, a, heightMap(spec, a, ground, () => 0), ground).flat;
    return (e: number, n: number) => m[Math.floor(n + 50) * a.cells + Math.floor(e + 50)]!;
  };

  it('falls before the lit fronts only, where the ground floor is listed', () => {
    const at = lit([house(-8, 16, [front(-5, { lit: 0.8 }), front(5, { lit: 0 })], { shops: true })]);
    expect(at(-5, 11)).toBeGreaterThan(0.05);
    expect(at(5, 11)).toBeLessThan(at(-5, 11) * 0.05);
    expect(at(-5, 23), 'nothing behind the house').toBeLessThan(at(-5, 11) * 0.05);
  });

  it('still falls all round a house that is only said to have shops', () => {
    const at = lit([house(-8, 16, [], { shops: true, fronts: undefined })]);
    expect(at(-5, 11)).toBeGreaterThan(0.02);
    expect(at(-5, 23)).toBeGreaterThan(0.02);
  });
});

describe('fronts that have to share a wall, or stand on a slope', () => {
  const sheet: SignSheet = { texture: new THREE.Texture(), place: (s) => ({ x: 0, y: 0, w: 0.1, h: 0.05, wide: 0.7 * s.text.length }), load: async () => {}, dispose: () => {} };
  /** The fronts of the wall from [-6, 12] to [6, 12], of a house whose foot is at 0 and first floor at 3.8 m, on this pavement. */
  function drawn(fronts: object[], pavement: (x: number) => number = () => 0) {
    const listed = read([house(-6, 12, fronts)]).houses[0]!.fronts!;
    const made = new Fronts('high', 10_000, listed.length, sheet), bits = new Solid({ tone: 4, who: 1 });
    bits.always = [0];
    const spans = made.wall({ house: 0, base: 0, a: [-6, 12], dir: [1, 0], out: [0, -1], length: 12, eaves: 12, ground: 3.8, ledge: null, pavement: (p) => pavement(p[0]) }, listed, bits);
    const m = made.mesh(new StreetLight('high'), { stGone: { value: new THREE.Texture() } });
    /** The flat pieces of one sort (0 a panel, 1 a sign): what each takes along the wall and up it. */
    const quads = (part: number) => {
      const all = m ? corners(m, 'frontId').filter((c) => c.at[1] === part) : [];
      return Array.from({ length: all.length / 4 }, (_, i) => { const q = all.slice(i * 4, i * 4 + 4), x = q.map((c) => c.x), y = q.map((c) => c.y); return { x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y), z: q[0]!.z }; });
    };
    const cloth = () => (bits.triangles ? corners(new THREE.Mesh(bits.geometry()), 'tone').filter((c) => c.at[0]! > 0.2 && c.at[1]! < 0.01 && c.at[2]! < 0.01) : []);
    /** How low and how high the small solid things go that stand near x along the street. */
    const solids = (x: number) => (bits.triangles ? corners(new THREE.Mesh(bits.geometry()), 'tone').filter((c) => Math.abs(c.x - x) < 0.02).map((c) => c.y) : []);
    return { spans, quads, cloth, solids };
  }
  const board = (text: string, more: object = {}) => ({ text, how: 'board', size: 0.3, z: 3.1, ...more });
  const overlapping = (q: { x0: number; x1: number; y0: number; y1: number }[]) => q.flatMap((a, i) => q.slice(i + 1).filter((b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.006 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.006));

  it('stands on the highest of the pavement along it, and reaches down to the lowest', () => {
    // 10 cm up every metre: under this front from 0.35 m to 0.85 m over the house's foot.
    const [panel] = drawn([front(0, { width: 5, sill: 0.3, height: 2.6, door: 0.5 })], (x) => 0.1 * (x + 6)).quads(0);
    // The opening begins 30 cm over the highest of it.
    expect(panel!.y1).toBeCloseTo(0.85 + 0.3 + 2.6, 5);
    expect(panel!.y0).toBeCloseTo(0.35 - 0.3, 5);
  });

  it('takes an entrance\'s door, its handle and keypad down to the pavement at the door', () => {
    // 20 cm up every metre; the door is at the low end of a 5 m front, so its own pavement is 0.89 m under the highest.
    const slope = (x: number) => 0.2 * (x + 6), access = { how: 'code', side: 'right', z: 1.2 };
    const d = drawn([front(0, { width: 5, sill: 0.3, height: 2.6, door: 0, access })], slope);
    const at = slope(-2.5 + 0.55);
    // The handle, at the latch side of the door, is at the height of a hand over the pavement there.
    const handle = d.solids(-2.5 + 1.1 - 0.14 + 0.016);
    expect(handle.length).toBeGreaterThan(0);
    expect(Math.min(...handle)).toBeCloseTo(at + 1.07 - 0.16, 5);
    // The keypad beside it is a hand's height over that pavement too, not over the windows' own foot.
    const pad = d.quads(2)[0]!;
    expect((pad.y0 + pad.y1) / 2).toBeCloseTo(at + 1.2, 5);
    // The windows stay where they were: on the highest of the pavement, up to the floor above.
    expect(d.quads(0)[0]!.y1).toBeCloseTo(3.8 + 0.6, 5);
  });

  it('stands a door alone on the pavement where it is', () => {
    const [panel] = drawn([front(0, { kind: 'door', width: 1.2, height: 2.2 })], (x) => 0.2 * (x + 6)).quads(0);
    expect(panel!.y1).toBeCloseTo(1.2 + 2.2, 5);
  });

  it('ends under the windows of the floor above: the sill goes down first, then the height', () => {
    const [panel] = drawn([front(0, { sill: 0.3, height: 2.6 })], () => 2).quads(0);
    expect(panel!.y1).toBeCloseTo(3.8 + 0.6, 5);
    // With less than a shop needs it is not there, and neither is its name.
    const none = drawn([front(0, { signs: [board('Zibblewick')] })], () => 3);
    expect(none.spans).toEqual([]);
    expect([...none.quads(0), ...none.quads(1)]).toEqual([]);
  });

  it('leaves the wall its own windows when none of its fronts had room', () => {
    const s = made(read([house(-6, 12, [front(0)], { base: -3, eaves: 15 })]));
    const owned = corners(mesh(s, 'street-walls-plaster')!, 'door').filter((c) => Math.abs(c.z + 12) < 0.01 && c.at[1]! > 1.5);
    expect(owned).toEqual([]);
    expect(mesh(s, 'street-fronts')).toBeUndefined();
    s.dispose();
  });

  it('cuts two that lie a little over each other half way, so that nothing flickers', () => {
    const [a, b] = drawn([front(-1.2, { width: 2.54 }), front(1.2, { width: 2.54 })]).quads(0);
    expect(a!.x1).toBeCloseTo(0, 5);
    expect(b!.x0).toBeCloseTo(0, 5);
  });

  it('never lays one sign over another, on one front or from one to the next', () => {
    const two = drawn([front(0, { width: 5, signs: [board('Puddle & Crumb'), board('Fernwhistle')] })]).quads(1);
    expect(two).toHaveLength(2);
    expect(overlapping(two)).toEqual([]);
    // A long name stays on its own side of the middle between it and a neighbour with a name.
    const near = drawn([front(-2, { width: 3, signs: [board('Tinderleaf Books and Paper')] }), front(1.3, { width: 3, signs: [board('Quillmoss')] })]).quads(1);
    expect(near).toHaveLength(2);
    expect(overlapping(near)).toEqual([]);
    expect(near[0]!.x1).toBeLessThan(-0.3);
    // No room over or under: that one is left out rather than drawn through the other.
    const crowd = drawn([front(0, { width: 5, signs: ['One', 'Two', 'Three', 'Four'].map((t) => board(t, { size: 1.2 })) })]).quads(1);
    expect(crowd.length).toBeGreaterThan(0);
    expect(crowd.length).toBeLessThan(4);
    expect(overlapping(crowd)).toEqual([]);
  });

  it('keeps the rain pipe off a name wider than its front', () => {
    const at = drawn([front(-5.2, { kind: 'door', width: 1.1, signs: [board('Fernwhistle Flowers & Paper')] })]);
    expect(at.spans).toHaveLength(1);
    expect(at.spans[0]![1]).toBeGreaterThanOrEqual(Math.max(...at.quads(1).map((q) => q.x1 + 6)) - 1e-6);
  });

  it('ends an awning short of a sign that stands out across it', () => {
    const awning = { color: '#ff0000', out: 1.2, drop: 0.4 }, blade = { text: '', icon: 'cup', how: 'blade', size: 0.34, z: 3, x: -1.45 };
    const bare = drawn([front(0, { width: 3, awning })]).cloth(), cut = drawn([front(0, { width: 3, awning, signs: [blade] })]).cloth();
    expect(Math.min(...bare.map((c) => c.x))).toBeCloseTo(-1.6, 5);
    expect(Math.min(...cut.map((c) => c.x))).toBeCloseTo(-1.45 + 0.06, 5);
    expect(Math.max(...cut.map((c) => c.x))).toBeCloseTo(1.6, 5);
  });
});

describe('the shop light of a house with fronts on one wall', () => {
  it('still falls before its other street walls, which show their own shops', () => {
    const spec = read([house(-8, 16, [{ at: [0, 22], kind: 'door', width: 1.1, lit: 0 }], { shops: true })]), a = areaOf(50, 100), ground = groundMap(spec, a);
    const m = lampMap(spec, a, heightMap(spec, a, ground, () => 0), ground).flat, at = (e: number, n: number) => m[Math.floor(n + 50) * a.cells + Math.floor(e + 50)]!;
    expect(at(-5, 11)).toBeGreaterThan(0.02);
    expect(at(0, 23)).toBeLessThan(0.02);
  });
});

describe('the back of a shop', () => {
  it('has boxes and jars at a florist\'s and a grocer\'s, not the spines of a bookshop', () => {
    const s = made(read([house(-6, 12, [front(0, { trade: 'flowers' })])]));
    const shader = compiled(mesh(s, 'street-fronts')!).fragmentShader;
    expect([TRADES[2], TRADES[5]]).toEqual(['flowers', 'grocery']);
    expect(shader).toContain('float boxed = max(step(1.5, trade) * step(trade, 2.5), step(4.5, trade) * step(trade, 5.5));');
    s.dispose();
  });
});
