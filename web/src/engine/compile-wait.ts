/**
 * Building the home's shaders ahead of the fly-in (docs/BUILDING.md "Cheap"), without three's compileAsync. That one
 * polls every material it built in a timer and throws there (outside its promise) when a material was thrown away
 * meanwhile (a new building, a new photo): `currentProgram` is gone. Here each poll asks only the materials still
 * alive, skips the ones that were thrown away, stops when a newer build started, and never throws.
 */
import type * as THREE from 'three';

type Program = { isReady?: () => boolean };
type Props = { get(m: THREE.Material): { currentProgram?: Program } | undefined };
/** What this needs of a WebGLRenderer (a test stands in its own). */
export type Compiler = {
  compile(scene: THREE.Object3D, camera: THREE.Camera, lit?: THREE.Scene): Set<THREE.Material> | void;
  properties?: Props;
};

/** How often the materials are asked whether their shaders are ready, ms. */
export const POLL_MS = 10;
/** Waiting gives up after this long (a driver that never says ready), ms. */
export const GIVE_UP_MS = 8000;

/**
 * Builds `scene`'s shaders for `camera` now, then resolves true once the GPU has finished them all (or there was
 * nothing to wait for), false when `current()` turned false first (a newer build) or it took too long. Never rejects.
 * `lit`: the scene whose lights it stands in, when `scene` is only a part of it (your figure, docs/WALK.md).
 */
export function compileAndWait(renderer: Compiler, scene: THREE.Object3D, camera: THREE.Camera, current: () => boolean, lit?: THREE.Scene): Promise<boolean> {
  let left: Set<THREE.Material>;
  try {
    left = new Set(renderer.compile(scene, camera, lit) ?? []);
  } catch (e) {
    console.warn('Lumen: could not prepare the home view', e);
    return Promise.resolve(false);
  }
  const props = renderer.properties;
  const t0 = Date.now();
  return new Promise((resolve) => {
    const poll = () => {
      if (!current()) { resolve(false); return; }
      try {
        for (const m of left) {
          const program = props?.get(m)?.currentProgram;
          // No program: the material was thrown away (or never built); nothing to wait for.
          if (!program || (program.isReady?.() ?? true)) left.delete(m);
        }
      } catch {
        left.clear();
      }
      if (!left.size) { resolve(true); return; }
      if (Date.now() - t0 > GIVE_UP_MS) { resolve(false); return; }
      setTimeout(poll, POLL_MS);
    };
    poll();
  });
}
