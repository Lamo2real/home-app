/**
 * Which space of the home every spot is in (docs/LIVE-SUN.md "The rooms"), as a small picture the shaders look up: any
 * shape of room, an L or a slanted wall, for the price of one look. Rooms with no wall between them (a living room open to
 * its kitchen) are one space, and near a doorway a spot belongs a little to the space on the other side, so light ends in
 * no line on the floor. Pure: no graphics card.
 */
import type { HomeLayout } from '../../../../shared/contract';
import { smoothstep } from './ease';
import { MAX_DOORS, MAX_ROOMS } from './shared';

type Point = readonly [number, number];
export type Box = [number, number, number, number];
/** Cells along each side of the picture. */
export const CELLS = 128;
/** In no space. */
export const NOWHERE = 255;
/** An open stretch between two rooms longer than this makes them one space, metres. */
const OPEN_M = 0.7;
/** How far a doorway's light is shared, metres. */
const SHARE_M = 2;

export type PlanMap = {
  /** What the picture covers, metres: min x, min z, max x, max z. */
  box: Box;
  /** Four numbers a cell: its space, its nearest doorway (counted from 1; 0: none), the space through the nearest doorway, and how much of it (0..127 is up to half). */
  data: Uint8Array;
};
export type Space = {
  /** The rooms it is made of. */
  ids: string[];
  box: Box;
  /** Its floor, m², and how long its walls are, metres. */
  floor: number; round: number;
};
/** A doorway between two spaces: its middle, the way it runs, half its width and its height, metres. */
export type Doorway = { at: Point; u: Point; half: number; head: number };
export type Home = { spaces: Space[]; map: PlanMap; doors: Doorway[]; /** The space a spot is in (-1: none). */ at(x: number, z: number): number };

export const NO_HOME: Home = { spaces: [], map: { box: [0, 0, 1, 1], data: new Uint8Array(CELLS * CELLS * 4).fill(NOWHERE) }, doors: [], at: () => -1 };

/** How far a point is from a stretch of line. */
export function fromLine(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
  const t = l > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l)) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
}

/** The rooms and walls of a layout as spaces and their picture. */
export function planHome(layout: HomeLayout): Home {
  const rooms = layout.rooms
    .map((r) => ({ id: r.id, p: (r.polygon ?? []).filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1])) as Point[] }))
    .filter((r) => r.p.length > 2).slice(0, 250);
  if (!rooms.length) return NO_HOME;
  const all = rooms.flatMap((r) => r.p), pad = 0.4, n = CELLS;
  const box: Box = [Math.min(...all.map((q) => q[0])) - pad, Math.min(...all.map((q) => q[1])) - pad, Math.max(...all.map((q) => q[0])) + pad, Math.max(...all.map((q) => q[1])) + pad];
  const cw = (box[2] - box[0]) / n, ch = (box[3] - box[1]) / n;
  const px = (i: number) => box[0] + (i + 0.5) * cw, pz = (j: number) => box[1] + (j + 0.5) * ch;
  // Each room's cells, a row at a time.
  const room = new Uint8Array(n * n).fill(NOWHERE);
  rooms.forEach((r, k) => {
    for (let j = 0; j < n; j++) {
      const z = pz(j), xs: number[] = [];
      r.p.forEach((a, i) => { const b = r.p[(i + 1) % r.p.length]!; if ((a[1] > z) !== (b[1] > z)) xs.push(a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])); });
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        for (let i = Math.max(0, Math.ceil((xs[q]! - box[0]) / cw - 0.5)); i < n && px(i) < xs[q + 1]!; i++) if (room[j * n + i] === NOWHERE) room[j * n + i] = k;
      }
    }
  });
  // Where two rooms meet with no wall between them they are one space.
  const walls = layout.walls.filter((w) => [...w.a, ...w.b].every(Number.isFinite)).map((w) => ({ a: w.a as Point, b: w.b as Point, half: (w.thickness ?? 0.12) / 2 + Math.max(cw, ch) }));
  const root = rooms.map((_, k) => k);
  const top = (k: number): number => (root[k] === k ? k : (root[k] = top(root[k]!)));
  const open = new Map<number, number>();
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = room[j * n + i]!;
    if (a === NOWHERE) continue;
    for (const [di, dj, long] of [[1, 0, ch], [0, 1, cw]] as const) {
      if (i + di >= n || j + dj >= n) continue;
      const b = room[(j + dj) * n + i + di]!;
      if (b === NOWHERE || b === a) continue;
      const m: Point = [px(i) + (di * cw) / 2, pz(j) + (dj * ch) / 2];
      if (walls.some((w) => fromLine(m, w.a, w.b) < w.half)) continue;
      const key = Math.min(a, b) * 256 + Math.max(a, b);
      open.set(key, (open.get(key) ?? 0) + long);
    }
  }
  for (const [key, long] of open) if (long > OPEN_M) root[top(key % 256)] = top(Math.floor(key / 256));
  const roots = [...new Set(rooms.map((_, k) => top(k)))].slice(0, MAX_ROOMS);
  const spaces: Space[] = roots.map((k) => ({ ids: rooms.filter((_, q) => top(q) === k).map((r) => r.id), box: [Infinity, Infinity, -Infinity, -Infinity], floor: 0, round: 0 }));
  const of = rooms.map((_, k) => roots.indexOf(top(k)));
  const data = new Uint8Array(n * n * 4), space = (c: number) => { const r = room[c]!; return r === NOWHERE || of[r]! < 0 ? NOWHERE : of[r]!; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = j * n + i, s = space(c);
    data[c * 4] = data[c * 4 + 2] = s;
    if (s === NOWHERE) continue;
    const S = spaces[s]!, B = S.box;
    B[0] = Math.min(B[0], px(i) - cw / 2); B[1] = Math.min(B[1], pz(j) - ch / 2); B[2] = Math.max(B[2], px(i) + cw / 2); B[3] = Math.max(B[3], pz(j) + ch / 2);
    S.floor += cw * ch;
    for (const [di, dj, long] of [[1, 0, ch], [-1, 0, ch], [0, 1, cw], [0, -1, cw]] as const) {
      const x = i + di, z = j + dj, o = x < 0 || z < 0 || x >= n || z >= n ? NOWHERE : space(z * n + x);
      if (o !== s) S.round += long;
    }
  }
  const at = (x: number, z: number) => {
    const i = Math.floor((x - box[0]) / cw), j = Math.floor((z - box[1]) / ch);
    if (!(i >= 0 && j >= 0 && i < n && j < n)) return -1;
    const s = data[(j * n + i) * 4]!;
    return s === NOWHERE ? -1 : s;
  };
  /** The same for the nearest doorway that leads elsewhere: where two are as near, neither counts, so no edge shows between them. */
  const next = new Uint8Array(n * n);
  // Near a doorway a spot is lit through it by the space on its other side (shaders.ts `ltDoorway` says how much): here is which
  // doorway, and how near.
  const doors: Doorway[] = [];
  for (const w of layout.walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (!(len > 1e-3)) continue;
    const ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len;
    for (const o of w.openings ?? []) {
      if (o.kind === 'window' || !Number.isFinite(o.at) || !(o.width > 0)) continue;
      const cx = w.a[0] + ux * o.at, cz = w.a[1] + uz * o.at;
      const p = at(cx - uz * 0.4, cz + ux * 0.4), q = at(cx + uz * 0.4, cz - ux * 0.4);
      if (p < 0 || q < 0 || p === q) continue;
      if (doors.length >= MAX_DOORS) continue;
      const nth = doors.push({ at: [cx, cz], u: [ux, uz], half: o.width / 2, head: Math.min(2.6, o.head ?? 2.1) });
      const a: Point = [cx - (ux * o.width) / 2, cz - (uz * o.width) / 2], b: Point = [cx + (ux * o.width) / 2, cz + (uz * o.width) / 2];
      const i0 = Math.max(0, Math.floor((cx - o.width / 2 - SHARE_M - box[0]) / cw)), i1 = Math.min(n - 1, Math.ceil((cx + o.width / 2 + SHARE_M - box[0]) / cw));
      const j0 = Math.max(0, Math.floor((cz - o.width / 2 - SHARE_M - box[1]) / ch)), j1 = Math.min(n - 1, Math.ceil((cz + o.width / 2 + SHARE_M - box[1]) / ch));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const c = (j * n + i) * 4, s = data[c]!;
        if (s !== p && s !== q) continue;
        const k = Math.round(127 * (1 - smoothstep(0, SHARE_M, fromLine([px(i), pz(j)], a, b))));
        const to = s === p ? q : p;
        if (k > data[c + 3]!) { if (data[c + 2] !== to) next[c / 4] = data[c + 3]!; data[c + 3] = k; data[c + 2] = to; data[c + 1] = nth; }
        else if (data[c + 2] !== to && k > next[c / 4]!) next[c / 4] = k;
      }
    }
  }
  for (let c = 0; c < n * n; c++) {
    const k = data[c * 4 + 3]!, l = next[c]!;
    if (l) data[c * 4 + 3] = k > 126 ? k : Math.round((127 * (k - l)) / (127 - l));
  }
  return { spaces, map: { box, data }, doors, at };
}
