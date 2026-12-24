/**
 * What the open house looks like from above (docs/BUILDING.md "The fly-in"): a section on the home's floor line, made like an
 * architect's white model. Every wall ends in one crisp cap, the windows are drawn in the outside walls, and between them lie
 * pale empty rooms: a doorway here and there, boards or tiles, a stair. Only the home has furniture. Further from the home it
 * all goes over into the tone of the house's roof (house/material.ts). Made up from the outline alone. One mesh, numbers only.
 */
import * as THREE from 'three';
import { facing, hash32, insideBy, offsetRing, outsideBy } from '../../lib/facade';

type P2 = [number, number];
type Ring = { outline: P2[]; holes: P2[][]; top: number };
/** A window of the storey the cut goes through: its two ends on the plan. */
export type SectionWindow = readonly [P2, P2];
/** The cut's height, how deep the floor lies under it, and how thick walls are outside, between flats and between rooms, metres. */
export const SECTION_Y = -0.02;
export const ROOM_DEEP = 0.5;
const OUTER = 0.42, PARTY = 0.26, THIN = 0.13, SKIN = 0.32;
/** The cut walls, the plaster on their sides, the floors, and a window's sill and glass in the cut. */
const TOP = '#625d57', SIDE = '#b3ada3', FLOOR = '#a59f95', BOARDS = '#aa9f8f', TILES = '#a3a29d', SILL = '#bdb8af', GLASS = '#57595a', STEP = '#b0aba2';
/** What the shader does with a face: plain, boards along x or z, tiles, a cap. */
export const KIND = { plain: 0, boards: 1, tiles: 2, cap: 3 } as const;
/** About as wide as a flat, and as a room, metres; a wall never runs nearer than this along another. */
const FLAT = 10, ROOM = 4.6, APART = 1.25;
const DOOR = 0.95;
/** How far the cap stands out over the wall under it: enough to close the joint. */
const LIP = 0.008;

/** `mine`: the home's rooms on the plan; the section leaves them their own floor. `rooms` false: only the walls between flats (a machine without a graphics card). */
export function sectionGeometry(rings: readonly Ring[], mine: readonly P2[][], windows: readonly SectionWindow[] = [], rooms = true): THREE.BufferGeometry | null {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], kind: number[] = [], index: number[] = [], c = new THREE.Color();
  const low = SECTION_Y - ROOM_DEEP;
  const quad = (p: readonly (readonly [number, number, number])[], n: [number, number, number], colour: string, k = 0, shade: readonly number[] = [1, 1, 1, 1]) => {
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
    // The outside walls: a cap a hair proud of the wall under it, the storey's windows in it, and their inner side down to the rooms.
    for (const q of [outline, ...holes]) {
      const inner = offsetRing(q, -OUTER), lip = offsetRing(q, LIP);
      q.forEach((a, i) => {
        const j = (i + 1) % q.length, b = q[j]!, p = inner[i]!, r = inner[j]!, l = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1;
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n: P2 = [(r[1] - p[1]) / l, -(r[0] - p[0]) / l];
        const in_ = insideBy([(p[0] + r[0]) / 2 + n[0] * 0.05, (p[1] + r[1]) / 2 + n[1] * 0.05], outline, holes) > OUTER, into: P2 = in_ ? n : [-n[0], -n[1]];
        side(p, r, into, low, SECTION_Y, SIDE);
        side(lip[i]!, lip[j]!, [-into[0], -into[1]], SECTION_Y - 0.09, SECTION_Y, TOP);
        const at = (s: number, d: number): [number, number, number] => [a[0] + u[0] * s + into[0] * d, SECTION_Y, a[1] + u[1] * s + into[1] * d];
        const strip = (s0: number, s1: number, d0: number, d1: number, colour: string) => quad([at(s0, d0), at(s1, d0), at(s1, d1), at(s0, d1)], [0, 1, 0], colour, KIND.cap);
        // Along this wall: where the storey's windows are, clear of its corners.
        const gaps = windows.flatMap(([v, w]): P2[] => {
          const sv = (v[0] - a[0]) * u[0] + (v[1] - a[1]) * u[1], sw = (w[0] - a[0]) * u[0] + (w[1] - a[1]) * u[1], off_ = Math.abs((v[0] - a[0]) * u[1] - (v[1] - a[1]) * u[0]), turned = Math.abs((w[0] - v[0]) * u[1] - (w[1] - v[1]) * u[0]);
          const s0 = Math.min(sv, sw), s1 = Math.max(sv, sw);
          return off_ < 1.3 && turned < 0.05 && s1 - s0 > 0.4 && s0 > OUTER + 0.1 && s1 < L - OUTER - 0.1 ? [[s0, s1]] : [];
        }).sort((x, y) => x[0] - y[0]).filter((g, k, all) => !k || g[0] > all[k - 1]![1] + 0.1);
        const y3 = (v: P2): [number, number, number] => [v[0], SECTION_Y, v[1]];
        let from: [[number, number, number], [number, number, number]] = [y3(lip[i]!), y3(p)];
        for (const [s0, s1] of gaps) {
          quad([from[0], at(s0, -LIP), at(s0, OUTER), from[1]], [0, 1, 0], TOP, KIND.cap);
          strip(s0, s1, -LIP, 0.13, SILL); strip(s0, s1, 0.13, 0.2, GLASS); strip(s0, s1, 0.2, OUTER, SILL);
          from = [at(s1, -LIP), at(s1, OUTER)];
        }
        quad([from[0], y3(lip[j]!), y3(r), from[1]], [0, 1, 0], TOP, KIND.cap);
      });
    }
    flat(outline, holes, low, FLOOR);
    // Along its longest side and across it: every corner of the outline begins a new part of the house; a long part is two flats or more.
    let far = 0, u: P2 = [1, 0];
    outline.forEach((a, i) => { const b = outline[(i + 1) % outline.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > far) { far = l; u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; } });
    const at = (s: number, t: number): P2 => [u[0] * s - u[1] * t, u[1] * s + u[0] * t];
    const free = (p: P2) => insideBy(p, outline, holes) > OUTER - 0.06 && off(p) > SKIN - 0.06;
    const corners = [outline, ...holes].flat();
    const lines = (of: (p: P2) => number): number[] => {
      const ends: number[] = [];
      for (const v of corners.map(of).sort((x, y) => x - y)) if (!ends.length || v - ends.at(-1)! > 2.4) ends.push(v);
      ends[ends.length - 1] = Math.max(...corners.map(of));
      return ends.flatMap((v, i) => { const next = ends[i + 1]; if (next === undefined) return [v]; const n = Math.max(1, Math.round((next - v) / FLAT)); return Array.from({ length: n }, (_, k) => v + ((next - v) * k) / n); });
    };
    const S = lines((p) => p[0] * u[0] + p[1] * u[1]), T = lines((p) => -p[0] * u[1] + p[1] * u[0]);
    /** A wall on the line `k` from a to b, wherever that is inside the house, clear of the home and of the walls beside it. `door`: where its doorway is. */
    const wall = (along: boolean, k: number, a: number, b: number, thick: number, door?: number) => {
      const p = (v: number, d = 0) => (along ? at(v, k + d) : at(k + d, v));
      const yes = (v: number) => v <= b && (door === undefined || Math.abs(v - door) > DOOR / 2) && free(p(v)) && [APART, -APART].every((d) => insideBy(p(v, d), outline, holes) > 0 && off(p(v, d)) > 0);
      let from = NaN;
      for (let v = a; v <= b + 0.1; v += 0.1) {
        const is = yes(v);
        if (is && Number.isNaN(from)) from = v;
        if (is || Number.isNaN(from)) continue;
        const to = v - 0.05;
        if (to - from > 0.5) {
          const q = ([[from - 0.05, -1], [to, -1], [to, 1], [from - 0.05, 1]] as const).map(([w, d]) => p(w, (d * thick) / 2)), n: P2 = along ? [-u[1], u[0]] : [u[0], u[1]], e: P2 = along ? u : [-u[1], u[0]];
          quad(q.map((c) => [c[0], SECTION_Y - 0.004, c[1]]), [0, 1, 0], TOP, KIND.cap); // a hair under the outside walls' cap, which it runs into
          side(q[0]!, q[1]!, [-n[0], -n[1]], low, SECTION_Y, SIDE); side(q[3]!, q[2]!, n, low, SECTION_Y, SIDE);
          side(q[1]!, q[2]!, e, low, SECTION_Y, SIDE); side(q[0]!, q[3]!, [-e[0], -e[1]], low, SECTION_Y, SIDE);
        }
        from = NaN;
      }
    };
    /** One room's floor, a hair over the bare one, where all of the room is there; the first long narrow one of a flat has the stair. */
    let stair = false;
    const floor = (s0: number, s1: number, t0: number, t1: number, h: number) => {
      const mid: P2 = [(s0 + s1) / 2, (t0 + t1) / 2];
      if (![[s0, t0], [s1, t0], [s1, t1], [s0, t1], [s0, mid[1]], [s1, mid[1]], [mid[0], t0], [mid[0], t1], mid].every(([s, t]) => { const p = at(s!, t!); return insideBy(p, outline, holes) > -0.05 && off(p) > 0.1; })) return;
      const lay = (a0: number, a1: number, b0: number, b1: number, y: number, colour: string, k: number) => quad([at(a0, b0), at(a1, b0), at(a1, b1), at(a0, b1)].map((p) => [p[0], y, p[1]]), [0, 1, 0], colour, k);
      const wide = Math.min(s1 - s0, t1 - t0), long = Math.max(s1 - s0, t1 - t0);
      if (!stair && wide > 1.9 && wide < 4.4 && long > 3.6) {
        stair = true;
        const up = s1 - s0 > t1 - t0, a0 = (up ? s0 : t0) + 0.9, b0 = (up ? t0 : s0) + OUTER, b1 = b0 + Math.min(1.25, wide / 2 - 0.2), e: P2 = up ? [-u[0], -u[1]] : [u[1], -u[0]];
        for (let i = 0; i < 9; i++) {
          const a = a0 + i * 0.27, y = low + 0.045 * (i + 1);
          if (up) lay(a, a + 0.27, b0, b1, y, STEP, 0); else lay(b0, b1, a, a + 0.27, y, STEP, 0);
          side(up ? at(a, b0) : at(b0, a), up ? at(a, b1) : at(b1, a), e, y - 0.045, y, SIDE);
        }
        return;
      }
      const tiled = wide * long < 9 || h % 5 === 0;
      if (h % 3 || tiled) lay(s0, s1, t0, t1, low + 0.012, tiled ? TILES : BOARDS, tiled ? KIND.tiles : KIND.boards);
    };
    /** Halves a flat, and its halves, into rooms, each wall with a doorway. */
    const split = (s0: number, s1: number, t0: number, t1: number, h: number) => {
      const along = t1 - t0 > s1 - s0, size = along ? t1 - t0 : s1 - s0;
      if (size < ROOM * 1.35) { floor(s0, s1, t0, t1, h); return; }
      const r = hash32(h, 5), k = (along ? t0 : s0) + size * (0.38 + ((r % 100) / 100) * 0.24), [a, b] = along ? [s0, s1] : [t0, t1], near = (r >>> 8) % 2 ? a + 1.15 : b - 1.15;
      wall(along, k, a, b, THIN, near);
      const next = (i: number) => hash32(h, i) % 1e9;
      if (along) { split(s0, s1, t0, k, next(1)); split(s0, s1, k, t1, next(2)); } else { split(s0, k, t0, t1, next(1)); split(k, s1, t0, t1, next(2)); }
    };
    for (const k of S.slice(1, -1)) wall(false, k, T[0]!, T.at(-1)!, PARTY);
    for (const k of T.slice(1, -1)) wall(true, k, S[0]!, S.at(-1)!, PARTY);
    if (rooms) for (let i = 0; i + 1 < S.length; i++) for (let j = 0; j + 1 < T.length; j++) {
      const s0 = S[i]!, s1 = S[i + 1]!, t0 = T[j]!, t1 = T[j + 1]!;
      if (insideBy(at((s0 + s1) / 2, (t0 + t1) / 2), outline, holes) <= 0) continue;
      stair = (i + j) % 2 > 0;
      split(s0, s1, t0, t1, hash32(which + 11, i, j) % 1e9);
    }
    // The floor the home stands on, out to the middle of its walls, never past the front.
    if (!which) for (const r of mine) {
      const room = facing(r, false), wide = offsetRing(room, SKIN).map((p, i): P2 => (insideBy(p, outline, holes) > 0.03 ? p : room[i]!));
      flat(wide, [], SECTION_Y - 0.002, SIDE);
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
