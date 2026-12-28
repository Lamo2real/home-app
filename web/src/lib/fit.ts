/**
 * What becomes of a change to the plan that would put something inside a wall or another thing (docs/LAYOUT-EDITOR.md
 * "Nothing overlaps"): what was moved goes to the nearest clear spot close by, else the change is not made. Only what a
 * change itself would put inside something counts, so a plan that already has overlaps can still be edited and put right.
 */
import type { HomeLayout } from '../../../shared/contract';
import { bodies, clashes, inWall, thingKey, thingName, together, wallSolids, type Body, type Clash, type Thing } from './clash';
import { pointInPolygon, roomAt, translate, type Point } from './layout-edit';

/** How far the app moves something by itself to keep it out of a wall or another thing, m. */
export const REACH = 0.4;

/** A thing the app moves is left this close to flush, m: well inside what counts as touching. */
const FLUSH = 0.002;

const clashKey = (c: Clash) => (c.b ? [thingKey(c.a), thingKey(c.b)].sort().join('|') : `${thingKey(c.a)}|wall`);

/** What of a piece or lamp makes its shape and place. */
function shapes(l: HomeLayout): Map<string, string> {
  return new Map<string, string>([
    ...l.furniture.map((f) => [`furniture:${f.id}`, JSON.stringify([f.kind, f.position, f.rotation ?? 0, f.size])] as const),
    ...l.fixtures.map((f) => [`fixture:${f.id}`, JSON.stringify([f.kind, f.position, f.rotation ?? 0, f.tilt, f.length, f.arms, f.heads, f.shade])] as const),
  ]);
}

/** The pieces and lamps `after` has new, or elsewhere, or another shape. */
function changed(before: HomeLayout, after: HomeLayout): Thing[] {
  if (before.furniture === after.furniture && before.fixtures === after.fixtures) return [];
  const was = shapes(before);
  return [...shapes(after)].flatMap(([key, shape]) => {
    if (was.get(key) === shape) return [];
    const at = key.indexOf(':');
    return [{ type: key.slice(0, at) as Thing['type'], id: key.slice(at + 1) }];
  });
}

/** Every piece and lamp outside all rooms of a plan that has rooms, for the Plan to paint red. */
export function strays(l: HomeLayout): Clash[] {
  if (!l.rooms.length) return [];
  return [...l.furniture.map((x) => ({ type: 'furniture' as const, x })), ...l.fixtures.map((x) => ({ type: 'fixture' as const, x }))]
    .filter(({ x }) => !roomAt(l, [x.position[0], x.position[2]]))
    .map(({ type, x }) => ({ a: { type, id: x.id }, b: null, depth: 0, push: [0, 0] as [number, number], door: false, chairs: false, out: true }));
}

/** What a change took from inside a room to outside all of them: the home's edge is a wall too. */
function carriedOut(before: HomeLayout, after: HomeLayout): Clash[] {
  const at = (l: HomeLayout, t: Thing) => (t.type === 'furniture' ? l.furniture : l.fixtures).find((x) => x.id === t.id)?.position;
  return changed(before, after).flatMap((t) => {
    const was = at(before, t), now = at(after, t);
    if (!was || !now || !roomAt(before, [was[0], was[2]]) || roomAt(after, [now[0], now[2]])) return [];
    return [{ a: t, b: null, depth: 0, push: [0, 0] as [number, number], door: false, chairs: false, out: true }];
  });
}

const wallsOf = (l: HomeLayout) => JSON.stringify(l.walls.map((w) => [w.a, w.b, w.thickness, w.height]));

/**
 * The overlaps `after` would add to `before`. Something the change moved or reshaped may not be left inside anything,
 * unless it was already and now is less so (nudging it out). A moved wall may not go into, or further into, anything.
 */
export function newClashes(before: HomeLayout, after: HomeLayout): Clash[] {
  if (before.walls === after.walls && before.furniture === after.furniture && before.fixtures === after.fixtures) return [];
  const gone = carriedOut(before, after);
  const now = [...clashes(after), ...gone];
  if (!now.length) return [];
  const was = new Map(clashes(before).map((c) => [clashKey(c), c.depth]));
  const moved = new Set(changed(before, after).map(thingKey));
  const walls = wallsOf(before) !== wallsOf(after);
  return now.filter((c) => {
    if (c.out) return true;
    const old = was.get(clashKey(c));
    if (moved.has(thingKey(c.a)) || (c.b && moved.has(thingKey(c.b)))) return old === undefined || c.depth > old - 0.001;
    return !c.b && walls && (old === undefined || c.depth > old + 0.001);
  });
}

/** The lamps standing on the pieces among `things`: they go where their piece goes. */
function riders(l: HomeLayout, things: readonly Thing[]): Thing[] {
  const pieces = new Set(things.filter((t) => t.type === 'furniture').map((t) => t.id));
  return l.fixtures.filter((x) => x.standsOn && pieces.has(x.standsOn)).map((x) => ({ type: 'fixture' as const, id: x.id }));
}

/** `things` moved together by (dx, dz), lamps on their pieces coming along once. */
export function shift(l: HomeLayout, things: readonly Thing[], [dx, dz]: Point): HomeLayout {
  const carried = new Set(riders(l, things).map(thingKey));
  return things.filter((t) => !carried.has(thingKey(t))).reduce((out, t) => translate(out, t, dx, dz), l);
}

/**
 * The shortest move of `movers`, together, that leaves them clear of the walls and of everything else, at most `reach`
 * metres; null when there is none. They stay in the room they are in (or were in, `from`).
 */
export function freeSpot(l: HomeLayout, movers: readonly Thing[], reach: number, from: HomeLayout = l): Point | null {
  const moving = new Set([...movers, ...riders(l, movers)].map(thingKey));
  const all = bodies(l), walls = wallSolids(l.walls);
  const mine = all.filter((b) => moving.has(thingKey(b.ref))), others = all.filter((b) => !moving.has(thingKey(b.ref)));
  if (!mine.length) return null;
  const moved = (b: Body, [dx, dz]: Point): Body => ({ ...b, x: b.x + dx, z: b.z + dz, solids: b.solids.map((s) => ({ ...s, x: s.x + dx, z: s.z + dz })) });
  /** The deepest thing in the way at this offset. */
  const hit = (off: Point): Clash | null => {
    let worst: Clash | null = null;
    for (const m of mine) {
      const b = moved(m, off);
      for (const c of [inWall(b, walls, FLUSH), ...others.map((o) => together(b, o, FLUSH))]) if (c && (!worst || c.depth > worst.depth)) worst = c;
    }
    return worst;
  };
  // Never through a wall into the next room: the room it is in, or was in before the move.
  const before = new Map(bodies(from).map((b) => [thingKey(b.ref), b]));
  const homes = mine.flatMap((b) => {
    const old = before.get(thingKey(b.ref));
    const room = roomAt(l, [b.x, b.z]) ?? (old ? roomAt(from, [old.x, old.z]) : null);
    return room ? [{ b, poly: room.polygon }] : [];
  });
  const inRoom = ([dx, dz]: Point) => homes.every(({ b, poly }) => pointInPolygon([b.x + dx, b.z + dz], poly));
  // A wall light slides along its wall, never off it.
  const onWall = movers.every((t) => t.type === 'fixture' && l.fixtures.find((x) => x.id === t.id)?.kind === 'wall');
  const along = onWall ? (l.fixtures.find((x) => x.id === movers[0]!.id)?.rotation ?? 0) * (Math.PI / 180) : null;
  const ok = (off: Point) => Math.hypot(off[0], off[1]) <= reach + 1e-9 && inRoom(off) && !hit(off);

  let best: Point | null = null;
  // Straight out of what it is in, a few times over: that leaves it flush.
  if (along === null) {
    let off: Point = [0, 0];
    for (let i = 0; i < 6; i++) {
      const c = hit(off);
      // Clear of everything but not in the room: the rings below look for the nearest spot that is.
      if (!c) { if (ok(off)) best = off; break; }
      const k = 1 + 0.001 / Math.max(0.001, Math.hypot(...c.push));
      off = [off[0] + c.push[0] * k, off[1] + c.push[1] * k];
    }
  }
  // And ring by ring round where it is, in case there is a nearer spot another way.
  const limit = best ? Math.hypot(...best) : reach;
  for (let r = 0.02; r <= limit; r += r < 0.4 ? 0.02 : 0.08) {
    const n = along === null ? Math.max(16, Math.ceil((2 * Math.PI * r) / 0.06)) : 2;
    for (let k = 0; k < n; k++) {
      const a = along === null ? (k / n) * 2 * Math.PI : -along + k * Math.PI;
      const off: Point = [Math.cos(a) * r, Math.sin(a) * r];
      if (ok(off)) return off;
    }
  }
  return best;
}

export type Fit =
  | { ok: true; layout: HomeLayout; words: string | null }
  | { ok: false; words: string; things: Thing[] };

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Why a change is not made, naming what is in the way. */
function refusal(l: HomeLayout, bad: readonly Clash[], moved: readonly Thing[]): { words: string; things: Thing[] } {
  const c = bad[0]!;
  const keys = new Set(moved.map(thingKey));
  if (c.out) return { words: `The ${thingName(l, c.a)} can’t go outside your home.`, things: [c.a] };
  if (!c.b) {
    const name = thingName(l, c.a);
    if (!keys.has(thingKey(c.a))) return { words: `The ${name} is in the way. Move it first.`, things: [c.a] };
    return { words: c.door ? `The ${name} can’t stand in a doorway.` : `The ${name} can’t go inside a wall.`, things: [c.a] };
  }
  const [mine, other] = keys.has(thingKey(c.a)) ? [c.a, c.b] : [c.b, c.a];
  return { words: `${cap(`the ${thingName(l, mine)}`)} can’t go there: the ${thingName(l, other)} is in the way.`, things: [mine, other] };
}

/** The change from `before` to `after` as it may be made: as it is, moved clear (within `reach` metres), or not at all. */
export function fit(before: HomeLayout, after: HomeLayout, reach: number): Fit {
  const bad = newClashes(before, after);
  if (!bad.length) return { ok: true, layout: after, words: null };
  const moved = changed(before, after);
  if (reach > 0 && moved.length && wallsOf(before) === wallsOf(after)) {
    const off = freeSpot(after, moved, reach, before);
    if (off) {
      const clear = shift(after, moved, off);
      if (!newClashes(before, clear).length) {
        const c = bad[0]!, subject = moved.some((t) => thingKey(t) === thingKey(c.a)) ? c.a : c.b!;
        const other = c.b && thingKey(subject) === thingKey(c.a) ? c.b : c.a;
        const what = !c.b ? (c.door ? 'the doorway' : 'the wall') : `the ${thingName(after, other)}`;
        return { ok: true, layout: clear, words: c.out ? `Moved the ${thingName(after, subject)} back inside.` : `Moved the ${thingName(after, subject)} clear of ${what}.` };
      }
    }
  }
  return { ok: false, ...refusal(after, bad, moved) };
}

/** The move that takes `t` straight out of the walls it is in, at most `reach` metres, whatever else is there; null when none. */
function outOfWalls(l: HomeLayout, t: Thing, reach: number): Point | null {
  const walls = wallSolids(l.walls), mine = bodies(l).find((b) => thingKey(b.ref) === thingKey(t));
  if (!mine) return null;
  let off: Point = [0, 0];
  for (let i = 0; i < 6; i++) {
    const b = { ...mine, x: mine.x + off[0], z: mine.z + off[1], solids: mine.solids.map((s) => ({ ...s, x: s.x + off[0], z: s.z + off[1] })) };
    const c = inWall(b, walls, FLUSH);
    if (!c) return Math.hypot(...off) <= reach ? off : null;
    const k = 1 + 0.001 / Math.max(0.001, Math.hypot(...c.push));
    off = [off[0] + c.push[0] * k, off[1] + c.push[1] * k];
  }
  return null;
}

/** A lamp on a table goes with its table. */
const carrier = (l: HomeLayout, t: Thing): Thing => {
  const on = t.type === 'fixture' ? l.fixtures.find((x) => x.id === t.id)?.standsOn : undefined;
  return on ? { type: 'furniture', id: on } : t;
};

/**
 * Moves what overlaps to the nearest clear spot (at most `reach` metres), for a plan that already has overlaps: the
 * Plan's "Move them out", and a room filled from photos (only `among` move then). `left` are those with no spot.
 */
export function tidy(l: HomeLayout, among?: ReadonlySet<string>, reach = 1.5): { layout: HomeLayout; moved: number; left: Thing[] } {
  let out = l;
  const done = new Set<string>();
  const may = (t: Thing) => !among || among.has(thingKey(t));
  const move = (t: Thing, off: Point) => { out = shift(out, [t], off); done.add(thingKey(t)); };
  // Out of the walls first, straight: that often frees the neighbours too.
  for (const c of clashes(out)) {
    if (c.b) continue;
    const t = carrier(out, c.a);
    if (!may(t)) continue;
    const off = outOfWalls(out, t, reach);
    if (off) move(t, off);
  }
  // Then whatever still meets: of two, the one with the shorter way out goes.
  for (let pass = 0; pass < 3; pass++) {
    const found = clashes(out);
    if (!found.length) break;
    for (const c of found) {
      if (!clashes(out).some((x) => clashKey(x) === clashKey(c))) continue;
      let best: { t: Thing; off: Point } | null = null;
      for (const who of c.b ? [c.a, c.b] : [c.a]) {
        const t = carrier(out, who);
        const off = may(t) ? freeSpot(out, [t], reach) : null;
        if (off && (!best || Math.hypot(...off) < Math.hypot(...best.off))) best = { t, off };
      }
      if (best) move(best.t, best.off);
    }
  }
  const left = new Map(clashes(out).flatMap((c) => (c.b ? [c.a, c.b] : [c.a])).map((t) => [thingKey(t), t]));
  return { layout: out, moved: done.size, left: [...left.values()] };
}
