/**
 * The light of the Plan's picture look (docs/LAYOUT-EDITOR.md "The picture look", UI-PLAN-002):
 * one still sun from the top left of the screen, the broad soft sunlit patch each window facing it
 * throws on the floor, soft light inside the other outside windows, and how far
 * each piece of furniture throws its shadow. Pure, so vitest covers it. ui/plan/lightmap.ts paints it.
 */
import type { Furniture, HomeLayout, LayoutRoom } from '../../../shared/contract';
import { pointInPolygon, pointOnWall, wallLength, type Point } from './layout-edit';
import { outsideSide } from './plan-look';

/** Where the sunlight goes on screen: down and to the right (the sun stands top left). Unit length. */
export const SUN: Point = (() => { const x = 0.62, y = 0.78, l = Math.hypot(x, y); return [x / l, y / l]; })();

/** How far a sunlit patch reaches into the room, in metres along the light (sheet LIGHT, SL). */
export const SUN_REACH = 2.6;
/** How much wider a patch grows each side by its far end: its edges soften as they go (sheet SIZES, SP). */
export const SUN_SPREAD = 0.35;

export type Quad = [Point, Point, Point, Point];

/**
 * A window's sunlit patch: the window's inside edge pushed along the light, widening a little as it
 * goes. No bars or stripes in it: one broad, soft-edged patch that fades with distance. `strength`
 * (0..1) and the reach differ a little from window to window, as real light does. `room` is the room
 * the light falls in: the patch is clipped to it, so it never shines through an inside wall.
 */
export type SunPatch = { quad: Quad; from: Point; to: Point; room: number; strength: number };
/** A soft glow just inside an outside window the sun does not reach. */
export type Glow = { c: Point; along: number; across: number; deg: number; room: number };

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const P = (p: Point): Point => [r6(p[0]), r6(p[1])];
const add = (a: Point, b: Point, k = 1): Point => [a[0] + b[0] * k, a[1] + b[1] * k];

function roomIndexAt(rooms: readonly LayoutRoom[], p: Point): number {
  let best = -1, area = Infinity;
  rooms.forEach((r, i) => {
    if (r.polygon.length < 3 || !pointInPolygon(p, r.polygon)) return;
    let a = 0;
    for (let k = 0; k < r.polygon.length; k++) { const q = r.polygon[k]!, n = r.polygon[(k + 1) % r.polygon.length]!; a += q[0] * n[1] - n[0] * q[1]; }
    if (Math.abs(a) < area) { area = Math.abs(a); best = i; }
  });
  return best;
}

/** The sunlit patches and window glows of a home, all from the one sun. */
export function homeLight(l: HomeLayout): { patches: SunPatch[]; glows: Glow[] } {
  const patches: SunPatch[] = [], glows: Glow[] = [];
  for (const w of l.walls) {
    const len = wallLength(w);
    if (len === 0) continue;
    const u: Point = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
    const n: Point = [-u[1], u[0]];
    const half = (w.thickness ?? 0.12) / 2;
    for (const o of w.openings ?? []) {
      if (o.kind !== 'window') continue;
      const side = outsideSide(l, w, o);
      if (!side) continue;
      const inward: Point = [n[0] * -side, n[1] * -side];
      const mid = pointOnWall(w, o.at);
      const inner = add(mid, inward, half);
      const room = roomIndexAt(l.rooms, add(inner, inward, 0.1));
      if (room < 0) continue;
      // Light comes in only where the window faces the sun (the light runs inward).
      const facing = SUN[0] * inward[0] + SUN[1] * inward[1];
      if (facing > 0.15) {
        const A = add(inner, u, -o.width / 2), B = add(inner, u, o.width / 2);
        // A steady, made-up variation per window (from where it is), so patches are not all alike.
        const v = Math.abs(Math.sin(mid[0] * 12.9898 + mid[1] * 78.233) * 43758.5453) % 1;
        const reach = SUN_REACH * (0.82 + 0.3 * v) * Math.min(1.15, Math.max(0.75, o.width / 1.2));
        const far = add(inner, SUN, reach);
        const fa = add(add(A, SUN, reach), u, -SUN_SPREAD), fb = add(add(B, SUN, reach), u, SUN_SPREAD);
        const quad: Quad = [P(A), P(B), P(fb), P(fa)];
        patches.push({ quad, from: P(inner), to: P(far), room, strength: r6(0.78 + 0.22 * (1 - v)) });
      } else {
        const across = 0.75;
        glows.push({ c: P(add(inner, inward, across * 0.55)), along: r6(o.width / 2 + 0.4), across: r6(across), deg: r6((Math.atan2(u[1], u[0]) * 180) / Math.PI), room });
      }
    }
  }
  return { patches, glows };
}

/** A key for everything the light map depends on: walls, openings and rooms (not furniture). */
export function lightKey(l: HomeLayout): string {
  return JSON.stringify([l.walls.map((w) => [w.a, w.b, w.thickness ?? null, (w.openings ?? []).map((o) => [o.kind, o.at, o.width])]), l.rooms.map((r) => r.polygon)]);
}

/**
 * How a piece's shadow falls: the offset along the light and the blur, in metres. Taller pieces
 * throw longer shadows; a rug lies flat and throws almost none; a piece hung on the wall throws a
 * soft one from where it hangs.
 */
export function furnitureShadow(f: { kind: string; size: readonly [number, number, number]; position: Furniture['position'] }): { dx: number; dy: number; blur: number; strength: number } {
  const h = Math.max(0, f.size[1]) + Math.max(0, f.position[1] ?? 0) * 0.5;
  if (f.kind === 'rug') return { dx: 0, dy: 0, blur: 0.01, strength: 0.35 };
  const off = Math.min(0.42, 0.04 + h * 0.15);
  return { dx: r6(SUN[0] * off), dy: r6(SUN[1] * off), blur: r6(Math.min(0.14, 0.035 + h * 0.04)), strength: 1 };
}

/** Bounds of all rooms in metres, padded, for the light map's canvas. */
export function roomBounds(rooms: readonly LayoutRoom[], pad = 0.4): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rooms) for (const p of r.polygon) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  if (x0 === Infinity) return null;
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}
