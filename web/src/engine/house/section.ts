/**
 * What the open house looks like from above (docs/BUILDING.md "The fly-in"): a proper section on the home's floor line.
 * The outside walls and a few walls between flats end in one dark cut; between them lies a plain matt floor, a step lower.
 * Nothing stands on it: only the home has an inside. Made up from the outline alone. One mesh, numbers only.
 */
import * as THREE from 'three';
import { facing, hash32, insideBy, offsetRing, outsideBy } from '../../lib/facade';

type P2 = [number, number];
type Ring = { outline: P2[]; holes: P2[][]; top: number };
/** The cut's height, how deep the floor lies under it, and how thick walls are outside and between flats, metres. */
export const SECTION_Y = -0.02;
export const ROOM_DEEP = 0.4;
const OUTER = 0.42, INNER = 0.24, SKIN = 0.32;
/** The cut walls, the plaster on their sides, and one matt floor for all the neighbours. */
const TOP = '#4d463f', SIDE = '#827869', FLOOR = '#6c6253';
/** About as wide as a flat, metres. */
const FLAT = 9;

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
    flat(outline, holes, low, FLOOR);
    // The walls between flats, every so often along and across its longest side.
    let far = 0, u: P2 = [1, 0];
    outline.forEach((a, i) => { const b = outline[(i + 1) % outline.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > far) { far = l; u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; } });
    const at = (s: number, t: number): P2 => [u[0] * s - u[1] * t, u[1] * s + u[0] * t];
    const s_ = outline.map((p) => p[0] * u[0] + p[1] * u[1]), t_ = outline.map((p) => -p[0] * u[1] + p[1] * u[0]);
    const box = [[Math.min(...s_), Math.max(...s_)], [Math.min(...t_), Math.max(...t_)]] as const;
    const free = (p: P2) => insideBy(p, outline, holes) > OUTER - 0.06 && off(p) > SKIN - 0.06;
    const wall = (along: boolean, k: number, a: number, b: number) => {
      const f = k - INNER / 2, g = k + INNER / 2, q = (along ? [[a, f], [b, f], [b, g], [a, g]] : [[f, a], [f, b], [g, b], [g, a]]).map(([s, t]) => at(s!, t!));
      quad(q.map((p) => [p[0], SECTION_Y, p[1]]), [0, 1, 0], TOP, 3);
      const n: P2 = along ? [-u[1], u[0]] : [u[0], u[1]];
      side(q[0]!, q[1]!, [-n[0], -n[1]], low, SECTION_Y, SIDE); side(q[3]!, q[2]!, n, low, SECTION_Y, SIDE);
    };
    for (const along of [true, false]) {
      const [k0, k1] = box[along ? 1 : 0], [v0, v1] = box[along ? 0 : 1], n = Math.max(1, Math.round((k1 - k0) / FLAT));
      for (let i = 1; i < n; i++) {
        const k = k0 + ((k1 - k0) * i) / n + ((hash32(which + 11, i, along ? 1 : 2) % 1000) / 1000 - 0.5) * 1.6;
        let a = NaN;
        for (let v = v0; v <= v1 + 0.1; v += 0.1) {
          const yes = v <= v1 && free(along ? at(v, k) : at(k, v));
          if (yes && Number.isNaN(a)) a = v;
          if (!yes && !Number.isNaN(a)) { if (v - a > 1) wall(along, k, a - 0.05, v - 0.05); a = NaN; }
        }
      }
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
