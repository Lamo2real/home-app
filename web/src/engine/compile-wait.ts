/**
 * Building the home's shaders ahead of the fly-in (docs/BUILDING.md "Cheap"), without three's compileAsync. That one
 * polls every material it built in a timer and throws there (outside its promise) when a material was thrown away
 * meanwhile (a new building, a new photo): `currentProgram` is gone. Here each poll asks only the materials still
 * alive, skips the ones that were thrown away, stops when a newer build started, and never throws.
 */
import * as THREE from 'three';

type Program = { isReady?: () => boolean; usedTimes?: number };
type Props = { get(m: THREE.Material): { currentProgram?: Program; programs?: Map<string, Program> } | undefined };
/** What this needs of a WebGLRenderer (a test stands in its own). */
export type Compiler = {
  compile(scene: THREE.Object3D, camera: THREE.Camera, lit?: THREE.Scene): Set<THREE.Material> | void;
  properties?: Props;
  render?(scene: THREE.Object3D, camera: THREE.Camera): void;
  getRenderTarget?(): THREE.WebGLRenderTarget | null;
  setRenderTarget?(target: THREE.WebGLRenderTarget | null): void;
};

/** How often the materials are asked whether their shaders are ready, ms. */
export const POLL_MS = 10;
/** Waiting gives up after this long (a driver that never says ready), ms. */
export const GIVE_UP_MS = 8000;

/** Covers nothing: drawn only so that three.js counts its cutting planes. */
const nothing = new THREE.Mesh(
  new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array<number>(9).fill(0), 3)),
  new THREE.ShaderMaterial({ vertexShader: 'void main() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }', fragmentShader: 'void main() { gl_FragColor = vec4(0.0); }', colorWrite: false, depthWrite: false, depthTest: false }),
);
nothing.frustumCulled = false;
/** Where it is drawn: never on the canvas, which would show empty until the next picture. */
const nowhere = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });

/**
 * three's compile() builds every shader for as many cutting planes as the last thing drawn had, whatever its own material says: what
 * the fly-in cuts was built wrong, and then once more on the first picture, with the page standing still. So things are built in groups,
 * by how many planes cut them, each right after something with as many was drawn.
 */
function compileCut(renderer: Compiler, scene: THREE.Object3D, camera: THREE.Camera, lit?: THREE.Scene): Set<THREE.Material> {
  const groups = new Map<number, { planes: THREE.Plane[]; things: THREE.Object3D[] }>();
  scene.traverse((o) => {
    const { material } = o as THREE.Mesh;
    if (!material) return;
    const planes = (Array.isArray(material) ? material[0] : material)?.clippingPlanes ?? [], n = planes.length;
    (groups.get(n) ?? groups.set(n, { planes, things: [] }).get(n)!).things.push(o);
  });
  // (No stand-in renderer: it has nothing to count.)
  if (!renderer.render || typeof WebGL2RenderingContext === 'undefined' || (groups.size < 2 && !groups.get(1))) return new Set(renderer.compile(scene, camera, lit) ?? []);
  const all = new Set<THREE.Material>(), target = renderer.getRenderTarget!();
  try {
    for (const { planes, things } of groups.values()) {
      nothing.material.clippingPlanes = planes;
      renderer.setRenderTarget!(nowhere);
      renderer.render(nothing, camera);
      // (What it is built for counts too: the canvas, or a picture of light.)
      renderer.setRenderTarget!(target);
      const only = { traverse: (f: (o: THREE.Object3D) => void) => things.forEach(f), traverseVisible: () => {} } as unknown as THREE.Object3D;
      for (const m of renderer.compile(only, camera, lit ?? (scene as THREE.Scene)) ?? []) all.add(m);
    }
  } finally {
    renderer.setRenderTarget!(target);
    nothing.material.clippingPlanes = null;
  }
  return all;
}

/**
 * Builds `scene`'s shaders for `camera` now, then resolves true once the GPU has finished them all (or there was
 * nothing to wait for), false when `current()` turned false first (a newer build) or it took too long. Never rejects.
 * `lit`: the scene whose lights it stands in, when `scene` is only a part of it (your figure, docs/WALK.md).
 * `patience`: longer than usual, where a simple picture stands meanwhile (light/quick.ts).
 */
export function compileAndWait(renderer: Compiler, scene: THREE.Object3D, camera: THREE.Camera, current: () => boolean, lit?: THREE.Scene, patience = GIVE_UP_MS): Promise<boolean> {
  let left: Set<THREE.Material>;
  try {
    left = compileCut(renderer, scene, camera, lit);
  } catch (e) {
    console.warn('Lumen: could not prepare the home view', e);
    return Promise.resolve(false);
  }
  const props = renderer.properties;
  // The shaders that were just asked for, not the one a material has when it is asked again: the picture on the screen uses the same
  // materials with other shaders, done long ago, and what is built here would be taken for done with them.
  const wanted = new Map<THREE.Material, Program[]>();
  for (const m of left) wanted.set(m, [...(props?.get(m)?.programs?.values() ?? [])]);
  const done = (p: Program) => p.usedTimes === 0 || (p.isReady?.() ?? true);
  const t0 = Date.now();
  return new Promise((resolve) => {
    const poll = () => {
      if (!current()) { resolve(false); return; }
      try {
        for (const m of left) {
          const program = props?.get(m)?.currentProgram;
          // No program: the material was thrown away (or never built); nothing to wait for.
          if (!program || (done(program) && wanted.get(m)!.every(done))) left.delete(m);
        }
      } catch {
        left.clear();
      }
      if (!left.size) { resolve(true); return; }
      if (Date.now() - t0 > patience) { resolve(false); return; }
      setTimeout(poll, POLL_MS);
    };
    poll();
  });
}
