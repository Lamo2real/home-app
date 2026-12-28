/**
 * What becomes of a change to the plan that would put something inside a wall or another thing (docs/LAYOUT-EDITOR.md
 * "Nothing overlaps"): what was moved goes to the nearest clear spot close by, else the change is not made. Only what a
 * change itself would put inside something counts, so a plan that already has overlaps can still be edited and put right.
 */
import type { Furniture, HomeLayout } from '../../../shared/contract';
import { furnitureSize } from './catalog';
import { bodies, clashes, inWall, inWalls, lampBody, otherName, thingKey, thingName, together, wallSolids, type Body, type Clash, type Thing, type WallSolid } from './clash';
import { pointInPolygon, roomAt, setFurnitureElevation, topAt, translate, type Point } from './layout-edit';

/** How far the app moves something by itself to keep it out of a wall or another thing, m. */
export const REACH = 0.4;

/** How far a moved wall pushes what it runs into, m. */
const PUSH = 2;

/** A thing the app moves is left this close to flush, m: well inside what counts as touching. */
const FLUSH = 0.002;

const clashKey = (c: Clash) => (c.b ? [thingKey(c.a), thingKey(c.b)].sort().join('|') : `${thingKey(c.a)}|wall`);

/** What of a piece or lamp makes its shape and place. A lamp's colour or shade style changes neither. */
function shapes(l: HomeLayout): Map<string, string> {
  return new Map<string, string>([
    ...l.furniture.map((f) => [`furniture:${f.id}`, JSON.stringify([f.kind, f.position, f.rotation ?? 0, f.size])] as const),
    ...l.fixtures.map((f) => [`fixture:${f.id}`, JSON.stringify([f.kind, lampBody(f).solids])] as const),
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
    .map(({ type, x }) => ({ a: { type, id: x.id }, b: null, depth: 0, push: [0, 0] as [number, number], door: false, out: true }));
}

/**
 * What a change took from inside a room to outside all of them: the home's edge is a wall too. `copy`: what is new is a
 * copy the app places (paste, duplicate), so it has to land inside.
 */
function carriedOut(before: HomeLayout, after: HomeLayout, copy: boolean, walls: boolean): Clash[] {
  const at = (l: HomeLayout, t: Thing) => (t.type === 'furniture' ? l.furniture : l.fixtures).find((x) => x.id === t.id)?.position;
  const moved = changed(before, after), keys = new Set(moved.map(thingKey));
  const gone = moved.filter((t) => {
    const was = at(before, t), now = at(after, t);
    if (!now || roomAt(after, [now[0], now[2]])) return false;
    return was ? !!roomAt(before, [was[0], was[2]]) : copy && after.rooms.length > 0;
  });
  // A wall drawn right past something leaves it on the other side without its ever moving: outside its room as it is now.
  const things: Thing[] = !walls ? [] : [...after.furniture.map((x) => ({ type: 'furniture' as const, id: x.id })), ...after.fixtures.map((x) => ({ type: 'fixture' as const, id: x.id }))];
  const left = things.filter((t) => {
    const p = at(after, t)!, room = !keys.has(thingKey(t)) && roomAt(before, [p[0], p[2]]);
    const now = room ? after.rooms.find((r) => r.id === room.id) : undefined;
    return !!room && !!now && JSON.stringify(now.polygon) !== JSON.stringify(room.polygon) && !pointInPolygon([p[0], p[2]], now.polygon);
  });
  return [...gone, ...left].map((t) => ({ a: t, b: null, depth: 0, push: [0, 0] as Point, door: false, out: true }));
}

/**
 * What is mounted on a wall goes with it when the wall is moved sideways: wall lights, strips, and whatever hangs there
 * (a TV, a mirror, a shelf). A locked one stays.
 */
function carryMounted(before: HomeLayout, after: HomeLayout): HomeLayout {
  if (before.walls.length !== after.walls.length) return after;
  const mounted = [
    ...after.fixtures.filter((f) => f.kind === 'wall' || (f.kind === 'strip' && f.position[1] > 0.05))
      .map((f) => ({ t: { type: 'fixture' as const, id: f.id }, item: f, half: 0.06 })),
    ...after.furniture.filter(hangs).map((f) => ({ t: { type: 'furniture' as const, id: f.id }, item: f, half: Math.abs(furnitureSize(f)[2]) / 2 })),
  ];
  const was = shapes(before), now = shapes(after), done = new Set<string>();
  let out = after;
  before.walls.forEach((w, i) => {
    const to = after.walls[i]!, len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (to === w || len < 0.01) return;
    const along: Point = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len], n: Point = [-along[1], along[0]];
    const across = (from: readonly number[], end: readonly number[]) => (end[0]! - from[0]!) * n[0] + (end[1]! - from[1]!) * n[1];
    const by = across(w.a, to.a);
    if (Math.abs(by) < 0.001 || Math.abs(by - across(w.b, to.b)) > 0.01) return;
    for (const { t, item, half } of mounted) {
      const key = thingKey(t);
      if (done.has(key) || item.locked || was.get(key) !== now.get(key)) continue;
      const rx = item.position[0] - w.a[0], rz = item.position[2] - w.a[1], run = rx * along[0] + rz * along[1];
      const gap = Math.abs(rx * n[0] + rz * n[1]) - (w.thickness ?? 0.12) / 2;
      if (run < -0.05 || run > len + 0.05 || gap < -0.05 || gap > half + 0.06) continue;
      done.add(key);
      out = shift(out, [t], [n[0] * by, n[1] * by]);
    }
  });
  return out;
}

const wallsOf = (l: HomeLayout) => JSON.stringify(l.walls.map((w) => [w.a, w.b, w.thickness, w.height]));

/** How deep `t` is in each wall of the plan it is in. */
function wallDepths(l: HomeLayout, walls: readonly WallSolid[], t: Thing): Clash[] {
  const b = bodies(l).find((x) => thingKey(x.ref) === thingKey(t));
  return b ? inWalls(b, walls) : [];
}

/**
 * The overlaps `after` would add to `before`. Something the change moved or reshaped may not be left inside anything
 * unless it was already and is not made deeper, so an old overlap can be nudged out; each wall counts by itself. A moved
 * wall may not go into, or further into, anything.
 */
export function newClashes(before: HomeLayout, after: HomeLayout, copy = false): Clash[] {
  if (before.walls === after.walls && before.furniture === after.furniture && before.fixtures === after.fixtures) return [];
  const walls = wallsOf(before) !== wallsOf(after);
  const now = [...clashes(after), ...carriedOut(before, after, copy, walls)];
  if (!now.length) return [];
  const was = new Map(clashes(before).map((c) => [clashKey(c), c.depth]));
  const moved = new Set(changed(before, after).map(thingKey));
  const deeper = (c: Clash, old: number | undefined) => old === undefined || c.depth > old + 0.001;
  const solid = walls ? [] : wallSolids(after.walls);
  return now.flatMap((c) => {
    if (c.out) return [c];
    const theirs = moved.has(thingKey(c.a)) || (!!c.b && moved.has(thingKey(c.b)));
    if (theirs && !c.b && !walls) {
      const old = new Map(wallDepths(before, solid, c.a).map((x) => [x.wall, x.depth]));
      return wallDepths(after, solid, c.a).filter((x) => deeper(x, old.get(x.wall))).slice(0, 1);
    }
    return (theirs || (!c.b && walls)) && deeper(c, was.get(clashKey(c))) ? [c] : [];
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

const slid = (b: Body, [dx, dz]: Point): Body => ({ ...b, x: b.x + dx, z: b.z + dz, solids: b.solids.map((s) => ({ ...s, x: s.x + dx, z: s.z + dz })) });

/** A shelf, a TV, a mirror, or anything else up off the floor: with its back to a wall it hangs there. */
const hangs = (f: Furniture) => f.kind === 'tv' || f.kind === 'mirror' || f.position[1] > 0.05;

/**
 * The wall a hanging piece's back is to (or in), at most `give` metres behind it: the move that brings it flush against
 * that wall, and the way along it. Null when it is not at a wall, or looks into it.
 */
function rail(l: HomeLayout, f: Furniture, give = 0.06): { base: Point; along: Point } | null {
  const t = ((f.rotation ?? 0) * Math.PI) / 180, front: Point = [Math.sin(t), Math.cos(t)];
  const [width, , d] = furnitureSize(f).map(Math.abs) as [number, number, number];
  const back: Point = [f.position[0] - (front[0] * d) / 2, f.position[2] - (front[1] * d) / 2];
  let best: { base: Point; along: Point; off: number } | null = null;
  for (const w of wallSolids(l.walls)) {
    const along: Point = [w.c, -w.s], skew = Math.abs(along[0] * front[0] + along[1] * front[1]);
    if (skew > 0.1) continue;
    // Straight out of the wall, towards the way the piece looks.
    const side = -along[1] * front[0] + along[0] * front[1] < 0 ? -1 : 1, out: Point = [-along[1] * side, along[0] * side];
    const rx = back[0] - w.wall.a[0], rz = back[1] - w.wall.a[1], run = rx * along[0] + rz * along[1];
    if (run < -w.hd || run > w.len + w.hd) continue;
    if ((f.position[0] - w.wall.a[0]) * out[0] + (f.position[2] - w.wall.a[1]) * out[1] <= 0) continue;
    // How far the back's nearest corner stands before the wall's face.
    const off = rx * out[0] + rz * out[1] - w.hd - (width / 2) * skew;
    if (off > give || off < -(d + 2 * w.hd) || (best && Math.abs(off) >= Math.abs(best.off))) continue;
    best = { base: [out[0] * (FLUSH - off), out[1] * (FLUSH - off)], along, off };
  }
  return best;
}

/**
 * The shortest move of `movers`, together, that leaves them clear of the walls and of everything else, at most `reach`
 * metres; null when there is none. They stay in the room they are in (or were in, `from`). What hangs on a wall stays on
 * it, and a lamp on a table stays on its table.
 */
export function freeSpot(l: HomeLayout, movers: readonly Thing[], reach: number, from: HomeLayout = l, give?: number): Point | null {
  const carried = riders(l, movers), moving = new Set([...movers, ...carried].map(thingKey));
  const all = bodies(l), mine = all.filter((b) => moving.has(thingKey(b.ref)));
  if (!mine.length) return null;
  // Only what is near enough to matter.
  const near = (x: number, z: number, r: number) => mine.some((m) => Math.hypot(m.x - x, m.z - z) <= m.r + r + reach);
  const others = all.filter((b) => !moving.has(thingKey(b.ref)) && near(b.x, b.z, b.r));
  const walls = wallSolids(l.walls).filter((w) => near(w.x, w.z, w.hw + w.hd));
  const blocked = (off: Point) => mine.some((m) => {
    const b = slid(m, off);
    return walls.some((w) => inWall(b, [w], FLUSH)) || others.some((o) => together(b, o, FLUSH));
  });
  /** The deepest thing in the way at this offset. */
  const hit = (off: Point): Clash | null => {
    let worst: Clash | null = null;
    for (const m of mine) {
      const b = slid(m, off);
      for (const c of [inWall(b, walls, FLUSH), ...others.map((o) => together(b, o, FLUSH))]) if (c && (!worst || c.depth > worst.depth)) worst = c;
    }
    return worst;
  };
  // Never through a wall into the next room, or out of the home: the room it is in, or was in before the move.
  const before = new Map(bodies(from).map((b) => [thingKey(b.ref), b]));
  const lamp = (t: Thing) => (t.type === 'fixture' ? l.fixtures.find((x) => x.id === t.id) : undefined);
  const homes = mine.map((b) => {
    const old = before.get(thingKey(b.ref)), was = old ? roomAt(from, [old.x, old.z]) : null;
    // Not moved itself (a wall moved into it): the room it was in, as that room is now.
    const still = !!old && old.x === b.x && old.z === b.z;
    const room = (still && was ? l.rooms.find((r) => r.id === was.id) : null) ?? roomAt(l, [b.x, b.z]) ?? was;
    // Something new with no room yet goes into one (a wall light may be on an outside wall).
    return { b, polys: room ? [room.polygon] : lamp(b.ref)?.kind === 'wall' ? null : l.rooms.map((r) => r.polygon) };
  });
  // A lamp on a table stays over that table, unless its table moves with it.
  const stands = mine.flatMap((b) => {
    const on = lamp(b.ref)?.standsOn;
    return on && !moving.has(`furniture:${on}`) ? [{ b, on }] : [];
  });
  const fine = ([dx, dz]: Point) => homes.every(({ b, polys }) => !polys?.length || polys.some((p) => pointInPolygon([b.x + dx, b.z + dz], p)))
    && stands.every(({ b, on }) => topAt(l, [b.x + dx, b.z + dz])?.id === on);
  const ok = (off: Point) => Math.hypot(off[0], off[1]) <= reach + 1e-9 && fine(off) && !blocked(off);
  const step = (r: number) => r + (r < 0.4 ? 0.02 : 0.08);

  // What hangs on a wall slides along it, never off it.
  const only = movers.length === 1 ? movers[0]! : null;
  const piece = only?.type === 'furniture' ? l.furniture.find((f) => f.id === only.id) : undefined;
  const track = piece && hangs(piece) ? rail(l, piece, give) : null;
  if (track) {
    for (let r = 0; r <= reach; r = step(r)) {
      for (const k of r ? [r, -r] : [0]) {
        const off: Point = [track.base[0] + track.along[0] * k, track.base[1] + track.along[1] * k];
        if (ok(off)) return off;
      }
    }
    return null;
  }
  // So does a wall light, along the way it is turned.
  const lights = movers.every((t) => lamp(t)?.kind === 'wall');
  const turned = lights ? (lamp(movers[0]!)!.rotation ?? 0) * (Math.PI / 180) : null;

  let best: Point | null = null;
  // Straight out of what it is in, a few times over: that leaves it flush.
  if (turned === null) {
    let off: Point = [0, 0];
    for (let i = 0; i < 6; i++) {
      const c = hit(off);
      // Clear of everything but not where it may be: the rings below look for the nearest spot that is.
      if (!c) { if (ok(off)) best = off; break; }
      const k = 1 + 0.001 / Math.max(0.001, Math.hypot(...c.push));
      off = [off[0] + c.push[0] * k, off[1] + c.push[1] * k];
    }
  }
  // And ring by ring round where it is, in case there is a nearer spot another way.
  const limit = best ? Math.hypot(...best) : reach;
  for (let r = 0.02; r <= limit; r = step(r)) {
    const n = turned === null ? Math.max(16, Math.ceil((2 * Math.PI * r) / 0.06)) : 2;
    for (let i = 0; i < n; i++) {
      const a = turned === null ? (i / n) * 2 * Math.PI : -turned + i * Math.PI;
      const off: Point = [Math.cos(a) * r, Math.sin(a) * r];
      if (ok(off)) return off;
    }
  }
  return best;
}

export type Fit =
  | { ok: true; layout: HomeLayout; words: string | null }
  | { ok: false; words: string; things: Thing[] };

/** Why a change is not made, naming what is in the way. */
/** The overlap to speak of: something carried out of the home, else the deepest. */
const chief = (bad: readonly Clash[]) => bad.find((c) => c.out) ?? bad.reduce((a, b) => (b.depth > a.depth ? b : a));

function refusal(l: HomeLayout, bad: readonly Clash[], moved: readonly Thing[]): { words: string; things: Thing[] } {
  const c = chief(bad);
  const keys = new Set(moved.map(thingKey));
  if (c.out && keys.has(thingKey(c.a))) return { words: `The ${thingName(l, c.a)} can’t go outside your home.`, things: [c.a] };
  if (!c.b) {
    const name = thingName(l, c.a);
    if (!keys.has(thingKey(c.a))) return { words: `The ${name} is in the way. Move it first.`, things: [c.a] };
    return { words: c.door ? `The ${name} can’t stand in a doorway.` : `The ${name} can’t go inside a wall.`, things: [c.a] };
  }
  const [mine, other] = keys.has(thingKey(c.a)) ? [c.a, c.b] : [c.b, c.a];
  return { words: `The ${thingName(l, mine)} can’t go there: ${otherName(l, mine, other)} is in the way.`, things: [mine, other] };
}

/** As far up as a shelf, TV or mirror is lifted to clear what is under it; further and it goes beside instead, m. */
const LIFT = 0.7;

/**
 * A shelf, TV or mirror newly put on a wall where something lower already stands goes above it, if the wall is tall
 * enough: a TV over a sideboard. Null when it is not new, not at a wall, or there is no room over what is in its way.
 */
function hungOver(before: HomeLayout, after: HomeLayout, bad: readonly Clash[], copy: boolean): Fit | null {
  const in_ = new Set(bad.flatMap((c) => (c.b ? [c.a, c.b] : [c.a])).filter((t) => t.type === 'furniture').map((t) => t.id));
  const f = after.furniture.find((x) => in_.has(x.id) && (x.kind === 'tv' || x.kind === 'mirror' || x.kind === 'shelf') && !before.furniture.some((y) => y.id === x.id));
  const track = f && rail(after, f, copy ? 1 : undefined);
  if (!f || !track) return null;
  const ref: Thing = { type: 'furniture', id: f.id };
  const flush = translate(after, ref, ...track.base);
  const me = bodies(flush).find((b) => thingKey(b.ref) === thingKey(ref))!;
  const under = bodies(flush).filter((b) => b !== me && together(me, b, FLUSH));
  if (!under.length) return null;
  const top = Math.max(...under.flatMap((b) => b.solids.map((s) => s.y1)));
  const h = Math.abs(furnitureSize(f)[1]), y = top + 0.02 + (f.kind === 'tv' ? h / 2 : 0);
  if (y - f.position[1] > LIFT || top + 0.02 + h > Math.max(2.5, ...after.walls.map((w) => w.height ?? 2.5))) return null;
  const up = setFurnitureElevation(flush, f.id, y);
  if (newClashes(before, up, copy).length) return null;
  return { ok: true, layout: up, words: `Put the ${thingName(after, ref)} above ${otherName(after, ref, under[0]!.ref)}.` };
}

/**
 * A wall moved into furniture or lamps pushes them along, each to the nearest clear spot in its room. Null when one is
 * locked or has no such spot: the wall then stays.
 */
function pushed(before: HomeLayout, after: HomeLayout, bad: readonly Clash[]): Fit | null {
  if (bad.some((c) => c.b)) return null;
  const things = new Map(bad.map((c) => { const t = carrier(after, c.a); return [thingKey(t), t]; }));
  let out = after;
  for (const t of things.values()) {
    const item = (t.type === 'furniture' ? out.furniture : out.fixtures).find((x) => x.id === t.id);
    const held = item?.locked || out.fixtures.some((x) => x.standsOn === t.id && x.locked);
    const off = held ? null : freeSpot(out, [t], PUSH, before);
    if (!off) return null;
    out = shift(out, [t], off);
  }
  if (newClashes(before, out).length) return null;
  const [first] = things.values();
  const what = things.size === 1 ? `the ${thingName(after, first!)}` : `${things.size} things`;
  return { ok: true, layout: out, words: `Moved ${what} out of the wall’s way.` };
}

/** The change from `before` to `after` as it may be made: as it is, moved clear (within `reach` metres), or not at all. */
export function fit(before: HomeLayout, made: HomeLayout, reach: number, { copy = false } = {}): Fit {
  const after = !copy && before.walls !== made.walls ? carryMounted(before, made) : made;
  const bad = newClashes(before, after, copy);
  if (!bad.length) return { ok: true, layout: after, words: null };
  const moved = changed(before, after);
  // Only a wall already there pushes: one newly drawn or pasted is put somewhere else.
  if (reach > 0 && !copy && before.walls.length === after.walls.length && wallsOf(before) !== wallsOf(after)) {
    const along = pushed(before, after, bad);
    if (along) return along;
  }
  if (reach > 0 && moved.length && wallsOf(before) === wallsOf(after)) {
    // A new one goes above what is under it; a copy goes beside the first, and only then above.
    const up = copy ? null : hungOver(before, after, bad, copy);
    if (up) return up;
    const off = freeSpot(after, moved, reach, before, copy ? 1 : undefined);
    if (off) {
      const clear = shift(after, moved, off);
      if (!newClashes(before, clear, copy).length) {
        const c = chief(bad), subject = moved.some((t) => thingKey(t) === thingKey(c.a)) ? c.a : c.b!;
        const other = c.b && thingKey(subject) === thingKey(c.a) ? c.b : c.a;
        const name = thingName(after, subject), from = otherName(after, subject, other);
        const what = !c.b ? (c.door ? 'the doorway' : 'the wall') : from.startsWith('another ') ? `the other ${from.slice(8)}` : from;
        return { ok: true, layout: clear, words: c.out ? `Moved the ${name} back inside.` : `Moved the ${name} clear of ${what}.` };
      }
    }
    const over = copy ? hungOver(before, after, bad, copy) : null;
    if (over) return over;
  }
  return { ok: false, ...refusal(after, bad, moved) };
}

/** The move that takes `t` straight out of the walls it is in, at most `reach` metres, whatever else is there; null when none. */
function outOfWalls(l: HomeLayout, t: Thing, reach: number): Point | null {
  const walls = wallSolids(l.walls), mine = bodies(l).find((b) => thingKey(b.ref) === thingKey(t));
  if (!mine) return null;
  let off: Point = [0, 0];
  for (let i = 0; i < 6; i++) {
    const b = slid(mine, off);
    const c = inWall(b, walls, FLUSH);
    if (!c) {
      if (Math.hypot(...off) > reach) return null;
      const room = (dx: number, dz: number) => !l.rooms.length || !!roomAt(l, [mine.x + dx, mine.z + dz]);
      // Dead on a wall's middle line either side is as short: the one inside the home.
      if (room(...off) || !room(-off[0], -off[1])) return off;
      const other = slid(mine, [-off[0], -off[1]]);
      return inWall(other, walls, FLUSH) ? off : [-off[0], -off[1]];
    }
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
 * Plan's "Move them out", and a room filled from photos (only `among` move then). What is locked stays where it is.
 * `left` are those still overlapping.
 */
export function tidy(l: HomeLayout, among?: ReadonlySet<string>, reach = 1.5): { layout: HomeLayout; moved: number; left: Thing[] } {
  let out = l;
  const done = new Set<string>();
  const lamps = l.fixtures.filter((x) => x.locked);
  const locked = new Set([
    ...l.furniture.filter((x) => x.locked || lamps.some((y) => y.standsOn === x.id)).map((x) => `furniture:${x.id}`),
    ...lamps.map((x) => `fixture:${x.id}`),
  ]);
  const may = (t: Thing) => (!among || among.has(thingKey(t))) && !locked.has(thingKey(t));
  /** Whether these two, or this one and a wall, still meet. */
  const still = (c: Clash) => {
    const find = (t: Thing) => bodies(out).find((b) => thingKey(b.ref) === thingKey(t))!;
    return c.b ? !!together(find(c.a), find(c.b)) : !!inWall(find(c.a), wallSolids(out.walls));
  };
  const stuck = new Set<string>();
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
      if (stuck.has(clashKey(c)) || !still(c)) continue;
      let best: { t: Thing; off: Point } | null = null;
      for (const who of c.b ? [c.a, c.b] : [c.a]) {
        const t = carrier(out, who);
        const off = may(t) ? freeSpot(out, [t], reach) : null;
        if (off && (!best || Math.hypot(...off) < Math.hypot(...best.off))) best = { t, off };
      }
      if (best) move(best.t, best.off);
      else stuck.add(clashKey(c));
    }
  }
  const left = new Map(clashes(out).flatMap((c) => (c.b ? [c.a, c.b] : [c.a])).map((t) => [thingKey(t), t]));
  return { layout: out, moved: done.size, left: [...left.values()] };
}
