/**
 * Small street things made by code (docs/STREET.md "Trees, cars and small things"): what no model file holds, and the
 * plain stand-ins used until a file arrives. All in metres, standing on y = 0, their front toward the south (+z).
 */
import * as THREE from 'three';
import { LOOK } from './pack';
import { Solid, chance, linear } from './solid';

type Tone = [number, number, number];
/**
 * A look beside those of the model files (`LOOK`): the part takes the thing's own colour from the street's data
 * (`StreetThing.colors`), matte, with no sheen as lacquer has (crowd.ts).
 */
export const TINT = 14;
/** Corners with a colour and a look, as the packed models have them. */
export class Shape {
  private readonly s = new Solid({ tone: 4, look: 4 });
  private more(c: Tone, rough: number, kind: number, metal = 0): number[][] { return [[...c, 1], [rough * 255, metal * 255, kind, 0]]; }
  box(x: number, y: number, z: number, w: number, h: number, d: number, c: Tone, rough = 0.7, kind: number = LOOK.plain, metal = 0, skip = ''): this { this.s.box(x, y, z, w / 2, h / 2, d / 2, 1, 0, this.more(c, rough, kind, metal), skip); return this; }
  /** A pole or a drum: `n` sides, wider or narrower at the top. */
  pole(x: number, y0: number, y1: number, z: number, r0: number, r1: number, c: Tone, n = 8, rough = 0.6, kind: number = LOOK.plain, metal = 0, cap = true): this {
    const m = this.more(c, rough, kind, metal), low: number[] = [], high: number[] = [];
    for (let i = 0; i <= n; i++) { const w = (i / n) * Math.PI * 2, cx = Math.cos(w), cz = Math.sin(w); low.push(this.s.corner(x + cx * r0, y0, z + cz * r0, cx, 0, cz, ...m)); high.push(this.s.corner(x + cx * r1, y1, z + cz * r1, cx, 0, cz, ...m)); }
    for (let i = 0; i < n; i++) { this.s.tri(low[i]!, high[i]!, high[i + 1]!); this.s.tri(low[i]!, high[i + 1]!, low[i + 1]!); }
    if (cap) { const t: number[] = []; for (let i = 0; i < n; i++) { const w = (i / n) * Math.PI * 2; t.push(this.s.corner(x + Math.cos(w) * r1, y1, z + Math.sin(w) * r1, 0, 1, 0, ...m)); } for (let i = 1; i + 1 < n; i++) this.s.tri(t[0]!, t[i + 1]!, t[i]!); }
    return this;
  }
  /** A body out of oval rings from the bottom up: height, half its width, half its depth, how far forward. Round all over, with no edge between two rings. */
  loft(rings: readonly (readonly [number, number, number, number?])[], c: Tone, rough: number, kind: number, n: number): this {
    const m = this.more(c, rough, kind), v = rings.map(([y, rx, rz, z = 0], j) => {
      const a = rings[Math.max(0, j - 1)]!, b = rings[Math.min(rings.length - 1, j + 1)]!, lean = -(b[1] - a[1]) / Math.max(1e-3, b[0] - a[0]);
      return Array.from({ length: n + 1 }, (_, i) => { const w = (i / n) * Math.PI * 2, d = new THREE.Vector3(Math.cos(w) / rx, 0, Math.sin(w) / rz).normalize().setY(THREE.MathUtils.clamp(lean, -1.5, 1.5)).normalize(); return this.s.corner(Math.cos(w) * rx, y, z + Math.sin(w) * rz, d.x, d.y, d.z, ...m); });
    });
    for (let j = 0; j + 1 < v.length; j++) for (let i = 0; i < n; i++) { this.s.tri(v[j]![i]!, v[j + 1]![i]!, v[j + 1]![i + 1]!); this.s.tri(v[j]![i]!, v[j + 1]![i + 1]!, v[j]![i + 1]!); }
    return this;
  }
  /** A thin rod with three sides from one place to another. */
  rod(a: readonly [number, number, number], b: readonly [number, number, number], r: number, c: Tone, rough: number, kind: number = LOOK.plain): this {
    const m = this.more(c, rough, kind), A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), to = B.clone().sub(A).normalize(), u = new THREE.Vector3().crossVectors(to, Math.abs(to.x) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize(), v = new THREE.Vector3().crossVectors(to, u);
    const P = (o: THREE.Vector3, i: number) => { const w = (i / 3) * Math.PI * 2; return o.clone().addScaledVector(u, Math.cos(w) * r).addScaledVector(v, Math.sin(w) * r).toArray(); };
    for (let i = 0; i < 3; i++) this.s.face([P(A, i), P(A, i + 1), P(B, i + 1), P(B, i)], ...m);
    return this;
  }
  /** A round tube along a path, smooth all the way round; `inner`: the colour of the side that looks to the middle of a closed ring. */
  tube(path: readonly (readonly [number, number, number])[], r: number, n: number, c: Tone, rough: number, kind: number = LOOK.plain, metal = 0, inner: Tone | null = null): this {
    const P = path.map((p) => new THREE.Vector3(...p)), closed = !!inner, N = P.length, mid = P.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(N), m = this.more(c, rough, kind, metal), pale = inner ? this.more(inner, 0.45, LOOK.plain, 0.6) : m;
    const at = (i: number) => (closed ? P[(i + N) % N]! : P[Math.min(N - 1, Math.max(0, i))]!), v: number[][] = [];
    for (let i = 0; i < (closed ? N + 1 : N); i++) {
      const to = at(i + 1).clone().sub(at(i - 1)).normalize(), u = closed ? at(i).clone().sub(mid).normalize() : new THREE.Vector3().crossVectors(to, Math.abs(to.x) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize(), w = new THREE.Vector3().crossVectors(to, u);
      v.push(Array.from({ length: n + 1 }, (_, k) => { const a = (k / n) * Math.PI * 2, d = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a)), p = at(i).clone().addScaledVector(d, r); return this.s.corner(p.x, p.y, p.z, d.x, d.y, d.z, ...(inner && Math.cos(a) < -0.5 ? pale : m)); }));
    }
    for (let i = 0; i + 1 < v.length; i++) for (let k = 0; k < n; k++) { this.s.tri(v[i]![k]!, v[i]![k + 1]!, v[i + 1]![k + 1]!); this.s.tri(v[i]![k]!, v[i + 1]![k + 1]!, v[i + 1]![k]!); }
    return this;
  }
  /** A side view (length, height), as wide as `w`, its rim pulled in by `tuck`. */
  side(points: readonly [number, number][], w: number, tuck: number, c: Tone, rough: number, kind: number): this {
    const m = this.more(c, rough, kind), n = points.length;
    for (const s of [1, -1]) { const v = points.map(([l, h]) => this.s.corner(s * (w / 2 - tuck * h), h, l, s, 0.15, 0, ...m)); for (let i = 1; i + 1 < n; i++) if (s > 0) this.s.tri(v[0]!, v[i + 1]!, v[i]!); else this.s.tri(v[0]!, v[i]!, v[i + 1]!); }
    for (let i = 0; i < n; i++) { const a = points[i]!, b = points[(i + 1) % n]!, wa = w / 2 - tuck * a[1], wb = w / 2 - tuck * b[1]; this.s.face([[-wa, a[1], a[0]], [wa, a[1], a[0]], [wb, b[1], b[0]], [-wb, b[1], b[0]]], ...m); }
    return this;
  }
  /** Half a ball on the flat, `r` wide and `h` high. */
  bowl(x: number, y: number, z: number, r: number, h: number, c: Tone, rough: number, n = 14, rows = 4, kind: number = LOOK.plain): this {
    const m = this.more(c, rough, kind), v: number[][] = [];
    for (let j = 0; j <= rows; j++) { const a = (j / rows) * 0.5 * Math.PI, row: number[] = []; for (let i = 0; i <= n; i++) { const w = (i / n) * Math.PI * 2, k = Math.cos(a), up = (Math.sin(a) * r) / h, l = Math.hypot(k, up); row.push(this.s.corner(x + Math.cos(w) * k * r, y + Math.sin(a) * h, z + Math.sin(w) * k * r, (Math.cos(w) * k) / l, up / l, (Math.sin(w) * k) / l, ...m)); } v.push(row); }
    for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) { this.s.tri(v[j]![i]!, v[j + 1]![i]!, v[j + 1]![i + 1]!); this.s.tri(v[j]![i]!, v[j + 1]![i + 1]!, v[j]![i + 1]!); }
    return this;
  }
  /** A flat round plate that looks to the south. */
  disc(x: number, y: number, z: number, r: number, c: Tone, n = 16, kind: number = LOOK.plain): this { const m = this.more(c, 0.6, kind), v: number[] = []; for (let i = 0; i < n; i++) { const w = (i / n) * Math.PI * 2; v.push(this.s.corner(x + Math.cos(w) * r, y + Math.sin(w) * r, z, 0, 0, 1, ...m)); } for (let i = 1; i + 1 < n; i++) this.s.tri(v[0]!, v[i]!, v[i + 1]!); return this; }
  /** A flat rectangle that looks to the south, `w` wide and `h` high. */
  plate(x: number, y: number, z: number, w: number, h: number, c: Tone, rough = 0.7, kind: number = LOOK.plain, note = 0): this { this.s.face([[x - w / 2, y - h / 2, z], [x + w / 2, y - h / 2, z], [x + w / 2, y + h / 2, z], [x - w / 2, y + h / 2, z]], ...this.more(c, rough, kind, note / 255)); return this; }
  /** A flat rectangle that looks up, `w` wide and `d` deep. */
  top(x: number, y: number, z: number, w: number, d: number, c: Tone, rough = 0.7, kind: number = LOOK.plain): this { this.s.face([[x - w / 2, y, z + d / 2], [x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2], [x - w / 2, y, z - d / 2]], ...this.more(c, rough, kind)); return this; }
  /** A wheel: a drum that lies across, from `x0` to `x1`. */
  wheel(x0: number, x1: number, y: number, z: number, r: number, c: Tone, n = 8, rough = 0.9): this {
    const m = this.more(c, rough, LOOK.plain), at = (x: number, i: number) => { const w = (i / n) * Math.PI * 2; return [x, y + Math.sin(w) * r, z + Math.cos(w) * r]; };
    for (let i = 0; i < n; i++) this.s.face([at(x0, i), at(x1, i), at(x1, i + 1), at(x0, i + 1)], ...m);
    this.s.face(Array.from({ length: n }, (_, i) => at(x0, i)), ...m);
    this.s.face(Array.from({ length: n }, (_, i) => at(x1, n - i)), ...m);
    return this;
  }
  /** Colours are kept as the models have them: 0..1, linear. */
  done(): THREE.BufferGeometry { return this.s.geometry(); }
}

const DARK = linear('#2a2d30'), GREEN = linear('#2f4a3a'), STEEL = linear('#8e9396'), GREY = linear('#9a9c98');
const WHITE: Tone = [1, 1, 1];

/**
 * A parked car across a crossing or from the air: a rounded body with a bonnet, a cabin of glass between painted
 * pillars, a curved roof, wheels in dark arches, lights. As big as the car in the file, for a fifth of its corners.
 * `plain`: for the far end of the street, where a car is a few points wide.
 */
export function farCar(plain = false): THREE.BufferGeometry {
  const s = new Solid({ tone: 4, look: 4 }), look = (c: Tone, rough: number, kind: number) => [[...c, 1], [rough * 255, 0, kind, 0]];
  const paint = look(WHITE, 0.4, LOOK.paint), glass = look(linear('#14181c'), 0.2, LOOK.glass), tyre = look(linear('#0f1011'), 0.95, LOOK.wheel), rim = look(linear('#8b9094'), 0.45, LOOK.wheel), under = look(linear('#0c0d0e'), 0.95, LOOK.plain);
  type P = readonly [number, number, number];
  const V = (p: P) => new THREE.Vector3(...p);
  /** A flat piece, turned so that it looks away from the middle of the car. */
  const flat = (q: readonly P[], m: number[][], from: P = [0, 0.7, 0]) => { const n = V(q[1]!).sub(V(q[0]!)).cross(V(q[2]!).sub(V(q[0]!))); s.face(n.dot(V(q[0]!).sub(V(from))) < 0 ? [...q].reverse() : q, ...m); };
  /** Rings from the back to the front, each from the car's left to its right: one smooth skin. */
  const skin = (rings: P[][], m: number[][]) => {
    const at = (i: number, k: number) => V(rings[Math.min(rings.length - 1, Math.max(0, i))]![Math.min(rings[0]!.length - 1, Math.max(0, k))]!);
    const v = rings.map((r, i) => r.map((p, k) => { const n = at(i + 1, k).sub(at(i - 1, k)).cross(at(i, k + 1).sub(at(i, k - 1))).normalize(); return s.corner(p[0], p[1], p[2], n.x, n.y, n.z, ...m); }));
    for (let i = 0; i + 1 < v.length; i++) for (let k = 0; k + 1 < v[0]!.length; k++) { const [a, b, c, d] = [v[i]![k]!, v[i]![k + 1]!, v[i + 1]![k + 1]!, v[i + 1]![k]!]; s.tri(a, d, c); s.tri(a, c, b); }
  };
  // Where along the car (z), half its width there, how high its deck lies there.
  const body: P[] = plain ? [[-2.12, 0.78, 0.86], [-1.7, 0.9, 0.95], [1.1, 0.9, 0.93], [2.14, 0.72, 0.66]] : [[-2.13, 0.72, 0.8], [-2.0, 0.85, 0.92], [-1.3, 0.905, 0.965], [0.2, 0.905, 0.945], [1.15, 0.89, 0.92], [1.8, 0.85, 0.8], [2.05, 0.77, 0.7], [2.16, 0.6, 0.6]];
  const ring = ([z, w, top]: P): P[] => { const half: [number, number][] = plain ? [[w * 0.96, 0.22], [w, top - 0.12], [w * 0.84, top]] : [[w * 0.95, 0.2], [w, 0.5], [w * 0.985, top - 0.09], [w * 0.87, top]]; return [...half.map(([x, y]): P => [-x, y, z]), [0, top + 0.03, z], ...half.reverse().map(([x, y]): P => [x, y, z])]; };
  skin(body.map(ring), paint);
  for (const z of [0, body.length - 1]) flat(ring(body[z]!), paint);
  // The cabin: glass on four sides, set a little into the painted pillars that carry the roof.
  const low = 0.95, high = 1.38, back = -1.93, front = 1.12, b2 = -1.5, f2 = 0.28, wl = 0.8, wh = 0.62;
  for (const x of [-1, 1]) {
    flat([[x * wl, low, back + 0.12], [x * wl, low, front - 0.2], [x * wh, high, f2 - 0.06], [x * wh, high, b2 + 0.08]], glass);
    if (plain) continue;
    const pillar = (a: number, b: number, c: number, d: number) => flat([[x * (wl + 0.012), low, a], [x * (wl + 0.012), low, b], [x * (wh + 0.012), high, d], [x * (wh + 0.012), high, c]], paint);
    pillar(front - 0.24, front - 0.06, f2 - 0.08, f2 + 0.02); pillar(-0.42, -0.32, -0.42, -0.33); pillar(back + 0.02, back + 0.36, b2 - 0.02, b2 + 0.16);
    flat([[x * 0.93, 0.93, 0.72], [x * 1.05, 0.95, 0.7], [x * 1.05, 1.06, 0.7], [x * 0.93, 1.06, 0.72]], paint, [0, 1, 3]);
    flat([[x * 0.93, 1.06, 0.72], [x * 1.05, 1.06, 0.7], [x * 1.04, 1.03, 0.86], [x * 0.93, 1.03, 0.86]], paint);
  }
  flat([[-wl, low - 0.02, front], [wl, low - 0.02, front], [wh, high + 0.015, f2], [-wh, high + 0.015, f2]], glass);
  flat([[-wl, low - 0.02, back], [wl, low - 0.02, back], [wh, high + 0.015, b2], [-wh, high + 0.015, b2]], glass);
  const roof = (z: number, y: number, w: number): P[] => (plain ? [[-w, y - 0.05, z], [0, y, z], [w, y - 0.05, z]] : [[-w, y - 0.075, z], [-w * 0.84, y - 0.02, z], [0, y, z], [w * 0.84, y - 0.02, z], [w, y - 0.075, z]]);
  skin(plain ? [roof(b2 - 0.08, 1.44, wh), roof(f2 + 0.03, 1.44, wh)] : [roof(b2 - 0.1, 1.435, wh), roof(-1, 1.475, wh + 0.015), roof(-0.3, 1.48, wh + 0.015), roof(f2 + 0.04, 1.435, wh)], paint);
  // Wheels: a dark arch, the tyre that reaches the ground, a bright rim.
  const round = (x: number, z: number, r: number, m: number[][], n: number, y = 0.32) => flat(Array.from({ length: n }, (_, i): P => { const w = (i / n) * Math.PI * 2 + 0.2; return [x, y + Math.sin(w) * r, z + Math.cos(w) * r]; }), m);
  for (const x of [-1, 1]) for (const z of [-1.33, 1.33]) { round(x * 0.914, z, 0.36, tyre, plain ? 6 : 10, 0.36); if (!plain) round(x * 0.922, z, 0.215, rim, 8); }
  flat([[-0.8, 0.2, -2.05], [0.8, 0.2, -2.05], [0.8, 0.2, 2.02], [-0.8, 0.2, 2.02]], under);
  if (!plain) for (const x of [-1, 1]) {
    flat([[x * 0.5, 0.66, 2.155], [x * 0.74, 0.7, 2.07], [x * 0.75, 0.6, 2.09], [x * 0.55, 0.56, 2.17]], look(linear('#d5dade'), 0.3, LOOK.head));
    flat([[x * 0.46, 0.8, -2.145], [x * 0.725, 0.8, -2.14], [x * 0.73, 0.64, -2.14], [x * 0.5, 0.66, -2.145]], look(linear('#7d1512'), 0.35, LOOK.tail));
  }
  return s.geometry();
}
/** Somebody a street away: legs, a coat, arms, a head. The person in the file takes over nearer by. */
export function farPerson(walking: boolean): THREE.BufferGeometry {
  const s = new Shape(), step = walking ? 0.2 : 0.03, W: Tone = [1, 1, 1];
  for (const k of [1, -1]) {
    // A leg from hip to knee to ankle, a shoe, and an arm that swings the other way.
    s.rod([k * 0.08, 0.86, 0], [k * 0.085, 0.47, k * step * 0.6], 0.088, W, 0.9, LOOK.trousers).rod([k * 0.085, 0.49, k * step * 0.6], [k * 0.085, 0.06, k * step], 0.068, W, 0.9, LOOK.trousers).box(k * 0.09, 0.04, k * step + 0.05, 0.085, 0.08, 0.24, linear('#2a2522'), 0.9);
    s.rod([k * 0.185, 1.4, 0], [k * 0.22, 1.12, -k * step * 0.35], 0.056, W, 0.9, LOOK.cloth).rod([k * 0.22, 1.14, -k * step * 0.35], [k * 0.205, 0.84, -k * step * 0.7 + 0.05], 0.046, W, 0.9, LOOK.cloth);
  }
  s.loft([[0.76, 0.165, 0.115], [1.02, 0.15, 0.105], [1.3, 0.195, 0.12], [1.42, 0.17, 0.1], [1.49, 0.06, 0.06]], W, 0.9, LOOK.cloth, 8);
  return s.loft([[1.46, 0.05, 0.055], [1.53, 0.066, 0.08], [1.6, 0.077, 0.095], [1.66, 0.074, 0.092]], W, 0.8, LOOK.skin, 7).loft([[1.58, 0.083, 0.098, -0.022], [1.67, 0.088, 0.105, -0.012], [1.73, 0.05, 0.062, -0.005], [1.745, 0.004, 0.004, -0.005]], W, 0.9, LOOK.hair, 7).done();
}
/** A round table with three chairs under a parasol, as cafés put out in summer. The cloth has the colour of its own. */
export function cafe(): THREE.BufferGeometry {
  const s = new Shape(), wood = linear('#9a7450'), iron = linear('#2c2f31'), W: Tone = [1, 1, 1];
  s.pole(0, 0, 0.06, 0, 0.27, 0.25, linear('#7d7a74'), 10).pole(0, 0.06, 2.62, 0, 0.024, 0.02, linear('#c9c4b8'), 6).pole(0, 0.71, 0.74, 0, 0.36, 0.36, wood, 14);
  s.pole(0, 2.02, 2.2, 0, 1.33, 1.3, W, 8, 0.95, LOOK.cloth, 0, false).pole(0, 2.2, 2.6, 0, 1.3, 0.12, W, 8, 0.95, LOOK.cloth).pole(0, 2.6, 2.68, 0, 0.13, 0.03, W, 8, 0.95, LOOK.cloth);
  for (const w of [0.4, 2.5, 4.6]) {
    const x = Math.cos(w) * 0.74, z = Math.sin(w) * 0.74, bx = Math.cos(w) * 0.94, bz = Math.sin(w) * 0.94, along = Math.abs(Math.cos(w)) > 0.7;
    s.box(x, 0.45, z, 0.4, 0.035, 0.4, wood, 0.8).box(bx, 0.72, bz, along ? 0.035 : 0.4, 0.26, along ? 0.4 : 0.035, wood, 0.8);
    for (const a of [-0.17, 0.17]) for (const b of [-0.17, 0.17]) s.box(x + a, 0.22, z + b, 0.028, 0.44, 0.028, iron, 0.6);
  }
  return s.done();
}
/** The same table seen from the air: the parasol, the top and the chairs, for a third of the corners. */
export function farCafe(): THREE.BufferGeometry {
  const s = new Shape(), wood = linear('#9a7450'), W: Tone = [1, 1, 1];
  s.pole(0, 0, 2.2, 0, 0.03, 0.03, linear('#c9c4b8'), 3, 0.6, LOOK.plain, 0, false).pole(0, 0.7, 0.74, 0, 0.36, 0.36, wood, 6);
  s.pole(0, 2.02, 2.2, 0, 1.33, 1.3, W, 8, 0.95, LOOK.cloth, 0, false).pole(0, 2.2, 2.66, 0, 1.3, 0.04, W, 8, 0.95, LOOK.cloth, 0, false);
  for (const w of [0.4, 2.5, 4.6]) { const x = Math.cos(w), z = Math.sin(w), along = Math.abs(x) > 0.7; s.box(x * 0.74, 0.3, z * 0.74, 0.36, 0.34, 0.36, wood, 0.8).box(x * 0.94, 0.66, z * 0.94, along ? 0.04 : 0.4, 0.38, along ? 0.4 : 0.04, wood, 0.8); }
  return s.done();
}
/**
 * A city bicycle across a street: round wheels with a pale rim, a frame of round tubes that takes the light, mudguards,
 * a chain guard, a rack, a saddle and a curved bar. As big as the one in the file, for an eighth of its corners.
 */
export function airBike(): THREE.BufferGeometry {
  type P = [number, number, number];
  const s = new Shape(), tyre = linear('#131415'), steel = linear('#c4c8ca'), brown = linear('#3a281d'), W: Tone = [1, 1, 1], paint = (r: number, ...p: P[]) => s.tube(p, r, 5, W, 0.35, LOOK.paint, 0.2), metal = (r: number, ...p: P[]) => s.tube(p, r, 4, steel, 0.4, LOOK.plain, 0.7);
  const arc = (z: number, r: number, from: number, to: number, n: number, end = false): P[] => Array.from({ length: n }, (_, i): P => { const w = from + ((to - from) * i) / (end ? n - 1 : n); return [0, 0.345 + Math.sin(w) * r, z + Math.cos(w) * r]; }), T = Math.PI * 2;
  for (const z of [-0.54, 0.54]) s.tube(arc(z, 0.322, 0, T, 22), 0.021, 4, tyre, 0.9, LOOK.plain, 0, steel).tube([[-0.04, 0.345, z], [0.04, 0.345, z]], 0.024, 5, steel, 0.4, LOOK.plain, 0.7);
  s.tube(arc(-0.54, 0.362, 0.35, 2.9, 9, true), 0.017, 3, W, 0.4, LOOK.paint).tube(arc(0.54, 0.362, 0.75, 3.1, 8, true), 0.017, 3, W, 0.4, LOOK.paint);
  // Seat tube, top tube, down tube, head, the two pairs of stays, the fork.
  paint(0.018, [0, 0.3, -0.06], [0, 0.78, -0.24]); paint(0.017, [0, 0.76, -0.23], [0, 0.82, 0.33]); paint(0.02, [0, 0.3, -0.06], [0, 0.72, 0.35]); paint(0.022, [0, 0.67, 0.365], [0, 0.88, 0.315]);
  for (const x of [-0.05, 0.05]) { paint(0.011, [x * 0.4, 0.75, -0.235], [x, 0.345, -0.54]); paint(0.012, [x, 0.72, 0.36], [x, 0.5, 0.42], [x, 0.345, 0.54]); }
  s.box(0.055, 0.325, -0.3, 0.02, 0.09, 0.5, W, 0.4, LOOK.paint).box(0.09, 0.2, -0.09, 0.09, 0.025, 0.07, tyre, 0.8).box(-0.09, 0.4, -0.03, 0.09, 0.025, 0.07, tyre, 0.8);
  metal(0.013, [0, 0.77, -0.236], [0, 0.9, -0.28]); metal(0.014, [0, 0.87, 0.32], [0, 1.0, 0.3]);
  metal(0.011, [-0.27, 1.02, 0.08], [-0.24, 1.04, 0.24], [-0.09, 1.02, 0.34], [0, 1.0, 0.33], [0.09, 1.02, 0.34], [0.24, 1.04, 0.24], [0.27, 1.02, 0.08]);
  for (const x of [-0.272, 0.272]) s.tube([[x, 1.02, 0.12], [x, 1.018, 0.01]], 0.017, 4, brown, 0.8);
  s.side([[-0.44, 0.89], [-0.44, 0.945], [-0.3, 0.935], [-0.16, 0.945], [-0.13, 0.915]], 0.2, 0.05, brown, 0.7, LOOK.plain);
  for (const x of [-0.055, 0.055]) metal(0.006, [x, 0.75, -0.32], [x, 0.75, -0.86]);
  for (const z of [-0.45, -0.65, -0.85]) s.box(0, 0.75, z, 0.11, 0.008, 0.02, steel, 0.4, LOOK.plain, 0.7);
  metal(0.006, [0.05, 0.345, -0.54], [0.055, 0.75, -0.72]);
  return s.box(0, 0.8, 0.43, 0.07, 0.07, 0.06, tyre, 0.5).box(0, 0.62, -0.905, 0.05, 0.05, 0.02, linear('#8a1512'), 0.4).done();
}
/** A bicycle from the air: two wheels, a frame, a bar and a saddle, each a few thin rods. As long as the one in the file. */
export function farBike(): THREE.BufferGeometry {
  const s = new Shape(), tyre = linear('#17181a'), W: Tone = [1, 1, 1];
  for (const z of [-0.53, 0.53]) { const at = (i: number): [number, number, number] => { const w = (i / 10) * Math.PI * 2; return [0, 0.34 + Math.sin(w) * 0.32, z + Math.cos(w) * 0.32]; }; for (let i = 0; i < 10; i++) s.rod(at(i), at(i + 1), 0.028, tyre, 0.9); }
  s.rod([0, 0.34, -0.53], [0, 0.82, -0.2], 0.026, W, 0.4, LOOK.paint).rod([0, 0.34, 0.53], [0, 0.98, 0.36], 0.026, W, 0.4, LOOK.paint).rod([0, 0.76, -0.2], [0, 0.8, 0.4], 0.026, W, 0.4, LOOK.paint).rod([0, 0.3, -0.1], [0, 0.78, 0.4], 0.026, W, 0.4, LOOK.paint);
  s.rod([-0.28, 0.99, 0.32], [0.28, 0.99, 0.32], 0.022, tyre, 0.7).rod([0, 0.88, -0.36], [0, 0.88, -0.1], 0.07, linear('#2b211b'), 0.8);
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
/**
 * An iron post with a short arm toward +x and a ball of milk glass under a small iron cap at its end, so it is seen lit from the air too. The lamp hangs over (0.9 from the post, 0)
 * at `h`; what is above half a metre is moved up with the lamp's own height (crowd.ts), so the foot keeps its size.
 */
export function post(h: number): THREE.BufferGeometry {
  const iron = linear('#262d2c'), s = new Shape().pole(-0.9, 0, 0.12, 0, 0.17, 0.16, iron, 12).pole(-0.9, 0.12, 0.45, 0, 0.115, 0.085, iron, 12).pole(-0.9, 0.45, h + 0.62, 0, 0.066, 0.045, iron, 10).pole(-0.9, h + 0.62, h + 0.72, 0, 0.06, 0.02, iron, 8);
  s.box(-0.42, h + 0.5, 0, 0.96, 0.05, 0.05, iron, 0.5).box(-0.68, h + 0.36, 0, 0.4, 0.035, 0.035, iron, 0.5).pole(0, h + 0.26, h + 0.52, 0, 0.03, 0.03, iron, 6);
  const glass = linear('#e9e4d6'), ball = Array.from({ length: 8 }, (_, i): [number, number, number] => { const a = -1.42 + i * 0.335; return [h - 0.03 + 0.27 * Math.sin(a), 0.27 * Math.cos(a), 0.27 * Math.cos(a)]; });
  s.loft(ball, glass, 0.4, LOOK.glow, 14);
  return s.pole(0, h + 0.19, h + 0.24, 0, 0.17, 0.13, iron, 12).pole(0, h + 0.24, h + 0.3, 0, 0.13, 0.05, iron, 10).done();
}
export function parkLamp(h: number): THREE.BufferGeometry { return new Shape().pole(0, 0, h - 0.45, 0, 0.06, 0.045, linear('#2b3230'), 10).pole(0, h - 0.45, h - 0.08, 0, 0.1, 0.17, linear('#e9e4d6'), 12, 0.4, LOOK.glow).pole(0, h - 0.08, h + 0.06, 0, 0.27, 0.06, linear('#2b3230'), 14).done(); }
export function lampStandIn(): THREE.BufferGeometry { return new Shape().pole(0, -0.3, 0, 0, 0.29, 0.1, linear('#3a4043'), 8).pole(0, -0.38, -0.3, 0, 0.19, 0.19, linear('#e9e4d6'), 8, 0.4, LOOK.glow).done(); }
/** A round bush of leafy twigs: flat pieces of the leaf picture, turned every way, over a dark core. One metre high. */
export function bush(n: number): THREE.BufferGeometry {
  const s = new Solid({ tone: 4, look: 4, uv: 2 }), c = linear('#4b5430'), more = (k: number) => [[k, k, k, 1], [240, 0, LOOK.leaf, 0]], N = 6, heart = n < 30 ? 0.8 : 1; // from far off few twigs hide its middle: it is smaller there
  const id: number[][] = [];
  for (let j = 0; j <= N; j++) { const row: number[] = [], v = (j / N) * Math.PI; for (let i = 0; i <= N * 2; i++) { const w = (i / (N * 2)) * Math.PI * 2, k = heart * (0.25 + 0.04 * Math.sin(w * 3 + j)); row.push(s.corner(Math.sin(v) * Math.cos(w) * k, 0.3 + Math.cos(v) * k, Math.sin(v) * Math.sin(w) * k, Math.sin(v) * Math.cos(w), Math.cos(v), Math.sin(v) * Math.sin(w), [...c, 1], [240, 0, LOOK.plain, 0], [0, 0])); } id.push(row); }
  for (let j = 0; j < N; j++) for (let i = 0; i < N * 2; i++) { const p = id[j]![i]!, q = id[j]![i + 1]!, d = id[j + 1]![i]!, e = id[j + 1]![i + 1]!; if (j) s.tri(p, q, e); if (j < N - 1) s.tri(p, e, d); }
  for (let i = 0; i < n; i++) {
    const up = 1 - 1.75 * ((i + 0.5) / n), w = i * 2.39996, r = Math.sqrt(Math.max(0, 1 - up * up)), d = new THREE.Vector3(Math.cos(w) * r, up, Math.sin(w) * r).normalize(), size = (0.34 + 0.1 * chance(i, 3)) * (n < 30 ? 1.4 : 1); // few twigs are larger ones, or its dark middle shows from the air
    // Each twig points out and up, and is turned about its own way.
    const way = d.clone().multiplyScalar(0.8).add(new THREE.Vector3(0, 0.55, 0)).normalize(), side = new THREE.Vector3().crossVectors(way, new THREE.Vector3(Math.cos(i * 1.7), 0.2, Math.sin(i * 1.7))).normalize(), at = d.clone().multiplyScalar(0.27).add(new THREE.Vector3(0, 0.34, 0)), q = Math.floor(chance(i, 9) * 4), u0 = (q % 2) * 0.5, v0 = q > 1 ? 0.5 : 0, k = 0.72 + 0.4 * Math.max(0, up);
    const v = ([[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const).map(([x, y]) => { const p = at.clone().addScaledVector(side, x * size).addScaledVector(way, y * size); return s.corner(p.x, Math.max(-0.02, p.y), p.z, d.x, Math.max(0.15, d.y), d.z, ...more(k * (0.7 + 0.45 * y)), [u0 + (x + 0.5) * 0.5, v0 + y * 0.5]); });
    s.tri(v[0]!, v[1]!, v[2]!); s.tri(v[0]!, v[2]!, v[3]!);
  }
  return s.geometry();
}
/** 2.2 m of clipped hedge: a dark box with `n` leafy twigs on its sides and top. Pieces in a row close up to one hedge. */
export function hedge(n: number): THREE.BufferGeometry {
  const s = new Solid({ tone: 4, look: 4, uv: 2 }), L = 1.12, H = 1.12, D = 0.31, sides: [area: number, at: (a: number, b: number) => number[], out: number[]][] = [
    [2 * L * H, (a, b) => [a * L, b * H, D], [0, 0, 1]], [2 * L * H, (a, b) => [a * L, b * H, -D], [0, 0, -1]], [4 * L * D, (a, b) => [a * L, H, (b * 2 - 1) * D], [0, 1, 0]], [2 * D * H, (a, b) => [L, b * H, a * D], [1, 0, 0]], [2 * D * H, (a, b) => [-L, b * H, a * D], [-1, 0, 0]],
  ], all = sides.reduce((v, q) => v + q[0], 0);
  s.box(0, H / 2, 0, L, H / 2, D, 1, 0, [[...linear(n > 100 ? '#2f3522' : '#434a33'), 1], [240, 0, LOOK.plain, 0], [0, 0]]);
  for (let i = 0; i < n; i++) {
    let v = ((i + 0.5) / n) * all, k = 0;
    while (v > sides[k]![0]) v -= sides[k++]![0];
    const [px, py, pz] = sides[k]![1](chance(i, 5) * 2 - 1, Math.sqrt(chance(i, 6))) as [number, number, number], d = new THREE.Vector3(...(sides[k]![2] as [number, number, number])), size = (n > 100 ? 0.27 : 0.4) * (0.8 + 0.4 * chance(i, 7));
    const way = d.clone().multiplyScalar(0.5).add(new THREE.Vector3(chance(i, 8) - 0.5, 0.55 * chance(i, 9), chance(i, 10) - 0.5)).normalize(), side = new THREE.Vector3().crossVectors(way, d.y ? new THREE.Vector3(Math.cos(i), 0, Math.sin(i)) : new THREE.Vector3(d.z, 0.4 - 0.8 * chance(i, 11), d.x)).normalize();
    const q = Math.floor(chance(i, 12) * 4), u0 = (q % 2) * 0.5, v0 = q > 1 ? 0.5 : 0, tone = d.y ? 1.05 : 0.8 + 0.4 * (py / H), at = new THREE.Vector3(px, py, pz).addScaledVector(d, -0.05);
    const c = ([[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const).map(([x, y]) => { const p = at.clone().addScaledVector(side, x * size).addScaledVector(way, y * size); return s.corner(p.x, Math.max(0.01, p.y), p.z, d.x, d.y || 0.3, d.z, [tone * (0.75 + 0.35 * y), tone * (0.75 + 0.35 * y), tone * (0.75 + 0.35 * y), 1], [240, 0, LOOK.leaf, 0], [u0 + (x + 0.5) * 0.5, v0 + y * 0.5]); });
    s.tri(c[0]!, c[1]!, c[2]!); s.tri(c[0]!, c[2]!, c[3]!);
  }
  return s.geometry();
}
/** A picnic table 1.8 m long with a bench on each side. */
export function table(): THREE.BufferGeometry {
  const s = new Shape(), wood = linear('#8d7459'), old = linear('#77624c');
  for (let k = 0; k < 5; k++) s.box(0, 0.73, (k - 2) * 0.15, 1.8, 0.035, 0.138, k % 2 ? wood : old, 0.85);
  for (const z of [-0.68, 0.68]) for (const o of [-0.075, 0.075]) s.box(0, 0.44, z + o, 1.8, 0.035, 0.138, o > 0 ? wood : old, 0.85);
  for (const x of [-0.62, 0.62]) { s.box(x, 0.39, 0, 0.07, 0.07, 1.5, old, 0.9).box(x, 0.68, 0, 0.07, 0.07, 0.7, old, 0.9); for (const z of [-0.3, 0.3]) s.box(x, 0.36, z, 0.08, 0.72, 0.08, old, 0.9); for (const z of [-0.68, 0.68]) s.box(x, 0.21, z, 0.08, 0.42, 0.08, old, 0.9); }
  return s.done();
}
/** An open shelter: four posts, beams and a roof of grey metal sheets with their standing seams and a dark edge. Side by side they make a long one. */
export function shelter(): THREE.BufferGeometry {
  const s = new Shape(), post2 = linear('#b9b4a8'), roof = linear('#8f8e89'), seam = linear('#aeada7'), edge = linear('#5d5a55');
  for (const x of [-1.42, 1.42]) for (const z of [-1.42, 1.42]) s.box(x, 1.2, z, 0.1, 2.4, 0.1, post2, 0.8);
  for (const z of [-1.42, 0, 1.42]) s.box(0, 2.42, z, 3, 0.14, 0.07, post2, 0.8);
  for (const x of [-1.42, 1.42]) s.box(x, 2.3, 0, 0.07, 0.12, 2.9, post2, 0.8);
  // Seen from a window above, a bare pale slab is a white hole in the yard: seams and an edge say what it is.
  s.box(0, 2.53, 0, 3.02, 0.08, 3.02, roof, 0.75);
  for (let i = 0; i < 6; i++) s.box(-1.25 + i * 0.5, 2.59, 0, 0.05, 0.05, 3.02, seam, 0.6);
  for (const z of [-1.5, 1.5]) s.box(0, 2.52, z, 3.04, 0.16, 0.06, edge, 0.7);
  return s.done();
}
/** A roof light in the ground: a white dome on a low frame. */
export function dome(): THREE.BufferGeometry {
  return new Shape().box(0, 0.14, 0, 1.24, 0.28, 1.24, linear('#a9aaa6'), 0.8).bowl(0, 0.28, 0, 0.56, 0.34, linear('#e3e5e2'), 0.45).done();
}
export function pine(n: number): THREE.BufferGeometry { const s = new Shape().pole(0, 0, 0.3, 0, 0.022, 0.018, linear('#5a4636'), 6), c = linear('#33452f'); for (let k = 0; k < 6; k++) { const y = 0.16 + k * 0.135; s.pole(0, y, y + 0.24 - k * 0.012, 0, 0.21 - k * 0.032, 0.012, [c[0] * (0.7 + k * 0.08), c[1] * (0.7 + k * 0.08), c[2] * (0.7 + k * 0.08)], n, 0.95, LOOK.leaf, 0, false); } return s.done(); }
/** A bare tree in a few strokes, one metre high: only until the grown ones have come. */
export function treeStandIn(): THREE.BufferGeometry { const s = new Shape().pole(0, 0, 0.72, 0, 0.016, 0.006, linear('#4a3d34'), 6, 0.95, LOOK.plain, 0, false); return s.done(); }

/**
 * Makes a person ready for the crowd's shader, which catches everybody in another step: marks the hands in `look.w`, so
 * the legs never pull them along (the arms keep the way they were made: pulled any other way they tear the clothes); darkens what the body itself keeps the light from; and rounds the facings of the models with few corners again.
 */
export function ready(g: THREE.BufferGeometry, round = false): THREE.BufferGeometry {
  const p = g.getAttribute('position'), look = g.getAttribute('look'), tone = g.getAttribute('tone'), kind = (i: number) => Math.round(look.getZ(i)), step = THREE.MathUtils.smoothstep;
  const at = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    at.fromBufferAttribute(p, i);
    const k = kind(i), x = Math.abs(at.x), hand = k === LOOK.skin && at.y < 1.2;
    look.setW(i, hand ? 255 : 0);
    // Between the legs, under the arms, under the chin and toward the hem less of the sky is seen.
    const shade = k === LOOK.trousers ? (0.62 + 0.38 * step(x, 0.02, 0.13)) * (0.8 + 0.2 * step(0.9 - at.y, 0.0, 0.16)) : k === LOOK.cloth ? (0.8 + 0.2 * step(at.y, 0.75, 1.3)) * (1 - 0.26 * step(x, 0.12, 0.16) * step(0.215 - x, 0, 0.03) * step(1.34 - at.y, 0, 0.1)) : k === LOOK.skin && at.y > 1.2 && at.y < 1.53 ? 0.72 : 1;
    if (shade < 1) tone.setXYZ(i, tone.getX(i) * shade, tone.getY(i) * shade, tone.getZ(i) * shade);
  }
  if (round && g.index) {
    const sums = new Map<string, THREE.Vector3>(), key = (i: number) => `${Math.round(p.getX(i) * 500)},${Math.round(p.getY(i) * 500)},${Math.round(p.getZ(i) * 500)},${kind(i)}`, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), normal = g.getAttribute('normal');
    for (let t = 0; t < g.index.count; t += 3) { const v = [0, 1, 2].map((q) => g.index!.getX(t + q)); a.fromBufferAttribute(p, v[0]!); b.fromBufferAttribute(p, v[1]!).sub(a); c.fromBufferAttribute(p, v[2]!).sub(a); b.cross(c); for (const i of v) { const k = key(i), s = sums.get(k); if (s) s.add(b); else sums.set(k, b.clone()); } }
    for (let i = 0; i < p.count; i++) if (kind(i) === LOOK.cloth || kind(i) === LOOK.trousers) { const s = sums.get(key(i)); if (s && s.lengthSq() > 1e-12) { b.copy(s).normalize(); normal.setXYZ(i, b.x, b.y, b.z); } }
  }
  return g;
}

// ---------- bins, a keypad post and what stands in a yard (docs/STREET.md "Shop fronts and signs")
// Each in two forms: as seen from a window across, and for a handful of corners from far off.

const BLACK = linear('#0b0c0d'), PALE = linear('#c9cbc6'), SAND = linear('#c3ab7c');
/** Shades of the thing's own colour. */
const OWN: Tone = [1, 1, 1], OWN_DIM: Tone = [0.8, 0.8, 0.8];

/** A waste basket on a post: a tapered basket with a dark mouth under a small hood. */
export function litter(far = false): THREE.BufferGeometry {
  const s = new Shape();
  if (far) return s.pole(0, 0, 0.6, -0.04, 0.04, 0.04, DARK, 3, 0.6, LOOK.plain, 0, false).pole(0, 0.52, 0.98, 0, 0.18, 0.24, OWN, 4, 0.6, TINT, 0, false).pole(0, 1.08, 1.18, 0, 0.26, 0.08, OWN_DIM, 4, 0.6, TINT).done();
  s.pole(0, 0, 1.13, -0.21, 0.035, 0.035, DARK, 6, 0.5, LOOK.plain, 0.4, false).box(0, 0.76, -0.19, 0.08, 0.06, 0.06, DARK, 0.6);
  s.pole(0, 0.5, 0.97, 0.02, 0.165, 0.21, OWN, 12, 0.6, TINT, 0, false).pole(0, 0.95, 1.0, 0.02, 0.225, 0.225, OWN_DIM, 12, 0.5, TINT, 0, false);
  // What is in it is dark, and the hood stands clear over it: the gap between them is the mouth.
  s.pole(0, 0.95, 0.956, 0.02, 0.212, 0.212, BLACK, 12, 0.95);
  return s.loft([[1.1, 0.24, 0.24, 0.02], [1.16, 0.19, 0.19, 0.02], [1.19, 0.01, 0.01, 0.02]], OWN_DIM, 0.5, TINT, 12).done();
}
/** A recycling container, 1.2 m square and 1.6 high: a grey body, a coloured lid, and a mouth in front, round or a slot. */
export function container(slot: boolean, far = false): THREE.BufferGeometry {
  const s = new Shape(), body = linear('#8b908e');
  if (far) {
    s.box(0, 0.72, 0, 1.16, 1.44, 1.16, body, 0.7).box(0, 1.52, 0, 1.2, 0.16, 1.2, OWN, 0.5, TINT);
    return s.plate(0, slot ? 1.2 : 1.14, 0.583, slot ? 0.66 : 0.3, slot ? 0.12 : 0.3, BLACK, 0.95).done();
  }
  s.box(0, 0.05, 0, 1.02, 0.1, 1.02, DARK, 0.9).box(0, 0.76, 0, 1.14, 1.32, 1.14, body, 0.7);
  s.box(0, 1.47, 0, 1.2, 0.1, 1.2, OWN, 0.5, TINT).box(0, 1.55, 0, 0.92, 0.06, 0.92, OWN_DIM, 0.5, TINT).box(0, 1.6, 0, 0.18, 0.04, 0.07, DARK, 0.6);
  if (slot) s.plate(0, 1.2, 0.574, 0.76, 0.22, OWN, 0.6, TINT).plate(0, 1.2, 0.577, 0.62, 0.08, BLACK, 0.95);
  else s.disc(0, 1.14, 0.574, 0.21, OWN, 14, TINT).disc(0, 1.14, 0.577, 0.14, BLACK, 14);
  return s.plate(0, 0.66, 0.574, 0.44, 0.3, PALE, 0.6).plate(0, 0.74, 0.577, 0.32, 0.06, OWN, 0.6, TINT).done();
}
/** A wheeled yard bin: wider at the top, a sloped lid, two wheels at the back and a grip over them. */
export function wheelie(far = false): THREE.BufferGeometry {
  const s = new Shape(), tyre = linear('#141516');
  if (far) return s.side([[-0.31, 1.07], [-0.21, 0.12], [0.24, 0.03], [0.32, 1.01]], 0.52, -0.03, OWN, 0.6, TINT).side([[-0.24, 0.2], [-0.33, 0.01], [-0.15, 0.01]], 0.56, 0, tyre, 0.9, LOOK.plain).done();
  // Side views go round: back top, back foot, front foot, front top.
  s.side([[-0.29, 0.97], [-0.2, 0.12], [0.24, 0.03], [0.31, 0.97]], 0.5, -0.04, OWN_DIM, 0.6, TINT).side([[-0.34, 1.08], [-0.34, 0.97], [0.34, 0.97], [0.34, 1.02]], 0.6, 0, OWN, 0.45, TINT);
  for (const k of [-1, 1]) s.wheel(k * 0.29 - 0.03, k * 0.29 + 0.03, 0.1, -0.24, 0.1, tyre).rod([k * 0.22, 1.02, -0.32], [k * 0.22, 1.05, -0.39], 0.016, DARK, 0.6);
  return s.rod([-0.25, 1.05, -0.39], [0.25, 1.05, -0.39], 0.018, DARK, 0.6).done();
}
/** Where the keys of the post's pad are: the three across, the lowest row and from row to row, metres. */
export const READER_KEYS = { x: [-0.036, 0, 0.036], y: 1.235, rise: 0.033 } as const;
/** A post with a keypad for a drive: twelve keys with their digits, a field for a tag with a wave on it, and a small green light. */
export function reader(far = false): THREE.BufferGeometry {
  const s = new Shape();
  if (far) return s.pole(0, 0, 1.2, 0, 0.045, 0.045, OWN_DIM, 3, 0.5, TINT, 0, false).pole(0, 1.2, 1.46, 0, 0.09, 0.09, OWN, 4, 0.5, TINT).done();
  s.box(0, 0.01, 0, 0.18, 0.02, 0.18, DARK, 0.8).box(0, 0.61, 0, 0.07, 1.2, 0.07, OWN_DIM, 0.5, TINT);
  s.box(0, 1.33, 0, 0.16, 0.26, 0.07, OWN, 0.5, TINT).box(0, 1.475, 0.01, 0.18, 0.03, 0.11, DARK, 0.5).plate(0, 1.325, 0.036, 0.13, 0.22, BLACK, 0.5);
  // Which key it is goes with each (the second number of its look, where the others have their metal): crowd.ts writes its digit.
  for (let row = 0; row < 4; row++) for (const [col, x] of READER_KEYS.x.entries()) s.plate(x, READER_KEYS.y + row * READER_KEYS.rise, 0.037, 0.027, 0.024, PALE, 0.5, LOOK.key, (3 - row) * 3 + col);
  s.plate(-0.008, 1.395, 0.037, 0.082, 0.052, linear('#3c4449'), 0.4);
  for (let k = 0; k < 3; k++) s.plate(-0.022 + k * 0.014, 1.395, 0.038, 0.005, 0.014 + k * 0.012, PALE, 0.5);
  return s.plate(0.048, 1.42, 0.037, 0.012, 0.012, linear('#2ad08a'), 0.3, LOOK.head).done();
}
/** A planter a metre long: a box on two feet, a rim round dark soil, and low leafy mounds. */
export function planter(far = false): THREE.BufferGeometry {
  const s = new Shape(), leaf = [linear('#41602f'), linear('#587a3a'), linear('#35502c')];
  if (far) {
    s.box(0, 0.23, 0, 1, 0.46, 0.43, OWN, 0.9, TINT, 0, 'b');
    for (const [i, x] of [-0.3, 0, 0.3].entries()) s.bowl(x, 0.46, 0, 0.19, 0.2 + (i % 2) * 0.06, leaf[i]!, 0.95, 5, 1, LOOK.leaf);
    return s.done();
  }
  for (const x of [-0.38, 0.38]) s.box(x, 0.025, 0, 0.08, 0.05, 0.38, DARK, 0.9);
  s.box(0, 0.24, 0, 0.96, 0.38, 0.39, OWN_DIM, 0.9, TINT);
  for (const z of [-0.19, 0.19]) s.box(0, 0.45, z, 1, 0.05, 0.05, OWN, 0.8, TINT);
  for (const x of [-0.475, 0.475]) s.box(x, 0.45, 0, 0.05, 0.05, 0.33, OWN, 0.8, TINT);
  s.top(0, 0.445, 0, 0.91, 0.34, linear('#2e231a'), 0.95);
  [[-0.3, 0.01, 0.19, 0.18], [-0.07, -0.02, 0.2, 0.27], [0.16, 0.02, 0.19, 0.2], [0.34, -0.01, 0.15, 0.23]].forEach(([x, z, r, h], i) => s.bowl(x!, 0.44, z!, r!, h!, leaf[i % 3]!, 0.95, 6, 2, LOOK.leaf));
  return s.done();
}
/**
 * A clump of flowers 0.8 m wide: low leaves of the leaf picture and blooms over them, which take the thing's own
 * colour. It is drawn with the bushes' material (crowd.ts `wood`): in winter the blooms are gone and the leaves brown.
 */
export function flowers(far = false): THREE.BufferGeometry {
  const s = new Solid({ tone: 4, look: 4, uv: 2 }), leaves = far ? 5 : 22, blooms = far ? 7 : 24;
  for (let i = 0; i < leaves; i++) {
    const w = i * 2.39996, r = Math.sqrt((i + 0.5) / leaves), out = new THREE.Vector3(Math.cos(w), 0, Math.sin(w)), at = out.clone().multiplyScalar(0.2 * r);
    const way = out.clone().multiplyScalar(0.3 + 0.7 * r).add(new THREE.Vector3(0, 1.1 - 0.6 * r, 0)).normalize(), side = new THREE.Vector3(-out.z, 0, out.x), size = (far ? 0.34 : 0.22) * (0.85 + 0.3 * chance(i, 3)), q = Math.floor(chance(i, 9) * 4), u0 = (q % 2) * 0.5, v0 = q > 1 ? 0.5 : 0, k = 0.95 + 0.35 * chance(i, 5); // the green is the leaf picture's own, as on a bush
    const v = ([[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const).map(([x, y]) => { const p = at.clone().addScaledVector(side, x * size).addScaledVector(way, y * size), t = k * (0.75 + 0.35 * y); return s.corner(p.x, Math.max(0.005, p.y), p.z, out.x * 0.5, 0.85, out.z * 0.5, [t, t, t, 1], [240, 0, LOOK.leaf, 0], [u0 + (x + 0.5) * 0.5, v0 + y * 0.5]); });
    s.tri(v[0]!, v[1]!, v[2]!); s.tri(v[0]!, v[2]!, v[3]!);
  }
  for (let i = 0; i < blooms; i++) {
    const w = i * 2.39996 + 1.1, r = 0.34 * Math.sqrt((i + 0.5) / blooms), x = Math.cos(w) * r, z = Math.sin(w) * r, y = 0.34 - 0.3 * r + 0.08 * chance(i, 11), h = (far ? 0.075 : 0.045) * (0.8 + 0.4 * chance(i, 13)), k = 0.75 + 0.35 * chance(i, 17), lean = 0.3 * chance(i, 19);
    const v = ([[h, 0], [0, -h], [-h, 0], [0, h]] as const).map(([a, b]) => s.corner(x + a, y - lean * (a * Math.cos(w) + b * Math.sin(w)), z + b, 0, 1, 0, [k, k, k, 1], [200, 0, TINT, 0], [0, 0]));
    s.tri(v[0]!, v[1]!, v[2]!); s.tri(v[0]!, v[2]!, v[3]!);
  }
  return s.geometry();
}
/** A sandpit 1.5 m square: four boards, sand in it with a heap, and a board to sit on in two corners. */
export function sandpit(far = false): THREE.BufferGeometry {
  const s = new Shape();
  if (far) return s.box(0, 0.1, 0, 1.5, 0.2, 1.5, OWN, 0.9, TINT).top(0, 0.202, 0, 1.34, 1.34, SAND, 0.95).done();
  for (const k of [-0.71, 0.71]) s.box(0, 0.12, k, 1.5, 0.24, 0.08, OWN, 0.9, TINT, 0, 'b').box(k, 0.12, 0, 0.08, 0.24, 1.34, OWN_DIM, 0.9, TINT, 0, 'b');
  s.top(0, 0.16, 0, 1.36, 1.36, SAND, 0.95);
  for (const k of [-1, 1]) s.top(k * 0.55, 0.245, k * 0.55, 0.4, 0.4, OWN, 0.8, TINT);
  return s.bowl(0.18, 0.16, -0.14, 0.28, 0.13, SAND, 0.95, 5, 1).done();
}
/** A swing for two: a frame of two A-shaped ends and a beam, and two seats on chains. */
export function swing(far = false): THREE.BufferGeometry {
  const s = new Shape(), seat = linear('#2b2e31');
  for (const x of [-1.14, 1.14]) for (const z of [-0.6, 0.6]) s.rod([x, 0.05, z], [x, 2.12, 0], 0.052, OWN, 0.8, TINT);
  if (far) {
    s.rod([-1.2, 2.12, 0], [1.2, 2.12, 0], 0.055, OWN_DIM, 0.8, TINT);
    for (const x of [-0.48, 0.48]) s.plate(x, 1.3, 0, 0.03, 1.56, DARK, 0.6).top(x, 0.52, 0, 0.46, 0.2, seat, 0.7);
    return s.done();
  }
  s.box(0, 2.12, 0, 2.4, 0.1, 0.1, OWN_DIM, 0.8, TINT);
  for (const x of [-1.14, 1.14]) s.rod([x, 0.85, -0.36], [x, 0.85, 0.36], 0.035, OWN_DIM, 0.8, TINT);
  for (const x of [-0.48, 0.48]) { s.box(x, 0.5, 0, 0.46, 0.04, 0.18, seat, 0.7); for (const o of [-0.2, 0.2]) s.rod([x + o, 0.52, 0], [x + o, 2.08, 0], 0.012, STEEL, 0.5); }
  return s.done();
}
/** A small pergola, 2.5 by 1.9 m: four posts, two beams, rafters across them and a brace in each corner. */
export function pergola(far = false): THREE.BufferGeometry {
  const s = new Shape(), posts = [[-1.12, -0.75], [1.12, -0.75], [-1.12, 0.75], [1.12, 0.75]] as const;
  if (far) {
    for (const [x, z] of posts) s.rod([x, 0.07, z], [x, 2.24, z], 0.07, OWN_DIM, 0.85, TINT);
    for (const z of [-0.75, 0.75]) s.rod([-1.25, 2.26, z], [1.25, 2.26, z], 0.07, OWN, 0.85, TINT);
    for (let k = 0; k < 5; k++) s.top(-1.05 + k * 0.525, 2.38, 0, 0.08, 1.9, OWN, 0.85, TINT);
    return s.done();
  }
  for (const [x, z] of posts) s.box(x, 1.11, z, 0.11, 2.22, 0.11, OWN_DIM, 0.85, TINT).rod([x, 1.82, z], [x - Math.sign(x) * 0.38, 2.2, z], 0.035, OWN_DIM, 0.85, TINT);
  for (const z of [-0.75, 0.75]) s.box(0, 2.24, z, 2.5, 0.12, 0.09, OWN, 0.85, TINT);
  for (let k = 0; k < 6; k++) s.box(-1.1 + k * 0.44, 2.34, 0, 0.06, 0.08, 1.9, OWN, 0.85, TINT);
  return s.done();
}
