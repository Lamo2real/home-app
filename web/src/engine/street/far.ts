/**
 * The town further out, up to the skyline (docs/STREET.md "Far away"): one mesh of simple blocks with a hint of roofs
 * and windows. Haze does the rest. How many are drawn depends on how many triangles are left for them.
 */
import * as THREE from 'three';
import type { FarBlock, P2, StreetSpec } from '../../lib/street-spec';
import { fill, inset, longBox } from './houses';
import { drawsPlain } from '../light/no-card';
import { outside, type StreetLight } from './light';
import { Solid, chance, linear } from './solid';

const WALLS = ['#cdbb97', '#a88468', '#b9b1a3', '#e6dfd1', '#a5664c', '#c7b187', '#857767', '#e2dccf', '#c1924c', '#d2b69a', '#9fae90', '#bfa988'], ROOFS = ['#6d7276', '#93a0a6', '#8a4f3c', '#43474c', '#a8a79e', '#6b5f58', '#5f8074', '#9a6448'];
/** Chimneys on a roof that is near enough to have a shape. */
const STACKS = 3;
/** How wide one house of a row is, metres. The shader begins another one at the same places. */
const HOUSE = 15.5;
/** A long straight block near enough to be told apart is a row of houses: how many. 0: it stays one block. */
function rowOf(b: FarBlock): number {
  if (drawsPlain() || b.ring.length !== 4 || b.top - b.base < 9) return 0;
  const { hl, hw } = longBox(b.ring), [p, q, r, s] = b.ring as [P2, P2, P2, P2], area = Math.abs((r[0] - p[0]) * (s[1] - q[1]) - (s[0] - q[0]) * (r[1] - p[1])) / 2;
  return hw < 3.5 || hw > 9 || area < 3.6 * hl * hw ? 0 : hl < HOUSE * 0.75 ? 0 : Math.round((2 * hl) / HOUSE);
}
const cost = (b: FarBlock, shaped: boolean) => (shaped && rowOf(b) ? rowOf(b) * 28 : shaped ? b.ring.length * 4 + STACKS * 10 : b.ring.length * 2) + b.ring.length;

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
    // Each has windows of its own: how many in a row, how wide, how high a floor is.
    bay = vec2(15.5 / (4.0 + floor(3.0 * stHash(vec2(own, 13.0)))), 2.9 + 0.75 * stHash(vec2(own, 17.0))); span = 0.15 + 0.1 * stHash(vec2(own, 19.0));
    vec3 tint = (0.78 + 0.42 * stHash(vec2(own, 3.0))) * mix(vec3(0.95, 1.0, 1.05), vec3(1.1, 0.97, 0.84), stHash(vec2(own, 8.0)));
`, FRONT = /* glsl */ `
      float shop = 1.0 - smoothstep(3.3 - px, 3.3 + px, vAt.y), wide = step(0.42 - span, f.x) * (1.0 - step(0.56 + span, f.x)) * step(0.17, f.y) * (1.0 - step(0.87, f.y)) * (1.0 - max(far.x, far.y));
      c *= tint * (1.0 - 0.2 * shop) * (1.0 - 0.4 * (1.0 - smoothstep(0.08, 0.08 + px, edge)) / (1.0 + px));
      c = mix(c, c * 0.8 + 0.12, 0.6 * wide * (1.0 - win));
      // What gives a front its depth from afar: shade under the roof's ledge, a pale string course on some houses with its shade, a dark lintel, and panes that are not all alike.
      float soft = 1.0 - max(far.x, far.y), up = vEave, k = stHash(vec2(own, 27.0)), course = abs(f.y - 0.02) * bay.y, pale = step(0.45, k) * step(3.0, vAt.y);
      c *= 1.0 - 0.34 * smoothstep(1.7, 0.2, up); c = mix(c, c * 1.25 + 0.05, smoothstep(0.42 + px, 0.42 - px, up));
      c = mix(c, c * 1.16 + 0.03, pale * soft * smoothstep(0.16 + px, 0.16 - px, course)); c *= 1.0 - 0.2 * pale * soft * smoothstep(0.7, 0.85, f.y) * step(f.y, 0.94);
      c *= 1.0 - 0.16 * soft * smoothstep(0.0, 0.2, f.y) * (1.0 - smoothstep(0.2, 0.26, f.y)) * step(abs(f.x - 0.49), span + 0.05);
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

// Curtains in some panes, sky in the upper part of others, and the lintel's shade over each.
const PANES = /* glsl */ `float who = stHash(id + 11.0), top_ = smoothstep(0.5, 0.78, f.y); vec3 dark = vec3(0.075, 0.085, 0.1);
      vec3 pane = who < 0.28 ? vec3(0.34, 0.32, 0.28) * (1.0 - 0.45 * top_) : mix(dark, vec3(0.24, 0.31, 0.4), (who > 0.62 ? 0.75 : 0.25) * (1.0 - stNight) * smoothstep(0.3, 0.7, f.y)) * (1.0 - 0.5 * smoothstep(0.7, 0.8, f.y));
      c = mix(c, mix(pane, vec3(0.13, 0.145, 0.165), max(far.x, far.y)) * mix(1.0, 0.3, stNight * step(who, 0.28)) + 0.25 * stHaze, win * 0.86);
      // No pane hangs quite true: most show the dark room, one here and there the bright sky.
      c = mix(c, vec3(0.62, 0.68, 0.74), 0.8 * win * step(0.9, stHash(id + 57.0)) * smoothstep(0.24, 0.6, f.y) * (1.0 - stNight) * (1.0 - max(far.x, far.y)));`;

/** One row: each house has its own height, colour and roof (a ridge, a mansard or a flat one) and a chimney at the wall it shares with the next. */
function buildRow(S: Solid, b: FarBlock, many: number, id: readonly [number, number]): void {
  const { c, u, hl, hw } = longBox(b.ring), at = (s: number, t: number, y: number) => [c[0] + u[0] * s - u[1] * t, y, -(c[1] + u[1] * s + u[0] * t)], deep = (2 * hl) / many;
  /** Corners in a row around, turned so that they face `out`; each with its colour and its place on the front. */
  const face = (q: number[][], out: number[], color: number[], where: number[][], under = false) => {
    const [a, e, f] = [q[0]!, q[1]!, q[2]!], x = [e[0]! - a[0]!, e[1]! - a[1]!, e[2]! - a[2]!], y = [f[0]! - a[0]!, f[1]! - a[1]!, f[2]! - a[2]!];
    let n = [x[1]! * y[2]! - x[2]! * y[1]!, x[2]! * y[0]! - x[0]! * y[2]!, x[0]! * y[1]! - x[1]! * y[0]!]; const l = Math.hypot(...n) || 1, turned = n[0]! * out[0]! + n[1]! * out[1]! + n[2]! * out[2]! < 0;
    n = n.map((v) => (turned ? -v : v) / l);
    const v = q.map((p, i) => S.corner(p[0]!, p[1]!, p[2]!, n[0]!, n[1]!, n[2]!, color, where[i]!, [under ? (i < 2 ? eavesUp + 3 : 0) : 99]));
    for (let k = 1; k + 1 < v.length; k++) if (turned) S.tri(v[0]!, v[k + 1]!, v[k]!); else S.tri(v[0]!, v[k]!, v[k + 1]!);
  };
  let eavesUp = 0;
  for (let k = 0; k < many; k++) {
    const r = (q: number) => chance(...id, k, q), seed = Math.floor(r(3) * 997), wall = linear(WALLS[Math.floor(r(1) * WALLS.length)]!, 0.92), roof = linear(ROOFS[Math.floor(r(2) * ROOFS.length)]!), kind = r(5);
    const s0 = -hl + k * deep, s1 = s0 + deep, top = Math.max(b.base + 8, b.top + [-4.2, -3, -1.4, 0, 0, 1.5][Math.floor(r(6) * 6)]!), pitch = kind < 0.6 ? hw * (0.55 + 0.25 * r(7)) : kind < 0.85 ? 3.1 : 0, eaves = top - pitch, foot = b.base - 3, flat = [0, 0, -1];
    eavesUp = eaves - b.base;
    const rim = kind < 0.6 ? 0 : kind < 0.85 ? hw - 1.7 : hw; // half the width of what is level at the top
    for (const t of [1, -1]) {
      const out = [-u[1] * t, 0, -u[0] * t], h = eaves - b.base;
      face([at(s0, t * hw, foot), at(s1, t * hw, foot), at(s1, t * hw, eaves), at(s0, t * hw, eaves)], out, wall, [[0, -3, seed], [HOUSE, -3, seed], [HOUSE, h, seed], [0, h, seed]], true);
      if (pitch) { const up = Math.hypot(hw - rim, pitch); face([at(s0, t * hw, eaves), at(s1, t * hw, eaves), at(s1, t * rim, top), at(s0, t * rim, top)], [out[0]!, 1, out[2]!], roof, [[0, 0, -2 - seed], [HOUSE, 0, -2 - seed], [HOUSE, up, -2 - seed], [0, up, -2 - seed]]); }
      // The two ends: windows only where the row ends, a bare wall where a lower neighbour leaves it to be seen.
      const s = t > 0 ? s1 : s0, open = k === (t > 0 ? many - 1 : 0), side = [u[0] * t, 0, -u[1] * t];
      face([at(s, -hw, foot), at(s, hw, foot), at(s, hw, eaves), at(s, -hw, eaves)], side, wall, open ? [[0, -3, seed], [2 * hw, -3, seed], [2 * hw, h, seed], [0, h, seed]] : [flat, flat, flat, flat], open);
      if (pitch) { const g = rim ? [at(s, -hw, eaves), at(s, hw, eaves), at(s, rim, top), at(s, -rim, top)] : [at(s, -hw, eaves), at(s, hw, eaves), at(s, 0, top)]; face(g, side, wall, g.map(() => flat)); }
    }
    if (rim) face([at(s0, -rim, top), at(s1, -rim, top), at(s1, rim, top), at(s0, rim, top)], [0, 1, 0], roof, [flat, flat, flat, flat]);
    const q = at(s0 + 0.7, (r(8) - 0.5) * hw * 0.7, top + 0.3), tall = 1 + 0.6 * r(9);
    S.box(q[0]!, q[1]!, q[2]!, 0.42, tall, 0.6 + 0.6 * r(10), u[0], -u[1], [linear(r(11) < 0.5 ? '#8a6152' : '#a59f93'), flat]);
  }
}

export function buildFar(spec: StreetSpec, light: StreetLight, room: number): { mesh: THREE.Mesh | null; triangles: number; dispose: () => void } {
  const S = new Solid(drawsPlain() ? { tone: 3, at: 3 } : { tone: 3, at: 3, eave: 1 }); // eave: how far under the roof's edge, metres
  S.always = [99];
  for (const { block: b, shaped } of chooseFar(spec.far, room)) {
    const id = [Math.round(b.ring[0]![0]), Math.round(b.ring[0]![1])] as const, wall = linear(WALLS[Math.floor(chance(...id, 1) * WALLS.length)]!, 0.92), roof = linear(ROOFS[Math.floor(chance(...id, 2) * ROOFS.length)]!), r = b.ring, seed = Math.floor(chance(...id, 3) * 997), h = b.top - b.base;
    const many = shaped ? rowOf(b) : 0, box = longBox(r), kind = chance(...id, 5), hip = !drawsPlain() && kind < 0.6, pitch = shaped && h > 7 && box.hw > 4 ? (hip ? Math.min(5, box.hw * 0.62) : Math.min(3.4, box.hw * 0.4)) : 0, eaves = b.top - pitch;
    if (many) { buildRow(S, b, many, id); continue; }
    for (let i = 0; i < r.length; i++) {
      const p = r[i]!, q = r[(i + 1) % r.length]!, L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.3) continue;
      const nx = (q[1] - p[1]) / L, ny = -(q[0] - p[0]) / L, c = (x: number, z: number, y: number, u: number) => S.corner(x, y, -z, nx, 0, -ny, wall, [u, y - b.base, seed], [eaves - y]);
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
    vertexHead: `attribute vec3 tone; attribute vec3 at; varying vec3 vTone; varying vec3 vAt;${rich ? ' attribute float eave; varying float vEave;' : ''}`, vertex: `vTone = tone; vAt = at;${rich ? ' vEave = eave;' : ''}`, fragmentHead: `varying vec3 vTone; varying vec3 vAt; vec3 stGlow;${rich ? ' varying float vEave;' : ''}`,
    color: /* glsl */ `
  { vec3 c = vTone; stGlow = vec3(0.0); vec2 bay = vec2(3.1); float span = 0.23;
${rich ? ROW : ''}    if (vAt.z >= 0.0) {
      vec2 q = vAt.xy / bay, f = fract(q), w = max(fwidth(vAt.xy) / bay, vec2(1e-4)); vec2 id = floor(q) + vAt.z;
      vec2 far = smoothstep(vec2(0.35), vec2(1.0), w);
      float win = mix(smoothstep(0.49 - span - w.x, 0.49 - span + w.x, f.x) * (1.0 - smoothstep(0.49 + span - w.x, 0.49 + span + w.x, f.x)), 2.0 * span, far.x) * mix(smoothstep(0.26 - w.y, 0.26 + w.y, f.y) * (1.0 - smoothstep(0.8 - w.y, 0.8 + w.y, f.y)), 0.54, far.y);
      float n = stHash(id), pick = mix(step(0.7, n), 0.3, max(far.x, far.y));
      ${rich ? FRONT : 'c *= 0.94 + 0.12 * stHash(floor(q / 6.0) + vAt.z);'}
      ${rich ? PANES : 'c = mix(c, vec3(0.075, 0.085, 0.1) + 0.25 * stHaze, win * 0.86);'}
      stGlow = win * pick * stNight * mix(vec3(1.0, 0.6, 0.28), vec3(1.0, 0.8, 0.55), stHash(id + 3.0)) * 0.42 * stGlowK;
${rich ? SLOPE : ''}    } else { c *= 0.85 + 0.3 * stNoise(vStP.xz * 0.2); c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * 0.9 * smoothstep(0.4, 0.8, vStN.y)); }
    diffuseColor.rgb = c; }`,
    glow: 'totalEmissiveRadiance += stGlow;', light: 'stOpen *= vAt.z < 0.0 ? 1.0 : mix(0.55, 1.0, clamp(vAt.y / 20.0, 0.0, 1.0));',
  });
  const mesh = new THREE.Mesh(S.geometry(), m);
  mesh.name = 'street-far';
  return { mesh, triangles: S.triangles, dispose: () => { mesh.geometry.dispose(); m.dispose(); } };
}
