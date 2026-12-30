/**
 * The small map while you walk (docs/WALK.md "The small map"): the home from above, in metres, as lines and shapes for an
 * SVG. Pure; ui/WalkMap.tsx draws it, and moves the arrow that is you.
 */
import type { HomeLayout } from '../../../shared/contract';
import { bulbsOf } from './bulbs';
import type { Point } from './layout-edit';
import { readItem, writeItem } from './storage';
import { walkWorld } from './walk';

export type WalkMapShape = {
  /** Left, top, width and height of all of it, m: a square, so the map keeps its size in every home. */
  box: [x: number, y: number, w: number, h: number];
  /** The same without the air: only the home. For the small one in the top row. */
  tight: [x: number, y: number, w: number, h: number];
  rooms: { id: string; name: string; path: string }[];
  /** The walls, open where a door is. */
  walls: string;
  lamps: { id: string; roomId: string; /** Every bulb of the lamp. */ lights: string[]; at: Point }[];
};

const at = ([x, z]: Point) => `${+x.toFixed(2)} ${+z.toFixed(2)}`;

/** Air round the home on the map, m. */
const ROUND = 0.35;

export function walkMapOf(layout: HomeLayout): WalkMapShape {
  const { segs, rooms } = walkWorld(layout), all = [...rooms.flatMap((r) => r.polygon), ...segs.flatMap((s) => [s.a, s.b])];
  const lo = [0, 1].map((i) => Math.min(...all.map((p) => p[i]!))), hi = [0, 1].map((i) => Math.max(...all.map((p) => p[i]!)));
  const side = all.length ? Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!) + 2 * ROUND : 1, mid = all.length ? [0, 1].map((i) => (lo[i]! + hi[i]!) / 2) : [0, 0];
  const names = new Map(layout.rooms.map((r) => [r.id, r.name]));
  const air = 0.15, tight = all.length ? [lo[0]! - air, lo[1]! - air, hi[0]! - lo[0]! + 2 * air, hi[1]! - lo[1]! + 2 * air] : [-0.5, -0.5, 1, 1];
  return {
    tight: tight.map((v) => +v.toFixed(2)) as WalkMapShape['tight'],
    box: [mid[0]! - side / 2, mid[1]! - side / 2, side, side].map((v) => +v.toFixed(2)) as WalkMapShape['box'],
    rooms: rooms.map((r) => ({ id: r.id, name: names.get(r.id) ?? '', path: `M${r.polygon.map(at).join('L')}Z` })),
    walls: segs.map((s) => `M${at(s.a)}L${at(s.b)}`).join(''),
    lamps: layout.fixtures.flatMap((f) => (f.hueLightId ? [{ id: f.id, roomId: f.roomId, lights: bulbsOf(f), at: [f.position[0], f.position[2]] as Point }] : [])),
  };
}

// ---------- shown or hidden, on this device ----------

const KEY = 'lumen.walkMap';
/** On a computer the map is there until you hide it; on a phone, where it takes much of the view, when you ask for it. */
export const readWalkMap = (small: boolean): boolean => { const v = readItem(KEY); return v ? v === 'on' : !small; };
export const rememberWalkMap = (on: boolean) => writeItem(KEY, on ? 'on' : 'off');
