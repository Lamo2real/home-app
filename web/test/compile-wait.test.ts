/** engine/compile-wait.ts: the home's shaders built ahead of the fly-in, safe when materials go away meanwhile. */
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileAndWait, deleteWhenBuilt, GIVE_UP_MS, POLL_MS } from '../src/engine/compile-wait';

/** A renderer whose programs get ready after `readyAfter` polls; a disposed material loses its program, as in three. */
function fakeRenderer(materials: THREE.Material[], readyAfter = 3) {
  const props = new Map<THREE.Material, { currentProgram?: { isReady: () => boolean } }>();
  let polls = 0;
  for (const m of materials) {
    props.set(m, { currentProgram: { isReady: () => polls >= readyAfter } });
    m.addEventListener('dispose', () => props.set(m, {}));
  }
  return {
    compile: () => new Set(materials),
    properties: { get: (m: THREE.Material) => { polls++; return props.get(m) ?? {}; } },
  };
}

afterEach(() => { vi.useRealTimers(); });

describe('building the shaders ahead of the fly-in', () => {
  it('waits until every program is ready', async () => {
    vi.useFakeTimers();
    const r = fakeRenderer([new THREE.MeshBasicMaterial()]);
    let done: boolean | null = null;
    void compileAndWait(r, new THREE.Scene(), new THREE.PerspectiveCamera(), () => true).then((v) => { done = v; });
    await vi.advanceTimersByTimeAsync(POLL_MS * 10);
    expect(done).toBe(true);
  });

  it('never throws when a material is thrown away while it waits (a new building or photo)', async () => {
    vi.useFakeTimers();
    // An error thrown from a timer here fails the run (vitest reports every uncaught error).
    const a = new THREE.MeshBasicMaterial(), b = new THREE.MeshStandardMaterial();
    const r = fakeRenderer([a, b], 1e9);
    let done: boolean | null = null;
    void compileAndWait(r, new THREE.Scene(), new THREE.PerspectiveCamera(), () => true).then((v) => { done = v; });
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    a.dispose();
    b.dispose();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(done).toBe(true);
  });

  it('waits for the shaders it asked for, also when the picture on the screen gives the material its old one back meanwhile', async () => {
    vi.useFakeTimers();
    let ready = false;
    const m = new THREE.MeshBasicMaterial(), old = { isReady: () => true }, asked = { isReady: () => ready };
    const has: { currentProgram: { isReady: () => boolean }; programs: Map<string, { isReady: () => boolean }> } = { currentProgram: asked, programs: new Map([['old', old], ['asked', asked]]) };
    let done: boolean | null = null;
    void compileAndWait({ compile: () => new Set([m]), properties: { get: () => has } }, new THREE.Scene(), new THREE.PerspectiveCamera(), () => true).then((v) => { done = v; });
    has.currentProgram = old;
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(done).toBe(null);
    ready = true;
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(done).toBe(true);
  });

  it('reads the names in a shader once it is done, never before, and says so when it is broken', async () => {
    vi.useFakeTimers();
    let ready = false;
    const m = new THREE.MeshBasicMaterial(), error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = { isReady: () => ready, getUniforms: vi.fn(), program: {} as WebGLProgram, name: 'wall' };
    const gl = { LINK_STATUS: 1, isContextLost: () => false, getProgramParameter: () => false, getProgramInfoLog: () => 'no such name' };
    void compileAndWait({ compile: () => new Set([m]), properties: { get: () => ({ currentProgram: p }) }, getContext: () => gl }, new THREE.Scene(), new THREE.PerspectiveCamera(), () => true);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(p.getUniforms).not.toHaveBeenCalled();
    ready = true;
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(p.getUniforms).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(expect.any(String), 'wall', 'no such name');
    error.mockRestore();
  });

  it('stops waiting when a newer build started', async () => {
    vi.useFakeTimers();
    let gen = 1;
    const r = fakeRenderer([new THREE.MeshBasicMaterial()], 1e9);
    let done: boolean | null = null;
    void compileAndWait(r, new THREE.Scene(), new THREE.PerspectiveCamera(), () => gen === 1).then((v) => { done = v; });
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    gen = 2;
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(done).toBe(false);
  });

  it('builds a part of the home (your figure) for the lights of the whole', async () => {
    const compile = vi.fn(() => new Set<THREE.Material>()), part = new THREE.Group(), camera = new THREE.PerspectiveCamera(), home = new THREE.Scene();
    await expect(compileAndWait({ compile }, part, camera, () => true, home)).resolves.toBe(true);
    expect(compile).toHaveBeenCalledWith(part, camera, home);
  });

  it('resolves false, never rejects, when building throws', async () => {
    const r = { compile: () => { throw new Error('lost context'); } };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(compileAndWait(r, new THREE.Scene(), new THREE.PerspectiveCamera(), () => true)).resolves.toBe(false);
  });

  it('builds what a plane cuts apart from the rest, each right after something cut as often was drawn', async () => {
    vi.stubGlobal('WebGL2RenderingContext', class {});
    const cut = new THREE.MeshBasicMaterial({ clippingPlanes: [new THREE.Plane()] }), whole = new THREE.MeshBasicMaterial(), scene = new THREE.Scene();
    scene.add(new THREE.Mesh(undefined, whole), new THREE.Mesh(undefined, cut), new THREE.Mesh(undefined, whole));
    const canvas = new THREE.WebGLRenderTarget(2, 2);
    let planes = -1, target: THREE.WebGLRenderTarget | null = canvas;
    const built: [THREE.Material, number][] = [];
    const renderer = {
      getRenderTarget: () => target,
      setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { target = t; },
      // Never on what shows: the canvas would be empty until the next picture.
      render: (o: THREE.Object3D) => { expect(target).not.toBe(canvas); planes = ((o as THREE.Mesh).material as THREE.Material).clippingPlanes?.length ?? 0; },
      compile: (o: THREE.Object3D, _c: THREE.Camera, lit?: THREE.Scene) => {
        expect(lit).toBe(scene);
        expect(target).toBe(canvas);
        o.traverse((x) => built.push([(x as THREE.Mesh).material as THREE.Material, planes]));
      },
    };
    await expect(compileAndWait(renderer, scene, new THREE.PerspectiveCamera(), () => true)).resolves.toBe(true);
    expect(built).toEqual([[whole, 0], [whole, 0], [cut, 1]]);
    expect(target).toBe(canvas);
    vi.unstubAllGlobals();
  });
});

describe('throwing a shader away', () => {
  /** A card that builds in the background: `built` says when the one program it is asked about is done. */
  function card(o: { parallel?: boolean; lost?: boolean } = {}) {
    const state = { built: false, lost: !!o.lost, deleted: [] as unknown[] };
    const gl = {
      getExtension: () => (o.parallel === false ? null : { COMPLETION_STATUS_KHR: 0x91b1 }),
      getProgramParameter: () => state.built,
      isContextLost: () => state.lost,
      deleteProgram: (p: unknown) => { state.deleted.push(p); },
    };
    deleteWhenBuilt(gl as unknown as WebGL2RenderingContext);
    return { state, drop: (p: unknown) => (gl.deleteProgram as (p: unknown) => void)(p) };
  }
  const program = { name: 'a program' };

  it('waits while the card is still building it: deleted then, Chrome asks after it and warns', async () => {
    vi.useFakeTimers();
    const c = card();
    c.drop(program);
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(c.state.deleted).toEqual([]);
    c.state.built = true;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(c.state.deleted).toEqual([program]);
  });

  it('deletes at once what is built, on a card that builds in the foreground, and on a lost one', () => {
    const built = card();
    built.state.built = true;
    built.drop(program);
    expect(built.state.deleted).toEqual([program]);
    for (const c of [card({ parallel: false }), card({ lost: true })]) {
      c.drop(program);
      expect(c.state.deleted).toEqual([program]);
    }
  });

  it('does not wait for ever', async () => {
    vi.useFakeTimers();
    const c = card();
    c.drop(program);
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS + POLL_MS);
    expect(c.state.deleted).toEqual([program]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
