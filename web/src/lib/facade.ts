/**
 * The building's outside, as pure rules (docs/BUILDING.md "How it is drawn"): which way each wall faces, the window
 * bays along every edge, the entrance (on the wall the camera first sees), which windows are the home's and which are
 * lit at night, the parapet's inner line, the soft contact shadow round the building's foot, its shadow from the sun,
 * and the lowest height the camera may fly at over the building. The engine (engine/building.ts) turns these into
 * meshes and one per-window table the wall shader reads.
 */
import { BAY_M, enuToPlan, pointInRing, windowBays, type P2 } from './building';

/** The low wall round a flat roof, metres above the eaves, and its thickness. */
export const PARAPET_M = 0.9;
export const PARAPET_T = 0.3;
/** About this share of the windows is lit at night, each at 40..100 % (the home's own windows are always lit). */
export const LIT_SHARE = 0.3;
export const LIT_MIN = 0.4;

/** What a bay of wall holds on one floor (the B channel of the window table, engine/building.ts). */
export const CELL = { window: 0, blank: 1, entrance: 2, shop: 3 } as const;

/** Twice the signed area of a ring in plan x and z. */
export function signedArea2(ring: P2[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

/**
 * The ring turned so that, walking from each point to the next, the outside of the building (the street for the
 * outline, the courtyard for a hole) is on the left: (-dz, dx) of every edge then points away from the building's
 * inside, the way its wall faces.
 */
export function facing(ring: P2[], hole: boolean): P2[] {
  const a = signedArea2(ring);
  // With a positive area the left of each edge, (-dz, dx), points into the ring; with a negative one, out of it.
  const outsideLeft = a < 0;
  return outsideLeft !== hole ? ring.slice() : ring.slice().reverse();
}

/** The outward normal (x, z) of the edge a→b in a ring turned by `facing`. */
export function edgeNormal(a: P2, b: P2): P2 {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1;
  return [-dz / len, dx / len];
}

/**
 * The ring moved `d` metres along each wall's outward normal (negative: into the building), corners mitred and the
 * mitre kept to `maxMiter` times `d` so a sharp corner can't shoot out. For a ring turned by `facing`.
 */
export function offsetRing(ring: P2[], d: number, maxMiter = 3): P2[] {
  const n = ring.length;
  return ring.map((p, i) => {
    const prev = ring[(i + n - 1) % n]!, next = ring[(i + 1) % n]!;
    const n0 = edgeNormal(prev, p), n1 = edgeNormal(p, next);
    let mx = n0[0] + n1[0], mz = n0[1] + n1[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) return [p[0] + n0[0] * d, p[1] + n0[1] * d];
    mx /= ml; mz /= ml;
    const cos = mx * n0[0] + mz * n0[1];
    const k = Math.min(maxMiter, 1 / Math.max(cos, 1e-6));
    return [p[0] + mx * d * k, p[1] + mz * d * k];
  });
}

/** One wall of the building: its ring, ends, length, window bays and where its bays start in the window table. */
export type FacadeEdge = { ring: number; a: P2; b: P2; length: number; bays: number; u0: number };
export type Facade = {
  /** Rings turned by `facing`: the outline first, then the courtyards. */
  rings: P2[][];
  edges: FacadeEdge[];
  /** Columns in the window table: every edge's bays, and one blank column for an edge too short for a window. */
  columns: number;
  /** The entrance: the middle bay of the street wall the camera first sees (else the longest), on the ground floor. */
  entrance: { edge: number; column: number } | null;
};

/**
 * The walls of an outline and its courtyards, each with its bays laid end to end in one table. `toward`: the way
 * (x, z) the building view's camera looks from; the entrance goes on the long street wall facing it best (a wall's
 * length times how square it faces the camera), else on the longest street wall.
 */
export function facadeOf(outline: P2[], holes: P2[][] = [], toward?: P2): Facade {
  const rings = [facing(outline, false), ...holes.map((h) => facing(h, true))];
  const edges: FacadeEdge[] = [];
  let u = 0;
  rings.forEach((ring, r) => {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 1e-3) continue;
      const bays = windowBays(length);
      edges.push({ ring: r, a, b, length, bays, u0: u });
      u += Math.max(1, bays);
    }
  });
  const tl = toward ? Math.hypot(toward[0], toward[1]) : 0;
  const score = (e: FacadeEdge) => {
    if (!tl) return e.length;
    const n = edgeNormal(e.a, e.b);
    return e.length * Math.max(0, (n[0] * toward![0] + n[1] * toward![1]) / tl);
  };
  let entrance: Facade['entrance'] = null;
  let best = 0;
  edges.forEach((e, i) => {
    // A door needs a wall of three bays or more; on a smaller building any wall with a window will do.
    if (e.ring !== 0 || e.bays < 1) return;
    const sc = score(e) * (e.bays >= 3 ? 1 : 0.25);
    if (sc > best) { best = sc; entrance = { edge: i, column: e.u0 + Math.floor(e.bays / 2) }; }
  });
  if (!entrance) edges.forEach((e, i) => {
    if (e.ring === 0 && e.bays >= 1 && e.length > best) { best = e.length; entrance = { edge: i, column: e.u0 + Math.floor(e.bays / 2) }; }
  });
  return { rings, edges, columns: Math.max(1, u), entrance };
}

/** A whole number 0..2^32-1 from a few, the same in every browser (no floats in between). */
export function hash32(...n: number[]): number {
  let h = 0x811c9dc5;
  for (const v of n) {
    h = Math.imul(h ^ (v | 0), 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
  }
  return h >>> 0;
}

/** A number for the building, from its outline: the same building lights the same windows every night. */
export function buildingSeed(outline: P2[]): number {
  return hash32(...outline.flatMap(([x, z]) => [Math.round(x * 100), Math.round(z * 100)]));
}

/** How bright one window is at night: 0 (dark) for about 70 % of them, else 0.4..1. */
export function windowLight(column: number, floor: number, seed: number): number {
  const h = hash32(seed, column, floor);
  const pick = (h & 0xffff) / 0x10000;
  if (pick >= LIT_SHARE) return 0;
  return LIT_MIN + (1 - LIT_MIN) * ((h >>> 16) / 0x10000);
}

/** A window's own look by day, 0..1: how much sky its glass shows against curtains and blinds. */
export function windowTone(column: number, floor: number, seed: number): number {
  return (hash32(seed ^ 0x5bd1e995, column, floor) >>> 8) / 0x1000000;
}

/** The middle of bay `i` of an edge, on the plan. */
export function bayMiddle(e: FacadeEdge, i: number): P2 {
  const t = (i + 0.5) / Math.max(1, e.bays);
  return [e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t];
}

/**
 * The window columns that are the home's own: the bays whose middle lies within `margin` metres (about one bay) of
 * the home's rooms. Only these get the accent glass and are always lit at night; the rest of the home's floor is
 * the neighbours'.
 */
export function homeColumns(f: Facade, rooms: P2[][], margin = BAY_M + 0.5): Set<number> {
  const out = new Set<number>();
  const shapes = rooms.filter((r) => r.length >= 3);
  if (!shapes.length) return out;
  for (const e of f.edges) for (let i = 0; i < e.bays; i++) {
    const p = bayMiddle(e, i);
    if (shapes.some((r) => outsideBy(p, r) <= margin)) out.add(e.u0 + i);
  }
  return out;
}

/**
 * The window table: one RGBA texel per bay and floor. R: how bright it is lit at night (0..255), G: its tone by day,
 * B: what the bay holds (`CELL`), A: 255 for the home's own windows (on `homeFloor`, in `home` columns), else 0.
 * Row 0 is the ground floor. The home's windows are always lit; without `home` the whole home floor counts as it.
 */
export function windowTable(f: Facade, levels: number, seed: number, homeFloor = -1, home?: ReadonlySet<number>): Uint8Array {
  const w = f.columns, data = new Uint8Array(w * levels * 4);
  const kind = new Uint8Array(w).fill(CELL.blank);
  for (const e of f.edges) for (let i = 0; i < e.bays; i++) kind[e.u0 + i] = CELL.window;
  for (let floor = 0; floor < levels; floor++) for (let c = 0; c < w; c++) {
    let k: number = kind[c]!;
    if (floor === 0 && k === CELL.window) k = f.entrance?.column === c ? CELL.entrance : CELL.shop;
    const mine = floor === homeFloor && (!home || home.has(c));
    const lit = mine ? 1 : windowLight(c, floor, seed);
    data.set([Math.round(lit * 255), Math.round(windowTone(c, floor, seed) * 255), k, mine ? 255 : 0], (floor * w + c) * 4);
  }
  return data;
}

/** The share of an edge length that one bay is wide (bays fill the edge exactly). */
export const bayWidth = (e: FacadeEdge) => (e.bays ? e.length / e.bays : e.length);

// ---------- ground and flight ----------

function segDist(p: P2, a: P2, b: P2): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}

/** How far a plan point is outside the building, metres: 0 inside its walls; a courtyard counts as outside. */
export function outsideBy(p: P2, outline: P2[], holes: P2[][] = []): number {
  const inHole = holes.some((h) => pointInRing(p, h));
  if (pointInRing(p, outline) && !inHole) return 0;
  let d = Infinity;
  for (const ring of [outline, ...holes]) for (let i = 0; i < ring.length; i++) d = Math.min(d, segDist(p, ring[i]!, ring[(i + 1) % ring.length]!));
  return d;
}

/**
 * The lowest height the camera may be at over a plan point so it never passes through a wall: `margin` over the
 * walls' top above the building, falling away at 45° outside it, so a flight bends smoothly over the roof edge.
 */
export function flightFloor(p: P2, outline: P2[], holes: P2[][], top: number, margin = 2): number {
  return top + margin - outsideBy(p, outline, holes);
}

/** The contact shadow's falloff: (distance out as a share of its reach, darkness as a share of the darkest). */
export const CONTACT_STEPS: readonly [number, number][] = [[0, 1], [0.12, 0.74], [0.35, 0.36], [0.65, 0.1], [1, 0]];

/**
 * The soft shadow the building lays on the ground round its foot (contact shadow), as bands of a strip round every
 * wall: each ring moved out (into the street, or into the courtyard) by a share of `reach` metres, with its darkness
 * (`strength` at the wall, falling off as CONTACT_STEPS). Resolution-free: sharp at the wall foot from any distance.
 * Rings as `facing` turns them. Returns plan points (x, z), their alpha, and triangles.
 */
export function contactStrip(rings: P2[][], reach = 5, strength = 0.48): { points: P2[]; alpha: number[]; index: number[] } {
  const points: P2[] = [], alpha: number[] = [], index: number[] = [];
  for (const ring of rings) {
    const n = ring.length;
    if (n < 3) continue;
    const base = points.length;
    for (const [t, k] of CONTACT_STEPS) {
      for (const p of t === 0 ? ring : offsetRing(ring, t * reach, 2)) { points.push(p); alpha.push(strength * k); }
    }
    for (let s = 0; s < CONTACT_STEPS.length - 1; s++) for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = base + s * n + i, b = base + s * n + j, c = base + (s + 1) * n + j, d = base + (s + 1) * n + i;
      index.push(a, b, c, a, c, d);
    }
  }
  return { points, alpha, index };
}

/**
 * Where the sun's shadow of a point `height` metres up falls, as a plan offset (x, z) from its foot. The sun stands
 * where it most likely stood when the photo from above was taken: due south at about 50° up (a clear midday in the
 * summer, when aerials are flown), so the shadow matches the photo's own shadows and points north. `northDeg` turns
 * the plan as Site.northDeg does.
 */
export function sunShadowOffset(height: number, northDeg: number, elevationDeg = SHADOW_SUN.elevation, azimuthDeg = SHADOW_SUN.azimuth): P2 {
  const len = height / Math.tan((elevationDeg * Math.PI) / 180);
  // The shadow points away from the sun: azimuth + 180°, in east and north.
  const a = ((azimuthDeg + 180) * Math.PI) / 180;
  return enuToPlan([Math.sin(a) * len, Math.cos(a) * len], northDeg, [0, 0]);
}
/** The sun the photo's shadows are matched to (sunShadowOffset). */
export const SHADOW_SUN = { elevation: 50, azimuth: 180 } as const;

/** How far a plan point is inside the building from its nearest wall, metres; 0 outside (or in a courtyard). */
export function insideBy(p: P2, outline: P2[], holes: P2[][] = []): number {
  if (!pointInRing(p, outline) || holes.some((h) => pointInRing(p, h))) return 0;
  let d = Infinity;
  for (const ring of [outline, ...holes]) for (let i = 0; i < ring.length; i++) d = Math.min(d, segDist(p, ring[i]!, ring[(i + 1) % ring.length]!));
  return d;
}

/** Smooth value noise 0..1 on a 1-metre lattice (seeded), for the roof's gentle unevenness. */
export function valueNoise(x: number, z: number, seed: number): number {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const v = (i: number, j: number) => hash32(seed, i, j) / 0x100000000;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = v(xi, zi) + (v(xi + 1, zi) - v(xi, zi)) * sx;
  const b = v(xi, zi + 1) + (v(xi + 1, zi + 1) - v(xi, zi + 1)) * sx;
  return a + (b - a) * sz;
}

/** The parapet's shade reaches this far onto the roof, metres. */
export const ROOF_SHADE_M = 1.6;

/**
 * The flat roof's shading, `size`×`size` values 0..1 over the square `box` (1: as lit): darker in the corner the
 * parapet makes with the roof, and a faint unevenness of the roofing in patches of a few metres. 1 outside the roof.
 */
export function roofShade(outline: P2[], holes: P2[][], box: [number, number, number, number], size: number, seed: number): Float32Array {
  const out = new Float32Array(size * size);
  const [x0, z0, x1, z1] = box;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const p: P2 = [x0 + ((i + 0.5) / size) * (x1 - x0), z0 + ((j + 0.5) / size) * (z1 - z0)];
    const d = insideBy(p, outline, holes);
    if (d <= 0) { out[j * size + i] = 1; continue; }
    const t = Math.min(1, d / ROOF_SHADE_M);
    const corner = 1 - 0.38 * (1 - t * t * (3 - 2 * t));
    const patches = 1 + 0.07 * (valueNoise(p[0] / 7, p[1] / 7, seed) - 0.5) * 2 + 0.035 * (valueNoise(p[0] / 1.8, p[1] / 1.8, seed + 1) - 0.5) * 2;
    out[j * size + i] = Math.max(0, Math.min(1, corner * patches));
  }
  return out;
}

/** A texture's side for a roof or shadow over an outline of `points` corners: finer for simple shapes, never slow. */
export function shadeSize(points: number, max = 256, min = 96): number {
  return Math.max(min, Math.min(max, Math.round(max * Math.sqrt(40 / Math.max(1, points)))));
}

/** Bays laid at about this width: re-exported for the shader's frame sizes. */
export { BAY_M };

/**
 * Where the building stands on the plan square `box`, `size` texels a side (row 0 at min z): 255 inside its outline
 * and out of its courtyards, else 0. The home's glow is cut to it, so rooms drawn wider than the building never stick
 * out past its walls.
 */
export function footprintMask(outline: P2[], holes: P2[][], box: [number, number, number, number], size: number): Uint8Array {
  const out = new Uint8Array(size * size);
  const [x0, z0, x1, z1] = box;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const p: P2 = [x0 + ((i + 0.5) / size) * (x1 - x0), z0 + ((j + 0.5) / size) * (z1 - z0)];
    out[j * size + i] = pointInRing(p, outline) && !holes.some((h) => pointInRing(p, h)) ? 255 : 0;
  }
  return out;
}
