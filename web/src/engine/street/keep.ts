/**
 * The home's own space, where nothing of the street may show (docs/STREET.md "Nothing of it in your home"): your rooms
 * and your own building, as one picture seen from above. Every material of the street asks it for each point it draws
 * (light.ts `outside`, crowd.ts), and what would stand in it whole, a car or a person, is not put there (crowd.ts).
 * All in the scene's axes, where x and z are the plan's x and y and the home's floor is at height 0.
 */
import * as THREE from 'three';
import type { P2 } from '../../lib/building';
import { fillRing, type Area } from './maps';

export type HomeSpace = { rooms: readonly (readonly P2[])[]; /** The building's outline and yards, and how high it stands. */ footprint: readonly P2[]; holes: readonly (readonly P2[])[]; top: number };

/** A room's outline is the middle of its walls: so much further out is still your home, metres. */
const WALL_M = 0.2;
/** Under this height the home's own floor hides the street. */
const FLOOR_M = -0.05;
const NO_TOP = 1e5;

export const KEEP_GLSL = /* glsl */ `uniform sampler2D stKeep; uniform vec4 stKeepAt; uniform vec2 stKeepY;
bool stInHome(vec3 w) { return w.y > stKeepY.x && w.y < stKeepY.y && texture2D(stKeep, (w.xz - stKeepAt.xy) * stKeepAt.zw).r > 0.5; }`;

const picture = (data: Uint8Array<ArrayBuffer>, n: number) => {
  const t = new THREE.DataTexture(data, n, n, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
};

export class KeepOut {
  readonly uniforms = { stKeep: { value: picture(new Uint8Array(1), 1) }, stKeepAt: { value: new THREE.Vector4(0, 0, 0, 0) }, stKeepY: { value: new THREE.Vector2(FLOOR_M, NO_TOP) } };
  /** Goes up with every other home. */
  version = 0;
  private area: Area = { x0: 0, y0: 0, size: 0, cells: 0, cell: 1 };
  private data = new Uint8Array(1);
  private top = NO_TOP;
  private whole = false;

  set(home: HomeSpace | null): void {
    const rings = home ? [...home.rooms, home.footprint].filter((r) => r.length > 2) : [];
    this.version++;
    this.top = home?.top ?? NO_TOP;
    this.open(this.whole);
    const old = this.uniforms.stKeep.value;
    if (!home || !rings.length) { this.area = { x0: 0, y0: 0, size: 0, cells: 0, cell: 1 }; this.data = new Uint8Array(1); this.uniforms.stKeep.value = picture(this.data as Uint8Array<ArrayBuffer>, 1); old.dispose(); return; }
    const all = rings.flat(), x0 = Math.min(...all.map((p) => p[0])) - 1, y0 = Math.min(...all.map((p) => p[1])) - 1;
    const size = Math.max(Math.max(...all.map((p) => p[0])) - x0, Math.max(...all.map((p) => p[1])) - y0) + 1;
    // A tenth of a metre a cell, coarser only for a very big building. The rim stays empty: beyond it everything reads the rim.
    const cells = Math.min(1024, Math.ceil(size / 0.1)), a: Area = { x0, y0, size, cells, cell: size / cells }, data = new Uint8Array(cells * cells);
    const on = (i: number) => { data[i] = 255; };
    if (home.footprint.length > 2) fillRing(a, [home.footprint, ...home.holes], on);
    const reach = Math.ceil(WALL_M / a.cell);
    for (const room of home.rooms) {
      if (room.length < 3) continue;
      fillRing(a, [room], on);
      room.forEach((p, k) => {
        const q = room[(k + 1) % room.length]!, long = Math.hypot(q[0] - p[0], q[1] - p[1]), steps = Math.ceil(long / a.cell) || 1;
        for (let s = 0; s <= steps; s++) {
          const i = Math.floor((p[0] + ((q[0] - p[0]) * s) / steps - x0) / a.cell), j = Math.floor((p[1] + ((q[1] - p[1]) * s) / steps - y0) / a.cell);
          for (let v = -reach; v <= reach; v++) for (let u = -reach; u <= reach; u++) if (Math.hypot(u, v) * a.cell <= WALL_M + a.cell / 2) on((j + v) * cells + i + u);
        }
      });
    }
    this.area = a; this.data = data;
    this.uniforms.stKeep.value = picture(data, cells);
    this.uniforms.stKeepAt.value.set(x0, y0, 1 / size, 1 / size);
    old.dispose();
  }

  /** The building is looked at whole: over its roof a tree may hang. With the home open nothing is over your rooms. */
  open(whole: boolean): void {
    this.whole = whole;
    this.uniforms.stKeepY.value.y = whole ? this.top : NO_TOP;
  }

  /** Something `r` metres round (x, z) that reaches up to `up` stands in the home. */
  hits(x: number, z: number, r: number, up: number): boolean {
    const a = this.area;
    if (up <= FLOOR_M || !a.cells) return false;
    const i0 = Math.max(0, Math.floor((x - r - a.x0) / a.cell)), i1 = Math.min(a.cells - 1, Math.floor((x + r - a.x0) / a.cell));
    const j0 = Math.max(0, Math.floor((z - r - a.y0) / a.cell)), j1 = Math.min(a.cells - 1, Math.floor((z + r - a.y0) / a.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (this.data[j * a.cells + i] && Math.hypot(a.x0 + (i + 0.5) * a.cell - x, a.y0 + (j + 0.5) * a.cell - z) <= Math.max(r, a.cell)) return true;
    }
    return false;
  }

  dispose(): void { this.uniforms.stKeep.value.dispose(); }
}

/** A shader of the street's own (a shadow, a wire, a glow) keeps out of your home too. `at`: its point, in the mesh's own axes. */
export function keptOut(m: THREE.ShaderMaterial, keep: KeepOut, at: string): THREE.ShaderMaterial {
  Object.assign(m.uniforms, keep.uniforms);
  m.vertexShader = `varying vec3 vKeep;\n${m.vertexShader.replace(/}\s*$/, ` vKeep = (modelMatrix * vec4(${at}, 1.0)).xyz; }`)}`;
  m.fragmentShader = `varying vec3 vKeep;\n${KEEP_GLSL}\n${m.fragmentShader.replace('void main() {', 'void main() { if (stInHome(vKeep)) discard;')}`;
  return m;
}
