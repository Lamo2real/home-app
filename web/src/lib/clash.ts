/**
 * Nothing inside a wall and nothing inside anything else (docs/LAYOUT-EDITOR.md "Nothing overlaps"). Every piece, lamp
 * and wall as solid boxes in plan metres, and which of them meet. Touching is not meeting: flush against a wall or a
 * neighbour is fine, as is a lamp on a table top, a chair under a table or anything lying on a rug.
 */
import type { Fixture, Furniture, HomeLayout, Wall } from '../../../shared/contract';
import { chandelierRadius, furnitureLabel, furnitureParts, furnitureSize, hasChairs, lampKind, resolveFixture, type FurniturePart } from './catalog';

/** This much sinks in unnoticed: rounding, and what a snapped drag leaves, m. */
export const TOUCH = 0.01;

export type Thing = { type: 'furniture' | 'fixture'; id: string };
export const thingKey = (t: Thing) => `${t.type}:${t.id}`;

/** A box: its middle, half its width and depth, its turn (cosine and sine, as three.js rotation.y) and heights. */
export type Solid = { x: number; z: number; hw: number; hd: number; c: number; s: number; y0: number; y1: number; chair?: boolean };
/** A piece or lamp as solids. `flat` lies on the floor (a rug); `strip` is tape stuck on things, so only walls stop it. */
export type Body = { ref: Thing; flat: boolean; strip: boolean; solids: Solid[]; x: number; z: number; r: number };
/** Two things that meet; `b` null is a wall. `push` moves `a` clear of the deepest of what it met. `out`: carried out of the home (lib/fit.ts). */
export type Clash = { a: Thing; b: Thing | null; depth: number; push: [number, number]; door: boolean; chairs: boolean; out?: boolean };

const num = (v: number | undefined, or = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : or);

type Local = FurniturePart & { chair?: boolean };
const box = (x: number, z: number, hw: number, hd: number, y0: number, y1: number): Local => ({ x, z, hw, hd, y0, y1 });
const posts = (w: number, d: number, inset: number, half: number, y1: number) =>
  [-1, 1].flatMap((i) => [-1, 1].map((j) => box(i * (w / 2 - inset), j * (d / 2 - inset), half, half, 0, y1)));

/**
 * A piece's solid parts in its own frame. A table and a desk are a top on legs, so a chair goes under them; a chair is a
 * seat and a back. Everything else is what it is drawn as (catalog.furnitureParts).
 */
function parts(f: Furniture, furniture: readonly Furniture[]): Local[] {
  const [w, h, d] = furnitureSize(f).map(Math.abs) as [number, number, number];
  switch (f.kind) {
    case 'dining_table': {
      const top = Math.max(0, h - 0.11);
      // Its own chairs, only while the plan has none standing at it.
      const chairs = hasChairs(f, furniture) ? [] : furnitureParts(f).slice(1).map((p) => ({ ...p, chair: true }));
      return [box(0, 0, w / 2, d / 2, top, h), ...posts(w, d, 0.07, 0.035, top), ...chairs];
    }
    case 'desk': return [box(0, 0, w / 2, d / 2, Math.max(0, h - 0.07), h), ...posts(w, d, 0.04, 0.02, Math.max(0, h - 0.07)), ...furnitureParts(f).slice(1)];
    case 'chair': {
      const seat = Math.min(h, 0.5);
      return [box(0, 0, w / 2, d / 2, 0, seat), box(0, -d / 2 + 0.04, w / 2, 0.04, seat, h)];
    }
    default: return furnitureParts(f);
  }
}

function body(ref: Thing, at: [number, number], y: number, degrees: number, local: readonly Local[], flat = false, strip = false): Body {
  const t = (degrees * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), [x, z] = at;
  const solids = local.map((p): Solid => ({
    x: x + p.x * c + p.z * s, z: z - p.x * s + p.z * c, hw: p.hw, hd: p.hd, c, s, y0: y + p.y0, y1: y + p.y1, ...(p.chair ? { chair: true } : {}),
  }));
  const r = Math.max(0, ...local.map((p) => Math.hypot(Math.abs(p.x) + p.hw, Math.abs(p.z) + p.hd)));
  return { ref, flat, strip, solids, x, z, r };
}

export function furnitureBody(f: Furniture, furniture: readonly Furniture[]): Body {
  const [x, y, z] = f.position;
  return body({ type: 'furniture', id: f.id }, [num(x), num(z)], num(y), num(f.rotation), parts(f, furniture), f.kind === 'rug');
}

/** A lamp's solid parts round its mount point, as engine/furniture/lamps.ts draws it (cords and thin stems left out). */
export function lampBody(f: Fixture): Body {
  const r = resolveFixture(f), [px, py, pz] = f.position.map((v) => num(v)) as [number, number, number];
  const shade = r.shade, d = num(shade?.diameter), h = num(shade?.height);
  const round = (half: number, y0: number, y1: number) => box(0, 0, half, half, y0, y1);
  let local: Local[], y = py, turn = 0;
  switch (f.kind) {
    case 'floor_lamp': local = [round(0.14, 0, 0.03), round(0.02, 0.03, shade ? 1.3 : 1.47), shade ? round(d / 2, 1.3, 1.3 + h) : round(0.045, 1.47, 1.57)]; break;
    case 'table_lamp': local = [round(0.086, 0, 0.2), shade ? round(d / 2, 0.24, 0.24 + h) : round(0.045, 0.2, 0.35)]; break;
    case 'wall': {
      // On the wall's face, reaching out into the room.
      const out = shade ? 0.05 + d : 0.13;
      local = [box(0, out / 2, Math.max(d, 0.085) / 2, out / 2, shade ? -0.45 * h : -0.08, shade ? 0.55 * h : 0.08)];
      turn = r.rotation;
      break;
    }
    case 'ceiling': local = [round(0.2, -0.09, 0)]; break;
    case 'recessed': local = [round(0.056, -0.01, 0)]; break;
    case 'spot': local = [round(0.06, -0.2, 0)]; turn = r.rotation; break;
    case 'track': local = [box(0, 0, r.length / 2, 0.02, -0.16, 0)]; turn = r.rotation; break;
    case 'strip': local = [box(r.length / 2, 0, r.length / 2, 0.001, -0.005, 0.022)]; turn = r.rotation; break;
    case 'pendant': local = [shade ? round(d / 2, -0.6 * h, 0.4 * h) : round(0.045, -0.05, 0.1)]; break;
    case 'chandelier': local = [round(chandelierRadius(r.arms) + d / 2, -0.13, 0.1)]; break;
    default: local = [round(0.048, -0.1, 0.05)];
  }
  return body({ type: 'fixture', id: f.id }, [px, pz], y, turn, local, false, f.kind === 'strip');
}

export const bodies = (l: HomeLayout): Body[] => [...l.furniture.map((f) => furnitureBody(f, l.furniture)), ...l.fixtures.map(lampBody)];

/** A wall as a solid, its doors and windows too: nothing stands in a doorway either. Its ends reach past by half its thickness, as drawn. */
export type WallSolid = Solid & { wall: Wall; len: number };
export function wallSolids(walls: readonly Wall[]): WallSolid[] {
  return walls.flatMap((w) => {
    const dx = w.b[0] - w.a[0], dz = w.b[1] - w.a[1], len = Math.hypot(dx, dz);
    if (!Number.isFinite(len) || len < 1e-3) return [];
    const half = num(w.thickness, 0.12) / 2;
    return [{ x: (w.a[0] + w.b[0]) / 2, z: (w.a[1] + w.b[1]) / 2, hw: len / 2 + half, hd: half, c: dx / len, s: -dz / len, y0: 0, y1: num(w.height, 2.5), wall: w, len }];
  });
}

/** How far two boxes are into each other (more than `TOUCH`), and the move of `a` that parts them; null when they don't meet. */
export function meet(a: Solid, b: Solid, flat = false, touch = TOUCH): { depth: number; push: [number, number] } | null {
  const tall = flat ? Infinity : Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (tall <= touch) return null;
  const dx = a.x - b.x, dz = a.z - b.z;
  let depth = Infinity, push: [number, number] = [0, 0];
  for (const [ux, uz] of [[a.c, -a.s], [a.s, a.c], [b.c, -b.s], [b.s, b.c]] as const) {
    const reach = (o: Solid) => o.hw * Math.abs(ux * o.c - uz * o.s) + o.hd * Math.abs(ux * o.s + uz * o.c);
    const apart = dx * ux + dz * uz, into = reach(a) + reach(b) - Math.abs(apart);
    if (into <= touch) return null;
    if (into < depth) {
      depth = into;
      const sign = apart < 0 ? -1 : 1;
      push = [ux * sign * into, uz * sign * into];
    }
  }
  return { depth: Math.min(depth, tall), push };
}

/** The deepest way `a` meets the walls; null when it is clear of them all. */
export function inWall(a: Body, walls: readonly WallSolid[], touch = TOUCH): Clash | null {
  let worst: Clash | null = null;
  for (const w of walls) {
    if (Math.hypot(a.x - w.x, a.z - w.z) > a.r + w.hw + w.hd) continue;
    for (const s of a.solids) {
      const m = meet(s, w, false, touch);
      if (!m || (worst && m.depth <= worst.depth)) continue;
      const along = (a.x - w.wall.a[0]) * w.c - (a.z - w.wall.a[1]) * w.s;
      const door = (w.wall.openings ?? []).some((o) => o.kind === 'door' && Math.abs(along - o.at) <= o.width / 2);
      worst = { a: a.ref, b: null, depth: m.depth, push: m.push, door, chairs: !!s.chair };
    }
  }
  return worst;
}

/** The deepest way two things meet; null when they don't, or may (a strip on anything, anything on a rug). */
export function together(a: Body, b: Body, touch = TOUCH): Clash | null {
  if (a.strip || b.strip || a.flat !== b.flat || Math.hypot(a.x - b.x, a.z - b.z) > a.r + b.r) return null;
  let worst: Clash | null = null;
  for (const s of a.solids) for (const t of b.solids) {
    const m = meet(s, t, a.flat, touch);
    if (m && (!worst || m.depth > worst.depth)) worst = { a: a.ref, b: b.ref, depth: m.depth, push: m.push, door: false, chairs: !!s.chair || !!t.chair };
  }
  return worst;
}

/** A box's four corners on the plan. */
export function outline(s: Solid): [number, number][] {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [s.x + i! * s.hw * s.c + j! * s.hd * s.s, s.z - i! * s.hw * s.s + j! * s.hd * s.c]);
}

/** Everything that meets: each pair once, and each thing once with the walls. */
export function clashes(l: HomeLayout): Clash[] {
  const all = bodies(l), walls = wallSolids(l.walls), out: Clash[] = [];
  all.forEach((a, i) => {
    const w = inWall(a, walls);
    if (w) out.push(w);
    for (let j = i + 1; j < all.length; j++) {
      const c = together(a, all[j]!);
      if (c) out.push(c);
    }
  });
  return out;
}

// ---------- in words ----------

/** A piece's or lamp's name inside a sentence: "coffee table", "TV console", "floor lamp". */
export function thingName(l: HomeLayout, t: Thing): string {
  const f = t.type === 'furniture' ? l.furniture.find((x) => x.id === t.id) : undefined;
  const x = t.type === 'fixture' ? l.fixtures.find((y) => y.id === t.id) : undefined;
  const label = f ? furnitureLabel(f.kind) : x ? lampKind(x.kind).label : 'thing';
  return label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
}

/** What is wrong with `from`, as the Plan says it beside it. */
export function clashWords(l: HomeLayout, c: Clash, from: Thing): string {
  if (!c.b) return c.door ? 'It stands in a doorway.' : c.chairs ? 'Its chairs are in a wall.' : 'It is inside a wall.';
  const other = thingKey(from) === thingKey(c.a) ? c.b : c.a;
  return `It overlaps the ${thingName(l, other)}.`;
}
