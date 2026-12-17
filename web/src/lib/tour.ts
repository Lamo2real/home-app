/**
 * The home tour and the blueprint look (docs/TOUR.md). Pure, so vitest covers it.
 *
 * This first part holds what the whole app shares: the room accents (docs/TOUR.md "Colour tokens"),
 * which rooms the tour shows, and the two-digit index ("01") used on the Rooms page and in the tour.
 */
import type { HomeLayout, HomeState, LayoutRoom } from '../../../shared/contract';
import { matchRooms } from './placement';

/**
 * One accent per room, in layout order, repeating after eight (docs/TOUR.md "Colour tokens").
 * Each one is at least 4.5 : 1 on the navy background (`--bg`), so it can carry a numeral.
 */
export const ROOM_ACCENTS = [
  '#38d6ff', // cyan
  '#5b8cff', // blue
  '#a98bff', // violet
  '#2fe0c0', // teal
  '#7be07a', // green
  '#e8c27a', // sand
  '#ff8a7a', // coral
  '#ff7ac8', // pink
] as const;

/** The accent of the room at `index` (0-based, in tour order). Wraps after eight; a bad index gives the first. */
export function roomAccent(index: number): string {
  const n = ROOM_ACCENTS.length;
  const i = Number.isFinite(index) ? ((Math.trunc(index) % n) + n) % n : 0;
  return ROOM_ACCENTS[i]!;
}

/** "01", "02" … "10": the index shown before a room's name. `n` is 1-based. */
export function stepLabel(n: number): string {
  return String(Math.max(0, Math.trunc(n))).padStart(2, '0');
}

/** The rooms the tour shows, in layout order: the ones with a real shape (3 points or more). */
export function tourRooms(layout: HomeLayout | null | undefined): LayoutRoom[] {
  return (layout?.rooms ?? []).filter((r) => (r.polygon?.length ?? 0) >= 3);
}

/** How one Hue room is marked across the app: its accent and its 1-based index. */
export interface RoomMark { accent: string; index: number }

/**
 * The mark of every Hue room in `home`, keyed by Hue room id (docs/TOUR.md "How the pages take it on").
 * A Hue room shown on the plan takes the number and colour of its layout room in the tour, so the
 * same room has the same colour on the Rooms page, in the tour and on Home. Hue rooms that are not on
 * the plan follow, numbered after the tour rooms in the bridge's order.
 */
export function roomMarks(layout: HomeLayout | null | undefined, home: HomeState | null | undefined): Map<string, RoomMark> {
  const out = new Map<string, RoomMark>();
  if (!home) return out;
  const rooms = tourRooms(layout);
  const order = new Map(rooms.map((r, i) => [r.id, i]));
  const matched = layout ? matchRooms(layout, home) : new Map<string, LayoutRoom>();
  let next = rooms.length;
  for (const r of home.rooms) {
    const lr = matched.get(r.id);
    const i = lr && order.has(lr.id) ? order.get(lr.id)! : next++;
    out.set(r.id, { accent: roomAccent(i), index: i + 1 });
  }
  return out;
}
