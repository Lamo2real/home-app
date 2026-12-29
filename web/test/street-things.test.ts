/**
 * Bins, a keypad post and what stands in a yard (docs/STREET.md "Shop fronts and signs"): each looks like itself near
 * and far for few corners, a row stands in a line, and colours and seasons reach them. Made-up places only.
 */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStreet, STREET_LIMIT, type Quality, type Street, type StreetSky } from '../src/engine/street';
import { passersBy } from '../src/engine/street/crowd';
import { LOOK } from '../src/engine/street/pack';
import { container, flowers, litter, pergola, planter, reader, sandpit, swing, TINT, wheelie } from '../src/engine/street/shapes';
import { readStreet, type P2, type StreetThing, type ThingKind } from '../src/lib/street-spec';
import { serveShipped } from './street-files';

const SKY: StreetSky = { direction: { x: 0.3, y: 0.8, z: 0.5 }, sunColor: '#fff3e2', sunIntensity: 2.8, hemiSky: '#dde6ec', hemiGround: '#5c4b3c', hemiIntensity: 1.1, lampGain: 0.55, exposure: 0.95 };
beforeEach(() => { serveShipped(); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** Width, height and depth in metres, and the most triangles near and far. */
const MODELS: [name: string, make: (far: boolean) => THREE.BufferGeometry, size: [number, number, number], tris: [number, number]][] = [
  ['litter', litter, [0.48, 1.19, 0.5], [160, 24]],
  ['container', (far) => container(false, far), [1.2, 1.61, 1.2], [220, 28]],
  ['container with a slot', (far) => container(true, far), [1.2, 1.61, 1.2], [220, 28]],
  ['wheelie', wheelie, [0.62, 1.07, 0.73], [140, 20]],
  ['reader', reader, [0.17, 1.47, 0.14], [90, 16]],
  ['planter', planter, [1, 0.71, 0.43], [200, 40]],
  ['flowers', flowers, [0.78, 0.42, 0.78], [120, 24]],
  ['sandpit', sandpit, [1.5, 0.27, 1.5], [60, 20]],
  ['swing', swing, [2.45, 2.17, 1.27], [180, 40]],
  ['pergola', pergola, [2.55, 2.38, 1.9], [220, 50]],
];
const KINDS = ['litter', 'container', 'wheelie', 'reader', 'planter', 'flowers', 'sandpit', 'swing', 'pergola'] as const satisfies readonly ThingKind[];
/** The sort that draws each kind. */
const SORTS = [...KINDS, 'slot'];
const looks = (g: THREE.BufferGeometry) => [...(g.getAttribute('look').array as Float32Array)].filter((_, i) => i % 4 === 2);

describe('each new thing', () => {
  for (const [name, make, [w, h, d], tris] of MODELS) {
    it(`${name} is its real size on the ground, near and far, for few triangles`, () => {
      for (const far of [false, true]) {
        const g = make(far), what = far ? 'far' : 'near';
        g.computeBoundingBox();
        const b = g.boundingBox!;
        expect(g.index!.count / 3, what).toBeLessThanOrEqual(tris[far ? 1 : 0]);
        expect(b.min.y, what).toBeGreaterThanOrEqual(-1e-6);
        // From far off a shape may be a little smaller or wider: a thin foot is a three-sided pole there.
        const off = far ? 0.2 : 0.07;
        for (const [got, want] of [[b.max.x - b.min.x, w], [b.max.y, h], [b.max.z - b.min.z, d]] as const) expect(Math.abs(got - want), `${what}: ${got} for ${want}`).toBeLessThanOrEqual(Math.max(off, want * (far ? 0.2 : 0.05)));
        expect(looks(g), `${what} takes its colour`).toContain(TINT);
      }
    });
  }

  it('faces outward, so nothing of it is missing from any side', () => {
    for (const [name, make] of MODELS) {
      if (name === 'flowers') continue; // its leaves are drawn from both sides
      for (const far of [false, true]) {
        const g = make(far), p = g.getAttribute('position'), n = g.getAttribute('normal'), i = g.index!, v = (k: number) => new THREE.Vector3().fromBufferAttribute(p, i.getX(k)), facing = new THREE.Vector3();
        for (let k = 0; k < i.count; k += 3) {
          const a = v(k), c = v(k + 1).sub(a).cross(v(k + 2).sub(a));
          if (c.length() > 1e-9) expect(c.dot(facing.fromBufferAttribute(n, i.getX(k))), `${name} ${far ? 'far' : 'near'}, triangle ${k / 3}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('looks like itself: a mouth round or a slot, twelve keys, leaves, blooms', () => {
    const dark = (g: THREE.BufferGeometry) => {
      const p = g.getAttribute('position'), tone = g.getAttribute('tone'), mouth = new THREE.Box3();
      for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0.575 && tone.getX(i) < 0.01) mouth.expandByPoint(new THREE.Vector3().fromBufferAttribute(p, i));
      return mouth.getSize(new THREE.Vector3());
    };
    for (const far of [false, true]) {
      const round = dark(container(false, far)), slot = dark(container(true, far));
      expect(round.y / round.x).toBeGreaterThan(0.8);
      expect(slot.y / slot.x).toBeLessThan(0.25);
    }
    // The keys are pale squares on a dark face: 3 by 4, four corners each, each told apart for its digit (crowd.ts).
    const g = reader(), p = g.getAttribute('position'), tone = g.getAttribute('tone'), keys = new Set<string>();
    for (let i = 0; i < p.count; i++) if (Math.abs(p.getZ(i) - 0.037) < 1e-4 && p.getY(i) < 1.36 && tone.getX(i) > 0.4) keys.add(`${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)}`);
    expect(keys.size).toBe(48);
    // 1 2 3 along the top, * 0 # along the foot.
    const look = g.getAttribute('look'), pads = new Map<number, [number, number]>();
    for (let i = 0; i < p.count; i += 1) if (look.getZ(i) === LOOK.key) pads.set(look.getY(i), [p.getX(i), p.getY(i)]);
    expect([...pads.keys()].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(pads.get(0)![1]).toBeGreaterThan(pads.get(9)![1]);
    expect(pads.get(0)![0]).toBeLessThan(pads.get(2)![0]);
    expect(looks(planter())).toContain(LOOK.leaf);
    expect(looks(flowers()).filter((k) => k === TINT).length).toBe(24 * 4);
    expect(looks(flowers()).filter((k) => k === LOOK.leaf).length).toBe(22 * 4);
  });
});

/** A street with these things and nothing else. */
const spec = (things: Partial<StreetThing>[]) => {
  const read = readStreet({ v: 1, things: things.map((t) => ({ at: [0, 20], angle: 0, ...t })) });
  expect(read.lost).toBe(0);
  return read.spec;
};
/** What the graphics card would get from over `at`. */
function look(s: Street, at: [number, number, number] = [0, 8, -8]): number {
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 2600);
  cam.position.set(...at); cam.lookAt(at[0], 0, at[2] - 12); cam.updateMatrixWorld();
  s.group.updateMatrixWorld(true);
  s.group.traverse((o) => { if (o instanceof THREE.LOD) o.update(cam); });
  let n = 0;
  s.group.traverseVisible((o) => { const m = o as THREE.InstancedMesh; if (m.isMesh && m.name !== 'street-dome') n += ((m.geometry.index ?? m.geometry.getAttribute('position')).count / 3) * (m.isInstancedMesh ? m.count : 1); });
  return n;
}
/** Every piece that is drawn of a sort: where it stands, its colour and what goes with it in `body`. */
function placed(s: Street, sort: string) {
  const out: { at: THREE.Vector3; color: string; body: number[] }[] = [], m = new THREE.Matrix4(), c = new THREE.Color();
  s.group.traverse((o) => {
    const mesh = o as THREE.InstancedMesh;
    if (!mesh.isInstancedMesh || !new RegExp(`^street-${sort}-\\d$`).test(o.name)) return;
    const body = mesh.geometry.getAttribute('body');
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      if (mesh.instanceColor) mesh.getColorAt(i, c); else c.setRGB(1, 1, 1);
      out.push({ at: new THREE.Vector3().setFromMatrixPosition(m), color: `#${c.getHexString()}`, body: [body.getX(i), body.getY(i), body.getZ(i)] });
    }
  });
  return out.sort((a, b) => a.at.x - b.at.x || a.at.z - b.at.z);
}
/** What the material says once the street's light is in it. */
function compiled(s: Street, name: string) {
  const m = (s.group.getObjectByName(name) as THREE.Mesh).material as THREE.MeshStandardMaterial;
  const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
  m.onBeforeCompile(shader as never, null as never);
  return { ...shader, key: m.customProgramCacheKey() };
}

describe('new things on the street', () => {
  it('each have a model, a colour, a soft dark under them and a shadow', () => {
    const one = KINDS.map((kind, i) => ({ kind, at: [-12 + i * 3, 20] as P2 }));
    const s = createStreet({ spec: spec([...one, { kind: 'container', at: [15, 20], colors: ['#2b5d9c'] }]), sky: SKY, quality: 'high' });
    look(s);
    for (const sort of SORTS) expect(placed(s, sort), sort).toHaveLength(1);
    const under = (s.group.getObjectByName('street-under') as THREE.Mesh).geometry.getAttribute('blob');
    expect(under.count).toBe(10 * 4);
    // A swing's ends and beam and a pergola's posts are thrown two at a time.
    const cast = (s.group.getObjectByName('street-cast') as THREE.Mesh).geometry as THREE.InstancedBufferGeometry;
    expect(cast.instanceCount).toBe(10 + 1 + 3);
    for (const [i, sort] of SORTS.entries()) if (sort !== 'flowers') expect(placed(s, sort)[0]!.color, `${sort} ${i}`).not.toBe('#ffffff');
    s.dispose();
  }, 60_000);

  it('are plainer from further off, and gone where nobody could make them out', () => {
    const s = createStreet({ spec: spec(KINDS.map((kind, i) => ({ kind, at: [-12 + i * 3, 0] as P2 }))), sky: SKY, quality: 'high' });
    const count = (level: number) => KINDS.reduce((n, k) => n + ((s.group.getObjectByName(`street-${k}-${level}`) as THREE.InstancedMesh).count), 0);
    look(s, [0, 6, 14]); expect(count(0)).toBe(KINDS.length);
    look(s, [0, 6, 75]); expect(count(0)).toBe(0); expect(count(1)).toBeGreaterThanOrEqual(KINDS.length - 2);
    look(s, [0, 6, 400]); expect(count(0) + count(1)).toBe(0);
    s.dispose();
  }, 60_000);

  it('stand in a row toward their own right, a width and 6 cm apart, up to eight', () => {
    // Facing north, their right is east; facing east, their right is south (+z).
    const s = createStreet({ spec: spec([{ kind: 'wheelie', at: [0, 20], angle: 0, row: 8 }, { kind: 'litter', at: [-10, 20], angle: 90, row: 2 }]), sky: SKY, quality: 'high' });
    look(s);
    const bins = placed(s, 'wheelie'), baskets = placed(s, 'litter');
    expect(bins).toHaveLength(8);
    bins.forEach((p, k) => { expect(p.at.x).toBeCloseTo(k * 0.66, 5); expect(p.at.z).toBeCloseTo(-20, 5); });
    expect(baskets).toHaveLength(2);
    expect(baskets.map((p) => p.at.x.toFixed(2))).toEqual(['-10.00', '-10.00']);
    expect(baskets.map((p) => p.at.z).sort((a, b) => a - b)[1]! - -20).toBeCloseTo(0.54, 5);
    s.dispose();
  }, 60_000);

  it('take their colours in order along the row, and a blue lid has a slot', () => {
    const colors = ['#2f6b45', '#2b5d9c', '#d9a521', '#e4e5e0'];
    const s = createStreet({ spec: spec([{ kind: 'container', row: 4, colors }, { kind: 'wheelie', at: [0, 30], row: 3, colors: ['#22262a', '#7a2a24'] }, { kind: 'container', at: [0, 40] }]), sky: SKY, quality: 'high' });
    look(s);
    expect(placed(s, 'slot').map((p) => [p.at.x.toFixed(2), p.color])).toEqual([['1.26', '#2b5d9c']]);
    expect(placed(s, 'container').map((p) => p.color).sort()).toEqual(['#2f6b45', '#2f6b45', '#d9a521', '#e4e5e0']);
    expect(placed(s, 'wheelie').map((p) => p.color)).toEqual(['#22262a', '#7a2a24', '#22262a']);
    s.dispose();
  }, 60_000);

  it('leave the colour of every other thing as it was, and a row starts with the one there was', () => {
    const old: Partial<StreetThing>[] = Array.from({ length: 6 }, (_, i) => ({ kind: 'bike' as const, at: [i, 20] as P2 }));
    const colours = (things: Partial<StreetThing>[]) => { const s = createStreet({ spec: spec(things), sky: SKY, quality: 'low' }); look(s); const out = placed(s, 'bike').filter((p) => Math.abs(p.at.z + 20) < 0.1).map((p) => p.color); s.dispose(); return out; };
    const before = colours(old);
    expect(new Set(before).size).toBeGreaterThan(2);
    expect(colours([...old, { kind: 'planter', at: [0, 26], row: 8 }])).toEqual(before);
    const rows = old.map((t) => ({ ...t, at: [t.at![0] * 5, 20] as P2, row: 3 }));
    const s = createStreet({ spec: spec(rows), sky: SKY, quality: 'low' });
    look(s, [12, 14, -4]);
    const bikes = placed(s, 'bike');
    expect(bikes).toHaveLength(18);
    expect(bikes.filter((p) => Math.abs(p.at.x % 5) < 0.01).map((p) => p.color)).toEqual(before);
    s.dispose();
  }, 60_000);

  it('give flower clumps their colour with the bushes’ material, and no bloom in winter', () => {
    const s = createStreet({ spec: spec([{ kind: 'flowers', row: 2, colors: ['#e0b020', '#7a3fa8'] }, { kind: 'planter', at: [0, 24] }, { kind: 'hedge', at: [0, 28] }]), sky: SKY, quality: 'high' });
    look(s);
    const want = ['#e0b020', '#7a3fa8'].map((c) => new THREE.Color(c).toArray());
    placed(s, 'flowers').forEach((p, k) => p.body.forEach((v, i) => expect(v).toBeCloseTo(want[k]![i]!, 5)));
    // One program with the bushes and hedges, and no colour of its own per piece that would make a second one.
    const clump = compiled(s, 'street-flowers-0'), hedge = compiled(s, 'street-hedge-0');
    expect(clump.key).toBe(hedge.key);
    expect(clump.fragmentShader).toBe(hedge.fragmentShader);
    expect((s.group.getObjectByName('street-flowers-0') as THREE.InstancedMesh).instanceColor).toBeNull();
    expect(clump.vertexShader).toContain('vTone *= body.rgb');
    expect(clump.fragmentShader).toContain('stBloom < 0.5) discard');
    expect(compiled(s, 'street-planter-0').fragmentShader).toContain(`kind == ${TINT}.0) c *= vPaint`);
    s.setSky({ ...SKY, season: 'winter' });
    expect(clump.uniforms.stBloom!.value).toBe(0);
    const brown = (clump.uniforms.stLeafTint!.value as THREE.Color).clone();
    s.setSky({ ...SKY, season: 'summer' });
    expect(clump.uniforms.stBloom!.value).toBe(1);
    expect(brown.r / brown.g).toBeGreaterThan((clump.uniforms.stLeafTint!.value as THREE.Color).r / (clump.uniforms.stLeafTint!.value as THREE.Color).g);
    s.dispose();
  }, 60_000);

  it('keep people who are walking by clear of every piece of a row', () => {
    const street = { line: [[-60, -14], [60, -14]], width: 8, pavement: [3, 3], paving: 'asphalt' };
    const bare = readStreet({ v: 1, streets: [street] }).spec, walk = passersBy(bare);
    expect(walk.length).toBeGreaterThan(3);
    // A long row of bins from 4 m before the first of them, along the pavement it was on.
    const first = walk[0]!.at, from: P2 = [first[0] - 4, first[1]];
    const rows = readStreet({ v: 1, streets: [street], things: [{ kind: 'container', at: from, angle: 0, row: 8 }] }).spec;
    for (const p of passersBy(rows)) for (let k = 0; k < 8; k++) expect(Math.hypot(p.at[0] - from[0] - k * 1.26, p.at[1] - from[1])).toBeGreaterThanOrEqual(1);
  });

  for (const quality of ['high', 'low'] as Quality[]) {
    it(`stay under ${STREET_LIMIT[quality]} triangles on ${quality} with every piece a street may hold`, () => {
      // 150 rows of eight: the most there may be.
      const things = Array.from({ length: 150 }, (_, i) => ({ kind: KINDS[i % KINDS.length]!, at: [-45 + (i % 10) * 10, 5 + Math.floor(i / 10) * 5] as P2, row: 8, colors: i % 2 ? ['#2b5d9c'] : ['#8a3030'] }));
      const s = createStreet({ spec: spec(things), sky: SKY, quality });
      for (const at of [[0, 3, 0], [0, 30, -20], [0, 120, 60]] as [number, number, number][]) {
        const n = look(s, at);
        expect(n).toBeLessThanOrEqual(STREET_LIMIT[quality]);
        expect(s.triangles()).toBeGreaterThanOrEqual(n);
      }
      s.dispose();
    }, 60_000);
  }
});
