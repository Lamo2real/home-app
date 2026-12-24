import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout, WindowView, WindowViews } from '../../shared/contract';
import { buildWalls, M } from '../src/engine/build';
import demo from '../src/engine/demo-layout.json';
import { WindowViewLayer, backdropGeometry, windowStencil } from '../src/engine/window-views';
import { withWindowIds, type Point } from '../src/lib/layout-edit';
import { createImportApi, importErrorText } from '../src/lib/layoutImport';
import { cameraAt, cameraWorld, moveRig, ownEyes, THIRD } from '../src/lib/third-person';
import { isFree, walkRoomAt, walkWorld } from '../src/lib/walk';
import { openWorld } from '../src/lib/walk-walls';
import { ProviderError } from '../src/providers/types';
import {
  ANGLE_DEG, BACKDROP, DAY_AT_NIGHT, FADE_MS, LIST_FRESH_MS, cachedWindowViews, findWindow, missingViews, nightAt, nightOf, refreshWindowViews, rememberAllWindowViews,
  rememberWindowViews, resetWindowViewsForTests, stepText, turn, viewKey, viewSlots, viewWeights, viewsLine, windowFrame, windowShots,
  windowViewsId, windowViewsStale, windowViewsUrl, type ViewSlot,
} from '../src/lib/window-views';

const view = (time: WindowView['time'], angle: WindowView['angle'], n = 1): WindowView => ({
  time, angle, url: `https://b/windows/w1/${time}-${angle}-${n}.jpg?sig=${n}`, thumbUrl: `https://b/windows/w1/${time}-${angle}.t.jpg`,
  widthPx: 2048, heightPx: 1536, bytes: 300_000, takenAt: '2026-12-16T10:00:00.000Z',
});

// One room, 4 x 3 m, a window in the bottom wall (y = 3) and one in the shared wall to an open-air nothing.
const home = (): HomeLayout => ({
  version: 1, name: 'T', placeholder: false,
  rooms: [{ id: 'a', name: 'Living room', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }],
  walls: [
    { a: [0, 0], b: [4, 0], thickness: 0.2 },
    { a: [4, 0], b: [4, 3], thickness: 0.2 },
    { a: [4, 3], b: [0, 3], thickness: 0.2, openings: [{ id: 'w1', at: 2, width: 1.2, kind: 'window' }, { at: 0.5, width: 0.9, kind: 'door' }] },
    { a: [0, 3], b: [0, 0], thickness: 0.2 },
  ],
  furniture: [], fixtures: [],
});

afterEach(() => resetWindowViewsForTests());

describe('window ids (docs/WINDOW-VIEWS.md "Window ids")', () => {
  it('gives every window an id once, and keeps the layout when nothing changes', () => {
    const l = home();
    delete l.walls[2]!.openings![0]!.id;
    l.walls[0]!.openings = [{ at: 1, width: 1, kind: 'window' }];
    let n = 0;
    const out = withWindowIds(l, () => `win-${++n}`);
    expect(out.walls[0]!.openings![0]!.id).toBe('win-1');
    expect(out.walls[2]!.openings![0]!.id).toBe('win-2');
    expect(out.walls[2]!.openings![1]!.id).toBeUndefined(); // doors need none
    expect(withWindowIds(out, () => 'x')).toBe(out);
    expect(l.walls[2]!.openings![0]!.id).toBeUndefined(); // never changes what it was given
  });

  it('a copied window gets its own id; a door keeps a unique id (it may be a window again)', () => {
    const l = home();
    l.walls[3]!.openings = [{ id: 'w1', at: 1, width: 1, kind: 'window' }, { id: 'w1', at: 2, width: 0.9, kind: 'door' }];
    l.walls[2]!.openings![1]!.id = 'd1';
    const out = withWindowIds(l, () => 'fresh');
    expect(out.walls[2]!.openings![0]!.id).toBe('w1');
    expect(out.walls[3]!.openings![0]!.id).toBe('fresh');
    expect(out.walls[3]!.openings![1]!.id).toBeUndefined();
    expect(out.walls[2]!.openings![1]!.id).toBe('d1');
  });

  it('a placeholder stays a placeholder', () => {
    const l = { ...home(), placeholder: true };
    delete l.walls[2]!.openings![0]!.id;
    const out = withWindowIds(l, () => 'w9');
    expect(out.placeholder).toBe(true);
    expect(out.walls[2]!.openings![0]!.id).toBe('w9');
  });
});

describe('the guide', () => {
  it('links to the page and back', () => {
    expect(windowViewsUrl('w 1')).toBe('/plan/window?id=w%201');
    expect(windowViewsId('?id=w%201')).toBe('w 1');
    expect(windowViewsId('?id=')).toBeNull();
  });

  it('says in plain words what is still missing', () => {
    expect(viewsLine([])).toBe('No photos yet.');
    expect(viewsLine([view('day', 'left'), view('day', 'front'), view('day', 'right'), view('night', 'front')]))
      .toBe('4 of 6 photos. Still missing: night, to the left and to the right.');
    expect(viewsLine([view('day', 'front')])).toBe('1 of 6 photos. Still missing: day, to the left and to the right; night, to the left, straight out and to the right.');
    const all = (['day', 'night'] as const).flatMap((t) => (['left', 'front', 'right'] as const).map((a) => view(t, a)));
    expect(viewsLine(all)).toBe('All 6 photos are in.');
    expect(missingViews([view('night', 'right')])[0]).toEqual({ time: 'day', angle: 'left' });
    expect(stepText('left')).toBe('Stand at the window. Point the phone to the left and take a photo.');
  });
});

describe('where the window is', () => {
  it('finds the window by id, never a door', () => {
    const l = home();
    expect(findWindow(l, 'w1')).toMatchObject({ wall: 2, index: 0 });
    l.walls[2]!.openings![0]!.kind = 'door';
    expect(findWindow(l, 'w1')).toBeNull();
  });

  it('out is away from the room', () => {
    const f = windowFrame(home(), 2, 0)!;
    expect(f.center[0]).toBeCloseTo(2);
    expect(f.center[1]).toBeCloseTo(3);
    expect(f.out[0]).toBeCloseTo(0);
    expect(f.out[1]).toBeCloseTo(1); // y grows down on the plan: out of the bottom wall
    expect(f.roomId).toBe('a');
    expect(windowFrame(home(), 2, 1)).toBeNull(); // a door
  });

  it('with no room, out is away from the middle of the home', () => {
    const l = { ...home(), rooms: [] };
    const f = windowFrame(l, 2, 0)!;
    expect(f.out[1]).toBeCloseTo(1);
    expect(f.roomId).toBeNull();
  });

  it('the phone stands just inside and points at each angle', () => {
    const f = windowFrame(home(), 2, 0)!;
    const [left, front, right] = windowShots(f, ['left', 'front', 'right']);
    expect(front!.stand[1]).toBeCloseTo(2.4);
    expect(front!.look[1]).toBeCloseTo(5.4);
    // Looking out along +y (down the plan), the right is -x.
    expect(right!.look[0]).toBeLessThan(front!.look[0]);
    expect(left!.look[0]).toBeGreaterThan(front!.look[0]);
    expect(front!.text).toBe(stepText('front'));
    const r = turn([0, 1], 90);
    expect(r[0]).toBeCloseTo(-1);
    expect(r[1]).toBeCloseTo(0);
  });
});

describe('the backdrop', () => {
  it('blends the three photos, adding up to one', () => {
    expect(viewWeights(0)).toEqual([0, 1, 0]);
    expect(viewWeights(ANGLE_DEG.left)).toEqual([1, 0, 0]);
    expect(viewWeights(ANGLE_DEG.right)).toEqual([0, 0, 1]);
    const mid = viewWeights(-(BACKDROP.half - BACKDROP.blend / 2));
    expect(mid[0]).toBeCloseTo(0.5);
    expect(mid[0] + mid[1] + mid[2]).toBeCloseTo(1);
  });

  it('day for sunrise to sunset, night for blue hour and night; Live by the sun', () => {
    expect(['sunrise', 'afternoon', 'sunset', 'blue_hour', 'night'].map((t) => nightOf(t as never))).toEqual([0, 0, 0, 1, 1]);
    expect(nightAt(20)).toBe(0);
    expect(nightAt(-10)).toBe(1);
    expect(nightAt(0)).toBeCloseTo(0.5);
  });

  it('stands in a missing photo with the nearest one', () => {
    expect(viewSlots([])).toBeNull();
    const s = viewSlots([view('day', 'front')])!;
    expect(s.day.left.key).toBe(viewKey(view('day', 'front')));
    expect(s.night.front).toMatchObject({ key: viewKey(view('day', 'front')), dim: DAY_AT_NIGHT });
    const t = viewSlots([view('day', 'left'), view('night', 'right')])!;
    expect(t.day.front.key).toBe(viewKey(view('day', 'left')));
    expect(t.night.left).toMatchObject({ key: viewKey(view('night', 'right')), dim: 1 });
    expect(viewKey(view('day', 'front', 1))).toBe(viewKey({ url: 'https://b/windows/w1/day-front-1.jpg?sig=9' }));
  });

  it('a curved wall the photos cover from far left to far right', () => {
    const g = backdropGeometry();
    const w = g.getAttribute('weights');
    const at = g.getAttribute('at');
    expect(at.getX(0)).toBe(-BACKDROP.span);
    expect(at.getX(at.count - 1)).toBe(BACKDROP.span);
    expect(w.getX(0)).toBe(1); // far left: all left photo
    const p = g.getAttribute('position');
    const mid = (at.count / 2) - 1;
    expect(Math.hypot(p.getX(mid), p.getZ(mid))).toBeCloseTo(BACKDROP.radius);
    g.dispose();
  });

  it('two windows side by side never show the same strip of the view, through your own eyes or from behind you', () => {
    const l = demo as unknown as HomeLayout, ground = walkWorld(l), solid = cameraWorld(l), open = openWorld(l);
    const panes = l.walls.flatMap((w, wall) => (w.openings ?? []).flatMap((_, i) => {
      const f = windowFrame(l, wall, i);
      return f ? [{ ...f, wall, deep: (w.thickness ?? 0) / 2 }] : [];
    }));
    const pairs = panes.flatMap((a, i) => panes.slice(i + 1).filter((b) => b.wall === a.wall && b.roomId === a.roomId).map((b) => [a, b] as const));
    expect(pairs.length).toBeGreaterThan(0);

    /** The part of a window's own photos, `radius` away, that you see through it from `eye`: degrees from straight out. Both faces of the wall are in the way. */
    const strip = (w: (typeof panes)[number], eye: Point, radius: number): [number, number] => {
      const dx = eye[0] - w.center[0], dy = eye[1] - w.center[1];
      const x = dy * w.out[0] - dx * w.out[1], z = dx * w.out[0] + dy * w.out[1]; // to the right as you look out, and out
      const lands = (side: number, face: number) => {
        const tx = (side * w.width) / 2 - x, tz = face * w.deep - z, a = tx * tx + tz * tz, b = x * tx + z * tz;
        const k = (Math.sqrt(b * b - a * (x * x + z * z - radius ** 2)) - b) / a;
        return (Math.atan2(x + tx * k, z + tz * k) * 180) / Math.PI;
      };
      return [Math.max(lands(-1, -1), lands(-1, 1)), Math.min(lands(1, -1), lands(1, 1))];
    };
    /** The widest strip any of the pairs shows twice, degrees, from anywhere in their room, looking their way. */
    const twice = (radius: number, third: boolean, home = solid) => {
      let most = 0;
      for (const [a, b] of pairs) for (let x = -5.1; x < 5.3; x += 0.25) for (let y = -3.7; y < 3.8; y += 0.25) {
        if (walkRoomAt(ground, [x, y]) !== a.roomId || !isFree(ground, [x, y])) continue;
        for (const deg of third ? [-50, -30, -15, 0, 15, 30, 50] : [0]) for (const aspect of third ? [1.25, 0.46] : [1]) {
          const yaw = Math.atan2(-a.out[0], -a.out[1]) + (deg * Math.PI) / 180;
          const rig = moveRig(home, ground, ownEyes([x, y], yaw), [x, y], yaw, THIRD.pitch, { camera: third ? 'third' : 'first', aspect, dt: 0, instant: true });
          const [ex, , ey] = cameraAt(rig, yaw, THIRD.pitch), s = strip(a, [ex, ey], radius), t = strip(b, [ex, ey], radius);
          if (s[1] > s[0] && t[1] > t[0]) most = Math.max(most, Math.min(s[1], t[1]) - Math.max(s[0], t[0]));
        }
      }
      return most;
    };
    expect(twice(BACKDROP.radius, false)).toBe(0);
    expect(twice(BACKDROP.radius, true)).toBe(0);
    expect(twice(BACKDROP.radius, true, open)).toBe(0); // walls open for the camera: it is further back in more places
    // At a third of that they did, and more from behind you: the camera is further back.
    expect(twice(BACKDROP.radius / 3, false)).toBeGreaterThan(5);
    expect(twice(BACKDROP.radius / 3, true)).toBeGreaterThan(twice(BACKDROP.radius / 3, false));
  });
});

describe('the backdrop layer (engine)', () => {
  const all = (n = 1): WindowViews => ({ windowId: 'w1', views: (['day', 'night'] as const).flatMap((t) => (['left', 'front', 'right'] as const).map((a) => view(t, a, n))) });

  function layer() {
    const loads: { slot: ViewSlot; done: (t: THREE.Texture) => void; fail: (e: unknown) => void }[] = [];
    const load = vi.fn((slot: ViewSlot, _maxSide: number) => new Promise<THREE.Texture>((done, fail) => { loads.push({ slot, done, fail }); }));
    const changed = vi.fn();
    const l = new WindowViewLayer(home(), load, 1024, changed);
    l.setRoom('a'); // standing in the living room
    return { l, load, loads, changed };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('loads nothing until you walk, then only the current time, and frees it all when you stop', async () => {
    const { l, load, loads, changed } = layer();
    l.setViews([all()]);
    expect(l.stats).toMatchObject({ windows: 1, drawn: 0, loaded: 0 });
    expect(load).not.toHaveBeenCalled();
    l.setShown(true);
    expect(loads.map((x) => x.slot.key)).toEqual(['day', 'day', 'day'].map((t, i) => viewKey(view(t as 'day', (['left', 'front', 'right'] as const)[i]!))));
    expect(load.mock.calls[0]![1]).toBe(1024);
    const textures = loads.map(() => new THREE.Texture());
    const freed = textures.map(() => vi.fn());
    textures.forEach((t, i) => t.addEventListener('dispose', freed[i]!));
    loads.slice(0, 2).forEach((x, i) => x.done(textures[i]!));
    await settle();
    expect(l.stats.drawn).toBe(0); // not all three in yet
    loads[2]!.done(textures[2]!);
    await settle();
    expect(l.stats).toMatchObject({ drawn: 1, loaded: 3 });
    expect(changed).toHaveBeenCalled();
    l.setShown(false);
    expect(l.stats.loaded).toBe(0);
    expect(freed.every((f) => f.mock.calls.length === 1)).toBe(true);
  });

  it('fades to night once the night photos are in, in FADE_MS; at once with reduced motion', async () => {
    const { l, loads } = layer();
    l.setViews([all()]);
    l.setShown(true);
    loads.splice(0).forEach((x) => x.done(new THREE.Texture()));
    await settle();
    l.setNight(1);
    expect(l.tick(0)).toBe(false); // waits for the night photos, no frames meanwhile
    expect(loads).toHaveLength(3);
    loads.splice(0).forEach((x) => x.done(new THREE.Texture()));
    await settle();
    expect(l.tick(1000)).toBe(true);
    expect(l.tick(1450)).toBe(true);
    expect(l.stats.night).toBeCloseTo(0.5);
    expect(l.tick(1900)).toBe(false);
    expect(l.stats.night).toBe(1);
    l.setNight(0, true);
    expect(l.stats.night).toBe(0);
    expect(l.tick(2000)).toBe(false);
  });

  it('keeps a loaded photo when only its link changes, drops removed windows and bad loads', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { l, load, loads } = layer();
    l.setViews([all(1)]);
    l.setShown(true);
    loads[0]!.fail(new Error('403'));
    loads.slice(1).forEach((x) => x.done(new THREE.Texture()));
    await settle();
    expect(warn).toHaveBeenCalled();
    expect(l.stats.drawn).toBe(0);
    const before = load.mock.calls.length;
    // Same files, new links: only the failed one is tried again.
    l.setViews([{ ...all(1), views: all(1).views.map((v) => ({ ...v, url: `${v.url.split('?')[0]}?sig=new` })) }]);
    expect(load.mock.calls.length).toBe(before + 1);
    loads.at(-1)!.done(new THREE.Texture());
    await settle();
    expect(l.stats.drawn).toBe(1);
    l.setViews([]);
    expect(l.stats).toMatchObject({ windows: 0, loaded: 0 });
    // A window the layout does not have (or a door) has no backdrop.
    l.setViews([{ ...all(), windowId: 'gone' }]);
    expect(l.stats.windows).toBe(0);
    l.dispose();
    warn.mockRestore();
  });

  it('only the windows of the room you stand in load and draw; leaving the room frees them', async () => {
    const { l, load, loads } = layer();
    l.setViews([all()]);
    l.setRoom('b');
    l.setShown(true);
    expect(load).not.toHaveBeenCalled();
    l.setRoom('a');
    loads.splice(0).forEach((x) => x.done(new THREE.Texture()));
    await settle();
    expect(l.stats).toMatchObject({ drawn: 1, loaded: 3 });
    l.setRoom(null);
    expect(l.stats).toMatchObject({ drawn: 0, loaded: 0 });
    l.dispose();
  });

  it('the camera behind you may be in another room: its windows show too, and stay while you do, so nothing loads twice', async () => {
    const { l, load, loads } = layer();
    l.setViews([all()]);
    l.setRoom('b', 'a'); // you just stepped through the door, the camera is still in the living room
    l.setShown(true);
    loads.splice(0).forEach((x) => x.done(new THREE.Texture()));
    await settle();
    expect(l.stats).toMatchObject({ drawn: 1, loaded: 3 });
    const n = load.mock.calls.length;
    for (const camera of ['b', null, 'a', null, 'b']) { l.setRoom('b', camera); expect(l.stats.loaded).toBe(3); }
    expect(load.mock.calls.length).toBe(n);
    l.setRoom('c', 'c'); // on into the next room
    expect(l.stats).toMatchObject({ drawn: 0, loaded: 0 });
    l.dispose();
  });

  it('a photo that arrives after the walk ended is freed at once', async () => {
    const { l, loads } = layer();
    l.setViews([all()]);
    l.setShown(true);
    l.setShown(false);
    const t = new THREE.Texture();
    const freed = vi.fn();
    t.addEventListener('dispose', freed);
    loads[0]!.done(t);
    await settle();
    expect(freed).toHaveBeenCalled();
    expect(l.stats.loaded).toBe(0);
  });

  it('the backdrop only draws where window glass was drawn, and is never picked', () => {
    const { l } = layer();
    l.setViews([all()]);
    const mesh = l.root.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    expect(mesh.material.stencilWrite).toBe(true);
    expect(mesh.material.stencilFunc).toBe(THREE.EqualStencilFunc);
    const hits: THREE.Intersection[] = [];
    mesh.raycast(new THREE.Raycaster(), hits);
    expect(hits).toEqual([]);
    // Facing out of the bottom wall (plan +y is scene +z).
    expect(mesh.rotation.y).toBeCloseTo(0);
    expect(mesh.position.z).toBeCloseTo(3);
  });

  it('each window has its own stencil number: its glass writes it and only its own view draws there', () => {
    const l2 = home();
    l2.walls[0] = { ...l2.walls[0]!, openings: [{ id: 'w2', at: 2, width: 1, kind: 'window' }] };
    const l = new WindowViewLayer(l2, vi.fn(), 1024, vi.fn());
    l.setViews([all(), { ...all(), windowId: 'w2' }]);
    const refs = l.root.children.map((m) => ((m as THREE.Mesh).material as THREE.Material).stencilRef);
    expect(refs).toEqual([windowStencil('w1'), windowStencil('w2')]);
    expect(refs[0]).not.toBe(refs[1]);
    expect(refs.every((r) => r >= 1 && r <= 255)).toBe(true);
    const panes: THREE.Mesh[] = [];
    buildWalls(l2.walls).traverse((o) => { if ((o as THREE.Mesh).material === M.glass) panes.push(o as THREE.Mesh); });
    const written = panes.map((p) => {
      p.onBeforeRender(null!, null!, null!, null!, null!, null!);
      return [p.userData.id, M.glass.stencilRef];
    });
    expect(written).toEqual([['w2', windowStencil('w2')], ['w1', windowStencil('w1')]]);
    l.dispose();
  });

  it('a night photo that does not load lets the fade finish, and that window looks as before', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { l, loads, changed } = layer();
    l.setViews([all()]);
    l.setShown(true);
    loads.splice(0).forEach((x) => x.done(new THREE.Texture()));
    await settle();
    l.setNight(1);
    loads[0]!.fail(new Error('403'));
    loads.slice(1).forEach((x) => x.done(new THREE.Texture()));
    await settle();
    expect(changed).toHaveBeenCalled();
    expect(l.tick(0)).toBe(true);
    expect(l.tick(FADE_MS)).toBe(false);
    expect(l.stats).toMatchObject({ night: 1, drawn: 0 });
    l.dispose();
    warn.mockRestore();
  });
});

describe('the list cache and API', () => {
  it('remembers the list and each window, and knows when the links may have run out', () => {
    expect(cachedWindowViews()).toBeNull();
    expect(windowViewsStale()).toBe(true);
    rememberAllWindowViews({ windows: [{ windowId: 'w1', views: [view('day', 'front')] }], expiresAt: '' }, 1000);
    expect(windowViewsStale(1000 + LIST_FRESH_MS)).toBe(false);
    expect(windowViewsStale(1001 + LIST_FRESH_MS)).toBe(true);
    rememberWindowViews({ windowId: 'w2', views: [view('night', 'left')] });
    expect(cachedWindowViews()!.map((w) => w.windowId)).toEqual(['w1', 'w2']);
    rememberWindowViews({ windowId: 'w1', views: [] });
    expect(cachedWindowViews()!.map((w) => w.windowId)).toEqual(['w2']);
  });

  it('reads the list only when it is stale, one read at a time; a failed read is not remembered', async () => {
    const windowViews = vi.fn(async () => ({ windows: [{ windowId: 'w1', views: [view('day', 'front')] }], expiresAt: '' }));
    await Promise.all([refreshWindowViews({ windowViews }), refreshWindowViews({ windowViews })]);
    expect(windowViews).toHaveBeenCalledTimes(1);
    await refreshWindowViews({ windowViews });
    expect(windowViews).toHaveBeenCalledTimes(1);
    await refreshWindowViews({ windowViews }, true);
    expect(windowViews).toHaveBeenCalledTimes(2);
    resetWindowViewsForTests();
    await expect(refreshWindowViews({ windowViews: () => Promise.reject(new Error('offline')) })).rejects.toThrow('offline');
    expect(cachedWindowViews()).toBeNull();
    await refreshWindowViews({ windowViews });
    expect(cachedWindowViews()).toHaveLength(1);
  });

  it('calls the window routes', async () => {
    const calls: string[] = [];
    const bodies: unknown[] = [];
    const api = createImportApi({
      request: async <T,>(method: string, path: string, body?: unknown) => {
        calls.push(`${method} ${path}`);
        bodies.push(body);
        return (method === 'DELETE' && path.endsWith('/views') ? { deleted: 6 } : { windowId: 'w', views: [], windows: [], expiresAt: '' }) as T;
      },
    });
    await api.windowViews();
    await api.keepWindowView('w 1', 'day', 'left', 's_1', 'p_1');
    await api.deleteWindowView('w1', 'night', 'right');
    expect(await api.deleteWindowViews('w1')).toBe(6);
    expect(calls).toEqual([
      'GET /import/windows', 'PUT /import/windows/w%201/views/day/left', 'DELETE /import/windows/w1/views/night/right', 'DELETE /import/windows/w1/views',
    ]);
    expect(bodies[1]).toEqual({ scanId: 's_1', photoId: 'p_1' });
    expect(importErrorText(new ProviderError('window_busy', 'x', 409))).toBe('Someone else is changing these photos. Try again.');
  });
});
