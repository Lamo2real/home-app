/**
 * Trees grown by code (docs/STREET.md "Trees, cars and small things"): a trunk, a few limbs, thinner branches out of the
 * limbs, and at the end of every branch a tuft of sprays, each a small twig with its leaves. Between the tufts the
 * branches and the sky show through. Near, further off and far away are the same tree with fewer, bigger sprays, so
 * nothing jumps when one takes the other's place. In winter the sprays carry no leaves: the same tree, bare.
 */
import * as THREE from 'three';
import { LOOK } from './pack';
import { Solid, chance } from './solid';

export type TreeName = 'lime' | 'cherry';
type Tuft = { at: THREE.Vector3; r: number };
/** How a kind grows, metres: how high, where the crown begins, how wide it is each way, how thick the trunk is, how many limbs and tufts, how big a tuft is. */
const KIND = {
  lime: { top: 14.9, base: 3.0, wide: 4.3, trunk: 0.23, limbs: 9, tufts: 44, r: 1.12, seed: 11 },
  cherry: { top: 5.4, base: 1.6, wide: 2.8, trunk: 0.115, limbs: 6, tufts: 30, r: 0.66, seed: 47 },
} as const;
/** The crown as one egg: how high its middle is, half its width, half its height. The shader dims the sun on its way through it. */
export const CROWN: Record<TreeName, [number, number, number]> = { lime: [8.9, 4.5, 6.6], cherry: [3.45, 3.0, 2.2] };

/** Where the tufts are: over the skin of an uneven egg, and every fourth one inside it. */
function tufts(name: TreeName): Tuft[] {
  const K = KIND[name], out: Tuft[] = [], n = K.tufts, lime = name === 'lime';
  for (let i = 0; i < n; i++) {
    const c = (k: number) => chance(K.seed, i, k), t = (i + 0.5) / n, turn = i * 2.39996 + (c(1) - 0.5) * 1.1;
    // The lime is an egg that is widest a third of the way up; the cherry an open umbrella. Neither is round: some sides reach further.
    const round = (lime ? Math.sin(Math.PI * (0.2 + 0.72 * t)) ** 0.7 : Math.sin(Math.PI * (0.3 + 0.62 * t)) ** 0.8) * (0.9 + 0.13 * Math.sin(turn * 2 + t * 5) + 0.07 * Math.sin(turn * 5));
    const r = K.r * (0.72 + 0.5 * c(2)), reach = Math.max(0, K.wide * round - r * 0.7) * (i % 4 === 3 ? 0.45 : 0.84 + 0.24 * c(3));
    out.push({ at: new THREE.Vector3(Math.cos(turn) * reach, K.base + r * 0.6 + (K.top - K.base - r * 1.7) * Math.min(1, Math.max(0, t + (c(4) - 0.5) * 0.12)), Math.sin(turn) * reach), r });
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
export function grownTree(name: TreeName, fine: 0 | 1 | 2 | 3): THREE.BufferGeometry {
  const K = KIND[name], s = new Solid({ tone: 4, look: 4, uv: 2 }), [mid, wide, tall] = CROWN[name], all = tufts(name), lime = name === 'lime', V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  // ---- wood: the trunk leans and bends a little; a limb leaves it, sags, and turns up toward the light; branches leave the limbs
  const lean = (y: number) => { const t = y / K.top; return V(0.96 * K.trunk * Math.sin(t * 4.2), y, 0.78 * K.trunk * (Math.sin(t * 5.3 + 1) - Math.sin(1))); };
  const up = lime ? K.top * 0.86 : K.base * 1.25, sides = [9, 6, 3, 3][fine]!, steps = [7, 4, 1, 1][fine]!;
  tube(s, [V(0, -0.06, 0), ...Array.from({ length: steps }, (_, i) => lean(((i + 1) / steps) * up))], K.trunk * 1.15, K.trunk * (lime ? 0.2 : 0.7), sides, 0.4);
  if (fine < 2) {
    tube(s, [V(0, -0.06, 0), lean(K.trunk * 2.6)], K.trunk * 1.75, K.trunk * 1.08, sides, 0.34); // the foot of the trunk
    const limbs = Array.from({ length: K.limbs }, (_, i) => {
      const t = (i + 0.4) / K.limbs, w = i * 2.39996 + 0.5, c = (k: number) => chance(K.seed, i, k, 7), h = lime ? K.base * 0.82 + (K.top * 0.66 - K.base) * t : K.base * (0.8 + 0.4 * t), a = lean(h);
      const reach = K.wide * (lime ? 0.66 * Math.sin(Math.PI * (0.3 + 0.6 * t)) : 0.62) * (0.85 + 0.3 * c(1)), rise = lime ? reach * (0.75 + 0.5 * c(2)) + 0.6 : reach * (0.5 + 0.5 * c(2)) + 0.5;
      const at = (q: number, off = 0) => V(a.x + Math.cos(w + off) * reach * q, a.y + rise * (0.65 * q + 0.35 * q * q), a.z + Math.sin(w + off) * reach * q);
      const line = [a, at(0.34, 0.09 * (c(3) - 0.5)), at(0.68, 0.3 * (c(4) - 0.5)), at(1)];
      tube(s, fine ? [line[0]!, line[2]!, line[3]!] : line, K.trunk * (lime ? 0.5 - 0.2 * t : 0.56), K.trunk * 0.14, fine ? 3 : 6, 0.31);
      return line;
    });
    all.forEach((c, i) => {
      // A branch comes from the nearest place on a limb, or on the trunk, that lies lower than its tuft.
      let from = lean(Math.min(up, Math.max(K.base * 0.9, c.at.y - c.at.length() * 0.12))), best = from.distanceTo(c.at) * (lime ? 1.15 : 1.5);
      for (const l of limbs) for (let k = 1; k < 4; k++) { const d = l[k]!.distanceTo(c.at) + Math.max(0, l[k]!.y - c.at.y) * 2; if (d < best) { best = d; from = l[k]!; } }
      const thick = K.trunk * (0.13 + 0.07 * chance(i, 33)), m = from.clone().lerp(c.at, 0.5); m.y -= best * 0.06; m.x += (chance(i, 31) - 0.5) * 0.25; m.z += (chance(i, 32) - 0.5) * 0.25;
      tube(s, fine ? [from, c.at] : [from, m, c.at], thick, thick * 0.4, fine ? 3 : 4, 0.29);
      if (!fine) for (let k = 0; k < 3; k++) { const w = i + k * 2.1; tube(s, [m.clone().lerp(c.at, 0.25 + 0.25 * k), c.at.clone().add(V(Math.cos(w) * c.r * 0.6, c.r * (0.05 + 0.45 * chance(i, k, 34)), Math.sin(w) * c.r * 0.6))], thick * 0.5, thick * 0.16, 3, 0.34); }
    });
  }
  // ---- sprays: they start in the middle of a tuft and point out of it, up on top and hanging a little below
  const count = [25, 12, 2, 1][fine]!, size = [0.92, 1.06, 2.1, 2.3][fine]!, d = V(0, 0, 0), out = V(0, 0, 0), way = V(0, 0, 0), side = V(0, 0, 0), foot = V(0, 0, 0), N = V(0, 0, 0);
  all.forEach((c, i) => {
    out.set(c.at.x / wide, (c.at.y - mid) / tall, c.at.z / wide); // from the middle of the crown to the tuft
    // One green for the whole tree: a tuft is only a little warmer or lighter than the next, and those deep in the crown are darker.
    const warm = (chance(i, 41) - 0.5) * 0.1, light = (0.93 + 0.14 * chance(i, 42)) * (0.68 + 0.32 * Math.min(1, out.length())), off = chance(i, 43) * 6.28;
    for (let k = 0, m = fine === 3 && i % 3 ? count + 1 : count; k < m; k++) {
      const q = (z: number) => chance(K.seed, i, k, z), h = 1 - (2 * (k + 0.5)) / m, w = k * 2.39996 + off, flat = Math.sqrt(Math.max(0, 1 - h * h));
      d.set(Math.cos(w) * flat, h * 0.85 + 0.1, Math.sin(w) * flat);
      if (fine > 1) d.set((q(1) - 0.5) * 0.8, 0.5, (q(2) - 0.5) * 0.8); // far off a tuft is one or two big sprays that stand up
      d.normalize();
      const S = size * c.r * (0.8 + 0.4 * q(3));
      way.copy(d).addScaledVector(out, 0.25); way.y -= 0.12; way.normalize();
      side.set(q(6) - 0.5, (q(7) - 0.5) * 0.7, q(8) - 0.5).cross(way).normalize();
      if (fine > 1) foot.copy(c.at).addScaledVector(way, -S * 0.5); else foot.copy(c.at).addScaledVector(d, c.r * 0.3 * q(5));
      const cell = Math.floor(q(9) * 4), u0 = (cell % 2) * 0.5, v0 = cell > 1 ? 0.5 : 0;
      const v = ([[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]] as const).map(([a, b]) => {
        const x = side.x * a * S + way.x * b * S, y = side.y * a * S + way.y * b * S, z = side.z * a * S + way.z * b * S, shut = light * (0.7 + 0.32 * b) * (0.8 + 0.2 * d.y);
        // It takes the light as the tuft and the whole crown face, not as the flat spray does.
        N.set(foot.x + x - c.at.x, foot.y + y - c.at.y, foot.z + z - c.at.z).multiplyScalar(0.75 / c.r).addScaledVector(out, 0.6); N.y += 0.15; N.normalize();
        return s.corner(foot.x + x, foot.y + y, foot.z + z, N.x, N.y, N.z, [shut * (1 + warm), shut, shut * (1 - warm * 0.5), 1], [240, 0, LOOK.leaf, 0], [u0 + (a + 0.5) * 0.5, v0 + b * 0.5]);
      });
      s.tri(v[0]!, v[1]!, v[2]!); s.tri(v[0]!, v[2]!, v[3]!);
    }
  });
  return s.geometry();
}

/** A spray's picture is cut where it is less than this full. */
export const CUT = 0.42;
/**
 * Four sprays drawn by code, each growing up from the middle of its lower edge: a stem, side stems, and leaves along
 * them with air between; `bare`: only the twigs. Every smaller size keeps as much of it as the big one,
 * or far trees would thin out to a ragged net.
 */
export function spraySheet(bare = false): THREE.DataTexture {
  const n = 512, half = n / 2, d = new Uint8Array(n * n * 4), wood = bare ? [78, 68, 60] : [108, 98, 86], calm = bare ? 0.5 : 1; // bare twigs: darker, thicker and straighter, or a winter tree reads as a pale scribble
  for (let i = 0; i < d.length; i += 4) { const c = bare ? wood : [82, 91, 58]; d[i] = c[0]!; d[i + 1] = c[1]!; d[i + 2] = c[2]!; }
  const dot = (x: number, y: number, c: readonly number[], X: number, Y: number) => { if (x < X + 2 || y < Y || x > X + half - 3 || y > Y + half - 3) return; const o = ((y | 0) * n + (x | 0)) * 4; d[o] = c[0]!; d[o + 1] = c[1]!; d[o + 2] = c[2]!; d[o + 3] = 255; };
  for (let cell = 0; cell < 4; cell++) {
    const X = (cell % 2) * half, Y = cell > 1 ? half : 0, c = (...q: number[]) => chance(cell, ...q), leaves: [number, number, number, number][] = [];
    /** A twig that bends: every step is drawn, and its places are given back. */
    const twig = (x: number, y: number, way: number, long: number, w0: number, bend: number): [number, number, number][] => {
      const places: [number, number, number][] = [];
      for (let t = 0; t < long; t += 0.5) { const a = way + (bend * t) / long, w = w0 * (1 - 0.7 * (t / long)); x += Math.cos(a) * 0.5; y += Math.sin(a) * 0.5; for (let q = -w; q <= w; q += 0.5) dot(X + x - Math.sin(a) * q, Y + y + Math.cos(a) * q, wood, X, Y); places.push([x, y, a]); }
      return places;
    };
    const stem = twig(half / 2, 0, Math.PI / 2 + (c(1) - 0.5) * 0.24, 218, bare ? 3.6 : 1.6, (c(2) - 0.5) * 0.7 * calm), many = 11;
    for (let k = 0; k < many; k++) {
      const t = 0.1 + 0.84 * ((k + 0.5 * c(k, 3)) / many), [x, y, a] = stem[Math.floor(t * (stem.length - 1))]!, s = k % 2 ? 1 : -1, long = 112 * Math.sin(Math.PI * (0.24 + 0.62 * t)) * (0.75 + 0.45 * c(k, 4));
      const arm = twig(x, y, a + s * (0.65 + 0.45 * c(k, 5)), long, bare ? 2.4 : 1, -s * 0.35 * calm);
      if (bare) for (let j = 0, n2 = Math.max(2, Math.round(long / 19)); j < n2; j++) { const [px, py, pa] = arm[Math.floor(((j + 0.7) / n2) * (arm.length - 1))]!, o = j % 2 ? 1 : -1; twig(px, py, pa + o * (0.5 + 0.5 * c(k, j, 6)), 16 + 26 * c(k, j, 7), 1.3, -o * 0.3 * calm); }
    }
    if (bare) continue;
    // Leaves sit together at the ends of the twigs, sixty small ones to a shoot, with air between the bunches: gaps this wide are
    // still there when the tree is far away. Of a few places a bunch takes the one that is furthest from the rest.
    const bunches: [number, number][] = [];
    for (let k = 0; k < 21; k++) {
      let best = -1, at: [number, number] = [0, 0];
      for (let j = 0; j < 9; j++) {
        const a = c(k, j, 20) * 6.283, r = Math.sqrt(c(k, j, 21)), x = half / 2 + Math.cos(a) * r * 99, y = half * 0.54 + Math.sin(a) * r * 104, d = bunches.reduce((m, l) => Math.min(m, Math.hypot(l[0] - x, l[1] - y)), 400);
        if (d > best) { best = d; at = [x, y]; }
      }
      bunches.push(at);
      // A bunch is a shoot, never a disc: it points out of the spray, forks twice and ends in tips, so its smaller copies have tips too.
      const out = Math.atan2(at[1] - half * 0.3, at[0] - half / 2) + (c(k, 25) - 0.5) * 1.5, size = 0.8 + 0.45 * c(k, 26), fork = 0.5 + 0.35 * c(k, 27);
      for (let j = 0; j < 62; j++) {
        const arm = j % 9 < 5 ? 0 : j % 9 < 7 ? 1 : -1, t = c(k, j, 21), long = (arm ? 30 : 58) * size, way = out + arm * fork, from = arm ? (arm > 0 ? -8 : 2) * size : -28 * size;
        const wide = (c(k, j, 20) - 0.5) * 2 * (arm ? 7 : 9.5) * size * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, 0.22 + 0.78 * t))), x = at[0] + Math.cos(out) * from + Math.cos(way) * long * t - Math.sin(way) * wide, y = at[1] + Math.sin(out) * from + Math.sin(way) * long * t + Math.cos(way) * wide;
        leaves.push([x, y, way + (wide > 0 ? 0.7 : -0.7) + (c(k, j, 22) - 0.5) * 1.1, 0.6 * c(k, 23) + 0.4 * c(k, j, 24)]);
      }
    }
    leaves.sort((a, b) => a[3] - b[3]).forEach(([px, py, way, any], k) => {
      const L = 2.9 + 1.7 * c(k, 11), W = L * (0.6 + 0.16 * c(k, 12)), ux = Math.cos(way), uy = Math.sin(way), x = px, y = py, rise = 0.62 + 0.68 * any, hue = (c(k, 13) - 0.5) * 9;
      for (let u = -1; u <= 1; u += 0.14) for (let v = -1; v <= 1; v += 0.18) {
        const edge = Math.sqrt(1 - u * u) * (1 - 0.34 * u);
        if (Math.abs(v) > edge) continue;
        const l = rise * (Math.abs(v) < 0.08 ? 1.1 : v > 0 ? 1.03 : 0.95);
        dot(X + x + ux * u * L - uy * v * W, Y + y + uy * u * L + ux * v * W, [(97 + hue) * l, 109 * l, (67 - hue * 0.4) * l], X, Y);
      }
    });
  }
  const mips: { data: Uint8Array; width: number; height: number }[] = [{ data: d, width: n, height: n }], cut = CUT * 255, share = (m: Uint8Array, k: number) => { let c = 0; for (let i = 3; i < m.length; i += 4) if (m[i]! * k > cut) c++; return (c * 4) / m.length; }, want = share(d, 1);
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
