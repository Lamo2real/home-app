/** The real reflection in a mirror: engine/mirrors.ts (docs/MATERIALS.md "Mirrors"). */
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { glasses, mirrorMesh, screenGlass, SOME_ROOM } from '../src/engine/furniture/mirror';
import { realRoom } from '../src/engine/light/glass';
import { lt } from '../src/engine/light/shared';
import { behindGlass, covers, Mirrors } from '../src/engine/mirrors';

const eye = (at: [number, number, number], to: [number, number, number]) => {
  const c = new THREE.PerspectiveCamera(60, 1.5, 0.1, 50);
  c.position.set(...at); c.lookAt(...to); c.updateMatrixWorld();
  return c;
};
const seen = (c: THREE.PerspectiveCamera, p: THREE.Vector3) => p.clone().applyMatrix4(c.matrixWorldInverse).applyMatrix4(c.projectionMatrix);

afterEach(() => { for (const o of [...glasses.keys()]) o.geometry.dispose(); });

describe('the camera behind the glass', () => {
  const c = eye([1, 1.6, 2], [-0.2, 1.4, 0]), v = new THREE.PerspectiveCamera(), at = new THREE.Vector3(0, 1.5, 0), n = new THREE.Vector3(0, 0, 1);
  behindGlass(c, at, n, v);
  it('stands as far behind it as you stand before it', () => {
    const p = new THREE.Vector3().setFromMatrixPosition(v.matrixWorld);
    expect([p.x, p.y, p.z].map((e) => +e.toFixed(6))).toEqual([1, 1.6, -2]);
    expect(v.matrixWorld.determinant()).toBeCloseTo(1); // no side is turned inside out
  });
  it('sees the glass itself where you see it, right and left changed over', () => {
    for (const [x, y] of [[-0.3, 1.2], [0.3, 1.9]] as const) {
      const a = seen(c, new THREE.Vector3(x, y, 0)), b = seen(v, new THREE.Vector3(x, y, 0));
      expect(b.x).toBeCloseTo(-a.x); expect(b.y).toBeCloseTo(a.y);
    }
  });
  it('knows how much of the picture the glass covers, and when it is out of sight', () => {
    const world = new THREE.Matrix4().makeTranslation(0, 1.5, 0), box = covers(eye([0, 1.5, 2], [0, 1.5, 0]), world, 0.6, 0.6)!;
    expect(box[0]).toBeCloseTo(-box[1]); expect(box[1]).toBeGreaterThan(0.1); expect(box[1]).toBeLessThan(0.3);
    // You stand close and look along it: one corner is behind you, and the rest of it runs from the picture's edge towards its middle.
    const along = covers(eye([-0.1, 1.5, 0.1], [1, 1.5, 0]), world, 0.6, 0.6)!;
    expect(along[0]).toBe(-1); expect(along[1]).toBeGreaterThan(-1); expect(along[1]).toBeLessThan(0);
    expect(covers(eye([0, 1.5, 2], [5, 1.5, 2]), world, 0.6, 0.6)).toBeNull(); // beside you, out of sight: nothing is drawn for it
    expect(covers(eye([0, 1.5, 9], [9, 1.5, 0]), world, 0.6, 0.6)).toBeNull();
  });
});

describe('when it is drawn', () => {
  const set = () => {
    const scene = new THREE.Scene(), glass = mirrorMesh(0.6, 0.7), camera = eye([0, 0, 2], [0, 0, 0]), whole = vi.fn();
    scene.add(glass);
    const renderer = { getDrawingBufferSize: (v: THREE.Vector2) => v.set(1200, 800), getRenderTarget: () => null, setRenderTarget: vi.fn(), render: vi.fn() };
    const street = new THREE.Group(), windows: { at: THREE.Vector3; w: number; h: number }[] = [];
    scene.add(street);
    return { scene, glass, camera, whole, renderer, street, windows, m: new Mirrors(renderer as never, scene, camera, whole, () => windows, () => [street, null]) };
  };
  it('while you stand before it, with all of you in it, and the glass out of its own way', () => {
    const { m, glass, renderer, whole } = set();
    renderer.render.mockImplementation(() => { expect(glass.visible).toBe(false); expect(whole).toHaveBeenLastCalledWith(true, false); });
    m.before('screen', [0, 1.5]);
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(glasses.get(glass)!.uniforms.mrOn.value).toBe(1);
    expect(glass.visible).toBe(true);
    expect(whole).toHaveBeenLastCalledWith(false, false);
  });
  it('leaves the street out, unless a window is in the mirror', () => {
    const { m, renderer, street, windows } = set(), seen: boolean[] = [];
    renderer.render.mockImplementation(() => { seen.push(street.visible); });
    m.before('screen', [0, 1.5]);
    windows.push({ at: new THREE.Vector3(0, 0, -5), w: 1, h: 1 }); // on the wall behind the glass
    m.before('screen', [0, 1.5]);
    windows.push({ at: new THREE.Vector3(0.2, 0, 2.6), w: 1, h: 1 }); // across the room
    m.before('screen', [0, 1.5]);
    expect(seen).toEqual([false, false, true]);
    expect(street.visible).toBe(true);
  });
  it('has the shadows made before anything is taken out of the picture', () => {
    const { m, renderer, street, camera } = set(), shadowMap = { needsUpdate: true }, seen: boolean[] = [];
    Object.assign(renderer, { shadowMap });
    renderer.render.mockImplementation((_s: unknown, c: unknown) => { expect(c).not.toBe(camera); seen.push(street.visible); shadowMap.needsUpdate = false; });
    m.before('light', [0, 1.5], 0);
    m.before('light', [0, 1.5], 1);
    expect(seen).toEqual([true, false, false]);
  });
  it('never when you do not walk, stand behind it, or in another room', () => {
    const { m, glass, renderer } = set();
    m.before('screen', null);
    m.before('screen', [0, -1]);
    m.before('screen', [0, SOME_ROOM.deep + 2]);
    expect(renderer.render).not.toHaveBeenCalled();
    expect(glasses.get(glass)!.uniforms.mrOn.value).toBe(0);
  });
  it('on a phone a bathroom has only its own things in it', () => {
    vi.stubGlobal('screen', { width: 402, height: 874 });
    const scene = new THREE.Scene(), home = new THREE.Group(), room = { ...SOME_ROOM, tiled: true }, glass = mirrorMesh(0.6, 0.7, room), camera = eye([0, 0, 2], [0, 0, 0]);
    const thing = (x: number, z: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4)); m.position.set(x, 0, z); home.add(m); return m; };
    const bath = thing(0, 1.5), bed = thing(0, room.deep + 1), wall = new THREE.Group();
    wall.userData.wall = true;
    const across = new THREE.Mesh(new THREE.BoxGeometry(3, 2, 0.05)), next = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2, 3));
    across.position.z = room.deep; next.position.set(room.x1 + 0.05, 0, room.deep + 1.6);
    wall.add(across, next); home.add(wall); scene.add(home, glass);
    const seen: boolean[][] = [], renderer = { getDrawingBufferSize: (v: THREE.Vector2) => v.set(800, 1700), getRenderTarget: () => null, setRenderTarget: vi.fn(), render: () => { seen.push([bath, bed, across, next].map((m) => m.visible)); } };
    const m = new Mirrors(renderer as never, scene, camera, () => {}, () => [], () => [], () => [], () => home);
    m.before('screen', [0, 1.5]);
    vi.unstubAllGlobals();
    expect(seen).toEqual([[true, false, true, false]]);
    expect(bed.visible && next.visible).toBe(true);
  });
  it('draws a TV’s faint reflection for a quarter of the still view’s pictures, a mirror’s for each', () => {
    const { m, scene, glass, renderer, whole } = set();
    for (let i = 0; i < 40; i++) m.before('light', [0, 1.5], i);
    expect(renderer.render).toHaveBeenCalledTimes(40);
    glass.geometry.dispose(); glass.removeFromParent();
    const tv = screenGlass(1.4, 0.8, [-2, 2, 4]), at: number[] = [];
    scene.add(tv);
    renderer.render.mockClear();
    for (let i = 0; i < 40; i++) {
      const n = renderer.render.mock.calls.length;
      m.before('light', [0, 1.5], i);
      if (renderer.render.mock.calls.length > n) at.push(i);
      expect(glasses.get(tv)!.uniforms.mrOn.value).toBe(1);
    }
    expect(whole).toHaveBeenCalledWith(true, true); // you are left out of it
    expect(at.length).toBeGreaterThan(8);
    expect(at.length).toBeLessThan(13);
    expect(new Set(at.map((i) => i % 4)).size).toBe(4); // every lamp has its turn
    m.before('screen', [0, 1.5]); // you move: drawn at once
    expect(renderer.render).toHaveBeenCalledTimes(at.length + 1);
    expect(glasses.get(tv)!.uniforms.mrLight.value).toBe(0);
    m.before('screen', [0, 5.5]); // from the next room it is only dark glass
    expect(glasses.get(tv)!.uniforms.mrOn.value).toBe(0);
  });
  it('gives its pictures back when you leave the walk', () => {
    const { m, glass } = set();
    m.before('light', [0, 1.5], 3);
    expect(glasses.get(glass)!.uniforms.mrMap.value).not.toBeNull();
    m.before('screen', null);
    expect(glasses.get(glass)!.uniforms.mrMap.value).toBeNull();
  });
});

describe('the room in a dark window', () => {
  const set = (day: number) => {
    lt.ltHaze.value[3] = day;
    const scene = new THREE.Scene(), camera = eye([0, 1.5, 2.5], [0, 1.4, 0]), normal = new THREE.Vector3(0, 0, 1);
    const windows = [{ at: new THREE.Vector3(-0.8, 1.4, 0), w: 1, h: 1.4, normal }, { at: new THREE.Vector3(0.8, 1.4, 0), w: 1, h: 1.4, normal }, { at: new THREE.Vector3(0, 1.4, 6), w: 1, h: 1.4, normal: new THREE.Vector3(0, 0, -1) }];
    const street = new THREE.Group(), seen: boolean[] = [], renderer = { getDrawingBufferSize: (v: THREE.Vector2) => v.set(1200, 800), getRenderTarget: () => null, setRenderTarget: vi.fn(), render: vi.fn(() => { seen.push(street.visible); expect(realRoom.lgReal.value.every((v) => v === 0)).toBe(true); expect(realRoom.lgReal0.value).toBeNull(); }) };
    scene.add(street);
    return { camera, renderer, seen, m: new Mirrors(renderer as never, scene, camera, () => {}, () => windows, () => [street]) };
  };
  afterEach(() => { lt.ltHaze.value[3] = 0; });

  it('is drawn for a quarter of the still view’s pictures, one picture for a wall’s windows, and never the street or itself in it', () => {
    const { m, renderer, seen, camera } = set(0);
    for (let i = 0; i < 40; i++) m.before('light', [0, 1.5], i);
    expect(renderer.render.mock.calls.length).toBeGreaterThan(8);
    expect(renderer.render.mock.calls.length).toBeLessThan(13); // (the window behind you is not drawn)
    expect(seen.every((v) => !v)).toBe(true);
    expect([...realRoom.lgReal.value]).toEqual([0, 1, 0, 1, 0, 0, 0, 0]);
    // A spot on the pane is looked up where the camera behind the glass sees it: inside the picture.
    const p = new THREE.Vector4(0.6, 1.5, 0, 1).applyMatrix4(realRoom.lgRealAt0.value);
    expect(p.x / p.w).toBeGreaterThan(0); expect(p.x / p.w).toBeLessThan(1);
    expect(camera.position.z).toBe(2.5);
  });
  it('a lit shade glows in the pane, and is as it was afterwards', () => {
    const { renderer, camera } = set(0), scene = new THREE.Scene(), home = new THREE.Group(), glow: number[] = [];
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.3), new THREE.MeshStandardMaterial({ emissive: '#ff8040', emissiveIntensity: 1.5 }));
    shade.material.userData.shade = true; shade.position.set(0, 1.4, 1.5); home.add(shade); scene.add(home);
    renderer.render.mockImplementation(() => { glow.push(shade.material.emissiveIntensity); });
    const m = new Mirrors(renderer as never, scene, camera, () => {}, () => [{ at: new THREE.Vector3(0, 1.4, 0), w: 2, h: 1.4, normal: new THREE.Vector3(0, 0, 1) }], () => [], () => [], () => home);
    m.before('light', [0, 1.5], 0);
    expect(glow).toHaveLength(1);
    expect(glow[0]).toBeGreaterThan(3);
    expect(shade.material.emissiveIntensity).toBe(1.5);
    expect(shade.material.emissive.getHexString()).toBe('ff8040');
  });
  it('on a phone only the wall that fills most of the picture is drawn', () => {
    vi.stubGlobal('screen', { width: 402, height: 874 });
    const { m, renderer } = set(0);
    for (let i = 0; i < 40; i++) m.before('light', [0, 1.5], i);
    vi.unstubAllGlobals();
    expect(renderer.render.mock.calls.length).toBeGreaterThan(3);
    expect(renderer.render.mock.calls.length).toBeLessThan(13);
    expect(realRoom.lgReal1.value).toBeNull();
  });
  it('never while the view moves, by day, or when nobody walks', () => {
    const night = set(0);
    night.m.before('light', [0, 1.5], 0);
    night.m.before('screen', [0, 1.5]);
    expect(realRoom.lgReal.value.every((v) => v === 0)).toBe(true);
    expect(night.renderer.render).toHaveBeenCalledTimes(1);
    night.m.before('light', null, 0);
    expect(realRoom.lgReal0.value).toBeNull();
    const day = set(1);
    day.m.before('light', [0, 1.5], 0);
    expect(day.renderer.render).not.toHaveBeenCalled();
  });
});
