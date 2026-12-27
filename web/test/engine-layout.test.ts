import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Fixture, Furniture, HomeLayout } from '../../shared/contract';
import { M, buildFurnitureItem, disposeObject, isSharedMaterial, knownFurnitureKind } from '../src/engine/build';
import { LayoutView, buildOutline, defaultBounds, localBounds } from '../src/engine/layout-view';
import demo from '../src/engine/demo-layout.json';
import { catalogItem } from '../src/lib/catalog';

beforeAll(() => {
  // jsdom has no 2D canvas; the light-pool texture only needs a gradient to paint with.
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

const square: [number, number][] = [[0, 0], [4, 0], [4, 3], [0, 3]];
const base = (): HomeLayout => ({
  version: 1, name: 'Test', placeholder: false,
  rooms: [
    { id: 'a', name: 'A', archetype: 'living_room', polygon: square },
    { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[4, 0], [8, 0], [8, 3], [4, 3]] },
  ],
  walls: [
    { a: [0, 0], b: [8, 0], thickness: 0.2 },
    { a: [8, 0], b: [8, 3], thickness: 0.2 },
    { a: [8, 3], b: [0, 3], thickness: 0.2, openings: [{ at: 2, width: 1.2, kind: 'window' }] },
    { a: [0, 3], b: [0, 0], thickness: 0.2 },
    { a: [4, 0], b: [4, 3], openings: [{ at: 1.5, width: 0.9, kind: 'door' }] },
  ],
  furniture: [
    { id: 'sofa', kind: 'sofa', roomId: 'a', position: [1.5, 0, 1.5], size: [2, 0.8, 0.9] },
    { id: 'bed', kind: 'bed', roomId: 'b', position: [6, 0, 1.5], rotation: 90, size: [1.6, 0.5, 2] },
  ],
  fixtures: [
    { id: 'c1', kind: 'ceiling', roomId: 'a', position: [2, 2.45, 1.5], hueLightId: 'l1' },
    { id: 'p1', kind: 'pendant', roomId: 'b', position: [6, 1.9, 1.5] },
  ],
});

const count = (root: THREE.Object3D, pred: (o: THREE.Object3D) => boolean) => {
  let n = 0;
  root.traverse((o) => { if (pred(o)) n++; });
  return n;
};
const tagged = (root: THREE.Object3D, kind: string) => count(root, (o) => o.userData.kind === kind);

/** Counts dispose() calls on geometries and materials under an object. */
function spyDispose(o: THREE.Object3D) {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry) geos.add(m.geometry);
    if (m.material) for (const x of [m.material].flat()) mats.add(x);
  });
  const disposed = { geos: 0, mats: 0, shared: 0 };
  for (const g of geos) g.addEventListener('dispose', () => { disposed.geos++; });
  for (const m of mats) m.addEventListener('dispose', () => { disposed[isSharedMaterial(m) ? 'shared' : 'mats']++; });
  return { disposed, geos: geos.size, ownMats: [...mats].filter((m) => !isSharedMaterial(m)).length };
}

describe('engine layout: incremental rebuild', () => {
  it('builds every element of the sample home', () => {
    const v = new LayoutView(demo as HomeLayout, 16);
    expect(tagged(v.root, 'furniture')).toBe(demo.furniture.length);
    expect(v.fixtures.size).toBe(demo.fixtures.length);
    expect(tagged(v.root, 'room')).toBe(demo.rooms.length);
    expect(v.bounds.isEmpty()).toBe(false);
  });

  it('an identical layout changes nothing', () => {
    const v = new LayoutView(base(), 16);
    const r = v.sync(base());
    expect(r).toEqual({ structure: false, fixtures: new Set(), changed: false });
  });

  it('adds and removes furniture without touching the rest', () => {
    const v = new LayoutView(base(), 16);
    const sofa = v.objectFor({ kind: 'furniture', id: 'sofa' })!;
    const bed = v.objectFor({ kind: 'furniture', id: 'bed' })!;
    const spy = spyDispose(bed);

    const next = base();
    next.furniture = [next.furniture[0]!, { id: 'desk', kind: 'desk', roomId: 'b', position: [7, 0, 1], size: [1.2, 0.75, 0.6] }];
    const r = v.sync(next);

    expect(r.structure).toBe(true);
    expect(v.objectFor({ kind: 'furniture', id: 'sofa' })).toBe(sofa); // kept as is
    expect(v.objectFor({ kind: 'furniture', id: 'bed' })).toBeNull();
    expect(bed.parent).toBeNull();
    expect(spy.disposed.geos).toBe(spy.geos);
    expect(spy.disposed.shared).toBe(0); // the shared palette survives
    expect(v.objectFor({ kind: 'furniture', id: 'desk' })!.parent).not.toBeNull();
    expect(tagged(v.root, 'furniture')).toBe(2);
  });

  it('moves or turns a piece in place, and rebuilds it only when its size or kind changes', () => {
    const v = new LayoutView(base(), 16);
    const sofa = v.objectFor({ kind: 'furniture', id: 'sofa' })!;
    const next = base();
    next.furniture[0] = { ...next.furniture[0]!, position: [2.5, 0.1, 2], rotation: 45 };
    v.sync(next);
    expect(v.objectFor({ kind: 'furniture', id: 'sofa' })).toBe(sofa);
    expect(sofa.position.toArray()).toEqual([2.5, 0.1, 2]);
    expect(sofa.rotation.y).toBeCloseTo(Math.PI / 4);

    const bigger = structuredClone(next);
    bigger.furniture[0]!.size = [2.4, 0.8, 0.9];
    v.sync(bigger);
    const rebuilt = v.objectFor({ kind: 'furniture', id: 'sofa' })!;
    expect(rebuilt).not.toBe(sofa);
    expect(sofa.parent).toBeNull();
    expect(localBounds(rebuilt).getSize(new THREE.Vector3()).x).toBeCloseTo(2.4, 1);
  });

  it('rebuilds walls and openings when they change, and frees the old ones', () => {
    const v = new LayoutView(base(), 16);
    const before = v.walls!;
    const spy = spyDispose(before);
    const next = base();
    next.walls[4]!.openings = [];
    next.walls.push({ a: [2, 0], b: [2, 3], height: 2.4 });
    const r = v.sync(next);
    expect(r.structure).toBe(true);
    expect(v.walls).not.toBe(before);
    expect(before.parent).toBeNull();
    expect(spy.disposed.geos).toBe(spy.geos);
    expect(v.walls!.children.length).toBe(6);
  });

  it('adds, changes and removes lamps, keeping the untouched ones', () => {
    const v = new LayoutView(base(), 16);
    const c1 = v.fixtures.get('c1')!;
    const p1 = v.fixtures.get('p1')!;
    const spy = spyDispose(p1.group);

    const next = base();
    next.fixtures = [
      { ...next.fixtures[0]!, position: [3, 2.45, 1], hueLightId: 'l9' }, // moved and relinked
      { id: 'f2', kind: 'floor_lamp', roomId: 'a', position: [0.5, 0, 0.5] },
    ];
    const r = v.sync(next);
    expect(r.fixtures).toEqual(new Set(['c1', 'f2']));
    expect(v.fixtures.get('c1')).toBe(c1); // same shape: moved, not rebuilt
    expect(c1.fixture.hueLightId).toBe('l9');
    expect(c1.group.position.toArray()).toEqual([3, 2.45, 1]);
    expect(c1.source.y).toBeCloseTo(2.45 - 0.08);
    expect(v.fixtures.has('p1')).toBe(false);
    expect(p1.group.parent).toBeNull();
    expect(spy.disposed.geos).toBe(spy.geos);
    expect(spy.disposed.mats).toBe(spy.ownMats); // its own glow and light-pool materials
    expect(v.fixtures.get('f2')!.group.parent).toBe(v.root);
  });

  it('a table held in the 3D view takes its lamps along, and puts them back when let go where it was', () => {
    const l = base();
    l.furniture.push({ id: 'ct', kind: 'coffee_table', roomId: 'a', position: [2, 0, 1], rotation: 0, size: [1, 0.4, 0.6] });
    l.fixtures.push({ id: 't', kind: 'table_lamp', roomId: 'a', position: [2.2, 0.4, 1], standsOn: 'ct' });
    const v = new LayoutView(l, 16);
    const at = () => v.fixtures.get('t')!.group.position.toArray().map((n) => Math.round(n * 100) / 100);
    const ref = { kind: 'furniture', id: 'ct' } as const;
    v.moveTo(ref, 3, 1.5);
    expect(at()).toEqual([3.2, 0.4, 1.5]);
    v.revert(ref);
    expect(at()).toEqual([2.2, 0.4, 1]);
    expect(v.isTableLamp({ kind: 'fixture', id: 't' })).toBe(true);
    expect(v.isTableLamp(ref)).toBe(false);
    v.moveTo({ kind: 'fixture', id: 't' }, 1, 1, 0);
    expect(at()).toEqual([1, 0, 1]);
  });

  it('gives real light to the first lamps only, and re-ranks after a removal', () => {
    const l = base();
    l.fixtures = [0, 1, 2].map((i) => ({ id: `f${i}`, kind: 'bulb', roomId: 'a', position: [i, 2, 1] }) as Fixture);
    const v = new LayoutView(l, 2);
    expect(v.fixtures.get('f2')!.light).toBeNull();
    v.sync({ ...l, fixtures: l.fixtures.slice(1) });
    expect(v.fixtures.get('f2')!.light).not.toBeNull();
  });

  it('ignores duplicate ids instead of drawing twice', () => {
    const l = base();
    l.furniture.push({ ...l.furniture[0]! });
    const v = new LayoutView(l, 16);
    expect(tagged(v.root, 'furniture')).toBe(2);
  });

  it('disposes everything it built', () => {
    const v = new LayoutView(base(), 16);
    const spy = spyDispose(v.root);
    v.dispose();
    expect(spy.disposed.geos).toBe(spy.geos);
    expect(spy.disposed.shared).toBe(0);
    expect(v.fixtures.size).toBe(0);
  });
});

describe('engine layout: empty and unfinished plans', () => {
  const empty: HomeLayout = { version: 1, name: '', placeholder: false, rooms: [], walls: [], furniture: [], fixtures: [] };

  it('an empty plan shows a grid hint and frames a 10 x 10 m area', () => {
    const v = new LayoutView(empty, 16);
    expect(v.root.getObjectByName('grid-hint')).toBeDefined();
    expect(v.bounds.equals(defaultBounds())).toBe(true);
    const size = v.bounds.getSize(new THREE.Vector3());
    expect(size.x).toBe(10);
    expect(size.z).toBe(10);
    expect(Number.isFinite(v.bounds.min.x)).toBe(true);
  });

  it('the grid goes away when the first wall is drawn, and comes back when everything is deleted', () => {
    const v = new LayoutView(empty, 16);
    v.sync({ ...empty, walls: [{ a: [0, 0], b: [3, 0] }] });
    expect(v.root.getObjectByName('grid-hint')).toBeUndefined();
    v.sync(empty);
    expect(v.root.getObjectByName('grid-hint')).toBeDefined();
  });

  it('furniture on an empty plan still frames at least the default area', () => {
    const v = new LayoutView({ ...empty, furniture: [{ id: 'x', kind: 'chair', roomId: '', position: [0, 0, 0], size: [0.5, 0.8, 0.5] }] }, 16);
    expect(v.bounds.containsBox(defaultBounds())).toBe(true);
  });

  it('does not break on half-drawn rooms, zero-length walls or broken openings', () => {
    const l: HomeLayout = {
      ...empty,
      rooms: [{ id: 'r', name: 'R', archetype: 'living_room', polygon: [[0, 0], [1, 0]] }],
      walls: [
        { a: [1, 1], b: [1, 1] },
        { a: [0, 0], b: [3, 0], openings: [{ at: 1, width: 0, kind: 'door' }, { at: 2, width: 0.8, kind: 'window', sill: 2.4, head: 2.1 }] },
      ],
    };
    const v = new LayoutView(l, 16);
    expect(v.walls!.children.length).toBe(1);
    expect(tagged(v.root, 'room')).toBe(0);
    let nan = false;
    v.root.traverse((o) => {
      const g = (o as THREE.Mesh).geometry;
      if (g?.attributes.position && Array.from(g.attributes.position.array as Float32Array).some((n) => !Number.isFinite(n))) nan = true;
    });
    expect(nan).toBe(false);
    expect(v.bounds.isEmpty()).toBe(false);
  });
});

describe('engine furniture', () => {
  it('draws an unknown kind as a neutral box of the given size', () => {
    const f: Furniture = { id: 'u', kind: 'grand_piano', roomId: 'a', position: [1, 0, 2], size: [1.5, 1, 1.8] };
    expect(knownFurnitureKind(f.kind)).toBe(false);
    const obj = buildFurnitureItem(f);
    expect(obj.userData).toEqual({ kind: 'furniture', id: 'u', roomId: 'a' });
    expect(buildFurnitureItem({ id: 'p', kind: 'plant', roomId: 'a', position: [0, 0, 0], size: [0.4, 0.9, 0.4] }).userData).toMatchObject({ bpBoxed: true });
    const size = localBounds(obj).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(1.5, 2);
    expect(size.y).toBeCloseTo(1, 2);
    expect(size.z).toBeCloseTo(1.8, 2);
    const mats = new Set<THREE.Material>();
    obj.traverse((o) => { const m = (o as THREE.Mesh).material; if (m) mats.add(m as THREE.Material); });
    expect(mats.has(M.neutral)).toBe(true);
  });

  it('never calls into Object.prototype for kinds like "constructor"', () => {
    for (const kind of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(knownFurnitureKind(kind)).toBe(false);
      expect(() => buildFurnitureItem({ id: kind, kind, roomId: '', position: [0, 0, 0] })).not.toThrow();
    }
  });

  it('survives missing, zero or absurd sizes', () => {
    for (const size of [undefined, [0, 0, 0], [-1, 2, 1], [Infinity, 1, 1], [0.01, 0.01, 0.01]] as Furniture['size'][]) {
      const obj = buildFurnitureItem({ id: 's', kind: 'sofa', roomId: '', position: [0, 0, 0], size });
      const b = localBounds(obj);
      expect(b.isEmpty()).toBe(false);
      expect([b.min.x, b.max.x, b.min.y, b.max.y].every(Number.isFinite)).toBe(true);
    }
  });

  it('draws the bathroom and storage kinds with their own shapes, inside their size', () => {
    for (const kind of ['mirror', 'shower', 'cabinet', 'shelf', 'washing_machine']) {
      const item = catalogItem(kind)!;
      expect(knownFurnitureKind(kind)).toBe(true);
      const obj = buildFurnitureItem({ id: kind, kind, roomId: '', position: [0, 0, 0], size: item.size });
      const mats = new Set<THREE.Material>();
      obj.traverse((o) => { const m = (o as THREE.Mesh).material; if (m) mats.add(m as THREE.Material); });
      expect(mats.has(M.neutral)).toBe(false);
      const b = localBounds(obj);
      expect(b.isEmpty()).toBe(false);
      expect([b.min.x, b.max.x, b.min.y, b.max.y, b.min.z, b.max.z].every(Number.isFinite)).toBe(true);
      const size = b.getSize(new THREE.Vector3());
      expect(size.x).toBeLessThanOrEqual(item.size[0] + 0.05);
      expect(size.y).toBeLessThanOrEqual(item.size[1] + 0.05);
      expect(size.z).toBeLessThanOrEqual(item.size[2] + 0.05);
      // Tiny sizes must not break the drawing either.
      const tiny = localBounds(buildFurnitureItem({ id: kind, kind, roomId: '', position: [0, 0, 0], size: [0.01, 0.01, 0.01] }));
      expect([tiny.min.x, tiny.max.x, tiny.min.y, tiny.max.y].every(Number.isFinite)).toBe(true);
    }
  });

  it('keeps shower glass clear: transparent, both sides, casting no shadow', () => {
    const obj = buildFurnitureItem({ id: 's', kind: 'shower', roomId: '', position: [0, 0, 0], size: [0.9, 2, 0.9] });
    const glass: THREE.Mesh[] = [];
    obj.traverse((o) => { if ((o as THREE.Mesh).material === M.showerGlass) glass.push(o as THREE.Mesh); });
    expect(glass.length).toBe(3);
    expect(M.showerGlass.transparent).toBe(true);
    expect(M.showerGlass.opacity).toBeLessThan(0.5);
    expect(M.showerGlass.depthWrite).toBe(false);
    expect(M.showerGlass.side).toBe(THREE.DoubleSide);
    for (const g of glass) expect(g.castShadow).toBe(false);
    expect(isSharedMaterial(M.showerGlass)).toBe(true);
  });

  it('book materials are cached, so rebuilding a shelf leaks nothing', () => {
    const shelf = (): Furniture => ({ id: 'b', kind: 'bookshelf', roomId: '', position: [0, 0, 0], size: [1, 1.8, 0.3] });
    const a = buildFurnitureItem(shelf());
    const spy = spyDispose(a);
    expect(spy.ownMats).toBe(0);
    disposeObject(a);
    expect(spy.disposed.shared).toBe(0);
  });
});

describe('engine drag', () => {
  it('moves furniture across the floor keeping its height, and reports its new room', () => {
    const l = base();
    l.furniture[0]!.position = [1.5, 0.4, 1.5];
    const v = new LayoutView(l, 16);
    const ref = { kind: 'furniture', id: 'sofa' } as const;
    expect(v.dragHeight(ref)).toBe(0.4);
    expect(v.moveTo(ref, 6.123, 2.004)).toBe(true);
    const done = v.commit(ref)!;
    expect(done).toEqual({ position: [6.12, 0.4, 2], roomId: 'b' });
    // The store echoes the move back: nothing to redraw.
    l.furniture[0] = { ...l.furniture[0]!, position: done.position, roomId: 'b' };
    expect(v.sync(l).changed).toBe(false);
  });

  it('a wobble is not a move; the item snaps back', () => {
    const v = new LayoutView(base(), 16);
    const ref = { kind: 'furniture', id: 'sofa' } as const;
    v.moveTo(ref, 1.502, 1.501);
    expect(v.commit(ref)).toBeNull();
    expect(v.objectFor(ref)!.position.x).toBe(1.5);
  });

  it('keeps items inside the home and can revert a cancelled drag', () => {
    const v = new LayoutView(base(), 16);
    const ref = { kind: 'fixture', id: 'c1' } as const;
    v.moveTo(ref, 100, -100);
    const p = v.objectFor(ref)!.position;
    expect(p.x).toBeLessThanOrEqual(v.bounds.max.x);
    expect(p.z).toBeGreaterThanOrEqual(v.bounds.min.z);
    expect(v.fixtures.get('c1')!.source.x).toBe(p.x);
    v.revert(ref);
    expect(v.objectFor(ref)!.position.toArray()).toEqual([2, 2.45, 1.5]);
  });

  it('a lamp keeps its height and gets its new room', () => {
    const v = new LayoutView(base(), 16);
    const ref = { kind: 'fixture', id: 'c1' } as const;
    v.moveTo(ref, 5, 1);
    expect(v.commit(ref)).toEqual({ position: [5, 2.45, 1], roomId: 'b' });
    expect(v.fixtures.get('c1')!.fixture.roomId).toBe('b');
  });

  it('a dropped lamp is not changed again when the layout comes back with it in its new place', () => {
    const l = base();
    const v = new LayoutView(l, 16);
    const ref = { kind: 'fixture', id: 'c1' } as const;
    v.moveTo(ref, 5, 1);
    const done = v.commit(ref)!;
    const saved = { ...l, fixtures: l.fixtures.map((f) => (f.id === 'c1' ? { ...f, position: done.position, roomId: done.roomId! } : f)) };
    const r = v.sync(saved);
    expect(r.fixtures.size).toBe(0);
    expect(r.changed).toBe(false);
  });

  it('dropped outside every room keeps the old room in the model and reports null', () => {
    const l = base();
    l.walls = [{ a: [-5, -5], b: [12, -5] }, { a: [12, -5], b: [12, 8] }];
    const v = new LayoutView(l, 16);
    const ref = { kind: 'furniture', id: 'sofa' } as const;
    v.moveTo(ref, 10, 6);
    expect(v.commit(ref)!.roomId).toBeNull();
    expect(v.objectFor(ref)!.userData.roomId).toBe('a');
  });

  it('unknown ids are ignored', () => {
    const v = new LayoutView(base(), 16);
    expect(v.moveTo({ kind: 'furniture', id: 'nope' }, 1, 1)).toBe(false);
    expect(v.commit({ kind: 'fixture', id: 'nope' })).toBeNull();
    expect(v.dragHeight({ kind: 'fixture', id: 'nope' })).toBeNull();
  });
});

describe('engine highlight', () => {
  it('outlines the selected piece, follows it, and clears', () => {
    const v = new LayoutView(base(), 16);
    const ref = { kind: 'furniture', id: 'bed' } as const;
    v.highlight(ref);
    const bed = v.objectFor(ref)!;
    const outline = v.outlineObject!;
    expect(outline.parent).toBe(bed); // turns and moves with it
    expect(outline.userData.outline).toBe(true);
    v.moveTo(ref, 6.5, 1.5);
    expect(outline.parent).toBe(bed);
    v.highlight(null);
    expect(v.outlineObject).toBeNull();
    expect(outline.parent).toBeNull();
  });

  it('is never picked and does not count towards the piece size or the bounds', () => {
    const v = new LayoutView(base(), 16);
    const ref = { kind: 'furniture', id: 'sofa' } as const;
    const before = localBounds(v.objectFor(ref)!).clone();
    const boundsBefore = v.bounds.clone();
    v.highlight(ref);
    expect(localBounds(v.objectFor(ref)!).equals(before)).toBe(true);
    const next = base();
    next.furniture.push({ id: 'x', kind: 'plant', roomId: 'a', position: [0.5, 0, 0.5], size: [0.4, 1, 0.4] });
    v.sync(next);
    expect(v.bounds.equals(boundsBefore)).toBe(true);
    v.root.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(1.5, 5, 1.5), new THREE.Vector3(0, -1, 0));
    const hits = ray.intersectObject(v.root, true);
    expect(hits.some((h) => h.object.userData.outline)).toBe(false);
  });

  it('survives a rebuild of the selected piece and comes back if it is re-added', () => {
    const v = new LayoutView(base(), 16);
    const ref = { kind: 'furniture', id: 'sofa' } as const;
    v.highlight(ref);
    const next = base();
    next.furniture[0]!.size = [2.2, 0.8, 0.9];
    v.sync(next);
    expect(v.outlineObject!.parent).toBe(v.objectFor(ref));
    const without = base();
    without.furniture = without.furniture.slice(1);
    v.sync(without);
    expect(v.outlineObject).toBeNull();
    expect(v.highlighted).toEqual(ref);
    v.sync(base());
    expect(v.outlineObject!.parent).toBe(v.objectFor(ref));
  });

  it('outlines lamps without their light pool', () => {
    const v = new LayoutView(base(), 16);
    const lamp = v.fixtures.get('c1')!;
    const o = buildOutline(lamp.group, false)!;
    const size = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
    expect(size.x).toBeLessThan(1); // the pool is 3.2 m wide; the lamp half a metre
    v.highlight({ kind: 'fixture', id: 'c1' });
    expect(v.outlineObject!.parent).toBe(lamp.group);
    disposeObject(o);
  });
});
