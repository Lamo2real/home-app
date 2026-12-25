/**
 * The house's triangles (docs/BUILDING.md "How it is built"): two growing lists, one for everything solid (walls,
 * mouldings, roofs) and one for what fills the openings (glass, doors, gates), and the flat walls things are placed
 * on. Numbers only, no WebGL.
 */
import * as THREE from 'three';
import type { HousePoint } from '../../lib/house-spec';

export type V3 = [number, number, number];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Walls, mouldings, roofs: each corner knows its material's number and how much daylight reaches it (0..1). */
export class Solid {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  /** Four a corner: its material, its daylight (0..255), its marks (1 `lid`, 2 `before`), its `wall`. */
  readonly mat: number[] = [];
  readonly index: number[] = [];
  /** What is added now closes the house from above (its roof, a bay's roof): where the house is cut open it stays on top. */
  lid = false;
  /** What is added now stands right before the home's own rooms: out of the way while you look out of them. */
  before = false;
  /** The wall that what is added now belongs to: its number, from 1 (HouseMesh.walls); 0 for none. */
  wall = 0;

  /** A flat shape with its corners in order round it, facing `n` (worked out from the corners when left out: then counter-clockwise from its front). `bent`: a way of its own for each corner, for cloth in folds. */
  face(p: V3[], uv: HousePoint[], mat: number, shade: number | number[] = 1, n?: V3, bent?: V3[]) {
    const k = this.pos.length / 3;
    // From all its corners: two of them may be the same point (a bay's side where it meets the wall).
    const own = unit(p.slice(1, -1).reduce((t, q, i): V3 => { const c = cross(sub(q, p[0]!), sub(p[i + 2]!, p[0]!)); return [t[0] + c[0], t[1] + c[1], t[2] + c[2]]; }, [0, 0, 0] as V3));
    const f = n ?? own;
    p.forEach((q, i) => {
      this.pos.push(q[0], q[1], q[2]);
      this.nor.push(...(bent?.[i] ?? f));
      this.uv.push(uv[i]![0], uv[i]![1]);
      this.mat.push(mat, Math.round(255 * Math.max(0, Math.min(1, typeof shade === 'number' ? shade : shade[i]!))), this.marks, this.wall);
    });
    const front = dot(own, f) >= 0;
    for (let i = 1; i < p.length - 1; i++) if (front) this.index.push(k, k + i, k + i + 1); else this.index.push(k, k + i + 1, k + i);
  }

  /** Any outline with holes in it, lying flat. */
  flat(outline: V3[], holes: V3[][], uv: (p: V3) => HousePoint, mat: number, up: boolean, shade = 1) {
    const flat = (r: V3[]) => r.map((p) => new THREE.Vector2(p[0], -p[2]));
    const tris = THREE.ShapeUtils.triangulateShape(flat(outline), holes.map(flat));
    const all = [...outline, ...holes.flat()], k = this.pos.length / 3;
    for (const p of all) { this.pos.push(...p); this.nor.push(0, up ? 1 : -1, 0); this.uv.push(...uv(p)); this.mat.push(mat, Math.round(255 * shade), this.marks, this.wall); }
    for (const [a, b, c] of tris as [number, number, number][]) {
      const n = cross(sub(all[b]!, all[a]!), sub(all[c]!, all[a]!));
      if (n[1] > 0 === up) this.index.push(k + a, k + b, k + c); else this.index.push(k + a, k + c, k + b);
    }
  }

  private get marks(): number { return (this.lid ? 1 : 0) + (this.before ? 2 : 0); }

  get triangles(): number { return this.index.length / 3; }

  geometry(): THREE.BufferGeometry {
    const n = this.pos.length / 3, g = new THREE.BufferGeometry(), nor = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) nor[i * 4 + k] = Math.round(127 * this.nor[i * 3 + k]!);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('hsMat', new THREE.BufferAttribute(new Uint8Array(this.mat), 4));
    g.setIndex(this.index);
    return g;
  }
}

/** A window's number (0..255) when its left sash stands open: OPEN and over; AJAR is the open sash itself. */
export const AJAR = 243, OPEN = 244;
/** A strip of dirt the rain left (house/build.ts `tear`): how strong it is at a corner, 0..TEARS, goes into the corner's place along the wall as so many times TEAR metres. No wall is that long. */
export const TEAR = 512, TEARS = 15;
/** A crack from a window's corner (`crack`): the numbers after those, from one side of its strip to the other, so the drawing knows where in its width a point lies. */
export const CRACK = 17, CRACKS = 40;
/** What fills one opening: its type's number, a number of its own, when its lamp comes on, whether it is one of the home's, and whether it stands before the home's rooms (as Solid's `before`). */
export type PaneInfo = { type: number; seed: number; rank: number; home: boolean; before: boolean };

/** Glass, doors and gates: each corner knows where it is in its opening (metres from the bottom left) and how big that is. */
export class Panes {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly win: number[] = [];
  readonly info: number[] = [];
  readonly index: number[] = [];
  count = 0;

  pane(p: V3[], at: HousePoint[], size: HousePoint, n: V3, i: PaneInfo, counts = true) {
    const k = this.pos.length / 3;
    p.forEach((q, j) => {
      this.pos.push(q[0], q[1], q[2]);
      this.nor.push(n[0], n[1], n[2]);
      this.win.push(at[j]![0], at[j]![1], size[0], size[1]);
      this.info.push(i.type, i.seed & 255, Math.round(i.rank * 255), (i.home ? 1 : 0) + (i.before ? 2 : 0));
    });
    for (let j = 1; j < p.length - 1; j++) this.index.push(k, k + j, k + j + 1);
    if (counts) this.count++;
  }

  get triangles(): number { return this.index.length / 3; }

  geometry(): THREE.BufferGeometry {
    const n = this.pos.length / 3, g = new THREE.BufferGeometry(), nor = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) nor[i * 4 + k] = Math.round(127 * this.nor[i * 3 + k]!);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute('hsWin', new THREE.BufferAttribute(new Float32Array(this.win), 4));
    g.setAttribute('hsInfo', new THREE.BufferAttribute(new Uint8Array(this.info), 4));
    g.setIndex(this.index);
    return g;
  }
}

/**
 * A flat upright wall: `x` runs to the right as you see it from outside, `z` up, `d` out of it towards you. On the plan
 * (x, z) it starts at `o` and runs along `u`.
 */
export class Wall {
  readonly n: HousePoint;
  constructor(readonly o: HousePoint, readonly u: HousePoint, readonly length: number, readonly zero: number, readonly shift = 0) { this.n = [-u[1], u[0]]; }
  at(x: number, z: number, d = 0): V3 { return [this.o[0] + this.u[0] * x + this.n[0] * d, z - this.zero, this.o[1] + this.u[1] * x + this.n[1] * d]; }
  /** A direction given along the wall, up and out. */
  way(x: number, z: number, d: number): V3 { return [this.u[0] * x + this.n[0] * d, z, this.u[1] * x + this.n[1] * d]; }
  /** The wall from one point of a bay's outline to the next, both as [along, out]. */
  between(a: HousePoint, b: HousePoint): Wall {
    const p = this.at(a[0], 0, a[1]), q = this.at(b[0], 0, b[1]), l = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
    return new Wall([p[0], p[2]], [(q[0] - p[0]) / l, (q[2] - p[2]) / l], l, this.zero, this.shift + a[0]);
  }
}
