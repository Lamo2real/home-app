/**
 * Nothing of your own building shows inside your rooms (docs/BUILDING.md "Out of the windows"). A home saved a metre or two
 * out has walls, balconies or a floor slab of its house standing in it. Every wall is parted where it passes into a room,
 * and what lies inside is marked as "before" the rooms: left out while you look out, and there as ever from the street.
 * A home that sits right in its building is left as built: what only reaches into the home's own wall counts as outside.
 * Numbers only.
 */
import * as THREE from 'three';
import { insideBy } from '../../lib/facade';
import type { HousePoint } from '../../lib/house-spec';
import { PIECES, type HouseMesh } from './build';
import type { Panes, Solid } from './mesh';

/** This near a room's edge is inside the home's own wall, whose middle runs on that line, and nobody sees it: the frames of its own windows end there. */
const KEEP = 0.05;

/** A corner as all its numbers in a row: place (3), normal (3), uv (2), what the shader reads (4). */
type Corner = number[];
/** How far inside a face of the prism a corner is; negative outside. */
type Face = (c: Corner) => number;

/** A flat shape in two: what lies inside a face, and what lies outside. */
function halve(shape: Corner[], face: Face): [Corner[], Corner[]] {
  const inside: Corner[] = [], outside: Corner[] = [];
  shape.forEach((c, i) => {
    const d = shape[(i + 1) % shape.length]!, s = face(c), t = face(d);
    if (s >= 0) inside.push(c);
    if (s <= 0) outside.push(c);
    if ((s > 0 && t < 0) || (s < 0 && t > 0)) { const k = s / (s - t), m = c.map((v, j) => v + (d[j]! - v) * k); inside.push(m); outside.push(m); }
  });
  return [inside, outside];
}

/** Twice the area of a flat shape. */
function size(s: Corner[]): number {
  const at = (c: Corner) => new THREE.Vector3(c[0], c[1], c[2]), a = at(s[0]!);
  return s.slice(1, -1).reduce((t, c, i) => t.add(at(c).sub(a).cross(at(s[i + 2]!).sub(a))), new THREE.Vector3()).length();
}

/** The rooms as upright three-sided prisms from their floor to `high`: each its faces and the box round it. */
function prisms(rooms: readonly HousePoint[][], high: number): { faces: Face[]; min: number[]; max: number[] }[] {
  return rooms.filter((r) => r.length > 2).flatMap((r) => THREE.ShapeUtils.triangulateShape(r.map(([x, z]) => new THREE.Vector2(x, z)), []).map((t) => {
    let [a, b, c] = t.map((i) => r[i!]!) as [HousePoint, HousePoint, HousePoint];
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];
    const side = (p: HousePoint, q: HousePoint): Face => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return (v) => ((q[0] - p[0]) * (v[2]! - p[1]) - (q[1] - p[1]) * (v[0]! - p[0])) / l; };
    // Just over the floor: what ends on it, as the walls of the floors below do, is left alone.
    const low = 0.005, faces = [side(a, b), side(b, c), side(c, a), (v: Corner) => v[1]! - low, (v: Corner) => high - v[1]!];
    return { faces, min: [Math.min(a[0], b[0], c[0]), low, Math.min(a[1], b[1], c[1])], max: [Math.max(a[0], b[0], c[0]), high, Math.max(a[1], b[1], c[1])] };
  }));
}

type Prisms = ReturnType<typeof prisms>;
/** Whether a triangle lies wholly to one side of the box round all the rooms: nearly all of a house does, and is not looked at further. */
function apart(pos: number[], by: Prisms): (i: number, j: number, k: number) => boolean {
  const min = [0, 1, 2].map((a) => Math.min(...by.map((p) => p.min[a]!))), max = [0, 1, 2].map((a) => Math.max(...by.map((p) => p.max[a]!)));
  return (i, j, k) => {
    for (let a = 0; a < 3; a++) {
      const u = pos[i * 3 + a]!, v = pos[j * 3 + a]!, w = pos[k * 3 + a]!;
      if ((u <= min[a]! && v <= min[a]! && w <= min[a]!) || (u >= max[a]! && v >= max[a]! && w >= max[a]!)) return true;
    }
    return false;
  };
}
/** A shape parted by the prisms: what lies in none of them, and what lies in one. */
function part(shape: Corner[], by: Prisms): { out: Corner[][]; in: Corner[][] } {
  let out = [shape];
  const inside: Corner[][] = [];
  for (const { faces, min, max } of by) {
    out = out.flatMap((s) => {
      if ([0, 1, 2].some((k) => s.every((c) => c[k]! <= min[k]!) || s.every((c) => c[k]! >= max[k]!))) return [s];
      const rest: Corner[][] = [];
      let left = s;
      for (const face of faces) {
        const [yes, no] = halve(left, face);
        if (no.length > 2 && size(no) > 1e-5) rest.push(no);
        left = yes;
        if (left.length < 3) break;
      }
      if (left.length < 3 || size(left) < 1e-4) return [s]; // only touched
      inside.push(left);
      return rest;
    });
  }
  return { out, in: inside };
}

/** Whether any of these reaches past the home's own walls into a room. */
function deep(shapes: Corner[][], rooms: HousePoint[][]): boolean {
  return shapes.some((s) => {
    const at = s.map((c): HousePoint => [c[0]!, c[2]!]), mid: HousePoint = [at.reduce((t, p) => t + p[0], 0) / at.length, at.reduce((t, p) => t + p[1], 0) / at.length];
    // Its corners, the middles of its sides and its own middle: a flat shape across a room has one of them well inside.
    return [...at, ...at.map((p, i): HousePoint => { const q = at[(i + 1) % at.length]!; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; }), mid].some((p) => rooms.some((r) => insideBy(p, r) > KEEP));
  });
}

/** Walls, balconies, roofs: parted along the rooms, what is inside marked 2 (mesh.ts `before`). */
function solid(s: Solid, by: Prisms, rooms: HousePoint[][]): void {
  const index: number[] = [];
  const corner = (i: number): Corner => [...s.pos.slice(i * 3, i * 3 + 3), ...s.nor.slice(i * 3, i * 3 + 3), ...s.uv.slice(i * 2, i * 2 + 2), ...s.mat.slice(i * 4, i * 4 + 4)];
  const add = (shape: Corner[], mark: number) => {
    const first = s.pos.length / 3;
    for (const c of shape) {
      s.pos.push(c[0]!, c[1]!, c[2]!); s.nor.push(c[3]!, c[4]!, c[5]!); s.uv.push(c[6]!, c[7]!);
      s.mat.push(c[8]!, Math.round(c[9]!), c[10]! | mark, c[11]!);
    }
    for (let i = 1; i < shape.length - 1; i++) index.push(first, first + i, first + i + 1);
  };
  const far = apart(s.pos, by);
  let parted = false;
  for (let t = 0; t < s.index.length; t += 3) {
    const [i, j, k] = [s.index[t]!, s.index[t + 1]!, s.index[t + 2]!];
    const cut = far(i, j, k) || s.mat[i * 4 + 2]! & 2 ? null : part([corner(i), corner(j), corner(k)], by);
    if (!cut || !deep(cut.in, rooms)) { index.push(i, j, k); continue; }
    parted = true;
    for (const shape of cut.out) add(shape, 0);
    for (const shape of cut.in) add(shape, 2);
  }
  if (!parted) return;
  s.index.length = 0;
  for (const i of index) s.index.push(i);
}

/** Windows and doors: one that reaches into a room is marked whole (it is small). */
function panes(p: Panes, by: Prisms, rooms: HousePoint[][]): void {
  const corner = (i: number): Corner => p.pos.slice(i * 3, i * 3 + 3);
  // Every triangle of an opening begins at its first corner (mesh.ts Panes.pane).
  const inside = new Set<number>(), far = apart(p.pos, by);
  for (let t = 0; t < p.index.length; t += 3) {
    const [i, j, k] = [p.index[t]!, p.index[t + 1]!, p.index[t + 2]!];
    if (!far(i, j, k) && deep(part([corner(i), corner(j), corner(k)], by).in, rooms)) inside.add(i);
  }
  for (let t = 0; t < p.index.length; t += 3) if (inside.has(p.index[t]!)) for (let k = 0; k < 3; k++) p.info[p.index[t + k]! * 4 + 3]! |= 2;
}

/** `rooms`: the home on the plan; `high`: how high its walls are, metres. */
export function clearRooms(house: HouseMesh, rooms: readonly HousePoint[][], high: number): void {
  const by = prisms(rooms, high), shapes = rooms.map((r) => [...r]);
  if (!by.length) return;
  for (const piece of PIECES) solid(house.solid[piece], by, shapes);
  for (const piece of ['below', 'home', 'above'] as const) panes(house.panes[piece], by, shapes);
}
