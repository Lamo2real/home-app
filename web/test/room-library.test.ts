/**
 * How the rooms' files come in (docs/MATERIALS.md "Loading"; engine/materials/library.ts, engine/furniture/models.ts):
 * never before the first picture of the home, a few at a time, the small set on a phone, and a file that does not come
 * leaves the plain colour or the code-built piece in its place.
 */
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { haveModel, modelMeshes, resetModelsForTests } from '../src/engine/furniture/models';
import { M, disposeObject } from '../src/engine/materials/palette';
import { ROOM_SKY, rehearse, resetRoomsForTests, roomPictures, roomsFit, roomsLoading, setRoomSky, startRooms, stopRooms, use, type RoomHost } from '../src/engine/materials/library';
import { unzipped } from './files';

let asked: string[] = [], missing: (url: string) => boolean, host: RoomHost & { uploads: THREE.Texture[]; news: boolean[] };
beforeEach(() => {
  asked = []; missing = () => false;
  resetRoomsForTests(); resetModelsForTests();
  vi.stubGlobal('DecompressionStream', class {}); // a server that unzips on the way: nothing is left to do here
  vi.stubGlobal('createImageBitmap', async (b: { url: string }) => ({ width: 8, height: 8, url: b.url, close: vi.fn() }));
  vi.stubGlobal('fetch', async (url: string, { signal }: { signal: AbortSignal }) => {
    signal.throwIfAborted();
    asked.push(url);
    await new Promise((r) => setTimeout(r, 1));
    signal.throwIfAborted();
    if (missing(url)) return { ok: false, status: 404 };
    return { ok: true, blob: async () => ({ url }), arrayBuffer: async () => unzipped(url.replace('/assets/', '')).buffer };
  });
  const uploads: THREE.Texture[] = [], news: boolean[] = [];
  host = { small: false, anisotropy: 16, lit: () => false, upload: (t) => { uploads.push(t); }, changed: (r) => { news.push(r); }, uploads, news };
});
afterEach(() => { stopRooms(host); vi.unstubAllGlobals(); });
const settled = () => vi.waitFor(() => expect(roomsLoading()).toBe(false), { timeout: 4000 });
const state = (part: string) => roomPictures().filter((p) => p.file.includes(part)).map((p) => p.state);

describe('the rooms’ pictures', () => {
  it('are not asked for before the first picture of the home, and then only those in use', async () => {
    use(M.herringbone);
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toEqual([]);
    startRooms(host);
    expect(roomsLoading()).toBe(true);
    await settled();
    expect(asked).toHaveLength(3); // colour, relief, roughness
    expect(asked.every((u) => u.startsWith('/assets/room/oak_herringbone'))).toBe(true);
    expect(state('oak_herringbone')).toEqual(['here', 'here', 'here']);
    expect(state('marble').every((s) => s === 'blank')).toBe(true);
    expect(host.uploads).toHaveLength(3); // straight to the GPU, not in the middle of a frame
    expect(host.news.length).toBeGreaterThan(0);
    // Something new is drawn later: its pictures follow; asking again asks for nothing.
    use(M.counterTop); use(M.herringbone);
    await settled();
    expect(asked).toHaveLength(5);
  });

  it('what comes in during a flight of the tour waits for its end', async () => {
    let flying = true;
    host.moving = () => flying;
    use(M.herringbone); startRooms(host);
    await vi.waitFor(() => expect(asked).toHaveLength(3));
    await new Promise((r) => setTimeout(r, 150));
    expect(host.uploads).toEqual([]);
    expect(roomsLoading()).toBe(true);
    flying = false;
    await settled();
    expect(host.uploads).toHaveLength(3);
  });

  it('what only a frame nobody sees has used comes in without drawing the home again', async () => {
    startRooms(host);
    rehearse(() => use(M.brass)); // the handles of the doors a walk may open
    await settled();
    expect(state('metal_brushed')).toEqual(['here', 'here']);
    expect(host.news).toEqual([]);
    // Something on the screen uses it too before it is here: then it does.
    rehearse(() => use(M.counterTop)); use(M.counterTop);
    await settled();
    expect(host.news.length).toBeGreaterThan(0);
  });

  it('a surface has its shader and its colour from the start: a picture coming in changes neither', async () => {
    const m = M.woodLight, map = m.map!, before = [m.version, m.color.getHex()];
    expect((map.image as { width: number }).width).toBe(1);
    use(m); startRooms(host); await settled();
    expect(m.map).toBe(map);
    expect((map.image as { width: number }).width).toBe(8);
    expect([m.version, m.color.getHex()]).toEqual(before);
  });

  it('a phone gets the small files, and keeps no second copy', async () => {
    use(M.herringbone);
    startRooms({ ...host, small: true }); // another host object: the afterEach stop must not matter
    await settled();
    expect(asked.filter((u) => /-s\./.test(u))).toHaveLength(2);
    for (const t of host.uploads) expect((t.image as { close: ReturnType<typeof vi.fn> }).close).toHaveBeenCalled();
  });

  it('a file that does not come leaves the plain colour, and holds nothing up', async () => {
    missing = (u) => u.includes('normal');
    use(M.herringbone); startRooms(host); await settled();
    expect(state('oak_herringbone-normal')).toEqual(['failed']);
    expect((M.herringbone.normalMap!.image as { width: number }).width).toBe(1);
    expect(state('oak_herringbone-color')).toEqual(['here']);
  });

  it('go when their engine goes, and come again with the next one', async () => {
    use(M.herringbone); startRooms(host); await settled();
    stopRooms(host);
    expect(roomsLoading()).toBe(false);
    expect((M.herringbone.map!.image as { width: number }).width).toBe(1);
    startRooms(host); await settled();
    expect(state('oak_herringbone')).toEqual(['here', 'here', 'here']);
    expect(asked).toHaveLength(6);
  });

  it('you leave the page while files are on their way: they are let go, and asked for again if the page is still there or comes back', async () => {
    const width = () => (M.herringbone.map!.image as { width: number }).width;
    use(M.herringbone); startRooms(host);
    expect(asked).toHaveLength(3);
    dispatchEvent(new Event('beforeunload'));
    use(M.counterTop); // too late: nothing more is asked for
    await settled();
    expect(asked).toHaveLength(3);
    expect(host.uploads).toEqual([]);
    expect(width()).toBe(1);
    dispatchEvent(new Event('pageshow')); // back from the browser's own store of pages
    expect(asked).toHaveLength(7);
    // This time it was only a download: a moment later the page is still there.
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    dispatchEvent(new Event('beforeunload'));
    await settled();
    expect(width()).toBe(1);
    vi.advanceTimersByTime(3000);
    await settled();
    vi.useRealTimers();
    expect(width()).toBe(8);
    expect(state('oak_herringbone')).toEqual(['here', 'here', 'here']);
    // With everything here there is nothing to let go of.
    const n = asked.length;
    dispatchEvent(new Event('beforeunload')); dispatchEvent(new Event('pageshow'));
    expect(asked).toHaveLength(n);
    expect(width()).toBe(8);
  });

  it('a file still on its way when its engine goes is of no use to the next one', async () => {
    use(M.herringbone); startRooms(host);
    stopRooms(host);
    await new Promise((r) => setTimeout(r, 30));
    expect((M.herringbone.map!.image as { width: number }).width).toBe(1);
    expect(host.uploads).toEqual([]);
    startRooms(host); await settled();
    expect(state('oak_herringbone')).toEqual(['here', 'here', 'here']);
  });

  it('shiny things show a gentle sky, less of it at night, and none once the scene has its own', () => {
    expect(M.chrome.envMap).toBeNull(); // not before the first frame
    startRooms(host);
    setRoomSky(0);
    expect(M.ceramic.envMapIntensity).toBeCloseTo(ROOM_SKY.day);
    setRoomSky(1);
    expect(M.ceramic.envMapIntensity).toBeCloseTo(ROOM_SKY.night);
    expect((M.ceramic.envMap as THREE.DataTexture).type).toBe(THREE.HalfFloatType); // a phone cannot smooth 32-bit ones
    stopRooms(host);
    startRooms({ ...host, lit: () => true });
    setRoomSky(0.5);
    expect(M.ceramic.envMap).toBeNull();
    expect(M.ceramic.envMapIntensity).toBe(1);
  });
});

describe('what suits a machine', () => {
  const card = (name: string, how: 'said' | 'kept') => {
    const more = { UNMASKED_RENDERER_WEBGL: 2 }, gl = { RENDERER: 1, getExtension: () => more, getParameter: (k: number) => (k === 2 ? name : how === 'said' ? name : 'WebKit WebGL') };
    return { getContext: () => gl, capabilities: { getMaxAnisotropy: () => 16 } } as unknown as THREE.WebGLRenderer;
  };
  const screenOf = (coarse: boolean, width: number, height: number) => { vi.stubGlobal('matchMedia', () => ({ matches: coarse })); vi.stubGlobal('screen', { width, height }); };

  it('a computer takes the large set, a phone and low quality the small one', () => {
    screenOf(false, 1512, 982);
    expect(roomsFit(card('ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)', 'kept'), false)).toEqual({ small: false, anisotropy: 8, plain: false });
    expect(roomsFit(card('Apple GPU', 'said'), true)).toEqual({ small: true, anisotropy: 4, plain: false });
    screenOf(true, 402, 874);
    expect(roomsFit(card('Apple GPU', 'said'), false)).toEqual({ small: true, anisotropy: 4, plain: false });
    screenOf(true, 1024, 1366); // a tablet
    expect(roomsFit(card('Apple GPU', 'said'), false).small).toBe(false);
  });

  it('one without a graphics card keeps the plain look and asks for nothing, whoever says so', async () => {
    screenOf(false, 1512, 982);
    for (const [name, how] of [['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', 'kept'], ['llvmpipe (LLVM 15.0.7, 256 bits)', 'said'], ['ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)', 'kept']] as const) {
      const fit = roomsFit(card(name, how), false);
      expect(fit.plain).toBe(true);
      use(M.herringbone); haveModel('armchair');
      startRooms({ ...host, ...fit });
      expect(roomsLoading()).toBe(false);
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toEqual([]);
    expect(M.chrome.envMap).toBeNull();
    expect(host.news).toEqual([]);
  });

  it('a renderer that says nothing (tests) counts as a computer', () => {
    screenOf(false, 1512, 982);
    expect(roomsFit({} as THREE.WebGLRenderer, false)).toEqual({ small: false, anisotropy: 1, plain: false });
  });
});

describe('furniture models', () => {
  it('come with all their pictures or not at all, and say when a piece must be built again', async () => {
    expect(haveModel('armchair')).toBe(false);
    expect(asked).toEqual([]);
    startRooms(host);
    await vi.waitFor(() => expect(haveModel('armchair')).toBe(true), { timeout: 4000 });
    expect(host.news).toContain(true);
    const g = modelMeshes('armchair', [1, 1, 1])!;
    expect(g.children.length).toBeGreaterThan(0);
    // One copy freed leaves the shape for the next.
    const gone = vi.fn();
    (g.children[0] as THREE.Mesh).geometry.addEventListener('dispose', gone);
    disposeObject(g);
    expect(gone).not.toHaveBeenCalled();
    stopRooms(host);
    expect(gone).toHaveBeenCalled();
    expect(modelMeshes('armchair')).toBeNull();
  });

  it('one missing picture, or a broken file, and the code-built piece stays', async () => {
    missing = (u) => u.includes('chair-normal') || u.includes('nightstand.');
    haveModel('chair'); haveModel('nightstand');
    startRooms(host);
    await settled();
    expect(asked.some((u) => u.includes('/chair.'))).toBe(true);
    expect(haveModel('chair')).toBe(false);
    expect(haveModel('nightstand')).toBe(false);
  });
});
