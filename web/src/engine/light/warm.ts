/**
 * A first visit without a freeze (docs/LIVE-SUN.md "A first visit"). The graphics card builds its own code for a shader only when
 * something is first drawn with it: up to a tenth of a second each, and nothing on the page moves meanwhile. So before a new
 * kind of picture is shown, one thing is drawn with each of its shaders into a corner nobody sees, a few a frame: the page
 * never stands still for longer than one of them takes. The next visit finds them all in the browser's own store.
 */
import type * as THREE from 'three';
import { beginsNew } from '../compile-wait';

type Program = { id?: number };
type Props = { get(m: THREE.Material): { currentProgram?: Program } | undefined };

/** Done in less than this and the shaders came out of the store: more of them at a time, ms. */
const QUICK_MS = 34;
/** On a busy machine even a picture with nothing new takes longer than that. More of them at a time too while they add hardly anything to it, up to this, ms. */
const BUSY_MS = 150, HARDLY_MS = 8;
/** The graphics card is not waited for longer than this, ms. */
const GIVE_UP_MS = 4000;

const soon = () => new Promise<void>((r) => { setTimeout(r, 4); });
const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));

export class Warmer {
  private readonly drawn = new Set<string>();
  /** How many at a time. */
  private many = 1;
  /** The shortest a step took: what the picture itself costs here. */
  private base = Infinity;
  /** Never fewer than this: where drawing the picture again after each step costs more than the shaders do (no graphics card). */
  least = 1;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** The graphics card is done with the last ones: how long it took says how many come next. */
  took(ms: number) {
    const known = this.base < Infinity, each = (ms - this.base) / this.many;
    this.base = Math.min(this.base, ms);
    this.many = ms < QUICK_MS || (known && ms < BUSY_MS && each < HARDLY_MS) ? Math.min(200, this.many * 3) : this.least;
  }

  /**
   * Draws the next few things whose shaders are new to this `kind` of picture, with the camera, the lights and the target as they are
   * set (call three's compile() for them first). True while there are more.
   */
  step(scene: THREE.Scene, camera: THREE.Camera, kind: string, many = this.many): boolean {
    const all = this.fresh(scene, kind), next = all.slice(0, many);
    if (!next.length) return false;
    const show = new Set(next.map(([, o]) => o)), masks: [THREE.Object3D, number][] = [], culled: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (!(o as THREE.Mesh).material) return;
      if (show.has(o)) { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } }
      else { masks.push([o, o.layers.mask]); o.layers.mask = 0; }
    });
    beginsNew();
    try {
      this.renderer.render(scene, camera);
    } finally {
      for (const [o, mask] of masks) o.layers.mask = mask;
      for (const o of culled) o.frustumCulled = true;
    }
    for (const [key] of next) this.drawn.add(key);
    return all.length > next.length;
  }

  /** One thing for each shader not drawn yet: how a thing is blended and what its shape is made of count too. */
  private fresh(scene: THREE.Scene, kind: string): [string, THREE.Object3D][] {
    const props = (this.renderer as unknown as { properties?: Props }).properties, out = new Map<string, THREE.Object3D>();
    if (!props) return [];
    scene.traverseVisible((o) => {
      const { material, geometry } = o as THREE.Mesh;
      if (!material) return;
      for (const m of Array.isArray(material) ? material : [material]) {
        const id = props.get(m)?.currentProgram?.id;
        if (id === undefined || !m.visible) continue;
        const key = `${kind} ${id} ${m.blending} ${m.transparent} ${m.colorWrite} ${m.side} ${Object.keys(geometry?.attributes ?? {}).join()}`;
        if (!this.drawn.has(key) && !out.has(key)) out.set(key, o);
      }
    });
    return [...out];
  }

  /**
   * Does `draw` again and again until it says there is no more (it sets the picture up, calls `step`, and puts everything
   * back), each time only once the graphics card is done with the last. Resolves false when `current()` turned false first. While
   * something moves (`rests()` is false) it waits: a move never stutters for it.
   */
  async all(draw: () => boolean, current: () => boolean, rests: () => boolean = () => true): Promise<boolean> {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.many = this.least;
    this.base = Infinity;
    for (;;) {
      do await nextFrame(); while (current() && !rests());
      if (!current()) return false;
      const t0 = performance.now(), more = draw(), fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!more) { gl.deleteSync(fence); return true; }
      while (fence && !gl.isContextLost() && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - t0 < GIVE_UP_MS) await soon();
      gl.deleteSync(fence);
      this.took(performance.now() - t0);
    }
  }

  /** The graphics card lost everything: all of it is new again. */
  lost() { this.drawn.clear(); }
}
