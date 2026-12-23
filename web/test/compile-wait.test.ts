/** engine/compile-wait.ts: the home's shaders built ahead of the fly-in, safe when materials go away meanwhile. */
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileAndWait, POLL_MS } from '../src/engine/compile-wait';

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
});
