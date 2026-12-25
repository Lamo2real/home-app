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

/** Things a label may cover when it has to, each with how much covering it costs per px². */
export type Soft = { rect: Rect; w: number }[];
const area = (a: Rect, b: Rect) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));

/**
 * The anchor for a room label: the room's centre when it is free, else the nearest free spot inside the
 * room (searched outwards in 3 px steps), else null (the caller tries a smaller label or fewer rules).
 * With `soft`, a free spot may still cover those things: the one covering least wins (nearest on a tie).
 */
export function findLabelSpot(centre: Point, half: number, poly: Point[], blocks: { rects: Rect[]; circles: Circle[] }, lines: 1 | 2 = 2, reach = 160, contain = true, soft?: Soft): Point | null {
  const free = (at: Point) => {
    const box = labelBox(at, half, lines);
    const corners: Point[] = [[box.l, box.t], [box.r, box.t], [box.l, box.b], [box.r, box.b]];
    if (contain && poly.length >= 3 && !corners.every((q) => pointInPolygon(q, poly))) return false;
    // A label too wide for its room may run over the walls, but its middle stays in the room.
    if (!contain && poly.length >= 3 && !pointInPolygon(at, poly)) return false;
    return !blocks.rects.some((r) => overlaps(box, r)) && !blocks.circles.some((c) => hitsCircle(box, c));
  };
  const cost = (at: Point) => { const box = labelBox(at, half, lines); return (soft ?? []).reduce((n, x) => n + area(box, x.rect) * x.w, 0); };
  let best: Point | null = null, bestCost = Infinity;
  const consider = (at: Point) => {
    if (!free(at)) return false;
    if (!soft) { best = at; return true; }
    const c = cost(at);
    if (c < bestCost) { best = at; bestCost = c; }
    return c === 0;
  };
  if (consider(centre)) return best;
  const step = 3;
  for (let ring = 1; ring * step <= reach; ring++) {
    const d = ring * step;
    // Down and up first (names read best on their own row), then sideways and the corners.
    const tries: Point[] = [[0, d], [0, -d], [d, 0], [-d, 0], [d, d], [-d, d], [d, -d], [-d, -d]];
    for (const [dx, dy] of tries) if (consider([centre[0] + dx, centre[1] + dy])) return best;
  }
  if (best || !contain) return best;
  // A gap between two things may be a hair too narrow for steps of 3 px.
  if (!soft) for (let d = 1; d <= Math.min(reach, 90); d++) for (const [dx, dy] of [[0, d], [0, -d], [d, 0], [-d, 0]] as const) if (consider([centre[0] + dx, centre[1] + dy])) return best;
  // Nothing straight across, up or down: the free spot nearest the centre anywhere in the room (an L-shaped room, a full one).
  let near = Infinity;
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  for (let y = Math.min(...ys) + 15; y < Math.max(...ys); y += step) for (let x = Math.min(...xs) + half; x < Math.max(...xs); x += step) {
    const far = Math.hypot(x - centre[0], y - centre[1]);
    if (far < near && free([x, y])) { best = [x, y]; near = far; }
  }
  return best;
}

export type LabelSpot = { at: Point; lines: 1 | 2 };

/**
 * Where a room's label goes, best first: on empty floor (clear of furniture and rugs, then of the
 * standing furniture alone) and of every lamp, wall length and other name, with its area, then the
 * name alone; then the name alone covering as little furniture as it can (a rug counts a quarter),
 * first clear of wall lengths, then letting them give way; then the name alone running over the
 * room's walls (a room narrower than its name); last, the centre with the name alone.
 * `maxLines` 1 never offers the area line (phones show it only in the panel).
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
  const floors: Blocks[] = [{ rects: [...all.rects, ...standing, ...rugs], circles: blocks.circles }];
  if (rugs.length) floors.push({ rects: [...all.rects, ...standing], circles: blocks.circles });
  for (const lines of maxLines === 2 ? [2, 1] as const : [1] as const) {
    for (const b of floors) {
      const at = findLabelSpot(centre, half, poly, b, lines);
      if (at) return { at, lines };
    }
  }
  // A small piece is lost under a name (a toilet, a stool); a corner of a big one is not missed.
  const missed = (r: Rect) => Math.min(2.5, Math.max(0.6, Math.sqrt(1500 / Math.max(1, (r.r - r.l) * (r.b - r.t)))));
  const soft: Soft = [...standing.map((rect) => ({ rect, w: missed(rect) })), ...rugs.map((rect) => ({ rect, w: 0.25 }))];
  for (const b of [all, hard]) {
    const at = findLabelSpot(centre, half, poly, b, 1, 160, true, soft);
    if (at) return { at, lines: 1 };
  }
  const loose = findLabelSpot(centre, half, poly, hard, 1, 60, false);
  if (loose) return { at: loose, lines: 1 };
  return { at: centre, lines: 1 };
}

/** The words "Front door" on their tag, on one line or on two: half its width and its height, px. */
export type DoorTag = { at: Point; half: number; high: number; lines: 1 | 2 };
/**
 * A front door's tag outside the home, by the arrow that shows the way in: past its tail, or else beside it along the wall,
 * as near as it can be to clear of wall lengths and of what floats over the plan. `out`: the way out; `gap`: from the
 * middle of the wall to its outer face, px; `screen`: what can be seen. Null: no room out there.
 */
export function doorTagOutside(door: Point, out: Point, gap: number, screen: Rect, rects: Rect[], sizes: readonly Omit<DoorTag, 'at'>[]): DoorTag | null {
  const tail = gap + 16, beside = gap + 4, u: Point = [-out[1], out[0]];
  // At its tail, on one line or on two; only then beside it.
  for (const past of [true, false]) for (const s of sizes) {
    // Half of the tag as seen going out, and as seen going along the wall.
    const deep = Math.abs(out[0]) * s.half + Math.abs(out[1]) * (s.high / 2), wide = Math.abs(u[0]) * s.half + Math.abs(u[1]) * (s.high / 2);
    const spots: [number, number][] = past ? [[tail + deep, 0]] : [];
    if (!past) for (let more = 0; more <= 30; more += 6) for (const k of [1, -1]) spots.push([beside + deep, k * (wide + 13 + more)]);
    for (const [o, a] of spots) {
      const at: Point = [door[0] + out[0] * o + u[0] * a, door[1] + out[1] * o + u[1] * a];
      const box: Rect = { l: at[0] - s.half, r: at[0] + s.half, t: at[1] - s.high / 2, b: at[1] + s.high / 2 };
      if (box.l < screen.l || box.r > screen.r || box.t < screen.t || box.b > screen.b || rects.some((r) => overlaps(box, r))) continue;
      return { ...s, at };
    }
  }
  return null;
}
/**
 * Where a front door's tag stands when there is no room outside, always level: on the floor just inside it, clear of lamps, furniture, walls and the
 * open door. On one line where that fits, else on two; in a room too small for either, over what stands there. Null: no
 * room to say it at all (the plan seen from far away).
 */
export function placeDoorTag(door: Point, inward: Point, poly: Point[], blocks: { rects: Rect[]; circles: Circle[] }, sizes: readonly Omit<DoorTag, 'at'>[], reach = 110): DoorTag | null {
  for (const only of [blocks, { rects: [], circles: blocks.circles }]) for (const size of sizes) {
    let best: Point | null = null, near = Infinity;
    // Beside the door leaf rather than on the way in.
    const from: Point = [door[0] + inward[0] * (size.half + 6), door[1] + inward[1] * (size.half + 6)];
    for (let y = -reach; y <= reach; y += 2) for (let x = -reach; x <= reach; x += 2) {
      const at: Point = [from[0] + x, from[1] + y], d = Math.hypot(x, y);
      if (d >= near || d > reach) continue;
      const box: Rect = { l: at[0] - size.half, r: at[0] + size.half, t: at[1] - size.high / 2, b: at[1] + size.high / 2 };
      if (!([[box.l, box.t], [box.r, box.t], [box.l, box.b], [box.r, box.b]] as Point[]).every((q) => pointInPolygon(q, poly))) continue;
      if (only.rects.some((r) => overlaps(box, r)) || only.circles.some((c) => hitsCircle(box, c))) continue;
      best = at; near = d;
    }
    if (best) return { ...size, at: best };
  }
  return null;
}
