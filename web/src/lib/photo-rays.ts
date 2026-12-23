/**
 * The home as plain blocks, and what a line of sight meets in it (docs/LOOK.md "Photographs"). The photographs use it to
 * choose where the camera stands (lib/photo-spot.ts) and to follow the light that bounces off walls, floors and
 * furniture (engine/photo/studio.ts). Pure: plan metres, y up from the floor.
 */
import type { Fixture, HomeLayout } from '../../../shared/contract';
import { defaultShade, furnitureParts } from './catalog';
import { pointInPolygon, WALL_DEFAULTS } from './layout-edit';

export type P3 = readonly [number, number, number];
export type RGB3 = readonly [number, number, number];
export type HitKind = 'wall' | 'window' | 'floor' | 'ceiling' | 'thing' | 'out';
/** `t`: how far, m. `n`: the way the surface faces, towards you. `id`: which wall or which piece of furniture, and `roomId`: whose. */
export type Hit = { t: number; what: HitKind; id: number; n: P3; albedo: RGB3; roomId?: string };

type Hole = { from: number; to: number; y0: number; y1: number; glass: boolean };
type Block = {
  /** Its middle on the plan, and its own two directions there. */
  x: number; z: number; ax: readonly [number, number]; az: readonly [number, number];
  hw: number; hd: number; y0: number; y1: number; id: number; what: 'wall' | 'thing'; holes: Hole[] | null; albedo: RGB3; roomId?: string;
};
/** A window: its middle, half its size, and the way into the home. */
export type Portal = { roomId: string; x: number; z: number; y0: number; y1: number; half: number; along: readonly [number, number]; into: readonly [number, number]; area: number };
/** `lamps`: the lamps that stand or hang in a room, as blocks: only a camera minds them, their own light does not. */
export type PhotoWorld = { blocks: Block[]; lamps: Block[]; top: number; rooms: HomeLayout['rooms']; portals: Portal[] };

const WALL_ALBEDO: RGB3 = [0.8, 0.76, 0.7], CEILING_ALBEDO: RGB3 = [0.84, 0.82, 0.78], THING_ALBEDO: RGB3 = [0.42, 0.34, 0.27];
const FLOOR_ALBEDO: Record<string, RGB3> = { wood: [0.42, 0.27, 0.16], tile: [0.6, 0.59, 0.56], carpet: [0.45, 0.42, 0.38], stone: [0.5, 0.48, 0.45] };
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Lamps are numbered from here on, after the furniture. */
export const LAMP_ID = 1e6;
/** Too low to stand in the way of anything: rugs. */
const FLAT = 0.06;

export function photoWorld(layout: HomeLayout): PhotoWorld {
  const blocks: Block[] = [], portals: Portal[] = [];
  let top = 0;
  layout.walls.forEach((w, id) => {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (!(len > 0.01)) return;
    const h = finite(w.height) && w.height > 0 ? w.height : WALL_DEFAULTS.height;
    const hd = (finite(w.thickness) && w.thickness > 0 ? w.thickness : WALL_DEFAULTS.thickness) / 2;
    const ax = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len] as const, az = [-ax[1], ax[0]] as const;
    top = Math.max(top, h);
    const holes: Hole[] = [];
    for (const o of w.openings ?? []) {
      if (!finite(o.at) || !(o.width > 0)) continue;
      const win = o.kind === 'window', y0 = win ? o.sill ?? 0.45 : 0, y1 = o.head ?? (win ? 2.15 : 2.1);
      const x = w.a[0] + ax[0] * o.at, z = w.a[1] + ax[1] * o.at;
      const side = (s: number) => layout.rooms.find((r) => r.polygon.length > 2 && pointInPolygon([x + az[0] * s * (hd + 0.25), z + az[1] * s * (hd + 0.25)], r.polygon));
      const a = side(1), b = side(-1), out = !a !== !b;
      holes.push({ from: o.at - o.width / 2 - len / 2, to: o.at + o.width / 2 - len / 2, y0, y1, glass: win });
      if (win && out) {
        const s = a ? 1 : -1;
        portals.push({ roomId: (a ?? b)!.id, x, z, y0, y1, half: o.width / 2, along: ax, into: [az[0] * s, az[1] * s], area: o.width * (y1 - y0) });
      }
      // A door with nothing behind it is shut: the way out of the home.
      if (!win && out) holes.pop();
    }
    blocks.push({ x: (w.a[0] + w.b[0]) / 2, z: (w.a[1] + w.b[1]) / 2, ax, az, hw: len / 2 + hd, hd, y0: 0, y1: h, id, what: 'wall', holes: holes.length ? holes : null, albedo: WALL_ALBEDO });
  });
  layout.furniture.forEach((f, id) => {
    const [x, y, z] = f.position;
    if (![x, z].every(finite)) return;
    const a = ((finite(f.rotation) ? f.rotation : 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), base = finite(y) ? y : 0;
    for (const p of furnitureParts(f)) {
      if (![p.hw, p.hd, p.y1].every(finite) || p.y1 - p.y0 < FLAT) continue;
      blocks.push({
        x: x + p.x * cos + p.z * sin, z: z - p.x * sin + p.z * cos, ax: [cos, -sin], az: [sin, cos],
        hw: p.hw, hd: p.hd, y0: base + p.y0, y1: base + p.y1, id, what: 'thing', holes: null, albedo: THING_ALBEDO, roomId: f.roomId,
      });
    }
  });
  const lamps: Block[] = [];
  top ||= WALL_DEFAULTS.height;
  layout.fixtures.forEach((f, i) => {
    const [x, y, z] = f.position, shade = f.shade === undefined ? defaultShade(f.kind) : f.shade;
    if (![x, y, z].every(finite) || !['floor_lamp', 'table_lamp', 'pendant', 'chandelier'].includes(f.kind)) return;
    const r = Math.max(0.08, (shade?.diameter ?? 0.2) / 2), at = lampPoint(f, top)[1];
    lamps.push({ x, z, ax: [1, 0], az: [0, 1], hw: r, hd: r, y0: at - 0.2, y1: at + 0.2, id: LAMP_ID + i, what: 'thing', holes: null, albedo: THING_ALBEDO, roomId: f.roomId });
    if (f.kind === 'floor_lamp') lamps.push({ x, z, ax: [1, 0], az: [0, 1], hw: 0.03, hd: 0.03, y0: 0, y1: at, id: LAMP_ID + i, what: 'thing', holes: null, albedo: THING_ALBEDO });
  });
  return { blocks, lamps, top, rooms: layout.rooms, portals };
}

/** About where a lamp shines from: it is drawn below its hook or above its foot. */
export function lampPoint(f: Pick<Fixture, 'kind' | 'position'>, top: number): P3 {
  const [x, y, z] = f.position;
  switch (f.kind) {
    case 'pendant': return [x, Math.max(1.4, Math.min(y, top) - 0.75), z];
    case 'chandelier': return [x, Math.max(1.5, Math.min(y, top) - 0.6), z];
    case 'floor_lamp': return [x, y + 1.45, z];
    case 'table_lamp': return [x, y + 0.38, z];
    case 'ceiling': case 'recessed': return [x, Math.min(y, top) - 0.12, z];
    default: return [x, y, z];
  }
}

/** The first thing a line of sight from `o` along the unit vector `d` meets. `lamps`: lampshades stand in the way too. */
export function cast(w: PhotoWorld, o: P3, d: P3, far = 30, lamps = false): Hit {
  let best: Hit = { t: far, what: 'out', id: -1, n: [-d[0], -d[1], -d[2]], albedo: [0, 0, 0] };
  if (d[1] < -1e-6 && o[1] > 0) {
    const t = -o[1] / d[1];
    if (t < best.t) best = { t, what: 'floor', id: -1, n: [0, 1, 0], albedo: FLOOR_ALBEDO.wood! };
  } else if (d[1] > 1e-6 && o[1] < w.top) {
    const t = (w.top - o[1]) / d[1];
    if (t < best.t) best = { t, what: 'ceiling', id: -1, n: [0, -1, 0], albedo: CEILING_ALBEDO };
  }
  for (const b of lamps ? [...w.blocks, ...w.lamps] : w.blocks) {
    const px = o[0] - b.x, pz = o[2] - b.z;
    const lx = px * b.ax[0] + pz * b.ax[1], lz = px * b.az[0] + pz * b.az[1];
    const dx = d[0] * b.ax[0] + d[2] * b.ax[1], dz = d[0] * b.az[0] + d[2] * b.az[1];
    let t0 = 0, t1 = best.t, face = -1, sign = 1;
    let miss = false;
    const slab = (p: number, v: number, lo: number, hi: number, axis: number) => {
      if (Math.abs(v) < 1e-9) { if (p < lo || p > hi) miss = true; return; }
      let a = (lo - p) / v, c = (hi - p) / v, s = -1;
      if (a > c) { [a, c] = [c, a]; s = 1; }
      if (a > t0) { t0 = a; face = axis; sign = s; }
      if (c < t1) t1 = c;
      if (t0 > t1) miss = true;
    };
    slab(lx, dx, -b.hw, b.hw, 0);
    if (!miss) slab(lz, dz, -b.hd, b.hd, 2);
    if (!miss) slab(o[1], d[1], b.y0, b.y1, 1);
    if (miss || t0 >= best.t) continue;
    let what: HitKind = b.what;
    if (b.holes) {
      // Through a door or a window: judged in the middle of the wall.
      const tm = Math.abs(dz) > 1e-6 ? Math.max(0, -lz / dz) : t0, s = lx + dx * tm, y = o[1] + d[1] * tm;
      const hole = b.holes.find((h) => s > h.from && s < h.to && y > h.y0 && y < h.y1);
      if (hole && !hole.glass) continue;
      if (hole) what = 'window';
    }
    const n: P3 = face === 1 ? [0, sign, 0] : face === 2 ? [b.az[0] * sign, 0, b.az[1] * sign] : face === 0 ? [b.ax[0] * sign, 0, b.ax[1] * sign] : [-d[0], -d[1], -d[2]];
    best = { t: t0, what, id: b.id, n, albedo: b.albedo, roomId: b.roomId };
  }
  if (best.what === 'floor') {
    const p: [number, number] = [o[0] + d[0] * best.t, o[2] + d[2] * best.t];
    const room = w.rooms.find((r) => r.polygon.length > 2 && pointInPolygon(p, r.polygon));
    best.albedo = FLOOR_ALBEDO[room?.floor ?? 'wood'] ?? FLOOR_ALBEDO.wood!;
  }
  return best;
}

/** Whether nothing solid stands between two points (`spare`: how near the end still counts, m). */
export function sees(w: PhotoWorld, a: P3, b: P3, spare = 0.3): boolean {
  const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, len = Math.hypot(...v);
  if (len < 1e-3) return true;
  return cast(w, a, [v[0] / len, v[1] / len, v[2] / len], len).t >= len - spare;
}
