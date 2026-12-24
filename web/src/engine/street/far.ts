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

export function buildFar(spec: StreetSpec, light: StreetLight, room: number): { mesh: THREE.Mesh | null; triangles: number; dispose: () => void } {
  const S = new Solid({ tone: 3, at: 3 });
  for (const { block: b, shaped } of chooseFar(spec.far, room)) {
    const id = [Math.round(b.ring[0]![0]), Math.round(b.ring[0]![1])] as const, wall = linear(WALLS[Math.floor(chance(...id, 1) * WALLS.length)]!, 0.92), roof = linear(ROOFS[Math.floor(chance(...id, 2) * ROOFS.length)]!), r = b.ring, seed = Math.floor(chance(...id, 3) * 997), h = b.top - b.base;
    const box = longBox(r), pitch = shaped && h > 7 && box.hw > 4 ? Math.min(3.4, box.hw * 0.4) : 0, eaves = b.top - pitch;
    for (let i = 0; i < r.length; i++) {
      const p = r[i]!, q = r[(i + 1) % r.length]!, L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.3) continue;
      const nx = (q[1] - p[1]) / L, ny = -(q[0] - p[0]) / L, c = (x: number, z: number, y: number, u: number) => S.corner(x, y, -z, nx, 0, -ny, wall, [u, y - b.base, seed]);
      const v = [c(p[0], p[1], b.base - 3, 0), c(q[0], q[1], b.base - 3, L), c(q[0], q[1], eaves, L), c(p[0], p[1], eaves, 0)] as const;
      S.tri(v[0], v[1], v[2]); S.tri(v[0], v[2], v[3]);
    }
    let top = r;
    if (pitch) {
      top = inset(r, Math.min(box.hw * 0.7, pitch * 1.5));
      for (let i = 0; i < r.length; i++) { const j = (i + 1) % r.length, P = (p: readonly number[], y: number) => [p[0]!, y, -p[1]!]; S.face([P(r[i]!, eaves), P(r[j]!, eaves), P(top[j]!, b.top), P(top[i]!, b.top)], roof, [0, 0, -1]); }
    }
    if (shaped && !drawsPlain()) for (let k = 0; k < STACKS; k++) { const s = ((k + 0.2 + 0.6 * chance(...id, k, 7)) / STACKS - 0.5) * 1.5 * box.hl, t = (chance(...id, k, 8) - 0.5) * 0.5 * box.hw, tall = 0.8 + 0.5 * chance(...id, k, 9); S.box(box.c[0] + box.u[0] * s - box.u[1] * t, b.top + tall, -(box.c[1] + box.u[1] * s + box.u[0] * t), 0.5 + 0.7 * chance(...id, k, 10), tall, 0.45, box.u[0], -box.u[1], [linear(chance(...id, 11) < 0.5 ? '#8a6152' : '#a59f93'), [0, 0, -1]]); }
    const f = fill(top, []), at = f.points.map((p) => S.corner(p[0], b.top, -p[1], 0, 1, 0, roof, [0, 0, -1]));
    for (const t of f.faces) S.tri(at[t[0]!]!, at[t[1]!]!, at[t[2]!]!);
  }
  if (!S.triangles) return { mesh: null, triangles: 0, dispose: () => {} };
  const m = outside(new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }), light, {
    key: 'far', rise: 'max(at.y, 6.0)', off: 1.5,
    vertexHead: 'attribute vec3 tone; attribute vec3 at; varying vec3 vTone; varying vec3 vAt;', vertex: 'vTone = tone; vAt = at;', fragmentHead: 'varying vec3 vTone; varying vec3 vAt; vec3 stGlow;',
    color: /* glsl */ `
  { vec3 c = vTone; stGlow = vec3(0.0);
    if (vAt.z >= 0.0) {
      vec2 q = vec2(vAt.x / 3.1, vAt.y / 3.1), f = fract(q), w = max(fwidth(q), vec2(1e-4)); vec2 id = floor(q) + vAt.z;
      vec2 far = smoothstep(vec2(0.35), vec2(1.0), w);
      float win = mix(smoothstep(0.26 - w.x, 0.26 + w.x, f.x) * (1.0 - smoothstep(0.72 - w.x, 0.72 + w.x, f.x)), 0.46, far.x) * mix(smoothstep(0.26 - w.y, 0.26 + w.y, f.y) * (1.0 - smoothstep(0.8 - w.y, 0.8 + w.y, f.y)), 0.54, far.y);
      float n = stHash(id), pick = mix(step(0.7, n), 0.3, max(far.x, far.y));
      c = mix(c, vec3(0.075, 0.085, 0.1) + 0.25 * stHaze, win * 0.86); c *= 0.94 + 0.12 * stHash(floor(q / 6.0) + vAt.z);
      stGlow = win * pick * stNight * mix(vec3(1.0, 0.6, 0.28), vec3(1.0, 0.8, 0.55), stHash(id + 3.0)) * 0.42 * stGlowK;
    } else { c *= 0.85 + 0.3 * stNoise(vStP.xz * 0.2); c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * 0.9 * smoothstep(0.4, 0.8, vStN.y)); }
    diffuseColor.rgb = c; }`,
    glow: 'totalEmissiveRadiance += stGlow;', light: 'stOpen *= vAt.z < 0.0 ? 1.0 : mix(0.55, 1.0, clamp(vAt.y / 20.0, 0.0, 1.0));',
  });
  const mesh = new THREE.Mesh(S.geometry(), m);
  mesh.name = 'street-far';
  return { mesh, triangles: S.triangles, dispose: () => { mesh.geometry.dispose(); m.dispose(); } };
}
