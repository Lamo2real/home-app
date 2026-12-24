/**
 * What the open house looks like from above (docs/BUILDING.md "The fly-in"): the rest of the house is closed at the home's
 * floor line with a flat roof of its own, a low stone edge round it and one fine welded line where a wall between two flats
 * runs, a low rooflight here and there. No rooms and no loose walls: only the home is open. Further from the home it goes quiet (house/material.ts). Made
 * up from the outline alone. One mesh, numbers only.
 */
import * as THREE from 'three';
import { facing, hash32, insideBy, offsetRing, outsideBy } from '../../lib/facade';

type P2 = [number, number];
type Ring = { outline: P2[]; holes: P2[][]; top: number };
/** The edge's height, and how deep the roof lies behind it, metres. */
export const SECTION_Y = -0.02;
export const ROOF_DEEP = 0.24;
/** How wide the stone edge is, the ground the home stands on past its rooms, and a welded line. */
const EDGE = 0.36, SKIN = 0.32, LINE = 0.16;
/** The edge's stone, its inner side, the roof, and the lines on it. */
const STONE = '#8f8a82', SIDE = '#7d7972', ROOF = '#73736f', WELD = '#5f5f5c', CURB = '#77756f', GLASS = '#30373c', PIPE = '#6b6a66';
/** What the shader does with a face: plain, the roof's felt, the stone edge, a welded line. */
export const KIND = { plain: 0, roof: 1, edge: 2, line: 3 } as const;
/** About as wide as a flat, metres; a line never runs nearer than this along a wall. */
const FLAT = 10, APART = 1.25;
/** How far the edge stands out over the wall under it: enough to close the joint. */
const LIP = 0.008;

/** `mine`: the home's rooms on the plan; the roof leaves them their own floor. `roofed`: which rings wear their own roof, let down (low-roof.ts): they get none here. */
export function sectionGeometry(rings: readonly Ring[], mine: readonly P2[][], roofed: readonly boolean[] = []): THREE.BufferGeometry | null {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], kind: number[] = [], index: number[] = [], c = new THREE.Color();
  const low = SECTION_Y - ROOF_DEEP;
  const quad = (p: readonly (readonly [number, number, number])[], n: [number, number, number], colour: string, k = 0, shade: readonly number[] = [1, 1, 1, 1]) => {
    const at = pos.length / 3, [a, b, d] = [p[0]!, p[1]!, p[2]!];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const front = (u[1]! * v[2]! - u[2]! * v[1]!) * n[0] + (u[2]! * v[0]! - u[0]! * v[2]!) * n[1] + (u[0]! * v[1]! - u[1]! * v[0]!) * n[2] > 0;
    c.set(colour);
    p.forEach((q, i) => { pos.push(...q); nor.push(...n); col.push(c.r * shade[i]!, c.g * shade[i]!, c.b * shade[i]!); kind.push(k); });
    index.push(at, at + (front ? 1 : 2), at + (front ? 2 : 1), at, at + (front ? 2 : 3), at + (front ? 3 : 2));
  };
  const flat = (outline: P2[], holes: P2[][], y: number, colour: string, k = 0) => {
    const all = [...outline, ...holes.flat()], at = pos.length / 3;
    c.set(colour);
    for (const [x, z] of all) { pos.push(x, y, z); nor.push(0, 1, 0); col.push(c.r, c.g, c.b); kind.push(k); }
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
    const own = !!roofed[which];
    // The edge: a hair proud of the wall under it, and its inner side down to the roof.
    if (!own) for (const q of [outline, ...holes]) {
      const inner = offsetRing(q, -EDGE), lip = offsetRing(q, LIP), y3 = (v: P2): [number, number, number] => [v[0], SECTION_Y, v[1]];
      q.forEach((_, i) => {
        const j = (i + 1) % q.length, p = inner[i]!, r = inner[j]!, l = Math.hypot(r[0] - p[0], r[1] - p[1]) || 1, n: P2 = [(r[1] - p[1]) / l, -(r[0] - p[0]) / l];
        const into: P2 = insideBy([(p[0] + r[0]) / 2 + n[0] * 0.05, (p[1] + r[1]) / 2 + n[1] * 0.05], outline, holes) > EDGE ? n : [-n[0], -n[1]];
        side(p, r, into, low, SECTION_Y, SIDE);
        side(lip[i]!, lip[j]!, [-into[0], -into[1]], SECTION_Y - 0.09, SECTION_Y, STONE);
        quad([y3(lip[i]!), y3(lip[j]!), y3(r), y3(p)], [0, 1, 0], STONE, KIND.edge);
      });
    }
    if (!own) flat(outline, holes, low, ROOF, KIND.roof);
    // Along its longest side and across it: every corner of the outline begins a new part of the house; a long part is two flats or more.
    let far = 0, u: P2 = [1, 0];
    outline.forEach((a, i) => { const b = outline[(i + 1) % outline.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > far) { far = l; u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; } });
    const at = (s: number, t: number): P2 => [u[0] * s - u[1] * t, u[1] * s + u[0] * t];
    const corners = [outline, ...holes].flat();
    const lines = (of: (p: P2) => number): number[] => {
      const ends: number[] = [];
      for (const v of corners.map(of).sort((x, y) => x - y)) if (!ends.length || v - ends.at(-1)! > 2.4) ends.push(v);
      ends[ends.length - 1] = Math.max(...corners.map(of));
      return ends.flatMap((v, i) => { const next = ends[i + 1]; if (next === undefined) return [v]; const n = Math.max(1, Math.round((next - v) / FLAT)); return Array.from({ length: n }, (_, k) => v + ((next - v) * k) / n); });
    };
    const S = lines((p) => p[0] * u[0] + p[1] * u[1]), T = lines((p) => -p[0] * u[1] + p[1] * u[0]);
    /** A welded line from edge to edge at `k`, wherever that is on the roof, clear of the home and of the edges beside it. */
    const line = (along: boolean, k: number, a: number, b: number) => {
      const p = (v: number, d = 0) => (along ? at(v, k + d) : at(k + d, v));
      const yes = (v: number) => v <= b && insideBy(p(v), outline, holes) > EDGE - 0.06 && off(p(v)) > SKIN - 0.06 && [APART, -APART].every((d) => insideBy(p(v, d), outline, holes) > 0 && off(p(v, d)) > 0);
      let from = NaN;
      for (let v = a; v <= b + 0.1; v += 0.1) {
        const is = yes(v);
        if (is && Number.isNaN(from)) from = v;
        if (is || Number.isNaN(from)) continue;
        if (v - from > 3) quad(([[from - 0.05, -1], [v - 0.05, -1], [v - 0.05, 1], [from - 0.05, 1]] as const).map(([w, d]) => { const q = p(w, (d * LINE) / 2); return [q[0], low + 0.02, q[1]] as const; }), [0, 1, 0], WELD, KIND.line);
        from = NaN;
      }
    };
    if (!own) for (const k of S.slice(1, -1)) line(false, k, T[0]!, T.at(-1)!);
    if (!own) for (const k of T.slice(1, -1)) line(true, k, S[0]!, S.at(-1)!);
    // On each flat's piece of roof one low rooflight and a pipe, all under the edge's height and clear of it, the lines and the home.
    const box = (s: number, t: number, w: number, d: number, y1: number, colour: string, top: string, frame: number) => {
      const q = ([[-w, -d], [w, -d], [w, d], [-w, d]] as const).map(([i, j]) => at(s + i / 2, t + j / 2));
      if (!q.every((p) => insideBy(p, outline, holes) > 0.9 && off(p) > 1.4)) return;
      const v: P2 = [-u[1], u[0]], up = (p: readonly P2[], y: number) => p.map((c) => [c[0], y, c[1]] as const);
      side(q[0]!, q[1]!, [-v[0], -v[1]], low, y1, colour); side(q[2]!, q[3]!, v, low, y1, colour);
      side(q[1]!, q[2]!, u, low, y1, colour); side(q[3]!, q[0]!, [-u[0], -u[1]], low, y1, colour);
      quad(up(q, y1), [0, 1, 0], colour);
      if (frame) quad(up(([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => at(s + i * (w / 2 - frame), t + j * (d / 2 - frame))), y1 + 0.004), [0, 1, 0], top);
    };
    if (!own) for (let i = 0; i + 1 < S.length; i++) for (let j = 0; j + 1 < T.length; j++) {
      const w = S[i + 1]! - S[i]!, d = T[j + 1]! - T[j]!, h = hash32(which + 11, i, j);
      if (w < 3 || d < 3) continue;
      const s = S[i]! + w * (0.3 + 0.4 * ((h % 97) / 97)), t = T[j]! + d * (0.35 + 0.3 * (((h >>> 9) % 97) / 97));
      box(s, t, 1.5, 1, low + 0.17, CURB, GLASS, 0.1);
      box(s + (h % 2 ? 2.1 : -2.1), t + 0.9, 0.3, 0.3, low + 0.21, PIPE, PIPE, 0);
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
