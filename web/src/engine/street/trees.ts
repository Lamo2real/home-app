/**
 * Trees in leaf, grown by code (docs/STREET.md "Trees, cars and small things"): a trunk, limbs that reach out of it, and
 * at the end of every limb a clump of leafy twigs. The clumps are what the eye reads as a tree: each is lit on its sunny
 * side and dark below, with gaps between them. Near, further off and far away are the same tree with fewer, bigger twigs,
 * so nothing jumps when one takes the other's place. Winter's bare trees come from a file (crowd.ts).
 */
import * as THREE from 'three';
import { LOOK } from './pack';
import { Solid, chance } from './solid';

export type TreeName = 'lime' | 'cherry';
type Clump = { at: THREE.Vector3; r: number; from: THREE.Vector3 };
/** How a kind grows, metres: how high, where the crown begins, how wide it is each way, how thick the trunk is, how many clumps. */
const KIND = {
  lime: { top: 14.9, base: 3.1, wide: 4.2, trunk: 0.23, clumps: 30, r: 1.42, seed: 11 },
  cherry: { top: 5.4, base: 1.55, wide: 2.8, trunk: 0.115, clumps: 19, r: 0.86, seed: 47 },
} as const;
/** The crown as one egg: how high its middle is, half its width, half its height. The shader dims the sun on its way through it. */
export const CROWN: Record<TreeName, [number, number, number]> = { lime: [8.9, 4.5, 6.6], cherry: [3.45, 3.0, 2.2] };

function clumps(name: TreeName): Clump[] {
  const K = KIND[name], out: Clump[] = [], n = K.clumps;
  for (let i = 0; i < n; i++) {
    const c = (k: number) => chance(K.seed, i, k), t = (i + 0.5) / n, turn = i * 2.39996 + (c(1) - 0.5) * 0.9;
    // The lime is an egg that is widest a third of the way up; the cherry an open umbrella.
    const round = name === 'lime' ? Math.sin(Math.PI * (0.2 + 0.68 * t)) ** 0.62 : Math.sin(Math.PI * (0.3 + 0.62 * t)) ** 0.8;
    const r = K.r * (0.72 + 0.5 * c(2)) * (name === 'lime' ? 1.04 - 0.16 * t : 1.05 - 0.2 * t), reach = Math.max(0, K.wide * round - r * 0.85) * (i % 4 === 3 ? 0.42 : 0.8 + 0.26 * c(3));
    const y = K.base + r * 0.55 + (K.top - K.base - r * 1.5) * (t + (c(4) - 0.5) * 0.1), at = new THREE.Vector3(Math.cos(turn) * reach, y, Math.sin(turn) * reach);
    const from = name === 'lime' ? Math.max(K.base * 0.72, y - reach * (0.55 + 0.35 * c(5)) - 0.4) : K.base * (0.78 + 0.34 * c(5));
    out.push({ at, r, from: new THREE.Vector3(0, Math.min(from, y), 0) });
  }
  return out;
}

/** Corners of a tapering tube through `points`; its bark runs up along it. */
function tube(s: Solid, points: THREE.Vector3[], r0: number, r1: number, n: number, dark: number): void {
  const rings: number[][] = [], way = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  let run = 0;
  points.forEach((p, i) => {
    way.subVectors(points[Math.min(points.length - 1, i + 1)]!, points[Math.max(0, i - 1)]!).normalize();
    a.set(1, 0, 0.3).cross(way).normalize(); b.crossVectors(way, a);
    if (i) run += p.distanceTo(points[i - 1]!);
    const r = r0 + (r1 - r0) * (i / (points.length - 1)), ring: number[] = [];
    for (let k = 0; k <= n; k++) { const w = (k / n) * Math.PI * 2, x = Math.cos(w), z = Math.sin(w), q = [a.x * x + b.x * z, a.y * x + b.y * z, a.z * x + b.z * z] as const; ring.push(s.corner(p.x + q[0] * r, p.y + q[1] * r, p.z + q[2] * r, q[0], q[1], q[2], [dark, dark, dark, 1], [240, 0, LOOK.bark, 0], [(k / n) * Math.max(1, Math.round(r0 * 6)), run * 0.7])); }
    rings.push(ring);
  });
  for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < n; k++) { const [p, q, u, v] = [rings[i]![k]!, rings[i]![k + 1]!, rings[i + 1]![k]!, rings[i + 1]![k + 1]!]; s.tri(p, v, u); s.tri(p, q, v); }
}

/** `fine`: 0 from close by, 1 across the street, 2 far away; 3 far away on a phone. */
export function leafyTree(name: TreeName, fine: 0 | 1 | 2 | 3): THREE.BufferGeometry {
  const K = KIND[name], s = new Solid({ tone: 4, look: 4, uv: 2 }), [mid, wide, tall] = CROWN[name], all = clumps(name), V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  // ---- wood: the trunk leans and bends a little; a limb leaves it, sags, and turns up toward the light
  const lean = (y: number) => { const t = y / K.top; return V(0.16 * K.trunk * 6 * Math.sin(t * 4.2), y, 0.13 * K.trunk * 6 * Math.sin(t * 5.3 + 1) - 0.13 * K.trunk * 6 * Math.sin(1)); };
  const up = name === 'lime' ? K.top * 0.84 : K.base * 1.2, sides = [9, 6, 3, 3][fine]!, steps = [7, 4, 1, 1][fine]!;
  tube(s, [V(0, -0.06, 0), ...Array.from({ length: steps }, (_, i) => lean(((i + 1) / steps) * up))], K.trunk * 1.15, K.trunk * (name === 'lime' ? 0.24 : 0.72), sides, 0.4);
  if (fine < 2) {
    tube(s, [V(0, -0.06, 0), lean(K.trunk * 2.6)], K.trunk * 1.75, K.trunk * 1.08, sides, 0.34); // the foot of the trunk
    all.forEach((c, i) => {
      const a = lean(c.from.y), b = c.at.clone(), m = a.clone().lerp(b, 0.52); m.y += (b.y - a.y) * -0.1; m.x += (chance(i, 31) - 0.5) * 0.3; m.z += (chance(i, 32) - 0.5) * 0.3;
      const thick = K.trunk * (0.3 + 0.16 * chance(i, 33));
      tube(s, [a, m, b], thick, thick * 0.26, fine ? 3 : 5, 0.36);
      if (!fine) for (let k = 0; k < 3; k++) { const w = i + k * 2.1, e = b.clone().add(V(Math.cos(w) * c.r * 0.62, c.r * (0.1 + 0.4 * chance(i, k, 34)), Math.sin(w) * c.r * 0.62)); tube(s, [m.clone().lerp(b, 0.3 + 0.2 * k), e], thick * 0.36, thick * 0.12, 3, 0.34); }
    });
  }
  // ---- leaves: twigs over the skin of every clump and some inside it
  const count = [58, 23, 4, 3][fine]!, size = [0.62, 0.92, 1.62, 1.95][fine]!, d = V(0, 0, 0), out = V(0, 0, 0), n = V(0, 0, 0), side = V(0, 0, 0), high = V(0, 0, 0), p = V(0, 0, 0);
  all.forEach((c, i) => {
    if (fine === 3 && i % 5 === 4) return;
    out.set(c.at.x / wide, (c.at.y - mid) / tall, c.at.z / wide); // from the middle of the crown to the clump
    // No two clumps are quite the same green, and those deep in the crown are darker.
    const warm = (chance(i, 41) - 0.5) * 0.3, light = (0.84 + 0.3 * chance(i, 42)) * (0.66 + 0.34 * Math.min(1, out.length())), off = chance(i, 43) * 6.28;
    for (let k = 0; k < count; k++) {
      const q = (z: number) => chance(K.seed, i, k, z), h = 1 - (2 * (k + 0.5)) / count, w = k * 2.39996 + off, flat = Math.sqrt(Math.max(0, 1 - h * h));
      d.set(Math.cos(w) * flat, h, Math.sin(w) * flat);
      if (fine > 1) d.addScaledVector(out, 0.7).normalize(); // far off only what looks outward is ever seen
      const deep = fine > 1 ? 0.62 : 0.5 + 0.5 * Math.sqrt(q(1)), S = size * c.r * (0.8 + 0.45 * q(2));
      // The twig's own way of facing is loose; the way it takes the light is the clump's and the crown's.
      n.set(d.x + (q(3) - 0.5) * 1.3, d.y + (q(4) - 0.5) * 1.3 + 0.15, d.z + (q(5) - 0.5) * 1.3).normalize();
      side.set(q(6) - 0.5, (q(7) - 0.5) * 0.7, q(8) - 0.5).cross(n).normalize(); high.crossVectors(n, side);
      p.copy(c.at).addScaledVector(d, c.r * deep); p.y -= c.r * 0.1 * (1 - h);
      const N = d.clone().multiplyScalar(0.74).addScaledVector(out, 0.5); N.y += 0.12; N.normalize();
      const shut = light * (0.42 + 0.58 * deep ** 1.6) * (0.62 + 0.38 * (0.5 + 0.5 * d.y)), cell = Math.floor(q(9) * 4), u0 = (cell % 2) * 0.5, v0 = cell > 1 ? 0.5 : 0;
      const v = ([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const).map(([a, b]) => s.corner(p.x + (side.x * a + high.x * b) * S, p.y + (side.y * a + high.y * b) * S, p.z + (side.z * a + high.z * b) * S, N.x, N.y, N.z, [shut * (1 + warm), shut, shut * (1 - warm * 0.6), 1], [240, 0, LOOK.leaf, 0], [u0 + (a + 0.5) * 0.5, v0 + (b + 0.5) * 0.5]));
      s.tri(v[0]!, v[1]!, v[2]!); s.tri(v[0]!, v[2]!, v[3]!);
    }
  });
  return s.geometry();
}

/**
 * Four twigs full of small leaves, drawn by code: the lowest leaves dark, the top ones light, a pale rib in each. Every
 * smaller size of it keeps as much leaf as the big one, or far trees would thin out to a ragged net.
 */
export function leafSheet(): THREE.DataTexture {
  const n = 512, half = n / 2, d = new Uint8Array(n * n * 4);
  for (let i = 0; i < d.length; i += 4) { d[i] = 84; d[i + 1] = 101; d[i + 2] = 50; }
  const dot = (x: number, y: number, c: readonly number[], X: number, Y: number) => { if (x < X + 2 || y < Y + 2 || x > X + half - 3 || y > Y + half - 3) return; const o = ((y | 0) * n + (x | 0)) * 4; d[o] = c[0]!; d[o + 1] = c[1]!; d[o + 2] = c[2]!; d[o + 3] = 255; };
  for (let cell = 0; cell < 4; cell++) {
    const X = (cell % 2) * half, Y = cell > 1 ? half : 0, twig = (x0: number, y0: number, x1: number, y1: number, w: number) => { for (let t = 0; t <= 1; t += 0.004) for (let q = -w; q <= w; q += 0.5) dot(x0 + (x1 - x0) * t + q, y0 + (y1 - y0) * t, [74, 62, 46], X, Y); };
    for (let k = 0; k < 7; k++) { const a = chance(cell, k, 1) * 6.28; twig(X + half / 2, Y + half / 2, X + half / 2 + Math.cos(a) * 88, Y + half / 2 + Math.sin(a) * 88, 1); }
    const many = 260;
    for (let k = 0; k < many; k++) {
      const c = (q: number) => chance(cell, k, q), a = c(2) * 6.28, lobes = 0.92 + 0.12 * Math.sin(a * 3 + cell * 2) + 0.07 * Math.sin(a * 7 + cell), r = c(3) ** 0.62 * 108 * lobes, x = X + half / 2 + Math.cos(a) * r, y = Y + half / 2 + Math.sin(a) * r;
      const way = a + (c(4) - 0.5) * 2.2, L = 7.5 + 4 * c(5), W = L * (0.56 + 0.2 * c(6)), ux = Math.cos(way), uy = Math.sin(way), rise = 0.6 + 0.52 * (k / many) + 0.14 * (c(7) - 0.5), hue = (c(8) - 0.5) * 22;
      for (let u = -1; u <= 1; u += 0.07) for (let v = -1; v <= 1; v += 0.1) {
        const edge = Math.sqrt(1 - u * u) * (1 - 0.32 * u);
        if (Math.abs(v) > edge) continue;
        const rib = Math.abs(v) < 0.09 ? 1.16 : v > 0 ? 1.05 : 0.93, l = rise * rib * (Math.abs(v) > edge - 0.12 ? 0.86 : 1);
        dot(x + ux * u * L - uy * v * W, y + uy * u * L + ux * v * W, [Math.min(255, (100 + hue) * l), Math.min(255, 121 * l), Math.min(255, (59 - hue * 0.3) * l)], X, Y);
      }
    }
  }
  const mips: { data: Uint8Array; width: number; height: number }[] = [{ data: d, width: n, height: n }], CUT = 0.42 * 255, share = (m: Uint8Array, k: number) => { let c = 0; for (let i = 3; i < m.length; i += 4) if (m[i]! * k > CUT) c++; return (c * 4) / m.length; }, want = share(d, 1);
  let raw = d;
  for (let w = half; w >= 1; w >>= 1) {
    const m = new Uint8Array(w * w * 4), W = w * 2;
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) for (let q = 0; q < 4; q++) { const o = (y * 2 * W + x * 2) * 4 + q; m[(y * w + x) * 4 + q] = (raw[o]! + raw[o + 4]! + raw[o + W * 4]! + raw[o + W * 4 + 4]! + 2) >> 2; }
    let lo = 0.5, hi = 4;
    for (let q = 0; q < 9; q++) { const k = (lo + hi) / 2; if (share(m, k) > want) hi = k; else lo = k; }
    const out = m.slice();
    for (let i = 3; i < out.length; i += 4) out[i] = Math.min(255, out[i]! * hi);
    mips.push({ data: out, width: w, height: w }); raw = m;
  }
  const t = new THREE.DataTexture(d, n, n);
  t.mipmaps = mips; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}
