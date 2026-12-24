/**
 * The town further out, up to the skyline (docs/STREET.md "Far away"): one mesh of simple blocks with a hint of roofs
 * and windows. Haze does the rest. How many are drawn depends on how many triangles are left for them.
 */
import * as THREE from 'three';
import type { FarBlock, StreetSpec } from '../../lib/street-spec';
import { fill, inset, longBox } from './houses';
import { drawsPlain } from '../light/no-card';
import { outside, type StreetLight } from './light';
import { Solid, chance, linear } from './solid';

const WALLS = ['#cdbb97', '#c9a98a', '#b9b1a3', '#d8cdb8', '#b58069', '#c7b187', '#9d8f80', '#dcd6c9'], ROOFS = ['#6d7276', '#87949b', '#7d5a4e', '#585b60', '#9aa19f', '#6b5f58'];
/** Chimneys on a roof that is near enough to have a shape. */
const STACKS = 3;
const cost = (b: FarBlock, shaped: boolean) => (shaped ? b.ring.length * 4 + STACKS * 10 : b.ring.length * 2) + b.ring.length;

/** Which blocks fit into so many triangles: near ones and tall ones first. */
export function chooseFar(all: readonly FarBlock[], room: number): { block: FarBlock; shaped: boolean }[] {
  const ranked = all.map((block) => { const d = Math.hypot(block.ring[0]![0], block.ring[0]![1]); return { block, d, rank: d / Math.max(4, block.top - Math.max(0, block.base) * 0.3) }; }).sort((a, b) => a.rank - b.rank);
  const out: { block: FarBlock; shaped: boolean }[] = [];
  let left = room;
  for (const { block, d } of ranked) { const shaped = d < (room > 30000 ? 700 : 430) && (drawsPlain() ? room > 30000 : room >= 30000), c = cost(block, shaped); if (c > left) continue; left -= c; out.push({ block, shaped }); }
  return out;
}

// Without a graphics card none of these three is drawn (light/no-card.ts).
const ROW = /* glsl */ `
    // A long block is a row of houses: every 15.5 m another one begins, with a colour of its own.
    float own = floor(vAt.x / 15.5) + abs(vAt.z), edge = abs(fract(vAt.x / 15.5 + 0.5) - 0.5) * 15.5, px = max(fwidth(vAt.x), 1e-3);
    vec3 tint = (0.78 + 0.42 * stHash(vec2(own, 3.0))) * mix(vec3(0.95, 1.0, 1.05), vec3(1.1, 0.97, 0.84), stHash(vec2(own, 8.0)));
`, FRONT = /* glsl */ `
      float shop = 1.0 - smoothstep(3.3 - px, 3.3 + px, vAt.y), wide = step(0.19, f.x) * (1.0 - step(0.79, f.x)) * step(0.17, f.y) * (1.0 - step(0.87, f.y)) * (1.0 - max(far.x, far.y));
      c *= tint * (1.0 - 0.2 * shop) * (1.0 - 0.4 * (1.0 - smoothstep(0.08, 0.08 + px, edge)) / (1.0 + px));
      c = mix(c, c * 0.8 + 0.12, 0.6 * wide * (1.0 - win));
`, SLOPE = /* glsl */ `
    } else if (vAt.z < -1.5) {
      // The slope of a roof: a row of dormers with pale cheeks, or skylights, or neither; the further off the softer, down to their mean colour.
      float q = vAt.x / 3.1, f = fract(q), w = max(fwidth(q), 1e-4), h = max(fwidth(vAt.y), 1e-3), far = smoothstep(0.35, 1.0, w), kind = stHash(vec2(own, 21.0)), n = stHash(vec2(floor(q), vAt.z));
      float body = mix(smoothstep(0.24 - w, 0.24 + w, f) * (1.0 - smoothstep(0.76 - w, 0.76 + w, f)), 0.52, far) * smoothstep(0.5 - h, 0.5 + h, vAt.y) * (1.0 - smoothstep(2.4 - h, 2.4 + h, vAt.y)) * step(0.4, kind);
      float pane = mix(smoothstep(0.35 - w, 0.35 + w, f) * (1.0 - smoothstep(0.65 - w, 0.65 + w, f)), 0.3, far) * smoothstep(0.8 - h, 0.8 + h, vAt.y) * (1.0 - smoothstep(2.0 - h, 2.0 + h, vAt.y)) * (kind > 0.4 ? 1.0 : step(kind, 0.25) * step(0.5, n));
      c *= tint * (0.88 + 0.24 * stNoise(vec2(vAt.x * 0.7, vAt.y * 2.0))) * (1.0 - 0.45 * (1.0 - smoothstep(0.12, 0.12 + px, edge)) / (1.0 + px));
      c = mix(c, vec3(0.36, 0.34, 0.31), 0.75 * body); c = mix(c, vec3(0.06, 0.07, 0.085) + 0.25 * stHaze, 0.86 * pane);
      c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * 0.9 * (1.0 - pane) * smoothstep(0.4, 0.8, vStN.y));
      stGlow = pane * step(0.72, n) * stNight * vec3(1.0, 0.66, 0.34) * 0.42 * stGlowK;
`;

export function buildFar(spec: StreetSpec, light: StreetLight, room: number): { mesh: THREE.Mesh | null; triangles: number; dispose: () => void } {
  const S = new Solid({ tone: 3, at: 3 });
  for (const { block: b, shaped } of chooseFar(spec.far, room)) {
    const id = [Math.round(b.ring[0]![0]), Math.round(b.ring[0]![1])] as const, wall = linear(WALLS[Math.floor(chance(...id, 1) * WALLS.length)]!, 0.92), roof = linear(ROOFS[Math.floor(chance(...id, 2) * ROOFS.length)]!), r = b.ring, seed = Math.floor(chance(...id, 3) * 997), h = b.top - b.base;
    const box = longBox(r), kind = chance(...id, 5), hip = !drawsPlain() && kind < 0.6, pitch = shaped && h > 7 && box.hw > 4 ? (hip ? Math.min(5, box.hw * 0.62) : Math.min(3.4, box.hw * 0.4)) : 0, eaves = b.top - pitch;
    for (let i = 0; i < r.length; i++) {
      const p = r[i]!, q = r[(i + 1) % r.length]!, L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.3) continue;
      const nx = (q[1] - p[1]) / L, ny = -(q[0] - p[0]) / L, c = (x: number, z: number, y: number, u: number) => S.corner(x, y, -z, nx, 0, -ny, wall, [u, y - b.base, seed]);
      const v = [c(p[0], p[1], b.base - 3, 0), c(q[0], q[1], b.base - 3, L), c(q[0], q[1], eaves, L), c(p[0], p[1], eaves, 0)] as const;
      S.tri(v[0], v[1], v[2]); S.tri(v[0], v[2], v[3]);
    }
    let top = r;
    if (pitch) {
      // Three in five run up to a ridge; the others are cut off flat, as a mansard is.
      top = inset(r, hip ? box.hw * 0.94 : Math.min(box.hw * 0.7, pitch * 1.5));
      for (let i = 0; i < r.length; i++) { const j = (i + 1) % r.length, P = (p: readonly number[], y: number) => [p[0]!, y, -p[1]!]; if (drawsPlain()) { S.face([P(r[i]!, eaves), P(r[j]!, eaves), P(top[j]!, b.top), P(top[i]!, b.top)], roof, [0, 0, -1]); continue; }
        // Metres along the eaves and up the slope: the shader draws dormers, skylights and one house next to the other on it.
        const p = r[i]!, q = r[j]!, L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ux = (q[0] - p[0]) / L, uy = (q[1] - p[1]) / L, at = (o: readonly number[]) => (o[0]! - p[0]) * ux + (o[1]! - p[1]) * uy, deep = Math.abs((top[i]![0]! - p[0]) * uy - (top[i]![1]! - p[1]) * ux), up = Math.hypot(deep, pitch), l = Math.hypot(deep, pitch) || 1, c = (o: readonly number[], y: number, s: number) => S.corner(o[0]!, y, -o[1]!, (uy * pitch) / l, deep / l, (ux * pitch) / l, roof, [at(o), s, -2 - seed]);
        const v = [c(p, eaves, 0), c(q, eaves, 0), c(top[j]!, b.top, up), c(top[i]!, b.top, up)] as const;
        S.tri(v[0], v[1], v[2]); S.tri(v[0], v[2], v[3]); }
    }
    if (shaped && !drawsPlain()) for (let k = 0; k < STACKS; k++) { const s = ((k + 0.2 + 0.6 * chance(...id, k, 7)) / STACKS - 0.5) * 1.5 * box.hl, t = (chance(...id, k, 8) - 0.5) * 0.5 * box.hw, tall = 0.8 + 0.5 * chance(...id, k, 9); S.box(box.c[0] + box.u[0] * s - box.u[1] * t, b.top + tall, -(box.c[1] + box.u[1] * s + box.u[0] * t), 0.5 + 0.7 * chance(...id, k, 10), tall, 0.45, box.u[0], -box.u[1], [linear(chance(...id, 11) < 0.5 ? '#8a6152' : '#a59f93'), [0, 0, -1]]); }
    const f = fill(top, []), at = f.points.map((p) => S.corner(p[0], b.top, -p[1], 0, 1, 0, roof, [0, 0, -1]));
    for (const t of f.faces) S.tri(at[t[0]!]!, at[t[1]!]!, at[t[2]!]!);
  }
  if (!S.triangles) return { mesh: null, triangles: 0, dispose: () => {} };
  const rich = !drawsPlain(), m = outside(new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }), light, {
    key: rich ? 'far' : 'far-plain', rise: 'max(at.y, 6.0)', off: 1.5,
    vertexHead: 'attribute vec3 tone; attribute vec3 at; varying vec3 vTone; varying vec3 vAt;', vertex: 'vTone = tone; vAt = at;', fragmentHead: 'varying vec3 vTone; varying vec3 vAt; vec3 stGlow;',
    color: /* glsl */ `
  { vec3 c = vTone; stGlow = vec3(0.0);
${rich ? ROW : ''}    if (vAt.z >= 0.0) {
      vec2 q = vec2(vAt.x / 3.1, vAt.y / 3.1), f = fract(q), w = max(fwidth(q), vec2(1e-4)); vec2 id = floor(q) + vAt.z;
      vec2 far = smoothstep(vec2(0.35), vec2(1.0), w);
      float win = mix(smoothstep(0.26 - w.x, 0.26 + w.x, f.x) * (1.0 - smoothstep(0.72 - w.x, 0.72 + w.x, f.x)), 0.46, far.x) * mix(smoothstep(0.26 - w.y, 0.26 + w.y, f.y) * (1.0 - smoothstep(0.8 - w.y, 0.8 + w.y, f.y)), 0.54, far.y);
      float n = stHash(id), pick = mix(step(0.7, n), 0.3, max(far.x, far.y));
      ${rich ? FRONT : 'c *= 0.94 + 0.12 * stHash(floor(q / 6.0) + vAt.z);'}
      c = mix(c, vec3(0.075, 0.085, 0.1) + 0.25 * stHaze, win * 0.86);
      stGlow = win * pick * stNight * mix(vec3(1.0, 0.6, 0.28), vec3(1.0, 0.8, 0.55), stHash(id + 3.0)) * 0.42 * stGlowK;
${rich ? SLOPE : ''}    } else { c *= 0.85 + 0.3 * stNoise(vStP.xz * 0.2); c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * 0.9 * smoothstep(0.4, 0.8, vStN.y)); }
    diffuseColor.rgb = c; }`,
    glow: 'totalEmissiveRadiance += stGlow;', light: 'stOpen *= vAt.z < 0.0 ? 1.0 : mix(0.55, 1.0, clamp(vAt.y / 20.0, 0.0, 1.0));',
  });
  const mesh = new THREE.Mesh(S.geometry(), m);
  mesh.name = 'street-far';
  return { mesh, triangles: S.triangles, dispose: () => { mesh.geometry.dispose(); m.dispose(); } };
}
