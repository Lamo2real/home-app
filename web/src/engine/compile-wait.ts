/**
 * Building the home's shaders ahead of the fly-in (docs/BUILDING.md "Cheap"), without three's compileAsync. That one
 * polls every material it built in a timer and throws there (outside its promise) when a material was thrown away
 * meanwhile (a new building, a new photo): `currentProgram` is gone. Here each poll asks only the materials still
 * alive, skips the ones that were thrown away, stops when a newer build started, and never throws.
 */
import * as THREE from 'three';
import { noCard } from './light/no-card';
import { shadowLooks } from './light/shadow-ready';

type Program = { isReady?: () => boolean; usedTimes?: number; getUniforms?: () => unknown; name?: string; program?: WebGLProgram };
type Props = { get(m: THREE.Material): { currentProgram?: Program; programs?: Map<string, Program> } | undefined };
/** What this needs of a WebGLRenderer (a test stands in its own). */
export type Compiler = {
  compile(scene: THREE.Object3D, camera: THREE.Camera, lit?: THREE.Scene): Set<THREE.Material> | void;
  properties?: Props;
  render?(scene: THREE.Object3D, camera: THREE.Camera): void;
  getRenderTarget?(): THREE.WebGLRenderTarget | null;
  setRenderTarget?(target: THREE.WebGLRenderTarget | null): void;
  getContext?(): unknown;
};

/** How often the materials are asked whether their shaders are ready, ms. */
export const POLL_MS = 10;
/** Reading what finished shaders are made of takes no longer than this at a time, ms. */
const READ_MS = 6;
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
function compileCut(renderer: Compiler, scene: THREE.Object3D, camera: THREE.Camera, lit?: THREE.Scene, shows = false): Set<THREE.Material> {
  const groups = new Map<number, { planes: THREE.Plane[]; things: THREE.Object3D[] }>();
  scene.traverse((o) => {
    const { material } = o as THREE.Mesh;
    if (!material || (shows && !o.layers.mask)) return;
    const planes = (Array.isArray(material) ? material[0] : material)?.clippingPlanes ?? [], n = planes.length;
    (groups.get(n) ?? groups.set(n, { planes, things: [] }).get(n)!).things.push(o);
  });
  // (No stand-in renderer: it has nothing to count. One group needs this as well: the last thing drawn may have been cut, and the person
  // who walks in, whom nothing cuts, was built for it and then again in the picture he came with.)
  if (!renderer.render || typeof WebGL2RenderingContext === 'undefined' || !groups.size) return new Set(renderer.compile(scene, camera, lit) ?? []);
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
    for (const m of compileShadows(renderer, scene, camera, lit ?? (scene as THREE.Scene))) all.add(m);
  } finally {
    renderer.setRenderTarget!(target);
    nothing.material.clippingPlanes = null;
  }
  return all;
}

/** What the shadows are drawn with (light/shadow-ready.ts), each as it will be drawn: into a map, and by its own cutting planes. */
function compileShadows(renderer: Compiler, scene: THREE.Object3D, camera: THREE.Camera, lit: THREE.Scene): Set<THREE.Material> {
  const all = new Set<THREE.Material>(), gl = renderer.getContext?.() as WebGL2RenderingContext | undefined;
  if (!gl || noCard(gl)) return all;
  let cut = -1;
  for (const { o, look, planes } of shadowLooks(renderer, scene, lit)) {
    if (planes.length !== cut) { cut = planes.length; nothing.material.clippingPlanes = planes; renderer.setRenderTarget!(nowhere); renderer.render!(nothing, camera); }
    const one = { traverse: (f: (o: THREE.Object3D) => void) => { const was = o.material; o.material = look; try { f(o); } finally { o.material = was; } }, traverseVisible: () => {} } as unknown as THREE.Object3D;
    for (const m of renderer.compile(one, camera, lit) ?? []) all.add(m);
  }
  return all;
}

/** The graphics card is waited for no longer than this before a shader is read, ms. */
const IDLE_MS = 1000;
/** Goes up each time something is drawn with new shaders (light/warm.ts): the graphics card is busy again, for long. */
let begun = 0;
export const beginsNew = () => { begun++; };
/** Says when the graphics card is done with all it was sent until now: anything asked before that stops the page. Never stops it itself. */
export class Idle {
  private fence: WebGLSync | null = null;
  private from = 0;
  private at = 0;
  constructor(private readonly renderer: { getContext?(): unknown }) {}
  /** True once it is done; asked again and again until then. */
  now(): boolean {
    const gl = this.renderer.getContext?.() as WebGL2RenderingContext | undefined;
    if (!gl?.fenceSync || gl.isContextLost()) { this.fence = null; return true; }
    const ask = () => { this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); this.at = begun; return !this.fence; };
    if (!this.fence) { this.from = performance.now(); return ask(); }
    const long = performance.now() - this.from > IDLE_MS;
    if (!long && gl.getSyncParameter(this.fence, gl.SYNC_STATUS) !== gl.SIGNALED) return false;
    gl.deleteSync(this.fence);
    this.fence = null;
    // More was begun since it was asked: it is asked again.
    return long || this.at === begun || ask();
  }
}

/**
 * A shader thrown away while the card is still building it (the first house, as the place arrives with the owner's own) is asked
 * after once more by Chrome itself, when it is gone: a run of "GL_INVALID_VALUE: glGetProgramiv: Program object expected" in the
 * console. So it is deleted once it is built (or after GIVE_UP_MS, from a card that never says so).
 */
export function deleteWhenBuilt(gl: WebGL2RenderingContext | null | undefined) {
  const built = gl?.getExtension?.('KHR_parallel_shader_compile')?.COMPLETION_STATUS_KHR;
  if (!gl || built === undefined) return;
  const drop = gl.deleteProgram.bind(gl);
  gl.deleteProgram = (program) => {
    const t0 = Date.now();
    const go = () => {
      if (program && !gl.isContextLost() && gl.getProgramParameter(program, built) === false && Date.now() - t0 < GIVE_UP_MS) setTimeout(go, POLL_MS);
      else drop(program);
    };
    go();
  };
}

/** Thrown away with the last material that used it. (Two materials that share a list of shaders both give theirs back: then it is less than none.) */
const gone = (p: Program) => p.usedTimes !== undefined && p.usedTimes <= 0;
/** The shaders whose names have been read. */
const read = new WeakSet<Program>();
/**
 * three.js asks for the names in a shader when something is first drawn with it, and that answer comes only once the graphics card
 * is done with all it was sent: in the middle of a picture the page stood still for each one, up to a second on a busy machine. So they are
 * asked for here, as soon as the shader is done and before anything is drawn with it. A broken one says so (three.js's own check waits
 * three times more, and is off: engine/index.ts).
 */
function readNames(p: Program, renderer: Compiler) {
  if (read.has(p) || gone(p) || !p.getUniforms || !p.program) return;
  read.add(p);
  const gl = renderer.getContext?.() as WebGL2RenderingContext | undefined;
  if (gl?.getProgramParameter && !gl.isContextLost() && gl.getProgramParameter(p.program, gl.LINK_STATUS) === false) console.error('Lumen: a shader could not be built', p.name, gl.getProgramInfoLog(p.program));
  p.getUniforms();
}

/**
 * Builds `scene`'s shaders for `camera` now, then resolves true once the GPU has finished them all (or there was
 * nothing to wait for), false when `current()` turned false first (a newer build) or it took too long. Never rejects.
 * `lit`: the scene whose lights it stands in, when `scene` is only a part of it (your figure, docs/WALK.md).
 * `patience`: longer than usual, where a simple picture stands meanwhile (light/quick.ts).
 * `shows`: without what is left out of every picture now (the plate and the photo under a street that is there).
 */
export function compileAndWait(renderer: Compiler, scene: THREE.Object3D, camera: THREE.Camera, current: () => boolean, lit?: THREE.Scene, patience = GIVE_UP_MS, shows = false): Promise<boolean> {
  let left: Set<THREE.Material>;
  try {
    left = compileCut(renderer, scene, camera, lit, shows);
  } catch (e) {
    console.warn('Lumen: could not prepare the home view', e);
    return Promise.resolve(false);
  }
  const props = renderer.properties;
  // The shaders that were just asked for, not the one a material has when it is asked again: the picture on the screen uses the same
  // materials with other shaders, done long ago, and what is built here would be taken for done with them.
  const wanted = new Map<THREE.Material, Program[]>();
  for (const m of left) wanted.set(m, [...(props?.get(m)?.programs?.values() ?? [])]);
  const done = (p: Program) => gone(p) || (p.isReady?.() ?? true);
  const t0 = Date.now(), idle = new Idle(renderer), isRead = (p: Program) => read.has(p) || gone(p) || !p.getUniforms || !p.program;
  let free = false;
  return new Promise((resolve) => {
    const poll = () => {
      if (!current()) { resolve(false); return; }
      const from = performance.now();
      let late = false;
      try {
        for (const m of left) {
          if (performance.now() - from > READ_MS) { late = true; break; }
          const program = props?.get(m)?.currentProgram;
          // No program: the material was thrown away (or never built); nothing to wait for.
          if (program && !(done(program) && wanted.get(m)!.every(done))) continue;
          if (program) {
            const all = [program, ...wanted.get(m)!];
            if (!all.every(isRead) && !(free ||= idle.now())) { late = true; break; }
            for (const p of all) readNames(p, renderer);
          }
          left.delete(m);
        }
        free = false;
      } catch {
        left.clear();
      }
      if (!left.size) { resolve(true); return; }
      if (Date.now() - t0 > patience) { resolve(false); return; }
      setTimeout(poll, late ? 2 : POLL_MS);
    };
    poll();
  });
}

/**
 * The same for looks that fill a whole picture of their own (the still view's sum, the photographs' darkroom). Built when first drawn with they waited
 * for all that the graphics card still had to do, in the middle of its heaviest work. `onto`: what they are drawn onto; null: the canvas.
 */
export function flatReady(renderer: Compiler, looks: readonly THREE.ShaderMaterial[], onto: THREE.WebGLRenderTarget | null, current: () => boolean): Promise<boolean> {
  if (!renderer.setRenderTarget || !renderer.getRenderTarget) return Promise.resolve(true);
  const things = looks.map((m) => new THREE.Mesh(nothing.geometry, m)), was = renderer.getRenderTarget();
  renderer.setRenderTarget(onto);
  try {
    return compileAndWait(renderer, { traverse: (f: (o: THREE.Object3D) => void) => things.forEach(f) } as unknown as THREE.Object3D, new THREE.Camera(), current, new THREE.Scene());
  } finally { renderer.setRenderTarget(was); }
}
