/**
 * Small street things made by code (docs/STREET.md "Trees, cars and small things"): what no model file holds, and the
 * plain stand-ins used until a file arrives. All in metres, standing on y = 0, their front toward the south (+z).
 */
import * as THREE from 'three';
import { LOOK } from './pack';
import { Solid, chance, linear } from './solid';

type Tone = [number, number, number];
/** Corners with a colour and a look, as the packed models have them. */
export class Shape {
  private readonly s = new Solid({ tone: 4, look: 4 });
  private more(c: Tone, rough: number, kind: number, metal = 0): number[][] { return [[...c, 1], [rough * 255, metal * 255, kind, 0]]; }
  box(x: number, y: number, z: number, w: number, h: number, d: number, c: Tone, rough = 0.7, kind: number = LOOK.plain, metal = 0): this { this.s.box(x, y, z, w / 2, h / 2, d / 2, 1, 0, this.more(c, rough, kind, metal), ''); return this; }
  /** A pole or a drum: `n` sides, wider or narrower at the top. */
  pole(x: number, y0: number, y1: number, z: number, r0: number, r1: number, c: Tone, n = 8, rough = 0.6, kind: number = LOOK.plain, metal = 0, cap = true): this {
    const m = this.more(c, rough, kind, metal), low: number[] = [], high: number[] = [];
    for (let i = 0; i <= n; i++) { const w = (i / n) * Math.PI * 2, cx = Math.cos(w), cz = Math.sin(w); low.push(this.s.corner(x + cx * r0, y0, z + cz * r0, cx, 0, cz, ...m)); high.push(this.s.corner(x + cx * r1, y1, z + cz * r1, cx, 0, cz, ...m)); }
    for (let i = 0; i < n; i++) { this.s.tri(low[i]!, high[i]!, high[i + 1]!); this.s.tri(low[i]!, high[i + 1]!, low[i + 1]!); }
    if (cap) { const t: number[] = []; for (let i = 0; i < n; i++) { const w = (i / n) * Math.PI * 2; t.push(this.s.corner(x + Math.cos(w) * r1, y1, z + Math.sin(w) * r1, 0, 1, 0, ...m)); } for (let i = 1; i + 1 < n; i++) this.s.tri(t[0]!, t[i + 1]!, t[i]!); }
    return this;
  }
  /** A lumpy ball, for bushes and crowns. */
  ball(x: number, y: number, z: number, r: number, squash: number, c: Tone, n = 7, kind: number = LOOK.plain, bump = 0.16): this {
    const m = (k: number) => this.more([c[0] * k, c[1] * k, c[2] * k], 0.95, kind), id: number[][] = [];
    for (let j = 0; j <= n; j++) { const row: number[] = [], v = (j / n) * Math.PI; for (let i = 0; i <= n * 2; i++) { const w = ((i % (n * 2)) / (n * 2)) * Math.PI * 2, k = 1 + bump * Math.sin(w * 3 + j * 1.7) * Math.sin(v * 4 + i), nx = Math.sin(v) * Math.cos(w), ny = Math.cos(v), nz = Math.sin(v) * Math.sin(w); row.push(this.s.corner(x + nx * r * k, y + ny * r * k * squash, z + nz * r * k, nx, ny, nz, ...m(0.55 + 0.45 * (0.5 + 0.5 * ny)))); } id.push(row); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n * 2; i++) { const a = id[j]![i]!, b = id[j]![i + 1]!, d = id[j + 1]![i]!, e = id[j + 1]![i + 1]!; if (j) this.s.tri(a, b, e); if (j < n - 1) this.s.tri(a, e, d); }
    return this;
  }
  /** A side view (length, height), as wide as `w`, its rim pulled in by `tuck`. */
  side(points: readonly [number, number][], w: number, tuck: number, c: Tone, rough: number, kind: number): this {
    const m = this.more(c, rough, kind), n = points.length;
    for (const s of [1, -1]) { const v = points.map(([l, h]) => this.s.corner(s * (w / 2 - tuck * h), h, l, s, 0.15, 0, ...m)); for (let i = 1; i + 1 < n; i++) if (s > 0) this.s.tri(v[0]!, v[i + 1]!, v[i]!); else this.s.tri(v[0]!, v[i]!, v[i + 1]!); }
    for (let i = 0; i < n; i++) { const a = points[i]!, b = points[(i + 1) % n]!, wa = w / 2 - tuck * a[1], wb = w / 2 - tuck * b[1]; this.s.face([[-wa, a[1], a[0]], [wa, a[1], a[0]], [wb, b[1], b[0]], [-wb, b[1], b[0]]], ...m); }
    return this;
  }
  /** A flat round plate that looks to the south. */
  disc(x: number, y: number, z: number, r: number, c: Tone, n = 16, kind: number = LOOK.plain): this { const m = this.more(c, 0.6, kind), v: number[] = []; for (let i = 0; i < n; i++) { const w = (i / n) * Math.PI * 2; v.push(this.s.corner(x + Math.cos(w) * r, y + Math.sin(w) * r, z, 0, 0, 1, ...m)); } for (let i = 1; i + 1 < n; i++) this.s.tri(v[0]!, v[i]!, v[i + 1]!); return this; }
  /** Colours are kept as the models have them: 0..1, linear. */
  done(): THREE.BufferGeometry { return this.s.geometry(); }
}

const DARK = linear('#2a2d30'), GREEN = linear('#2f4a3a'), STEEL = linear('#8e9396'), GREY = linear('#9a9c98');
const WHITE: Tone = [1, 1, 1];

/** A parked car from far away: body, glass, wheels. About sixty triangles. */
export function farCar(): THREE.BufferGeometry {
  const s = new Shape();
  s.side([[-2.12, 0.32], [2.1, 0.3], [2.14, 0.72], [1.05, 0.95], [-2.05, 1.0]], 1.8, 0.04, WHITE, 0.45, LOOK.paint);
  s.side([[-1.95, 0.98], [0.98, 0.95], [0.25, 1.4], [-1.45, 1.44]], 1.66, 0.12, linear('#14181c'), 0.25, LOOK.glass);
  s.box(0, 1.43, -0.6, 1.24, 0.05, 1.7, WHITE, 0.45, LOOK.paint);
  for (const z of [-1.33, 1.33]) s.box(0, 0.3, z, 1.76, 0.6, 0.6, linear('#101112'), 0.9);
  return s.done();
}
export function bin(): THREE.BufferGeometry { return new Shape().pole(0, 0.12, 0.92, 0, 0.2, 0.24, GREEN, 12).pole(0, 0.92, 0.97, 0, 0.26, 0.26, DARK, 12).pole(0, 0, 0.12, 0, 0.12, 0.12, DARK, 8).done(); }
export function bollard(): THREE.BufferGeometry { return new Shape().pole(0, 0, 0.78, 0, 0.055, 0.05, DARK, 10).pole(0, 0.78, 0.86, 0, 0.066, 0.045, DARK, 10).done(); }
export function cabinet(): THREE.BufferGeometry { return new Shape().box(0, 0.06, 0, 0.94, 0.12, 0.4, GREY, 0.9).box(0, 0.68, 0, 0.9, 1.12, 0.36, linear('#6f7a72'), 0.6).box(0, 1.26, 0, 0.96, 0.05, 0.42, linear('#5d675f'), 0.6).box(0, 0.68, 0.183, 0.012, 1.02, 0.004, DARK, 0.6).done(); }
/** A pole with a round blue plate and a small one below. */
export function sign(): THREE.BufferGeometry {
  const s = new Shape().pole(0, 0, 2.75, 0, 0.03, 0.03, STEEL, 8, 0.5, LOOK.plain, 0.4);
  return s.disc(0, 2.42, 0.036, 0.3, linear('#c9ccc9'), 20).disc(0, 2.42, 0.04, 0.27, linear('#1f4f9e'), 20).box(0, 1.98, 0.036, 0.42, 0.24, 0.012, linear('#d8dad6'), 0.6).done();
}
export function signal(): THREE.BufferGeometry { return new Shape().pole(0, 0, 3.3, 0, 0.055, 0.05, linear('#3b4a44'), 10).box(0, 2.72, 0.13, 0.3, 0.86, 0.2, linear('#1a1c1e'), 0.7).disc(0, 3.0, 0.236, 0.09, linear('#5a1512'), 14).disc(0, 2.72, 0.236, 0.09, linear('#4a3a10'), 14).disc(0, 2.44, 0.236, 0.09, linear('#2ad08a'), 14, LOOK.head).done(); }
/** A tall post with an arm toward +x and a flat lamp head. The head's middle is over (0.9, 0). */
export function post(h: number): THREE.BufferGeometry { return new Shape().pole(-0.9, 0, 1.1, 0, 0.11, 0.09, linear('#4c5453'), 12).pole(-0.9, 1.1, h, 0, 0.07, 0.045, linear('#4c5453'), 10).box(-0.42, h + 0.02, 0, 1.0, 0.05, 0.05, linear('#4c5453'), 0.5).box(0, h, 0, 0.62, 0.09, 0.26, linear('#4c5453'), 0.5).box(0, h - 0.055, 0, 0.5, 0.02, 0.2, linear('#e9e4d6'), 0.4, LOOK.glow).done(); }
export function parkLamp(h: number): THREE.BufferGeometry { return new Shape().pole(0, 0, h - 0.45, 0, 0.06, 0.045, linear('#2b3230'), 10).pole(0, h - 0.45, h - 0.08, 0, 0.1, 0.17, linear('#e9e4d6'), 12, 0.4, LOOK.glow).pole(0, h - 0.08, h + 0.06, 0, 0.27, 0.06, linear('#2b3230'), 14).done(); }
export function lampStandIn(): THREE.BufferGeometry { return new Shape().pole(0, -0.3, 0, 0, 0.29, 0.1, linear('#3a4043'), 8).pole(0, -0.38, -0.3, 0, 0.19, 0.19, linear('#e9e4d6'), 8, 0.4, LOOK.glow).done(); }
/** A round bush of leafy twigs: flat pieces of the leaf picture, turned every way, over a dark core. One metre high. */
export function bush(n: number): THREE.BufferGeometry {
  const s = new Solid({ tone: 4, look: 4, uv: 2 }), c = linear('#23281a'), more = (k: number) => [[k, k, k, 1], [240, 0, LOOK.leaf, 0]], N = 6;
  const id: number[][] = [];
  for (let j = 0; j <= N; j++) { const row: number[] = [], v = (j / N) * Math.PI; for (let i = 0; i <= N * 2; i++) { const w = (i / (N * 2)) * Math.PI * 2, k = 0.33 + 0.05 * Math.sin(w * 3 + j); row.push(s.corner(Math.sin(v) * Math.cos(w) * k, 0.3 + Math.cos(v) * k, Math.sin(v) * Math.sin(w) * k, Math.sin(v) * Math.cos(w), Math.cos(v), Math.sin(v) * Math.sin(w), [...c, 1], [240, 0, LOOK.plain, 0], [0, 0])); } id.push(row); }
  for (let j = 0; j < N; j++) for (let i = 0; i < N * 2; i++) { const p = id[j]![i]!, q = id[j]![i + 1]!, d = id[j + 1]![i]!, e = id[j + 1]![i + 1]!; if (j) s.tri(p, q, e); if (j < N - 1) s.tri(p, e, d); }
  for (let i = 0; i < n; i++) {
    const up = 1 - 1.75 * ((i + 0.5) / n), w = i * 2.39996, r = Math.sqrt(Math.max(0, 1 - up * up)), d = new THREE.Vector3(Math.cos(w) * r, up, Math.sin(w) * r).normalize(), size = 0.34 + 0.1 * chance(i, 3);
    // Each twig points out and up, and is turned about its own way.
    const way = d.clone().multiplyScalar(0.8).add(new THREE.Vector3(0, 0.55, 0)).normalize(), side = new THREE.Vector3().crossVectors(way, new THREE.Vector3(Math.cos(i * 1.7), 0.2, Math.sin(i * 1.7))).normalize(), at = d.clone().multiplyScalar(0.27).add(new THREE.Vector3(0, 0.34, 0)), q = Math.floor(chance(i, 9) * 4), u0 = (q % 2) * 0.5, v0 = q > 1 ? 0.5 : 0, k = 0.45 + 0.55 * Math.max(0, up);
    const v = ([[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const).map(([x, y]) => { const p = at.clone().addScaledVector(side, x * size).addScaledVector(way, y * size); return s.corner(p.x, Math.max(-0.02, p.y), p.z, d.x, Math.max(0.15, d.y), d.z, ...more(k * (0.7 + 0.45 * y)), [u0 + (x + 0.5) * 0.5, v0 + y * 0.5]); });
    s.tri(v[0]!, v[1]!, v[2]!); s.tri(v[0]!, v[2]!, v[3]!);
  }
  return s.geometry();
}
export function hedge(): THREE.BufferGeometry { return new Shape().box(0, 0.6, 0, 2, 1.2, 0.7, linear('#4d5638'), 0.95, LOOK.leaf).done(); }
export function pine(n: number): THREE.BufferGeometry { const s = new Shape().pole(0, 0, 0.3, 0, 0.022, 0.018, linear('#5a4636'), 6), c = linear('#33452f'); for (let k = 0; k < 6; k++) { const y = 0.16 + k * 0.135; s.pole(0, y, y + 0.24 - k * 0.012, 0, 0.21 - k * 0.032, 0.012, [c[0] * (0.7 + k * 0.08), c[1] * (0.7 + k * 0.08), c[2] * (0.7 + k * 0.08)], n, 0.95, LOOK.leaf, 0, false); } return s.done(); }
/** A bare tree in a few strokes, one metre high: only until the grown ones have come. */
export function treeStandIn(): THREE.BufferGeometry { const s = new Shape().pole(0, 0, 0.72, 0, 0.016, 0.006, linear('#4a3d34'), 6, 0.95, LOOK.plain, 0, false); return s.done(); }
