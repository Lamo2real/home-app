import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Fixture, FixtureKind, HomeLayout, ShadeStyle } from '../../shared/contract';
import {
  CONE, aimVector, aimedPool, buildFixture, buildFurnitureItem, chandelierArmEnds, chandelierRadius, directionOf, disposeObject, drawnFixture,
  fixtureShapeKey, isSharedMaterial, shadeProfile, sourceOffset, stripEnds, trackHeadOffsets,
} from '../src/engine/build';
import { LayoutView } from '../src/engine/layout-view';
import { LAMP_KINDS, SHADE_STYLES } from '../src/lib/catalog';

beforeAll(() => {
  // No lamp may paint its glow on a canvas: where a canvas fades to clear, Safari shows coloured specks.
  HTMLCanvasElement.prototype.getContext = (() => { throw new Error('a lamp painted on a canvas'); }) as never;
});

const lamp = (kind: FixtureKind, extra: Partial<Fixture> = {}): Fixture => ({
  id: `f-${kind}`, kind, roomId: 'a',
  position: [2, LAMP_KINDS.find((k) => k.kind === kind)!.height, 1.5],
  ...extra,
});

const close = (a: readonly number[], b: readonly number[], digits = 6) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));

const meshes = (o: THREE.Object3D, pred: (m: THREE.Mesh) => boolean = () => true) => {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && pred(m)) out.push(m); });
  return out;
};
const lights = (o: THREE.Object3D) => {
  const out: THREE.Light[] = [];
  o.traverse((c) => { if ((c as THREE.Light).isLight) out.push(c as THREE.Light); });
  return out;
};

describe('engine fixtures: every type has its own model and light', () => {
  const kinds = LAMP_KINDS.map((k) => k.kind);

  it('builds all 11 types, each tagged for picking with at most one real light', () => {
    expect(kinds).toHaveLength(11);
    for (const kind of kinds) {
      const v = buildFixture(lamp(kind), true);
      expect(v.group.userData).toEqual({ kind: 'fixture', id: `f-${kind}` });
      expect(lights(v.group)).toHaveLength(1);
      expect(v.light).not.toBeNull();
      expect(meshes(v.group, (m) => !m.userData.decor).length).toBeGreaterThan(0);
      expect(lights(buildFixture(lamp(kind), false).group)).toHaveLength(0);
    }
  });

  it('aimed types use a spot light pointing where they aim; the rest a point light', () => {
    for (const kind of kinds) {
      const v = buildFixture(lamp(kind), true);
      const spot = kind === 'spot' || kind === 'track' || kind === 'recessed';
      expect((v.light as THREE.SpotLight).isSpotLight === true).toBe(spot);
      expect(CONE[kind] !== undefined).toBe(spot);
    }
    const v = buildFixture(lamp('spot', { rotation: 90, tilt: 30 }), true);
    v.group.updateMatrixWorld(true);
    const s = v.light as THREE.SpotLight;
    const from = s.getWorldPosition(new THREE.Vector3());
    const to = s.target.getWorldPosition(new THREE.Vector3());
    close(to.sub(from).normalize().toArray(), aimVector(90, 30));
    expect(from.distanceTo(v.source)).toBeLessThan(1e-9);
  });

  it('the light sits at the source of the lamp', () => {
    for (const kind of kinds) {
      const f = lamp(kind, kind === 'wall' || kind === 'strip' || kind === 'spot' || kind === 'track' ? { rotation: 37 } : {});
      const v = buildFixture(f, true);
      v.group.updateMatrixWorld(true);
      const at = v.light!.getWorldPosition(new THREE.Vector3());
      close(at.toArray(), v.source.toArray());
      close(v.sourceDelta.toArray(), sourceOffset(f));
    }
  });

  it('its button stands in the middle of its own shade or glass', () => {
    const middle = (f: Fixture) => buildFixture(f, true).middleDelta.toArray();
    for (const kind of ['floor_lamp', 'table_lamp', 'pendant'] as const) {
      const v = buildFixture(lamp(kind), true), box = new THREE.Box3();
      v.group.updateMatrixWorld(true);
      for (const m of meshes(v.group, (q) => v.shades.includes(q.material as THREE.MeshStandardMaterial))) box.expandByObject(m);
      expect(box.isEmpty(), kind).toBe(false);
      close(v.group.position.clone().add(v.middleDelta).toArray(), box.getCenter(new THREE.Vector3()).toArray(), 3);
    }
    // A ceiling lamp's glass is over where its light comes from; a strip's middle is half-way along it, whichever way it lies.
    expect(middle(lamp('ceiling'))[1]).toBeGreaterThan(buildFixture(lamp('ceiling'), true).sourceDelta.y);
    const [dx, dz] = directionOf(90), at = middle(lamp('strip', { rotation: 90, length: 2 }));
    expect(at[0]).toBeCloseTo(dx, 2);
    expect(at[2]).toBeCloseTo(dz, 2);
  });

  it('every type is pickable straight down onto its body', () => {
    for (const kind of kinds) {
      const f = lamp(kind);
      const v = buildFixture(f, false);
      v.group.updateMatrixWorld(true);
      const body = meshes(v.group, (m) => !m.userData.decor)[0]!;
      const p = body.getWorldPosition(new THREE.Vector3());
      const ray = new THREE.Raycaster(new THREE.Vector3(p.x, 6, p.z), new THREE.Vector3(0, -1, 0));
      expect(ray.intersectObject(v.group, true).length, kind).toBeGreaterThan(0);
      expect(ray.intersectObject(v.group, true).every((h) => !h.object.userData.decor)).toBe(true);
    }
  });

  it('frees everything a lamp of each type owns, the shared palette never', () => {
    for (const kind of kinds) {
      const v = buildFixture(lamp(kind), true);
      const geos = new Set<THREE.BufferGeometry>();
      let freed = 0, shared = 0;
      for (const m of meshes(v.group)) geos.add(m.geometry);
      for (const g of geos) g.addEventListener('dispose', () => { freed++; });
      for (const m of meshes(v.group)) {
        const mat = m.material as THREE.Material;
        if (isSharedMaterial(mat)) mat.addEventListener('dispose', () => { shared++; });
      }
      disposeObject(v.group);
      expect(freed, kind).toBe(geos.size);
      expect(shared).toBe(0);
    }
  });
});

describe('engine fixtures: geometry', () => {
  it('rotation follows the plan convention: 0 is +x, 90 is -z (plan up)', () => {
    close(directionOf(0), [1, 0]);
    close(directionOf(90), [0, -1]);
    close(directionOf(180), [-1, 0]);
    close(directionOf(-90), [0, 1]);
  });

  it('tilt is degrees down from horizontal', () => {
    close(aimVector(0, 90), [0, -1, 0]);
    close(aimVector(0, 0), [0, 0, 1]); // local +z, the way the lamp faces
    close(aimVector(90, 45), [Math.SQRT1_2, -Math.SQRT1_2, 0]);
  });

  it('source offsets: ceiling-hung below the mount, standing lamps at the bulb', () => {
    close(sourceOffset(lamp('ceiling')), [0, -0.08, 0]);
    close(sourceOffset(lamp('recessed')), [0, -0.02, 0]);
    close(sourceOffset(lamp('pendant')), [0, 0, 0]); // the position is the bulb
    close(sourceOffset(lamp('chandelier')), [0, 0, 0]);
    close(sourceOffset(lamp('bulb')), [0, 0, 0]);
    // Default drum shade 0.3 m tall, underside at 1.3 m: bulb 0.4 of the way up.
    close(sourceOffset(lamp('floor_lamp')), [0, 1.3 + 0.12, 0]);
    close(sourceOffset(lamp('floor_lamp', { shade: null })), [0, 1.52, 0]);
    close(sourceOffset(lamp('table_lamp')), [0, 0.24 + 0.22 * 0.4, 0]);
    close(sourceOffset(lamp('table_lamp', { shade: null })), [0, 0.3, 0]);
  });

  it('a spotlight swivels: the source is the lens, out along the aim from the pivot', () => {
    close(sourceOffset(lamp('spot')), [0, -0.07 - 0.1, 0]); // straight down by default
    close(sourceOffset(lamp('spot', { tilt: 0 })), [0, -0.07, 0.1]);
    close(sourceOffset(lamp('spot', { tilt: 0, rotation: 90 })), [0.1, -0.07, 0]);
  });

  it('a wall light faces into the room along its rotation, out by its shade', () => {
    // Default cylinder shade 0.14 across: 0.05 arm + 0.07 radius.
    close(sourceOffset(lamp('wall')), [0, 0, 0.12]);
    close(sourceOffset(lamp('wall', { rotation: 180 })), [0, 0, -0.12]);
    close(sourceOffset(lamp('wall', { rotation: -90 })), [-0.12, 0, 0]);
    close(sourceOffset(lamp('wall', { shade: null })), [0, 0, 0.09]);
  });

  it('a strip runs from its position along rotation for its length; the light is its middle', () => {
    const f = lamp('strip', { position: [1, 0.9, 2], rotation: 90, length: 2 });
    const [a, b] = stripEnds(f);
    close(a, [1, 2]);
    close(b, [1, 0]);
    close(sourceOffset(f), [0, 0, -1]);
    close(stripEnds(lamp('strip', { position: [0, 0, 0] }))[1], [1, 0]); // default 1 m along +x
  });

  it('a strip is a thin bright line with a soft halo, and no pool on the floor', () => {
    const f = lamp('strip', { position: [0, 0.9, 0], length: 3 });
    const v = buildFixture(f, true);
    v.group.updateMatrixWorld(true);
    const bar = meshes(v.group, (m) => !m.userData.decor)[0]!;
    const box = new THREE.Box3().setFromObject(bar);
    close([box.min.x, box.max.x], [0, 3]);
    expect(box.max.y - box.min.y).toBeLessThan(0.02);
    expect(v.emitters).toContain(bar.material);
    expect(v.pool.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(0.9, 1); // halo at the strip, not the floor
    expect(v.glows).toHaveLength(0);
  });

  it('track heads spread evenly with half a gap at each end', () => {
    close(trackHeadOffsets(1.5, 3), [-0.5, 0, 0.5]);
    close(trackHeadOffsets(2, 2), [-0.5, 0.5]);
    close(trackHeadOffsets(1, 1), [0]);
  });

  it('a track is a rail of its length with its heads, one pool per head and one real light', () => {
    const f = lamp('track', { position: [0, 2.45, 0], length: 2, heads: 4, rotation: 0, tilt: 60 });
    const v = buildFixture(f, true);
    v.group.updateMatrixWorld(true);
    expect(lights(v.group)).toHaveLength(1);
    const lenses = meshes(v.group, (m) => m.material === v.emitters[0]);
    expect(lenses).toHaveLength(4);
    const rail = new THREE.Box3().setFromObject(meshes(v.group, (m) => !m.userData.decor)[0]!);
    expect(rail.max.x - rail.min.x).toBeCloseTo(2, 6);
    expect(1 + v.glows.length).toBe(4);
    // One pool per head along the rail (+x), each out along the aim across it (+z here).
    const at = [v.pool, ...v.glows].map((p) => p.getWorldPosition(new THREE.Vector3()));
    const gaps = at.slice(1).map((p, i) => p.x - at[i]!.x);
    gaps.forEach((g) => expect(g).toBeCloseTo(0.5, 6));
    const reach = aimedPool(2.45 - 0.06 - Math.sin(Math.PI / 3) * 0.08, 60, CONE.track!)!.reach;
    at.forEach((p) => expect(p.z).toBeCloseTo(Math.cos(Math.PI / 3) * 0.08 + reach, 6));
  });

  it('a chandelier has its arms, a bulb on each, and one real light', () => {
    expect(chandelierArmEnds(6)).toHaveLength(6);
    close(chandelierArmEnds(4)[0]!, [chandelierRadius(4), 0]);
    close(chandelierArmEnds(4)[1]!, [0, chandelierRadius(4)]);
    expect(chandelierRadius(16)).toBeLessThanOrEqual(0.5);
    for (const arms of [3, 8, 16]) {
      const v = buildFixture(lamp('chandelier', { arms }), true);
      expect(meshes(v.group, (m) => m.material === v.emitters[0])).toHaveLength(arms);
      expect(lights(v.group)).toHaveLength(1);
    }
    // Small shades on every arm share one material; with no shade there are none.
    const shaded = buildFixture(lamp('chandelier', { arms: 5 }), false);
    expect(shaded.shades).toHaveLength(1);
    expect(meshes(shaded.group, (m) => m.material === shaded.shades[0])).toHaveLength(5);
    expect(buildFixture(lamp('chandelier', { shade: null }), false).shades).toHaveLength(0);
  });

  it('a recessed light is a flush ring with a lens that is dark when off', () => {
    const v = buildFixture(lamp('recessed'), true);
    const box = new THREE.Box3().setFromObject(v.group.children[0]!);
    expect(box.max.y - box.min.y).toBeLessThan(0.01);
    expect(v.emitters[0]!.userData.off).toBeDefined();
  });

  it('aimed pools: under a downlight, out along a tilted spot, none near the horizon', () => {
    const down = aimedPool(2.4, 90, 0.3)!;
    expect(down.reach).toBe(0);
    expect(down.length).toBeCloseTo(down.width, 9);
    expect(down.width).toBeCloseTo(2 * 2.4 * Math.tan(0.3), 9);
    const tilted = aimedPool(2, 45, 0.3)!;
    expect(tilted.reach).toBeCloseTo(2, 9);
    expect(tilted.length).toBeGreaterThan(tilted.width);
    expect(aimedPool(2, 5, 0.3)).toBeNull();
    expect(aimedPool(0, 90, 0.3)).toBeNull();
  });

  it('a pool of light on a rug lies on top of it, as high as it, and is always drawn in front: no stripes that flicker as you walk', () => {
    const { pool } = buildFixture(lamp('ceiling'), true), rug = buildFurnitureItem({ id: 'rug', kind: 'rug', roomId: 'a', position: [2, 0, 1.5] });
    const m = pool.material as THREE.MeshBasicMaterial, top = new THREE.Box3().setFromObject(rug).max.y;
    pool.updateWorldMatrix(true, false);
    expect(pool.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThanOrEqual(top - 1e-6);
    expect([m.polygonOffset, m.polygonOffsetFactor < 0, m.polygonOffsetUnits < 0, m.depthWrite]).toEqual([true, true, true, false]);
  });
  it('the glow is pure white in every pixel and only its transparency fades, so no browser can tint it', () => {
    const map = (buildFixture(lamp('ceiling'), false).pool.material as THREE.MeshBasicMaterial).map as THREE.DataTexture;
    expect(map.isDataTexture).toBe(true);
    const { data, width: n, height } = map.image as unknown as { data: Uint8Array; width: number; height: number };
    expect([n, height, data.length]).toEqual([128, 128, 128 * 128 * 4]);
    expect(data.every((v, i) => i % 4 === 3 || v === 255)).toBe(true);
    const alpha = Array.from({ length: n / 2 }, (_, i) => data[((n / 2) * n + n / 2 + i) * 4 + 3]!); // middle to edge
    expect(alpha[0]! / 255).toBeCloseTo(0.9, 1);
    expect(alpha.every((a, i) => i === 0 || a <= alpha[i - 1]!)).toBe(true);
    expect(alpha.at(-1)).toBeLessThanOrEqual(1);
    expect(data[3]).toBe(0); // the corner
  });

  it('a spot aimed near the horizon shows no pool', () => {
    const v = buildFixture(lamp('spot', { tilt: 2 }), true);
    expect(v.pool.userData.glow).toBe(0);
  });
});

describe('engine fixtures: shades', () => {
  const styles = SHADE_STYLES.map((s) => s.id) as ShadeStyle[];

  it('every style is as wide as its diameter at its widest and as tall as its height', () => {
    for (const style of styles) {
      const p = shadeProfile(style, 0.4, 0.3);
      expect(p[0]![1], style).toBeCloseTo(0, 6);
      expect(p[p.length - 1]![1]).toBeCloseTo(0.3, 6);
      expect(Math.max(...p.map(([r]) => r))).toBeLessThanOrEqual(0.2 + 1e-9);
      expect(Math.max(...p.map(([r]) => r))).toBeCloseTo(0.2, 2);
      // Open at the bottom except a globe, which only has a small opening there.
      if (style !== 'globe') expect(p[0]![0]).toBeCloseTo(0.2, 9);
      p.forEach(([r], i) => { expect(r).toBeGreaterThan(0); if (i) expect(p[i]![1]).toBeGreaterThan(p[i - 1]![1]); });
    }
  });

  it('absent means the built-in shade, null means none, and the colour is the shade colour', () => {
    for (const kind of ['pendant', 'wall', 'floor_lamp', 'table_lamp'] as FixtureKind[]) {
      const def = buildFixture(lamp(kind), false);
      expect(def.shades, kind).toHaveLength(1);
      // Solid: neither the bulb nor the shade's far side shows through it.
      expect(def.shades[0]!.transparent).toBe(false);
      expect(buildFixture(lamp(kind, { shade: null }), false).shades).toHaveLength(0);
    }
    const v = buildFixture(lamp('pendant', { shade: { style: 'cone', color: '#336699', diameter: 0.5, height: 0.3 } }), false);
    expect(v.shades[0]!.color.getHexString()).toBe(new THREE.Color('#336699').getHexString());
    const shadeMesh = meshes(v.group, (m) => m.material === v.shades[0])[0]!;
    const box = new THREE.Box3().setFromObject(shadeMesh);
    expect(box.max.x - box.min.x).toBeCloseTo(0.5, 2);
    expect(box.max.y - box.min.y).toBeCloseTo(0.3, 6);
  });

  it('kinds that carry no shade never draw one, whatever the data says', () => {
    const shade = { style: 'drum' as const, color: '#ffffff', diameter: 0.3, height: 0.2 };
    for (const kind of ['ceiling', 'spot', 'track', 'recessed', 'strip', 'bulb'] as FixtureKind[]) {
      expect(buildFixture(lamp(kind, { shade }), false).shades).toHaveLength(0);
    }
  });
});

describe('engine fixtures: broken values', () => {
  it('draws garbage as the nearest sensible value instead of breaking', () => {
    const d = drawnFixture(lamp('track', { length: 99, heads: 2.6, tilt: -10, rotation: Number.NaN }));
    expect(d).toMatchObject({ length: 8, heads: 3, tilt: 0, rotation: 0 });
    expect(drawnFixture(lamp('strip', { length: 0 })).length).toBe(0.1);
    expect(drawnFixture(lamp('chandelier', { arms: 1000 })).arms).toBe(16);
    const s = drawnFixture(lamp('pendant', { shade: { style: 'lantern' as ShadeStyle, color: 'red', diameter: 9, height: -1 } })).shade!;
    expect(s).toEqual({ style: 'dome', color: '#efe6d6', diameter: 1.5, height: 0.03 });
    expect(() => buildFixture(lamp('track', { length: Number.POSITIVE_INFINITY }), true)).not.toThrow();
    expect(() => buildFixture({ ...lamp('bulb'), kind: 'lantern' as FixtureKind }, true)).not.toThrow();
  });
});

describe('engine fixtures: the 3D view follows every edit', () => {
  const layout = (f: Fixture): HomeLayout => ({
    version: 1, name: 'T', placeholder: false,
    rooms: [{ id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }],
    walls: [], furniture: [], fixtures: [f],
  });

  const edits: [FixtureKind, Partial<Fixture>][] = [
    ['wall', { rotation: 90 }],
    ['spot', { rotation: 45 }],
    ['spot', { tilt: 30 }],
    ['track', { length: 3 }],
    ['track', { heads: 5 }],
    ['strip', { length: 4 }],
    ['chandelier', { arms: 9 }],
    ['pendant', { shade: null }],
    ['pendant', { shade: { style: 'globe', color: '#efe6d6', diameter: 0.35, height: 0.22 } }],
    ['floor_lamp', { shade: { style: 'drum', color: '#123456', diameter: 0.45, height: 0.3 } }],
  ];

  it('rebuilds a lamp when any field that shapes it changes', () => {
    for (const [kind, patch] of edits) {
      const f = lamp(kind);
      const v = new LayoutView(layout(f), 16);
      const before = v.fixtures.get(f.id)!;
      const r = v.sync(layout({ ...f, ...patch }));
      expect(r.fixtures.has(f.id), `${kind} ${JSON.stringify(patch)}`).toBe(true);
      expect(v.fixtures.get(f.id)).not.toBe(before);
      expect(before.group.parent).toBeNull();
    }
  });

  it('a cord reaches the ceiling: a lamp that hangs is drawn again when the walls grow, one that stands is not', () => {
    const at = (kind: FixtureKind, height: number): HomeLayout => ({ ...layout(lamp(kind)), walls: [{ a: [0, 0], b: [4, 0], height }] });
    for (const [kind, hangs] of [['pendant', true], ['chandelier', true], ['bulb', true], ['floor_lamp', false], ['table_lamp', false], ['wall', false], ['strip', false]] as const) {
      const v = new LayoutView(at(kind, 2.5), 16), before = v.fixtures.get(`f-${kind}`)!, top = () => new THREE.Box3().setFromObject(v.fixtures.get(`f-${kind}`)!.group).max.y;
      v.sync(at(kind, 3.1));
      expect(v.fixtures.get(`f-${kind}`) !== before, kind).toBe(hangs);
      if (hangs) expect(top(), kind).toBeCloseTo(3.1, 1);
    }
  });

  it('a lit cloth or glass shade is brightest near its bulb, and keeps the owner’s colour when off', () => {
    for (const style of ['dome', 'drum', 'cone', 'globe'] as ShadeStyle[]) {
      const v = buildFixture(lamp('pendant', { shade: { style, color: '#3366aa', diameter: 0.35, height: 0.22 } }), true);
      const shade = meshes(v.group, (m) => (m.material as THREE.MeshStandardMaterial).emissiveMap !== null && !!(m.material as THREE.MeshStandardMaterial).emissiveMap && !m.userData.decor)[0]!;
      const m = shade.material as THREE.MeshStandardMaterial;
      expect(m.color.getHexString(), style).toBe('3366aa');
      expect(m.emissiveMap!.channel).toBe(1);
      expect(shade.geometry.getAttribute('uv1')).toBeDefined();
      disposeObject(v.group);
    }
  });

  it('a glow that lies on the floor is drawn in front of it; a strip’s halo hangs free and stays behind what is before it', () => {
    for (const kind of LAMP_KINDS.map((k) => k.kind)) {
      const v = buildFixture(lamp(kind), true);
      expect((v.pool.material as THREE.MeshBasicMaterial).polygonOffset, kind).toBe(kind !== 'strip');
      disposeObject(v.group);
    }
  });

  it('writing a default explicitly draws the same lamp (no rebuild); null shade differs from absent', () => {
    const f = lamp('pendant');
    expect(fixtureShapeKey({ ...f, shade: { style: 'dome', color: '#efe6d6', diameter: 0.35, height: 0.22 } }, true)).toBe(fixtureShapeKey(f, true));
    expect(fixtureShapeKey({ ...f, shade: null }, true)).not.toBe(fixtureShapeKey(f, true));
    const s = lamp('spot');
    expect(fixtureShapeKey({ ...s, tilt: 90, rotation: 0 }, true)).toBe(fixtureShapeKey(s, true));
  });

  it('a move keeps the lamp and carries its turned source with it', () => {
    const f = lamp('wall', { rotation: 90, position: [1, 1.8, 3] });
    const v = new LayoutView(layout(f), 16);
    const view = v.fixtures.get(f.id)!;
    v.sync(layout({ ...f, position: [2, 1.8, 3] }));
    expect(v.fixtures.get(f.id)).toBe(view);
    close(view.source.toArray(), [2 + 0.12, 1.8, 3]);

    v.moveTo({ kind: 'fixture', id: f.id }, 3, 1);
    close(view.source.toArray(), [3 + 0.12, 1.8, 1]);
    v.revert({ kind: 'fixture', id: f.id });
    close(view.source.toArray(), [2 + 0.12, 1.8, 3]);
    expect(v.dragHeight({ kind: 'fixture', id: f.id })).toBeCloseTo(1.8, 9);
  });

  it('a turned lamp keeps its outline in its own frame', () => {
    const f = lamp('track', { rotation: 90, length: 2, position: [2, 2.45, 1.5] });
    const v = new LayoutView(layout(f), 16);
    v.highlight({ kind: 'fixture', id: f.id });
    expect(v.outlineObject).not.toBeNull();
    const box = new THREE.Box3().setFromObject(v.outlineObject!);
    expect(box.max.z - box.min.z).toBeGreaterThan(2); // the rail runs along -z (plan up)
    expect(box.max.x - box.min.x).toBeLessThan(1);
  });
});
