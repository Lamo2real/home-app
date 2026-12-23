/**
 * What the open house looks like from above (docs/BUILDING.md "The fly-in"): a proper section on the home's floor line.
 * The outside walls and the walls between rooms end in one dark cut; behind them lie the neighbours' rooms, a step lower,
 * with a floor and a few plain things. Made up from the outline alone: nobody's real rooms. One mesh, numbers only.
 */
import * as THREE from 'three';
import { facing, hash32, insideBy, offsetRing, outsideBy } from '../../lib/facade';

type P2 = [number, number];
type Ring = { outline: P2[]; holes: P2[][]; top: number };
/** The cut's height, how deep the rooms lie under it, and how thick walls are outside and between rooms, metres. */
export const SECTION_Y = -0.02;
export const ROOM_DEEP = 0.5;
const OUTER = 0.42, INNER = 0.14, SKIN = 0.32;
/** The cut walls; plaster on their sides; floors: oak, dark oak, grey tile, pale carpet, smoked oak. */
const TOP = '#453d37', SIDE = '#857d72', FLOORS = [['#6a5642', 1], ['#57453a', 1], ['#625f5a', 2], ['#6b645a', 0], ['#604e3e', 1], ['#645240', 1]] as const;
const CLOTH = ['#6b665f', '#74685a', '#66644f', '#6e594f', '#7f776b'] as const, WOOD = ['#4b3a2c', '#66523f', '#767064'] as const;

/** `mine`: the home's rooms on the plan; the section leaves them their own floor. */
export function sectionGeometry(rings: readonly Ring[], mine: readonly P2[][]): THREE.BufferGeometry | null {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], kind: number[] = [], index: number[] = [], c = new THREE.Color();
  const low = SECTION_Y - ROOM_DEEP;
  const quad = (p: [number, number, number][], n: [number, number, number], colour: string, k = 0, shade: readonly number[] = [1, 1, 1, 1]) => {
    const at = pos.length / 3, [a, b, d] = [p[0]!, p[1]!, p[2]!];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const front = (u[1]! * v[2]! - u[2]! * v[1]!) * n[0] + (u[2]! * v[0]! - u[0]! * v[2]!) * n[1] + (u[0]! * v[1]! - u[1]! * v[0]!) * n[2] > 0;
    c.set(colour);
    p.forEach((q, i) => { pos.push(...q); nor.push(...n); col.push(c.r * shade[i]!, c.g * shade[i]!, c.b * shade[i]!); kind.push(k); });
    index.push(at, at + (front ? 1 : 2), at + (front ? 2 : 1), at, at + (front ? 2 : 3), at + (front ? 3 : 2));
  };
  const flat = (outline: P2[], holes: P2[][], y: number, colour: string) => {
    const all = [...outline, ...holes.flat()], at = pos.length / 3;
    c.set(colour);
    for (const [x, z] of all) { pos.push(x, y, z); nor.push(0, 1, 0); col.push(c.r, c.g, c.b); kind.push(0); }
    for (const [p, q, r] of THREE.ShapeUtils.triangulateShape(outline.map(([x, z]) => new THREE.Vector2(x, z)), holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z))))) {
      const [a, b, d] = [all[p!]!, all[q!]!, all[r!]!], up = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) < 0;
      index.push(at + p!, at + (up ? q! : r!), at + (up ? r! : q!));
    }
  };
  /** An upright side from a to b, darker at its foot; `n` is the way it faces on the plan. */
  const side = (a: P2, b: P2, n: P2, y0: number, y1: number, colour: string) => quad([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], [n[0], 0, n[1]], colour, 0, [0.6, 0.6, 1, 1]);
  const off = (p: P2) => Math.min(Infinity, ...mine.map((r) => outsideBy(p, r)));

  rings.forEach((body, which) => {
    if (body.top < 0 || body.outline.length < 3) return;
    const outline = facing(body.outline, false), holes = body.holes.map((h) => facing(h, true));
    // The outside walls: a dark band, and their inner side down to the rooms.
    for (const q of [outline, ...holes]) {
      const inner = offsetRing(q, -OUTER);
      q.forEach((a, i) => {
        const j = (i + 1) % q.length, b = q[j]!, p = inner[i]!, r = inner[j]!, l = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1;
        quad([[a[0], SECTION_Y, a[1]], [b[0], SECTION_Y, b[1]], [r[0], SECTION_Y, r[1]], [p[0], SECTION_Y, p[1]]], [0, 1, 0], TOP, 3);
        const n: P2 = [(r[1] - p[1]) / l, -(r[0] - p[0]) / l], in_ = insideBy([(p[0] + r[0]) / 2 + n[0] * 0.05, (p[1] + r[1]) / 2 + n[1] * 0.05], outline, holes) > OUTER;
        side(p, r, in_ ? n : [-n[0], -n[1]], low, SECTION_Y, SIDE);
      });
    }
    flat(outline, holes, low - 0.03, '#6b6258');
    // Rows of rooms along its longest side, a passage now and then; walls across them where they like.
    let far = 0, u: P2 = [1, 0];
    outline.forEach((a, i) => { const b = outline[(i + 1) % outline.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > far) { far = l; u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; } });
    const at = (s: number, t: number): P2 => [u[0] * s - u[1] * t, u[1] * s + u[0] * t];
    const s_ = outline.map((p) => p[0] * u[0] + p[1] * u[1]), t_ = outline.map((p) => -p[0] * u[1] + p[1] * u[0]);
    const s0 = Math.min(...s_), s1 = Math.max(...s_), t0 = Math.min(...t_), t1 = Math.max(...t_);
    const rnd = (...n: number[]) => (hash32(which + 11, ...n) % 1000) / 1000;
    const free = (p: P2, deep: number) => insideBy(p, outline, holes) > deep && off(p) > SKIN - 0.06;
    /** The stretches of a line that lie in the house, outside the home. */
    const runs = (on: (k: number) => P2, from: number, to: number, deep: number): P2[] => {
      const out: P2[] = [];
      let a = NaN;
      for (let k = from; ; k = Math.min(to, k + 0.1)) {
        const yes = free(on(k), deep);
        if (yes && Number.isNaN(a)) a = k;
        if (!Number.isNaN(a) && (!yes || k >= to)) { if (k - a > 0.3) out.push([a, k]); a = NaN; }
        if (k >= to) return out;
      }
    };
    /** A low block: `[s0, s1, t0, t1]` on the rows' own axes, from `y0` to `y1` over the rooms' floor. */
    const block = (b: readonly [number, number, number, number], y0: number, y1: number, top: string, sides = top) => {
      const [a, e, f, g] = b, q = [at(a, f), at(e, f), at(e, g), at(a, g)], n: P2[] = [[u[1], -u[0]], [u[0], u[1]], [-u[1], u[0]], [-u[0], -u[1]]];
      quad(q.map((p) => [p[0], low + y1, p[1]]), [0, 1, 0], top, top === TOP ? 3 : 0);
      q.forEach((p, i) => side(p, q[(i + 1) % 4]!, n[i]!, low + y0, low + y1, sides));
    };
    /** A wall between rooms with a doorway in each longer stretch. */
    const wall = (along: boolean, k: number, a: number, b: number, seed: number) => {
      const put = (p: number, q: number) => { if (q - p > 0.05) block(along ? [p, q, k - INNER / 2, k + INNER / 2] : [k - INNER / 2, k + INNER / 2, p, q], 0, ROOM_DEEP, TOP, SIDE); };
      let p = a;
      if (b - a > 1.9) for (let i = 0; p < b; i++) {
        const each = Math.min(b - p, along ? 4.6 : b - a), d = p + 0.3 + (each - 1.5) * rnd(seed, i, 5);
        if (each < 1.9) break;
        put(p, d); p = d + 0.88;
        if (!along) break;
        const next = Math.min(b, d + each * 0.7 + 0.88); put(p, next); p = next;
      }
      put(p, b);
    };
    let t = t0 + OUTER, row = 0;
    while (t < t1 - OUTER) {
      let next = t + (row % 3 === 1 ? 1.7 : 3.7 + 1.1 * rnd(row, 1));
      if (t1 - OUTER - next < 1.6) next = t1;
      if (next < t1) for (const [a, b] of runs((k) => at(k, next), s0, s1, OUTER - 0.06)) wall(true, next, a, b, row * 97 + Math.round(a));
      let s = s0 + OUTER, cell = 0;
      while (s < s1 - OUTER) {
        const wide = next - t < 2 ? 7 + 4 * rnd(row, cell, 2) : 3 + 2.6 * rnd(row, cell, 2);
        let end = s + wide;
        if (s1 - OUTER - end < 1.8) end = s1;
        if (end < s1) for (const [a, b] of runs((k) => at(end, k), t, Math.min(next, t1), OUTER - 0.06)) wall(false, end, a, b, row * 131 + cell);
        const floor = FLOORS[hash32(which, row, cell) % FLOORS.length]!;
        // Its floor, in strips that keep to the house.
        let strip: [number, number, string] | null = null;
        const lay = (to: number) => { if (strip) for (const r of JSON.parse(strip[2]) as P2[]) quad([at(strip[0], r[0]), at(to, r[0]), at(to, r[1]), at(strip[0], r[1])].map((p) => [p[0], low, p[1]]), [0, 1, 0], floor[0], floor[1]); };
        for (let k = s; k < end; k += 0.25) {
          const m = JSON.stringify(runs((v) => at(Math.min(k + 0.125, end), v), t, Math.min(next, t1), 0.2));
          if (!strip || m !== strip[2]) { lay(k); strip = [k, k, m]; }
        }
        lay(end);
        // The part of it that is free, for its furniture.
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let a = s + 0.1; a < end; a += 0.3) for (let b = t + 0.1; b < next; b += 0.3) if (free(at(a, b), OUTER)) { x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); }
        const w = x1 - x0, d = y1 - y0, h = hash32(row, cell, which, 9), cloth = CLOTH[h % CLOTH.length]!, wood = WOOD[(h >> 4) % WOOD.length]!;
        if (d > 2.1 && w > 2.2 && [[0, 0], [w, 0], [0, d], [w, d], [w / 2, d / 2]].every(([a, b]) => free(at(x0 + a!, y0 + b!), OUTER))) {
          const x = x0 + 0.05, y = y0 + 0.05, mx = x0 + w / 2, my = y0 + d / 2;
          if (h % 3 === 0) { // a bedroom
            block([x + 0.5, x + 2.1, y, y + 2.05], 0, 0.26, wood); block([x + 0.52, x + 2.08, y + 0.02, y + 2.03], 0.26, 0.42, cloth);
            for (const a of [0.6, 1.36]) block([x + a, x + a + 0.64, y + 0.08, y + 0.48], 0.42, 0.52, '#918b80');
            block([x, x + 0.42, y, y + 0.4], 0, 0.42, wood);
          } else if (h % 3 === 1) { // a living room
            block([mx - 1.2, mx + 1.2, my - 0.9, my + 0.9], 0, 0.012, cloth);
            block([mx - 1, mx + 1, y, y + 0.9], 0, 0.38, cloth); block([mx - 1, mx + 1, y, y + 0.22], 0.38, 0.72, cloth);
            block([mx - 0.5, mx + 0.5, my + 0.05, my + 0.6], 0.3, 0.36, wood);
          } else { // a table with chairs
            block([mx - 0.7, mx + 0.7, my - 0.42, my + 0.42], 0.6, 0.66, wood); block([mx - 0.1, mx + 0.1, my - 0.1, my + 0.1], 0, 0.6, wood);
            for (const [a, b] of [[-0.4, -0.75], [0.4, -0.75], [-0.4, 0.75], [0.4, 0.75]] as const) block([mx + a - 0.2, mx + a + 0.2, my + b - 0.2, my + b + 0.2], 0, 0.42, cloth);
          }
        }
        s = end; cell++;
      }
      t = next; row++;
    }
    // The floor the home stands on, out to the middle of its walls, never past the front.
    if (!which) for (const r of mine) {
      const room = facing(r, false), wide = offsetRing(room, SKIN).map((p, i): P2 => (insideBy(p, outline, holes) > 0.03 ? p : room[i]!));
      flat(wide, [], SECTION_Y - 0.002, TOP);
      wide.forEach((a, i) => {
        const b = wide[(i + 1) % wide.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n: P2 = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l], m: P2 = [(a[0] + b[0]) / 2 + n[0] * 0.02, (a[1] + b[1]) / 2 + n[1] * 0.02];
        side(a, b, outsideBy(m, wide) > 0 ? n : [-n[0], -n[1]], low, SECTION_Y - 0.002, SIDE);
      });
    }
  });
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('hsKind', new THREE.Uint8BufferAttribute(kind, 1));
  g.setIndex(index);
  return g;
}
