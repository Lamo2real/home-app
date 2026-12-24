/**
 * The rooms as they are drawn (docs/MATERIALS.md "Furniture", "What stands round a piece", "On the walls"): a real model
 * takes a piece's place at the owner's exact size, tables and kitchens fit what stands round them, and what only
 * dresses a room is never picked, never measured and never in the way.
 */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Furniture, HomeLayout } from '../../shared/contract';
import { buildFurnitureItem, buildShutDoors } from '../src/engine/build';
import demo from '../src/engine/demo-layout.json';
import { aroundOf, without } from '../src/engine/furniture/context';
import { STRETCH, fitTo, modelSize, resetModelsForTests, setModelForTests, type PieceId } from '../src/engine/furniture/models';
import { drawPiece, modelFor } from '../src/engine/furniture/pieces';
import { LayoutView, localBounds } from '../src/engine/layout-view';
import { PIECE_FILES } from '../src/engine/materials/files';
import { mirrorMesh, type Scene } from '../src/engine/furniture/mirror';
import { dressingPlan } from '../src/engine/furniture/wall-plan';
import { plainOf } from '../src/engine/materials/library';
import { M } from '../src/engine/materials/palette';
import { Kit, bothSides } from '../src/engine/materials/shapes';
import { FURNITURE_CATALOG } from '../src/lib/catalog';
import { cameraWorld } from '../src/lib/third-person';
import { unzipped } from './files';

const home = demo as unknown as HomeLayout;
const bring = (...ids: PieceId[]) => {
  for (const id of ids) setModelForTests(id, unzipped(`furniture/${PIECE_FILES[id].file}`));
};
const everything = () => bring(...(Object.keys(PIECE_FILES) as PieceId[]));
const item = (kind: string, size: [number, number, number], o: Partial<Furniture> = {}): Furniture => ({ id: `${kind}-1`, kind, roomId: 'a', position: [0, 0, 0], size, ...o });
const plan = (o: Partial<HomeLayout>): HomeLayout => ({ version: 1, name: 't', placeholder: false, rooms: [], walls: [], furniture: [], fixtures: [], ...o });
const meshes = (o: THREE.Object3D, own = true) => { const out: THREE.Mesh[] = []; o.traverse((c) => { if ((c as THREE.Mesh).isMesh && !(own && c.userData.decor)) out.push(c as THREE.Mesh); }); return out; };

beforeEach(() => resetModelsForTests());
afterEach(() => resetModelsForTests());

describe('real models in the owner’s sizes', () => {
  it('a piece is built again once its model has come, and only then', () => {
    const l = plan({ furniture: [item('sofa', [2.1, 0.8, 0.9]), item('desk', [1.4, 0.75, 0.7], { position: [4, 0, 0] })] }), v = new LayoutView(l, 16);
    const sofa = () => v.objectFor({ kind: 'furniture', id: 'sofa-1' })!, desk = v.objectFor({ kind: 'furniture', id: 'desk-1' })!, before = sofa();
    expect(v.sync(l).changed).toBe(false);
    bring('sofa');
    expect(v.sync(l)).toMatchObject({ structure: true, changed: true });
    expect(sofa()).not.toBe(before);
    expect(sofa().userData).toMatchObject({ kind: 'furniture', id: 'sofa-1', bpBoxed: true });
    expect(v.objectFor({ kind: 'furniture', id: 'desk-1' })).toBe(desk);
    expect(v.sync(l).changed).toBe(false);
    v.dispose();
  });

  it('a model is stretched to the exact size, by a quarter at most; past that the code-built piece stays', () => {
    everything();
    for (const c of FURNITURE_CATALOG) {
      const f = item(c.kind, c.size), m = modelFor(f);
      if (!m) continue;
      const middle = modelSize(m.id).map((n, k) => n * m.scale[k]!);
      expect(middle, c.kind).toEqual(c.size.map((n) => expect.closeTo(n, 5)));
      const mean = Math.sqrt(m.scale[0] * m.scale[2]);
      for (const k of m.scale) expect(Math.max(k / mean, mean / k), c.kind).toBeLessThanOrEqual(STRETCH);
    }
    expect(modelFor(item('sofa', [5, 0.8, 0.9]))).toBeNull();
    expect(modelFor(item('sofa', [1.7, 0.8, 0.95]))!.id).toBe('sofa_small');
    expect(fitTo('fridge', 0.6, 1.95, 1.4)).toBeNull();
    expect(meshes(drawPiece(item('sofa', [5, 0.8, 0.9])).obj).some((x) => x.material === M.fabric)).toBe(true);
  });

  it('a sofa has seams in its own cloth, and a throw that never goes through its back', () => {
    everything();
    const all = meshes(drawPiece(item('sofa', [2.3, 0.8, 0.95])).obj, false);
    const cloth = all.filter((x) => (x.material as THREE.MeshStandardMaterial).map && all.some((y) => y !== x && y.material === x.material));
    // Two meshes of one material: the model's own cloth, and the seams felt from it, no further out than a rolled edge.
    expect(cloth).toHaveLength(2);
    const [body, seam] = [...cloth].sort((a, b) => b.geometry.getAttribute('position').count - a.geometry.getAttribute('position').count) as [THREE.Mesh, THREE.Mesh];
    const box = new THREE.Box3().setFromObject(body), sewn = new THREE.Box3().setFromObject(seam);
    expect(box.expandByScalar(0.004).containsBox(sewn)).toBe(true);
    const wool = all.find((x) => x.material === M.fabricWarm)!, p = wool.geometry.getAttribute('position'), ray = new THREE.Raycaster();
    body.updateWorldMatrix(true, false);
    let behind = 0;
    for (let i = 0; i < p.count; i += 97) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      if (v.z > -0.3) continue;
      ray.set(new THREE.Vector3(v.x, v.y, -2), new THREE.Vector3(0, 0, 1));
      const z = ray.intersectObject(body)[0]?.point.z;
      if (z === undefined) continue;
      behind++;
      expect(v.z, `at ${v.y.toFixed(2)} m`).toBeLessThan(z + 0.02);
    }
    expect(behind).toBeGreaterThan(10);
  });

  it('you walk into, and the camera keeps clear of, what is drawn: a model fills the same room as the piece it stands for', () => {
    everything();
    for (const f of [...home.furniture, ...FURNITURE_CATALOG.map((c) => item(c.kind, c.size))]) {
      const m = modelFor(f, aroundOf(f, home));
      if (!m) continue;
      const at: Furniture = { ...f, position: [0, f.position[1], 0], rotation: 0 }, solid = cameraWorld(plan({ furniture: [at] })).solid;
      const seen = localBounds(buildFurnitureItem(at)), know = new THREE.Box3();
      for (const b of solid) know.union(new THREE.Box3(new THREE.Vector3(b.c[0] - b.hw, b.y0 ?? 0, b.c[1] - b.hd), new THREE.Vector3(b.c[0] + b.hw, b.y1 ?? 3, b.c[1] + b.hd)));
      const over = Math.max(know.min.x - seen.min.x, seen.max.x - know.max.x, know.min.z - seen.min.z, seen.max.z - know.max.z);
      expect(over, `${f.id} stands out of its box`).toBeLessThan(0.12);
      expect(seen.max.y - know.max.y, `${f.id} is higher than its box`).toBeLessThan(0.16); // a basin's tap
      const short = Math.max(seen.min.x - know.min.x, know.max.x - seen.max.x, seen.min.z - know.min.z, know.max.z - seen.max.z);
      expect(short, `${f.id} is smaller than its box`).toBeLessThan(0.14);
    }
  });
});

describe('a piece as big as the plan allows', () => {
  it('a bookshelf of 50 by 50 m is drawn with a bounded number of corners, an ordinary one is full', () => {
    const corners = (size: [number, number, number]) => meshes(drawPiece(item('bookshelf', size)).obj, false).reduce((n, m) => n + m.geometry.getAttribute('position').count, 0);
    expect(corners([1.6, 1.9, 0.35])).toBeGreaterThan(4000);
    expect(corners([50, 50, 0.5])).toBeLessThan(120_000);
  });
});

describe('what stands round a piece', () => {
  it('a table with chairs on the plan draws none of its own; alone it does', () => {
    everything();
    const table = item('dining_table', [1.7, 0.75, 0.9]), chair = item('chair', [0.46, 0.85, 0.48], { id: 'c', position: [0.4, 0, 0.7] });
    expect(aroundOf(table, plan({ furniture: [table, chair] })).ownChairs).toBe(false);
    expect(aroundOf(table, plan({ furniture: [table, { ...chair, position: [3, 0, 3] }] })).ownChairs).toBe(true);
    const wide = (own: boolean) => localBounds(buildFurnitureItem(table, { ownChairs: own })).getSize(new THREE.Vector3()).z;
    expect(wide(false)).toBeCloseTo(0.9, 1);
    expect(wide(true)).toBeGreaterThan(1.3);
  });

  it('a kitchen has one sink and one hob, and no cupboard in front of a window', () => {
    const counters = home.furniture.filter((f) => f.kind === 'counter').map((f) => aroundOf(f, home).counter!);
    expect(counters.filter((c) => c.sink !== null)).toHaveLength(1);
    expect(counters.filter((c) => c.hob !== null)).toHaveLength(1);
    for (const c of counters) for (const [a, b] of c.cupboards) for (const [p, q] of c.panes) expect(a >= q - 0.01 || b <= p + 0.01).toBe(true);
    expect(without([0, 5], [[1, 2], [4, 6]])).toEqual([[0, 1], [2, 4]]);
    expect(without([0, 5], [[0.1, 5]])).toEqual([]);
  });

  it('nothing on a worktop, a desk or a table goes through a window’s board', () => {
    everything();
    const met: string[] = [];
    for (const f of home.furniture) {
      const o = buildFurnitureItem(f, aroundOf(f, home));
      o.updateWorldMatrix(true, true);
      for (const w of home.walls) for (const pane of (w.openings ?? []).filter((q) => q.kind === 'window')) {
        const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len, t = w.thickness ?? 0.12, sill = pane.sill ?? 0.45;
        const board = new THREE.Box3(new THREE.Vector3(pane.at - pane.width / 2 - 0.07, sill - 0.047, -t / 2 - 0.05), new THREE.Vector3(pane.at + pane.width / 2 + 0.07, sill + 0.026, t / 2 + 0.05));
        const intoWall = new THREE.Matrix4().makeRotationY(Math.atan2(-uz, ux)).setPosition(w.a[0], 0, w.a[1]).invert();
        for (const m of meshes(o, false).filter((x) => x.userData.dressing)) {
          const pos = m.geometry.getAttribute('position'), at = new THREE.Matrix4().multiplyMatrices(intoWall, m.matrixWorld), side = new THREE.Box3(), v = new THREE.Vector3(), index = m.geometry.index!;
          for (let i = 0; i < index.count; i += 3) {
            side.makeEmpty();
            for (let k = 0; k < 3; k++) side.expandByPoint(v.fromBufferAttribute(pos, index.getX(i + k)).applyMatrix4(at));
            if (side.intersectsBox(board)) { met.push(`${f.id} at ${pane.at}`); break; }
          }
        }
      }
    }
    expect(met).toEqual([]);
  });

  it('a TV in front of a window stands on what is under it; on a wall it hangs', () => {
    const wall = { a: [-3, -0.2] as [number, number], b: [3, -0.2] as [number, number], thickness: 0.3 }, tv = item('tv', [1.4, 0.8, 0.05], { position: [0, 1.25, 0] });
    const unit = item('tv_console', [2, 0.45, 0.42], { position: [0, 0, 0.17] }), pane = { ...wall, openings: [{ kind: 'window' as const, at: 3, width: 1.6, sill: 0.6 }] };
    expect(aroundOf(tv, plan({ walls: [wall], furniture: [tv, unit] })).foot).toBeUndefined();
    expect(aroundOf(tv, plan({ walls: [pane], furniture: [tv, unit] })).foot).toBeCloseTo(0.8);
    expect(aroundOf(tv, plan({ walls: [pane], furniture: [tv] })).foot).toBeCloseTo(1.25);
    // The foot dresses the TV: its size stays the screen's.
    expect(localBounds(buildFurnitureItem(tv, { foot: 0.8 })).getSize(new THREE.Vector3()).y).toBeCloseTo(0.8, 2);
  });

  it('nothing is put where a lamp stands', () => {
    everything();
    const f = item('nightstand', [0.45, 0.5, 0.4]), lamp = { id: 'l', kind: 'table_lamp' as const, roomId: 'a', position: [0.09, 0.8, 0.07] as [number, number, number] };
    const around = aroundOf(f, plan({ furniture: [f], fixtures: [lamp] }));
    expect(around.lamps).toEqual([[0.09, 0.07]]);
    for (const m of meshes(drawPiece(f, around).obj, false).filter((x) => x.userData.dressing)) {
      const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
      expect(Math.hypot(c.x - 0.09, c.z - 0.07)).toBeGreaterThan(0.1);
    }
  });
});

describe('what only dresses a room', () => {
  const wallsOf = (v: LayoutView) => v.walls!.children, dress = (w: THREE.Object3D) => w.children.find((c) => c.name === 'dressing');

  it('hangs in its wall, throws no shadow, is never picked and never counts in a size', () => {
    const v = new LayoutView(home, 16);
    v.root.updateMatrixWorld(true);
    expect(wallsOf(v).filter(dress).length).toBeGreaterThan(6);
    for (const w of wallsOf(v)) {
      const d = dress(w);
      if (!d) continue;
      const hit = new THREE.Raycaster();
      for (const m of meshes(d, false)) {
        expect(m.castShadow).toBe(false);
        expect(m.userData).toMatchObject({ decor: true, dressing: true });
        const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
        hit.set(c.clone().add(new THREE.Vector3(0, 5, 0)), new THREE.Vector3(0, -1, 0));
        expect(hit.intersectObject(d, true)).toEqual([]);
      }
      const size = localBounds(w);
      d.removeFromParent();
      expect(localBounds(w).equals(size)).toBe(true);
      w.add(d);
    }
    // On furniture too: books, taps and vases are nothing you can point at.
    for (const f of home.furniture) for (const m of meshes(v.objectFor({ kind: 'furniture', id: f.id })!, false)) {
      if (m.userData.dressing) { const got: THREE.Intersection[] = []; m.raycast(new THREE.Raycaster(new THREE.Vector3(0, 9, 0), new THREE.Vector3(0, -1, 0)), got); expect(got).toEqual([]); }
    }
    v.dispose();
  });

  it('is drawn again only on the walls an edit touches, and freed with them', () => {
    const v = new LayoutView(home, 16), before = wallsOf(v).map(dress), gone = new Set<THREE.BufferGeometry>();
    for (const d of before) if (d) for (const m of meshes(d, false)) m.geometry.addEventListener('dispose', () => gone.add(m.geometry));
    // A rug, a rename: no wall changes.
    v.sync({ ...home, name: 'x', furniture: home.furniture.map((f) => (f.kind === 'rug' ? { ...f, position: [f.position[0] + 0.1, 0, f.position[2]] } : f)) });
    expect(wallsOf(v).map(dress)).toEqual(before);
    expect(gone.size).toBe(0);
    // The wardrobe goes: only its corner is dressed again.
    v.sync({ ...home, furniture: home.furniture.filter((f) => f.kind !== 'wardrobe') });
    const after = wallsOf(v).map(dress), changed = after.filter((d, i) => d !== before[i]).length;
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBeLessThan(5);
    expect(gone.size).toBeGreaterThan(0);
    v.dispose();
  });

  it('shows many small parts as one box in the tour, a table and a chair as their top and seat', () => {
    const boxed = (kind: string) => buildFurnitureItem(item(kind, FURNITURE_CATALOG.find((c) => c.kind === kind)!.size)).userData.bpBoxed === true;
    expect(['sofa', 'bookshelf', 'plant', 'bed', 'wardrobe', 'fridge'].map(boxed)).toEqual([true, true, true, true, true, true]);
    expect(['dining_table', 'chair', 'coffee_table', 'desk', 'rug', 'tv'].map(boxed)).toEqual([false, false, false, false, false, false]);
  });
});

describe('plain things of a piece are one mesh (docs/MATERIALS.md "Made by code")', () => {
  it('each part keeps its own colour, gloss and metal; the mesh shines when one of them does, and throws a shadow when one of them does', () => {
    const only = (k: Kit) => { const c = k.build().children as THREE.Mesh[]; expect(c).toHaveLength(1); return c[0]!; };
    expect(only(new Kit().box(M.trim, 1, 1, 1).box(M.small, 1, 1, 1)).material).toBe(M.trim);
    const both = only(new Kit().box(M.trim, 1, 1, 1, 0, 0, 0, 0, '#ff0000').box(M.chrome, 1, 1, 1, 0, 0, 0, 0).noShadow(M.chrome));
    expect(both.material).toBe(M.gloss);
    expect(both.castShadow).toBe(true);
    expect(only(new Kit().box(M.chrome, 1, 1, 1).noShadow(M.chrome)).castShadow).toBe(false);
    const uv = both.geometry.getAttribute('uv'), color = both.geometry.getAttribute('color'), dots = (M.gloss.roughnessMap!.image as { data: Uint8Array }).data;
    const madeOf = (i: number) => { const k = Math.floor(uv.getX(i) * (dots.length / 4)) * 4; return [dots[k + 1]! / 255, dots[k + 2]! / 255]; };
    expect(madeOf(0)[0]).toBeCloseTo(0.42, 2);
    expect(madeOf(0)[1]).toBe(0);
    expect(madeOf(uv.count - 1)[0]).toBeCloseTo(0.2, 2);
    expect(madeOf(uv.count - 1)[1]).toBe(1);
    expect([color.getX(0), color.getY(0)]).toEqual([1, 0]);
    expect(color.getX(uv.count - 1)).toBeCloseTo(new THREE.Color(plainOf(M.chrome)!.colour).r, 5);
  });

  it('what is drawn of white paint without a Kit is white paint all over: a shut front door is not black', () => {
    const v = buildShutDoors(home), door = meshes(v, false).filter((m) => m.material === M.trim);
    expect(door.length).toBeGreaterThan(0);
    for (const m of door) expect([...m.geometry.getAttribute('uv').array].every((n) => n === 0)).toBe(true);
  });
});

describe('a mirror (docs/MATERIALS.md "Mirrors")', () => {
  const room: Scene = { x0: -2, x1: 2, floor: -1, top: 1, deep: 2, wall: '#808080', ground: '#404040', tiled: false, things: [{ x0: 0.9, x1: 1.1, y0: -1, y1: 1, z0: 1.9, z1: 2, colour: '#ff0000' }] };
  /** Where, across the glass, the red post at x = 1 on the far wall shows for an eye there; null when it does not. */
  const post = (m: THREE.Mesh, x: number, z: number) => {
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(x, 0, z);
    cam.updateMatrixWorld();
    m.onBeforeRender(null as never, null as never, cam, null as never, null as never, null as never);
    const { data, width, height } = ((m.material as THREE.MeshStandardMaterial).map!.image) as { data: Uint8Array; width: number; height: number }, row = Math.floor(height / 2) * width, red: number[] = [];
    for (let i = 0; i < width; i++) if (data[(row + i) * 4]! > 150 && data[(row + i) * 4 + 1]! < 60) red.push((i + 0.5) / width - 0.5);
    return red.length ? (red[0]! + red[red.length - 1]!) / 2 : null;
  };
  it('shows what is across the room where a real one would, and is worked out again only when your eye has moved', () => {
    const m = mirrorMesh(1, 1, room), map = (m.material as THREE.MeshStandardMaterial).map!;
    // The look from an eye at x meets the glass a share z / (z + deep) of the way to what it shows.
    expect(post(m, 0, 2)!).toBeCloseTo(1 * (2 / 3.95), 1);
    expect(post(m, -1, 2)!).toBeCloseTo(-1 + 2 * (2 / 3.95), 1);
    expect(post(m, -1.9, 0.5)).toBeNull();
    const n = map.version;
    post(m, -1.9, 0.5);
    expect(map.version).toBe(n);
    post(m, 0, 30); // from outside the home
    expect(map.version).toBe(n);
  });
  it('in the sample bathroom sees the bath, the toilet and the door', () => {
    const it = [...dressingPlan(home).values()].flat().find((i) => i.k === 'mirror')!;
    if (it.k !== 'mirror') throw new Error('no mirror');
    const colours = it.room.things.map((t) => t.colour), { room: r } = it;
    expect(r).toMatchObject({ tiled: true, deep: expect.closeTo(1.88, 1) });
    expect(r.x1 - r.x0).toBeCloseTo(2.88, 1);
    expect(colours.filter((c) => c === '#f1efea').length).toBeGreaterThanOrEqual(2);
    expect(colours).toContain('#a39a8d');
    for (const t of r.things) { expect(t.z0).toBeGreaterThan(0.1); expect(t.y1).toBeLessThan(r.top + 0.01); }
  });
});

describe('the sample home', () => {
  it('has nothing tall in front of a window, and nothing hung across one', () => {
    for (const f of home.furniture.filter((q) => ['tv', 'wardrobe', 'bookshelf', 'fridge'].includes(q.kind))) for (const w of home.walls) for (const o of (w.openings ?? []).filter((q) => q.kind === 'window')) {
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len, dx = f.position[0] - w.a[0], dz = f.position[2] - w.a[1];
      if (Math.abs(dz * ux - dx * uz) > 0.6) continue;
      expect(Math.abs(dx * ux + dz * uz - o.at), `${f.id} at ${o.id}`).toBeGreaterThanOrEqual((f.size![0] + o.width) / 2);
    }
  });
});

describe('one shader for nearly everything (docs/MATERIALS.md "One shader")', () => {
  it('whatever is solid fills the same slots, and has a colour and a place on the picture at every corner', () => {
    everything();
    const v = new LayoutView(home, 16), shaders = new Map<string, string>();
    v.root.traverse((o) => {
      const m = o as THREE.Mesh, mat = m.material as THREE.MeshStandardMaterial;
      if (!m.isMesh || !mat.isMeshStandardMaterial || mat.transparent) return;
      const slots = ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'vertexColors', 'flatShading'].map((k) => (mat[k as keyof typeof mat] ? 1 : 0)).join('');
      shaders.set(`${slots} side ${mat.side}${mat.alphaTest ? ' cut out' : ''}`, m.name || String(m.parent?.name));
      for (const a of ['position', 'normal', 'uv', 'color']) expect(m.geometry.getAttribute(a)?.array, `${a} of ${m.parent?.name}`).toBeInstanceOf(Float32Array);
    });
    // A lamp's shade is the one other: seen from inside too, and it glows through its weave.
    expect([...shaders.keys()].sort()).toEqual(['11111010 side 0', '11111110 side 2']);
    v.dispose();
  });

  it('cloth and leaves have their back as corners of its own, facing the other way', () => {
    const g = new THREE.PlaneGeometry(1, 1), n = g.getAttribute('position').count, b = bothSides(g.clone());
    expect(b.getAttribute('position').count).toBe(n * 2);
    expect(b.index!.count).toBe(g.index!.count * 2);
    const facing = (at: number) => { const p = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(b.getAttribute('position'), b.index!.getX(at + k))); return p[1]!.sub(p[0]!).cross(p[2]!.sub(p[0]!)).normalize(); };
    const normal = (at: number) => new THREE.Vector3().fromBufferAttribute(b.getAttribute('normal'), b.index!.getX(at));
    for (const at of [0, g.index!.count]) expect(facing(at).dot(normal(at))).toBeCloseTo(1);
    expect(normal(0).z).toBeCloseTo(1);
    expect(normal(g.index!.count).z).toBeCloseTo(-1);
  });
});
