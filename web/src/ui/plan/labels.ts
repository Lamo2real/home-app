/**
 * Where a room's name and area go on the Plan, so no lamp, wall length or other room name sits on top
 * of them. Screen pixels, pure, so it can be tested.
 */
import { pointInPolygon, type Point } from '../../lib/layout-edit';

export type Rect = { l: number; t: number; r: number; b: number };
export type Circle = { x: number; y: number; r: number };

export const overlaps = (a: Rect, b: Rect) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
const hitsCircle = (a: Rect, c: Circle) => {
  const x = Math.max(a.l, Math.min(c.x, a.r)), y = Math.max(a.t, Math.min(c.y, a.b));
  return Math.hypot(c.x - x, c.y - y) < c.r;
};

/** The box a room label covers when its anchor is at `at`: name over area (2 lines), or the name alone. */
export function labelBox(at: Point, half: number, lines: 1 | 2 = 2): Rect {
  return { l: at[0] - half, r: at[0] + half, t: at[1] - 14, b: at[1] + (lines === 2 ? 20 : 3) };
}

/** The box a wall length covers: about 6.6 px a character at 11 px, turned with its wall. */
export function dimBox(at: Point, text: string, angleDeg: number): Rect {
  const w = text.length * 6.6 + 6, h = 14;
  const a = (Math.abs(angleDeg) * Math.PI) / 180;
  const W = Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h, H = Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * h;
  return { l: at[0] - W / 2, r: at[0] + W / 2, t: at[1] - H / 2, b: at[1] + H / 2 };
}

/**
 * The anchor for a room label: the room's centre when it is free, else the nearest free spot inside the
 * room (searched outwards in 8 px steps), else null (the caller tries a smaller label or fewer rules).
 */
export function findLabelSpot(centre: Point, half: number, poly: Point[], blocks: { rects: Rect[]; circles: Circle[] }, lines: 1 | 2 = 2, reach = 160, contain = true): Point | null {
  const free = (at: Point) => {
    const box = labelBox(at, half, lines);
    const corners: Point[] = [[box.l, box.t], [box.r, box.t], [box.l, box.b], [box.r, box.b]];
    if (contain && poly.length >= 3 && !corners.every((q) => pointInPolygon(q, poly))) return false;
    // A label too wide for its room may run over the walls, but its middle stays in the room.
    if (!contain && poly.length >= 3 && !pointInPolygon(at, poly)) return false;
    return !blocks.rects.some((r) => overlaps(box, r)) && !blocks.circles.some((c) => hitsCircle(box, c));
  };
  if (free(centre)) return centre;
  const step = 4;
  for (let ring = 1; ring * step <= reach; ring++) {
    const d = ring * step;
    // Down and up first (names read best on their own row), then sideways and the corners.
    const tries: Point[] = [[0, d], [0, -d], [d, 0], [-d, 0], [d, d], [-d, d], [d, -d], [-d, -d]];
    for (const [dx, dy] of tries) {
      const at: Point = [centre[0] + dx, centre[1] + dy];
      if (free(at)) return at;
    }
  }
  return null;
}

export type LabelSpot = { at: Point; lines: 1 | 2 };

/**
 * Where a room's label goes, best first: name and area on empty floor (clear of furniture and rugs,
 * then of the standing furniture alone), clear of everything else; then clear of lamps and other
 * names (a wall length gives way); then the name alone in the same order; then the name alone
 * running over the room's walls (a room narrower than its name); last, the centre with the name
 * alone. `maxLines` 1 never offers the area line (phones show it only in the panel).
 */
export function placeLabel(
  centre: Point, half: number, poly: Point[],
  blocks: { dims: Rect[]; labels: Rect[]; circles: Circle[]; furniture?: Rect[]; rugs?: Rect[] },
  maxLines: 1 | 2 = 2,
): LabelSpot {
  type Blocks = { rects: Rect[]; circles: Circle[] };
  const hard: Blocks = { rects: blocks.labels, circles: blocks.circles };
  const all: Blocks = { rects: [...blocks.dims, ...blocks.labels], circles: blocks.circles };
  const standing = blocks.furniture ?? [], rugs = blocks.rugs ?? [];
  const floor: Blocks[] = [];
  if (standing.length || rugs.length) floor.push({ rects: [...all.rects, ...standing, ...rugs], circles: blocks.circles });
  if (standing.length && rugs.length) floor.push({ rects: [...all.rects, ...standing], circles: blocks.circles });
  const order = (lines: 1 | 2): [Blocks, 1 | 2][] => [...floor.map((f): [Blocks, 1 | 2] => [f, lines]), [all, lines]];
  const tries: [Blocks, 1 | 2][] = maxLines === 2 ? [...order(2), ...order(1), [hard, 2], [hard, 1]] : [...order(1), [hard, 1]];
  for (const [b, lines] of tries) {
    const at = findLabelSpot(centre, half, poly, b, lines);
    if (at) return { at, lines };
  }
  const loose = findLabelSpot(centre, half, poly, hard, 1, 60, false);
  if (loose) return { at: loose, lines: 1 };
  return { at: centre, lines: 1 };
}
