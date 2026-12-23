/** Small helpers that build the street's meshes corner by corner (docs/STREET.md). x east, y up, z south. */
import * as THREE from 'three';

/** A mesh in the making: places, facings and one or more named lists of extra numbers per corner. */
export class Solid {
  readonly p: number[] = []; readonly n: number[] = []; readonly i: number[] = [];
  readonly extra: Record<string, { size: number; v: number[] }> = {};
  /** Numbers every corner gets after its own, until they are changed. */
  always: number[] | null = null;
  constructor(names: Record<string, number>) { for (const k of Object.keys(names)) this.extra[k] = { size: names[k]!, v: [] }; }
  get corners(): number { return this.p.length / 3; }
  get triangles(): number { return this.i.length / 3; }
  corner(x: number, y: number, z: number, nx: number, ny: number, nz: number, ...more: number[][]): number {
    const v = this.corners;
    this.p.push(x, y, z); this.n.push(nx, ny, nz);
    let k = 0;
    for (const name in this.extra) this.extra[name]!.v.push(...(more[k++] ?? this.always!));
    return v;
  }
  tri(a: number, b: number, c: number): void { this.i.push(a, b, c); }
  /** Four corners in a row around, each [x, y, z], one facing for all. */
  face(q: readonly (readonly number[])[], ...more: number[][]): void {
    const [a, b, c] = [q[0]!, q[1]!, q[2]!], u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], w = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
    let nx = u[1]! * w[2]! - u[2]! * w[1]!, ny = u[2]! * w[0]! - u[0]! * w[2]!, nz = u[0]! * w[1]! - u[1]! * w[0]!;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const v = q.map((p) => this.corner(p[0]!, p[1]!, p[2]!, nx, ny, nz, ...more));
    for (let k = 1; k + 1 < v.length; k++) this.tri(v[0]!, v[k]!, v[k + 1]!);
  }
  /** A box: its middle, half its size, turned so that its length runs along (ux, uz). Faces listed in `skip` are left out (b: bottom, k: back). */
  box(cx: number, cy: number, cz: number, hl: number, hy: number, hw: number, ux: number, uz: number, more: number[][], skip = 'b'): void {
    const P = (s: number, t: number, r: number) => [cx + ux * s * hl - uz * r * hw, cy + t * hy, cz + uz * s * hl + ux * r * hw];
    const add = (q: number[][]) => this.face(q, ...more);
    add([P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)]);
    if (!skip.includes('k')) add([P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1)]);
    add([P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1)]);
    add([P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1)]);
    if (!skip.includes('t')) add([P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1)]);
    if (!skip.includes('b')) add([P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)]);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    for (const k in this.extra) g.setAttribute(k, new THREE.Float32BufferAttribute(this.extra[k]!.v, this.extra[k]!.size));
    g.setIndex(this.corners > 65535 ? new THREE.Uint32BufferAttribute(this.i, 1) : new THREE.Uint16BufferAttribute(this.i, 1));
    return g;
  }
}

/** A number 0..1 out of a few whole ones, always the same. */
export function chance(...n: number[]): number {
  let h = 0x811c9dc5;
  for (const v of n) { h = Math.imul(h ^ (v | 0), 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; }
  return (h >>> 0) / 4294967296;
}
/** A colour as the light sees it: three numbers, linear. */
export const linear = (hex: string, k = 1): [number, number, number] => { const c = new THREE.Color(hex); return [c.r * k, c.g * k, c.b * k]; };
