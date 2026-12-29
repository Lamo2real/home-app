/**
 * Shop fronts and signs (docs/STREET.md "Shop fronts and signs"). A front is a thin panel just before its wall: frame,
 * panes, doors, garage sections and gates are worked out for every pixel, with a room behind the glass, as the walls do
 * for their windows. All panels, signs and keypads are one mesh and one material; what stands out (awnings, sign boxes,
 * handles, ledges, keypad housings) goes into the houses' `bits`. How each looks is read from a small picture of
 * numbers, a row a front and a row a sign. A sign's words come from the sign sheet and go nowhere else.
 */
import * as THREE from 'three';
import { leastHeight, type P2, type FrontAccess, type FrontSign, type StreetFront } from '../../lib/street-spec';
import { KEY_GLSL } from '../../lib/keypad';
import { drawsPlain } from '../light/no-card';
import { CLEAR } from './clear';
import { outside, type Quality, type StreetLight } from './light';
import { MORE_TRADES, ROOM, shopGlass } from './shop-glass';
import { SIGN_PAD, SIGN_ROW, type SignSheet } from './sign-sheet';
import { Solid, chance, linear } from './solid';

/** How high an entrance's door is where it goes down to a pavement lower than its front. */
const DOOR_HIGH = 2.3;
/** Triangles for all fronts and signs together, out of the houses' share. */
export const FRONT_ROOM: Record<Quality, number> = { high: 24_000, low: 8_000 };
/** The most triangles one front may take: within `NEAR_M` of the home, up to `FAR_M`, and beyond. */
export const ONE_FRONT = { near: 220, mid: 60, far: 12 } as const;
const NEAR_M = 60, FAR_M = 150;
/** Kept for each front still to come, so that the far ones stand at least as a panel with its signs. */
const KEEP = 10;
/** The panel stands this far before its wall, metres; signs a little before it. */
const OUT = 0.06, SIGN_OUT = 0.075, GLASS_OUT = 0.062;
/** Texels in one row of the numbers' picture. */
const WIDE = 9;
const KINDS: readonly StreetFront['kind'][] = ['shop', 'gym', 'window', 'door', 'garage', 'gate'];
/** As the shaders know them: 0..4 the walls' own shops (shop-glass.ts), 5..7 `MORE_TRADES`, then the gym and the empty shop. */
export const TRADES: readonly StreetFront['trade'][] = ['clothes', 'books', 'flowers', 'bread', 'office', 'grocery', 'cafe', 'salon', 'gym', 'empty'];
const LEAVES: readonly StreetFront['leaf'][] = ['glass', 'wood', 'steel', 'slats'];
const HOWS: readonly FrontSign['how'][] = ['board', 'letters', 'box', 'blade', 'glass', 'plate'];
const GLOWS: readonly FrontSign['glow'][] = ['none', 'face', 'halo', 'lamps'];
const READS: readonly FrontAccess['how'][] = ['code', 'tag', 'both'];
/** A keypad's housing: wide, high, deep, metres. */
export const UNIT = [0.12, 0.18, 0.04] as const;
/** A board without a colour of its own. */
const PALE = '#e8e4da';

/** The colour of a lamp of so many kelvin, linear. */
function warmth(k: number): number[] {
  const t = Math.min(1, Math.max(0, (k - 2200) / 4300)), a = [1, 0.5, 0.19], b = [0.92, 0.95, 1];
  return a.map((v, i) => v + (b[i]! - v) * t);
}

/** One wall of a house as the fronts need it. */
export type FrontWall = {
  /** The number of the house, for when it steps aside (clear.ts). */
  house: number;
  base: number;
  a: P2; dir: P2; out: P2; length: number;
  eaves: number;
  /** Height of the ground floor. */
  ground: number;
  /** Height of a ledge the wall has over its ground floor, or null: a sign across it stands before it. */
  ledge: number | null;
  /** The pavement's height at a place. */
  pavement: (p: P2) => number;
};

type Put = {
  f: StreetFront; s: number; w: number; height: number; mL: number; mR: number; mT: number; cap: number; near: boolean; dist: number;
  /** The pavement: at its highest along the opening, which stands on that, and how far under it at its lowest. */
  py: number; foot: number;
  /** How far along the wall its signs may reach, and the signs that stand on this wall already. */
  room: readonly [number, number]; taken: Taken[];
};
/** The wall a flat sign takes: metres along it, and heights in the street. */
type Taken = { u0: number; u1: number; y0: number; y1: number };

export class Fronts {
  private readonly s = new Solid({ frontAt: 4, frontId: 4 });
  private readonly rows: number[] = [];
  private data: THREE.DataTexture | null = null;
  private bitsMade = 0;
  /** The most one front took. */
  most = 0;

  /** `room`: triangles for all of them; `pending`: how many fronts are to come; `sheet`: the signs' letters, null without signs. */
  constructor(readonly quality: Quality, private readonly room: number, private pending: number, private readonly sheet: SignSheet | null) {}

  /** Triangles of the fronts' own mesh. */
  get own(): number { return this.s.triangles; }
  /** All they have taken, with what went into `bits`. */
  get triangles(): number { return this.s.triangles + this.bitsMade; }
  /** Room still held for fronts to come. */
  kept(): number { return Math.max(0, Math.min(this.pending * KEEP, this.room - this.triangles)); }
  /** So many fronts will not be drawn: their house is a plain block. */
  skip(n: number): void { this.pending = Math.max(0, this.pending - n); }

  /** One wall's fronts. `bits` takes what stands out. Returns the spans they cover, metres along the wall. */
  wall(at: FrontWall, fronts: readonly StreetFront[], bits: Solid): [number, number][] {
    const { a, dir, length: L } = at;
    const list = fronts.map((f) => ({ f, s: Math.min(L, Math.max(0, (f.at[0] - a[0]) * dir[0] + (f.at[1] - a[1]) * dir[1])) })).sort((m, n) => m.s - n.s);
    const spans: [number, number][] = [], taken: Taken[] = [];
    list.forEach(({ f, s }, k) => {
      const w = Math.min(f.width, L), before = list[k - 1], after = list[k + 1];
      const gapL = before ? s - w / 2 - (before.s + Math.min(before.f.width, L) / 2) : s - w / 2;
      const gapR = after ? after.s - Math.min(after.f.width, L) / 2 - (s + w / 2) : L - s - w / 2;
      // The colour round an opening goes no further than half way to the next one, and never off its wall. Two that lie
      // a little over each other are each cut half way, or they would flicker through one another.
      const margin = (gap: number, shared: boolean) => (shared && gap < 0 ? gap / 2 : f.clad ? Math.max(0, Math.min(0.18, shared ? gap / 2 : gap)) : 0);
      const mL = margin(gapL, !!before), mR = margin(gapR, !!after), mT = f.clad ? 0.12 : 0;
      // On a slope it stands on the highest of the pavement along it, or the ground would cover a part of it (a door
      // alone, on the ground where it is; an entrance's leaf goes down to that, in `front`). It still
      // ends under the windows of the first floor and under the roof: the sill goes down first, then the height, and
      // with too little left it is not there at all.
      const ground = [s - w / 2, s, s + w / 2].map((u) => at.pavement([a[0] + dir[0] * u, a[1] + dir[1] * u]));
      const py = f.kind === 'door' ? ground[1]! : Math.max(...ground);
      const room = at.base + Math.min(at.eaves, at.ground + 0.6) - py - mT;
      const sill = Math.min(f.sill, Math.max(0, room - f.height)), height = Math.min(f.height, room - sill);
      const dist = Math.hypot(f.at[0], f.at[1]), cap = dist < NEAR_M ? ONE_FRONT.near : dist < FAR_M ? ONE_FRONT.mid : ONE_FRONT.far;
      const spare = this.room - this.triangles - Math.max(0, this.pending - 1) * KEEP;
      this.pending = Math.max(0, this.pending - 1);
      const allow = Math.min(cap, Math.max(spare, Math.min(KEEP, this.room - this.triangles)));
      if (allow < 2 || height < leastHeight(f.kind) - 1e-9) return;
      // Beside a neighbour that has a name too, this one's stays on its own side of the middle between them.
      const signRoom = [before?.f.signs.length ? Math.max(0.02, s - w / 2 - gapL / 2 + 0.01) : 0.02, after?.f.signs.length ? Math.min(L - 0.02, s + w / 2 + gapR / 2 - 0.01) : L - 0.02] as const;
      const put: Put = { f: sill === f.sill ? f : { ...f, sill }, s, w, py, foot: Math.min(...ground) - py, height, mL, mR, mT, cap: allow, near: dist < NEAR_M, dist, room: signRoom, taken };
      const signs = taken.length;
      this.front(at, put, bits);
      // A name wider than its front keeps the rain pipe off it too.
      const mine = taken.slice(signs);
      spans.push([Math.min(s - w / 2 - mL, ...mine.map((t) => t.u0)), Math.max(s + w / 2 + mR, ...mine.map((t) => t.u1))]);
    });
    return spans;
  }

  private row(texels: readonly (readonly number[])[]): number {
    const n = this.rows.length / (WIDE * 4);
    for (let i = 0; i < WIDE; i++) { const t = texels[i] ?? []; this.rows.push(t[0] ?? 0, t[1] ?? 0, t[2] ?? 0, t[3] ?? 0); }
    return n;
  }

  /** A flat piece of the fronts' mesh: corners in a row round it, anticlockwise from where it is seen, with what each corner knows. */
  private quad(corners: readonly (readonly [readonly number[], readonly number[]])[], normal: readonly number[], row: number, part: number, house: number, rise: readonly number[]): void {
    const v = corners.map(([p, at], i) => this.s.corner(p[0]!, p[1]!, p[2]!, normal[0]!, normal[1]!, normal[2]!, [...at], [row, part, house, rise[i]!]));
    this.s.tri(v[0]!, v[1]!, v[2]!); this.s.tri(v[0]!, v[2]!, v[3]!);
  }

  private front(wall: FrontWall, put: Put, bits: Solid): void {
    const { a, dir, out, house } = wall, { f, s, w, py, foot, height, mL, mR, mT } = put, plain = drawsPlain();
    let used = 0;
    const can = (n: number) => used + n <= put.cap;
    /** Runs a piece that goes into `bits`, when its triangles still fit. */
    const solid = (n: number, make: () => void) => {
      if (plain || !can(n)) return false;
      const was = bits.triangles; make(); used += bits.triangles - was; this.bitsMade += bits.triangles - was;
      return true;
    };
    /** A place: metres along the wall, height over the pavement, and out from the wall. */
    const P = (u: number, up: number, off: number) => [a[0] + dir[0] * u + out[0] * off, py + up, -(a[1] + dir[1] * u + out[1] * off)];
    const N = [out[0], 0, -out[1]];
    const box = (u: number, up: number, hl: number, hy: number, from: number, to: number, tone: number[], skip = 'k') => {
      const p = P(u, up, (from + to) / 2);
      bits.box(p[0]!, p[1]!, p[2]!, hl, hy, (to - from) / 2, dir[0], -dir[1], [tone], skip);
    };
    const flat = (u0: number, u1: number, v0: number, v1: number, off: number, row: number, part: number, at: (u: number, v: number) => number[]) => {
      this.quad([[P(u0, v0, off), at(u0, v0)], [P(u1, v0, off), at(u1, v0)], [P(u1, v1, off), at(u1, v1)], [P(u0, v1, off), at(u0, v1)]], N, row, part, house, [v0, v0, v1, v1]);
      used += 2;
    };

    const garage = f.kind === 'garage' || f.kind === 'gate', entrance = (f.kind === 'shop' || f.kind === 'gym') && f.door !== null;
    const doorW = Math.min(1.1, w), doorX = entrance ? -w / 2 + doorW / 2 + f.door! * (w - doorW) : 0;
    // How far under its front the pavement lies at an entrance's own door: the leaf and what goes with it go down to it.
    const down = entrance ? Math.max(0, py - wall.pavement([a[0] + dir[0] * (s + doorX), a[1] + dir[1] * (s + doorX)])) : 0;
    const row = this.row([
      [...linear(f.frame), KINDS.indexOf(f.kind)],
      [...linear(f.clad ?? f.frame), f.clad ? 1 : 0],
      [...linear(f.leafColor), LEAVES.indexOf(f.leaf)],
      [f.sill, f.transom ?? -1, f.panes, f.door === null ? -1 : f.door],
      [f.film?.from ?? 0, f.film?.to ?? 0, f.film?.cover ?? 0, TRADES.indexOf(f.trade)],
      [...linear(f.film?.color ?? '#000000'), f.lit],
      [...warmth(f.warm), chance(house, Math.round(f.at[0] * 10), Math.round(f.at[1] * 10))],
      [...linear(f.access?.color ?? '#000000'), f.access ? READS.indexOf(f.access.how) : -1],
      [down],
    ]);

    // ---- the panel: down past the pavement where the opening or the colour round it goes to the ground, for a slope
    const u0 = s - w / 2 - mL, u1 = s + w / 2 + mR, top = f.sill + height + mT, low = f.clad || f.sill < 0.01 || entrance ? Math.min(foot, -down) - 0.3 : f.sill;
    flat(u0, u1, low, top, OUT, row, 0, (u, v) => [u - s, v, w, height]);

    // ---- the signs' faces come first: with too little room the rest goes before them
    const signs = f.signs.map((sign) => this.layOut(wall, put, sign)).filter((o) => o !== null);
    for (const o of signs) {
      const n = o.how === 'blade' ? 4 : 2, real = o.how === 'blade' ? 22 : o.how === 'box' ? 10 : 0;
      if (!can(n)) continue;
      // Seen from close by, a lit box and a blade are real boxes, and letters stand out by their shade.
      const near = put.near && can(n + real + 4), sheet = o.place;
      const surface = this.row([
        sheet ? [sheet.x, sheet.y, sheet.w, sheet.h] : [],
        [...linear(o.sign.color), GLOWS.indexOf(o.sign.glow)],
        [...linear(o.sign.back ?? PALE), o.board ? 1 : 0],
        [HOWS.indexOf(o.how), o.caps, o.size, near && !plain ? 1 : 0],
        [...warmth(f.warm), f.lit],
        [o.left, o.right, o.bottom, o.top],
      ]);
      const at = (x: number, z: number) => [x, z, o.w, o.h], edge = linear(o.sign.back ?? o.sign.color, 0.7), tone = [...edge, 0.6];
      if (o.how === 'blade') {
        // Across the wall: a thin box from an arm, the words on both sides.
        const uc = o.u, from = 0.12, to = from + o.w, y0 = o.z0, y1 = o.z0 + o.h;
        const solidly = near && solid(real, () => {
          const c = P(uc, (y0 + y1) / 2, (from + to) / 2);
          bits.box(c[0]!, c[1]!, c[2]!, o.w / 2, o.h / 2, 0.02, out[0], -out[1], [tone], '');
          box(uc, y1 + 0.03, 0.015, 0.015, 0, to - 0.05, [...linear('#2b2e31'), 0.5]);
        });
        for (const k of [1, -1]) {
          // Seen from one side the words begin at the outer end, from the other at the wall.
          const uf = uc + k * (solidly ? 0.021 : 0.002), x = (off: number) => (k > 0 ? to - off : off - from) / o.size + o.left;
          const ends = k > 0 ? [to, from] : [from, to];
          this.quad([[P(uf, y0, ends[0]!), at(x(ends[0]!), o.bottom)], [P(uf, y0, ends[1]!), at(x(ends[1]!), o.bottom)], [P(uf, y1, ends[1]!), at(x(ends[1]!), o.top)], [P(uf, y1, ends[0]!), at(x(ends[0]!), o.top)]],
            [k * dir[0], 0, -k * dir[1]], surface, 1, house, [y0, y0, y1, y1]);
          used += 2;
        }
        continue;
      }
      const across = wall.ledge !== null && py + o.z0 < wall.ledge + 0.12 && py + o.z0 + o.h > wall.ledge - 0.12;
      let off = o.how === 'glass' ? GLASS_OUT : across ? 0.17 : SIGN_OUT;
      if (o.how === 'box' && near && solid(real, () => box(o.u, o.z0 + o.h / 2, o.w / 2, o.h / 2, OUT, off + 0.075, tone))) off += 0.076;
      flat(o.u - o.w / 2, o.u + o.w / 2, o.z0, o.z0 + o.h, off, surface, 1, (u, v) => at(o.left + (u - (o.u - o.w / 2)) / o.size, o.bottom + (v - o.z0) / o.size));
    }
    if (put.dist >= FAR_M) return this.done(used);

    // ---- the panel's sides
    const side = (from: number[], to: number[], normal: number[], rise: [number, number]) => {
      const zero = [0, 0, w, height], [x0, y0] = [from[0]!, from[1]!], [x1, y1] = [to[0]!, to[1]!];
      this.quad([[P(x0, y0, 0), zero], [P(x1, y1, 0), zero], [P(x1, y1, OUT), zero], [P(x0, y0, OUT), zero]], normal, row, 3, house, [rise[0], rise[1], rise[1], rise[0]]);
      used += 2;
    };
    const T = [dir[0], 0, -dir[1]];
    if (can(6)) {
      side([u0, top], [u0, low], [-T[0]!, 0, -T[2]!], [top, low]);
      side([u1, low], [u1, top], T, [low, top]);
      side([u1, top], [u0, top], [0, 1, 0], [top, top]);
    }

    // ---- the keypad or tag reader beside the entrance
    if (f.access && can(2)) {
      const k = f.access.side === 'right' ? 1 : -1, edge = entrance ? doorX + (k * doorW) / 2 : (k * w) / 2;
      const u = Math.min(wall.length - UNIT[0], Math.max(UNIT[0], s + edge + k * 0.14)), y = f.access.z - down;
      const boxed = can(12) && solid(10, () => box(u, y, UNIT[0] / 2, UNIT[1] / 2, OUT, OUT + UNIT[2], [...linear(f.access!.color, 0.8), 0.45]));
      flat(u - UNIT[0] / 2, u + UNIT[0] / 2, y - UNIT[1] / 2, y + UNIT[1] / 2, boxed ? OUT + UNIT[2] + 0.001 : GLASS_OUT + 0.003, row, 2, (x, z) => [x - u + UNIT[0] / 2, z - y + UNIT[1] / 2, UNIT[0], UNIT[1]]);
    }

    // ---- what stands out, the awning first and then what is only seen from close by
    const handles = put.near && !plain && f.kind !== 'window' ? 20 : 0, ledge = put.near && !plain && !garage && f.kind !== 'door' && f.sill > 0.05 ? (entrance ? 20 : 10) : 0;
    if (f.awning) {
      // A name over the opening stays readable: the cloth hangs under its board.
      const over = signs.filter((o) => o.how !== 'blade' && o.how !== 'glass' && o.z0 + o.h / 2 > f.sill + height).map((o) => o.z0 - 0.02);
      this.awning(wall, put, bits, Math.max(f.sill + height - 0.45, Math.min(f.sill + height + 0.04, ...over)), signs.filter((o) => o.how === 'blade'), put.cap - used - handles - ledge, solid);
    }
    if (!put.near) return this.done(used);
    const metal = [...linear('#c9ccd0'), 0.3], dark = [...linear('#2a2d30'), 0.4], stone = [...linear('#8d8a83'), 0.85];
    if (f.kind === 'door' || entrance) {
      const cx = entrance ? doorX : 0, dw = entrance ? doorW : w;
      // The handle on the latch side, at the height of a hand.
      solid(10, () => box(s + cx + dw / 2 - 0.14, 1.07 - down, 0.016, 0.16, OUT + 0.02, OUT + 0.065, metal));
      solid(10, () => box(s + cx, 0.015 - down, dw / 2 + 0.04, 0.015, 0, OUT + 0.06, stone));
    } else if (f.kind === 'garage') {
      solid(10, () => box(s, 0.95, 0.09, 0.016, OUT, OUT + 0.035, dark));
      solid(10, () => box(s, 0.012, w / 2, 0.012, OUT, OUT + 0.02, dark));
    } else if (f.kind === 'gate') {
      solid(10, () => box(s + 0.12, 1.05, 0.05, 0.016, OUT, OUT + 0.05, metal));
    }
    if (ledge) {
      // A sill of stone under the panes, broken where the entrance goes down to the pavement.
      const from = s - w / 2 - 0.03, to = s + w / 2 + 0.03;
      const parts: [number, number][] = entrance ? [[from, s + doorX - doorW / 2], [s + doorX + doorW / 2, to]] : [[from, to]];
      for (const [m, n] of parts) if (n - m > 0.1) solid(10, () => box((m + n) / 2, f.sill - 0.03, (n - m) / 2, 0.03, OUT - 0.02, OUT + 0.07, stone));
    }
    this.done(used);
  }

  private done(used: number): void { this.most = Math.max(this.most, used); }

  /** Cloth over the opening, in stripes where there is room for them. */
  private awning(wall: FrontWall, { f, s, w, py }: Put, bits: Solid, /** Its upper edge, over the pavement. */ upper: number, blades: readonly { u: number; z0: number; h: number }[], allow: number, solid: (n: number, make: () => void) => boolean): void {
    const aw = f.awning!, { a, dir, out } = wall;
    let from = Math.max(0.02, s - w / 2 - 0.1), to = Math.min(wall.length - 0.02, s + w / 2 + 0.1);
    // The cloth ends short of a sign that stands out across it: of the two sides the longer one stays.
    for (const b of blades) {
      if (b.u <= from - 0.06 || b.u >= to + 0.06 || b.z0 >= upper || b.z0 + b.h <= upper - aw.drop - 0.17) continue;
      if (b.u - from < to - b.u) from = b.u + 0.06; else to = b.u - 0.06;
    }
    const fits = Math.floor((allow - 4) / 8);
    if (fits < 1 || to - from < 0.3) return;
    // With little room the stripes are wider, never gone; an odd number begins and ends in the awning's own colour.
    const stripes = aw.stripe ? Math.min(fits, Math.round((to - from) / 0.25)) : 1, n = stripes < 3 ? 1 : stripes - 1 + (stripes % 2);
    const top = py + upper, low = top - aw.drop, hem = low - 0.17, reach = OUT + aw.out;
    const P = (u: number, o: number, y: number) => [a[0] + dir[0] * u + out[0] * o, y, -(a[1] + dir[1] * u + out[1] * o)];
    solid(8 * n + 4, () => {
      for (let i = 0; i < n; i++) {
        const u = from + ((to - from) * i) / n, v = from + ((to - from) * (i + 1)) / n, hex = i % 2 ? aw.stripe! : aw.color;
        const cloth = [...linear(hex), 0.9], under = [...linear(hex, 0.55), 0.92];
        bits.face([P(u, reach, low), P(v, reach, low), P(v, OUT, top), P(u, OUT, top)], cloth);
        bits.face([P(u, OUT, top - 0.02), P(v, OUT, top - 0.02), P(v, reach, low - 0.02), P(u, reach, low - 0.02)], under);
        bits.face([P(u, reach, hem), P(v, reach, hem), P(v, reach, low), P(u, reach, low)], cloth);
        bits.face([P(v, reach - 0.01, hem), P(u, reach - 0.01, hem), P(u, reach - 0.01, low), P(v, reach - 0.01, low)], under);
      }
      for (const [u, turn] of [[from, true], [to, false]] as const) {
        const q = [P(u, OUT, top), P(u, OUT, top - 0.3), P(u, reach, hem), P(u, reach, low)];
        bits.face(turn ? q : q.reverse(), [...linear(aw.color), 0.9]);
      }
    });
  }

  /**
   * Where a sign stands on its wall and how big its board is. Null: letters alone that the sheet has no room for, or no
   * free place for it: two on one wall never lie over each other.
   */
  private layOut(wall: FrontWall, { s, py, room, taken }: Put, sign: FrontSign) {
    const place = this.sheet?.place(sign) ?? null, how = sign.how, board = how !== 'letters' && how !== 'glass';
    if (!place && !board) return null;
    // Nothing hangs over the eaves, or climbs the windows of the floor above: where the pavement stands high on a slope the name comes down.
    const roof = wall.base + Math.min(wall.eaves, wall.ground + 0.6) - py;
    if (roof < 0.25) return null;
    const caps = place?.wide ?? Math.max(2, 0.7 * sign.text.length), pad = !board ? 0 : how === 'plate' ? 0.15 : 0.4, edge = board ? 0.1 : 0;
    // A board narrower than its words, or than the wall allows, has them smaller.
    const [lo, hi] = room, most = Math.max(0.2, how === 'blade' ? 1.6 : hi - lo);
    let size = sign.size, w = Math.min(most, board && sign.wide !== null ? sign.wide : (caps + pad) * size);
    if (caps * size > w) size = w / (caps + pad);
    if ((SIGN_ROW + 2 * edge) * size > roof) size = roof / (SIGN_ROW + 2 * edge);
    if (!board || sign.wide === null) w = Math.min(most, (caps + pad) * size);
    const h = (SIGN_ROW + 2 * edge) * size;
    let z0 = Math.min(roof - h, Math.max(0, sign.z - (SIGN_PAD + edge) * size));
    const u = how === 'blade' ? Math.min(wall.length - 0.05, Math.max(0.05, s + sign.x)) : Math.min(hi - w / 2, Math.max(lo + w / 2, s + sign.x));
    if (how !== 'blade') {
      const beside = taken.filter((t) => Math.min(u + w / 2, t.u1) - Math.max(u - w / 2, t.u0) > 0.005);
      const free = (z: number) => z >= 0 && z <= roof - h + 1e-9 && beside.every((t) => Math.min(py + z + h, t.y1) - Math.max(py + z, t.y0) <= 0.005);
      // Over or under what is there already, the nearest to where it wanted to be.
      if (!free(z0)) {
        const other = beside.flatMap((t) => [t.y1 - py + 0.02, t.y0 - py - h - 0.02]).filter(free).sort((m, n) => Math.abs(m - z0) - Math.abs(n - z0))[0];
        if (other === undefined) return null;
        z0 = other;
      }
      taken.push({ u0: u - w / 2, u1: u + w / 2, y0: py + z0, y1: py + z0 + h });
    }
    const left = -(w / size - caps) / 2;
    return { sign, how, board, place: place && place.w > 0 ? place : null, caps, size, w, h, z0, u, left, right: left + w / size, bottom: -edge, top: SIGN_ROW + edge };
  }

  /** The one mesh of all of them, or null without any. `gone`: which houses have stepped aside (clear.ts). */
  mesh(light: StreetLight, gone: { stGone: { value: THREE.Texture } }): THREE.Mesh | null {
    if (!this.s.triangles) return null;
    const data = this.data = new THREE.DataTexture(Float32Array.from(this.rows), WIDE, this.rows.length / (WIDE * 4), THREE.RGBAFormat, THREE.FloatType);
    data.needsUpdate = true;
    const uniforms = { stFronts: { value: data }, stSigns: { value: this.sheet?.texture ?? data }, ...gone };
    // Drawn a little toward the eye, so that from far away the panel still lies before its wall.
    const material = new THREE.MeshStandardMaterial({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    const m = new THREE.Mesh(this.s.geometry(), outside(material, light, {
      key: 'fronts', rise: 'max(frontId.w, 0.0)', off: 0.7, uniforms,
      vertexHead: CLEAR.vertexHead + 'attribute vec4 frontAt; attribute vec4 frontId; varying vec4 vFrAt; flat varying vec3 vFrId; varying vec3 vStV;',
      vertex: CLEAR.vertex('frontId.z') + 'vFrAt = frontAt; vFrId = frontId.xyz; vStV = transpose(mat3(modelMatrix)) * ((modelMatrix * vec4(vStP, 1.0)).xyz - cameraPosition);',
      fragmentHead: CLEAR.fragmentHead + FRONT_HEAD + KEY_GLSL + ROOM + shopGlass(MORE_TRADES) + (drawsPlain() ? '' : GYM),
      color: CLEAR.color + FRONT_COLOR(drawsPlain()), rough: 'roughnessFactor = stRough;', glow: 'totalEmissiveRadiance += stGlow;', light: 'stLit *= stSunK; stOpen *= stSkyK; stLamps *= stSkyK * (1.0 - stGlass);',
    }));
    m.name = 'street-fronts';
    return m;
  }

  /** The numbers' picture and the letters' sheet; the mesh goes with the houses' own. */
  dispose(): void { this.data?.dispose(); this.sheet?.dispose(); }
}

// ---------- the shader

const FRONT_HEAD = /* glsl */ `
varying vec4 vFrAt; flat varying vec3 vFrId; varying vec3 vStV;
uniform highp sampler2D stFronts; uniform sampler2D stSigns;
float stSpan(float p, float a, float b, float w) { return smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); }
float stH2(vec2 v) { return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
float stGlass; float stSunK; float stSkyK; vec3 stGlow; float stRough;
// What is seen in a pane: what lies behind it, and what it mirrors.
vec3 stPane(vec3 behind, vec3 N, vec3 V, float up) {
  float c = clamp(-dot(V, N), 0.0, 1.0), F = clamp(mix(0.09 + 0.83 * pow(1.0 - c, 3.6), 0.04 + 1.3 * pow(1.0 - c, 5.0), stNight), 0.0, 0.9);
  vec3 R = reflect(V, N), mirror = stSkyTo(R, mix(0.35, 0.7, clamp(up / 12.0, 0.0, 1.0)));
  mirror *= mix(vec3(1.0), mix(vec3(0.44, 0.5, 0.58), vec3(1.0), smoothstep(-0.55, 0.05, R.y)), 1.0 - stNight);
  return mix(behind, mirror, F);
}
// The letters of a sign: the distance field at c, in capitals from the words' box, which is \`wide\` capitals wide.
float stSignAt(vec4 place, float wide, vec2 c, vec2 cx, vec2 cy) {
  if (place.z <= 0.0 || c.x < 0.0 || c.y < 0.0 || c.x > wide || c.y > ${SIGN_ROW.toFixed(2)}) return 0.0;
  vec2 k = place.zw / vec2(wide, ${SIGN_ROW.toFixed(2)});
  return textureGrad(stSigns, place.xy + c * k, cx * k, cy * k).r;
}
`;

/** A gym behind its glass: a deep bright hall with a wall of mirrors and long lights, racks and machines dark before them. */
const GYM = /* glsl */ `
// Every metre and a half in turn a rack with its bar and plates, a running machine, a bench with weights over it.
float stRack(vec2 p, float px) {
  float k = floor(p.x / 1.5), x = (fract(p.x / 1.5) - 0.5) * 1.5, y = p.y, what = mod(k, 3.0), m = 0.0;
  if (what < 0.5) {
    m = max(stSpan(abs(x), 0.44, 0.5, px) * stSpan(y, 0.0, 2.1, px), stSpan(x, -0.66, 0.66, px) * stSpan(y, 1.44, 1.48, px));
    m = max(m, 1.0 - smoothstep(0.21 - px, 0.21 + px, length(vec2((abs(x) - 0.6) * 2.4, y - 1.46))));
    m = max(m, stSpan(x, -0.5, 0.5, px) * stSpan(y, 2.06, 2.11, px));
  } else if (what < 1.5) {
    m = max(stSpan(x, -0.7, 0.62, px) * stSpan(y, 0.14, 0.3, px), stSpan(x, 0.46, 0.54, px) * stSpan(y, 0.3, 1.34, px));
    m = max(m, stSpan(x, 0.32, 0.62, px) * stSpan(y, 1.3, 1.5, px));
    m = max(m, stSpan(x, -0.1, 0.5, px) * stSpan(y - 0.22 * x, 0.96, 1.0, px));
    // Somebody running on it.
    float body = 1.0 - smoothstep(-px, px, length(vec2((x + 0.14 - 0.2 * (y - 1.1)) * 1.0, (y - 1.12) * 0.42)) - 0.15), head = 1.0 - smoothstep(0.11 - px, 0.11 + px, length(vec2(x + 0.06, y - 1.66)));
    float legs = stSpan(abs(x + 0.2 - (y - 0.55) * 0.1) - abs(y - 0.85) * 0.35, -0.06, 0.06, px) * stSpan(y, 0.3, 0.85, px);
    m = max(m, max(body, max(head, legs)) * step(0.4, stH2(vec2(k, 7.0))));
  } else {
    m = max(stSpan(x, -0.55, 0.45, px) * stSpan(y, 0.42, 0.52, px), stSpan(abs(x + 0.05), 0.36, 0.42, px) * stSpan(y, 0.0, 0.43, px));
    m = max(m, stSpan(x, -0.6, 0.6, px) * stSpan(y, 0.76, 0.8, px));
    m = max(m, stSpan(abs(fract(x / 0.24) - 0.5) * 0.24, 0.03, 0.09, px) * stSpan(x, -0.56, 0.56, px) * stSpan(y, 0.8, 0.92, px));
  }
  return m;
}
vec3 stGym(vec2 o, vec3 d, float hw, float y1, vec3 lamp, vec3 dayC, float px, float s) {
  vec3 lo = vec3(-hw - 1.5, 0.0, 0.0), hi = vec3(hw + 1.5, y1 + 0.45, 9.0), ro = vec3(o, 0.0), inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6), t3 = max((lo - ro) * inv, (hi - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z)); vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y)), side = step(t3.x, min(t3.y, t3.z)), level = 1.0 - max(back, side), down = level * step(d.y, 0.0), far = px * (1.0 + t * 0.3);
  vec3 c = mix(vec3(0.6, 0.62, 0.64), vec3(0.08, 0.085, 0.095), down); c = mix(c, vec3(0.7, 0.71, 0.72), level - down);
  // The mirrors on the far wall: cold panes with thin joints, the floor and a row of dark shapes once more in them.
  float glass = back * stSpan(q.y, 0.08, 2.5, far);
  vec3 seen = mix(vec3(0.34, 0.39, 0.43), vec3(0.6, 0.66, 0.7), smoothstep(0.3, 2.4, q.y)); seen = mix(seen, vec3(0.07, 0.075, 0.085), stRack(q.xy + vec2(0.75 + s * 9.0, 0.0), far) * 0.8);
  seen *= 1.0 - 0.6 * (1.0 - stSpan(abs(fract(q.x / 1.2) - 0.5) * 1.2, -1.0, 0.585, far));
  c = mix(c, seen, glass);
  c *= (dayC * 0.3 + lamp * 1.05) * (0.72 + 0.28 * smoothstep(0.0, 1.6, min(q.x - lo.x, hi.x - q.x) + 1e3 * side));
  float strip = (level - down) * stSpan(abs(fract(q.x / 1.7 + 0.5) - 0.5) * 1.7, -1.0, 0.08, far) * stSpan(q.z, 0.6, 8.2, 0.1); c += (lamp * 2.8 + dayC * 0.2) * strip;
  for (int i = 1; i >= 0; i--) {
    float z = i == 0 ? 1.3 : 4.4, r = z / max(d.z, 0.1); vec2 w = o + d.xy * r;
    float m = stRack(w + vec2(s * 4.5 + float(i) * 2.2, 0.0), px * (1.0 + r * 0.25)) * step(r, t);
    c = mix(c, vec3(0.022, 0.025, 0.03) * (0.5 + dayC * 0.4 + lamp * 0.8), m);
  }
  return c;
}
`;

const FRONT_COLOR = (plain: boolean): string => /* glsl */ `
{
  int row = int(vFrId.x + 0.5); float part = vFrId.y;
  vec4 r0 = texelFetch(stFronts, ivec2(0, row), 0), r1 = texelFetch(stFronts, ivec2(1, row), 0), r2 = texelFetch(stFronts, ivec2(2, row), 0), r3 = texelFetch(stFronts, ivec2(3, row), 0);
  vec4 r4 = texelFetch(stFronts, ivec2(4, row), 0), r5 = texelFetch(stFronts, ivec2(5, row), 0), r6 = texelFetch(stFronts, ivec2(6, row), 0), r7 = texelFetch(stFronts, ivec2(7, row), 0);
  stGlass = 0.0; stSunK = 1.0; stSkyK = 1.0; stGlow = vec3(0.0); stRough = 0.8;
  vec3 N = normalize(vStN), T = vec3(N.z, 0.0, -N.x), V = normalize(vStV), vt = vec3(dot(V, T), V.y, dot(V, N)), sunT = vec3(dot(stSunTo, T), stSunTo.y, dot(stSunTo, N));
  float vz = max(-vt.z, 0.1), sz = max(sunT.z, 0.12); vec2 par = vt.xy / vz;
  vec3 day = (stHaze + stZenith) * 0.75 + stAcross;
  // From a lit room at night the eye is set wider than in the street (as at the walls' windows).
  vec3 wider = vec3(1.0);
  #ifdef LT_LIT
  wider = mix(wider, vec3(4.4, 3.1, 1.9), ltHome.w);
  #endif
  vec3 col = vec3(0.5);
  if (part < 0.5) {
    // ---- the panel
    float x = vFrAt.x, y = vFrAt.y, W = vFrAt.z, H = vFrAt.w, hw = W * 0.5, kind = r0.a, leaf = r2.a;
    float y0 = r3.x, y1 = y0 + H, transom = r3.y, panes = max(1.0, r3.z), door = r3.w, trade = r4.w;
    vec2 pw = max(fwidth(vFrAt.xy) * 0.7, vec2(1e-4)); float wide = max(pw.x, pw.y);
    bool entrance = kind < 1.5 && door > -0.5;
    float dw = min(1.1, W), dx = x - (-hw + 0.5 * dw + door * (W - dw)), dtop = y1 - max(transom, 0.0);
    // Where the pavement at the door lies under the front, the leaf goes down to it and keeps a door's height; over it is glass.
    float down = texelFetch(stFronts, ivec2(8, row), 0).x, yd = y + down, dhigh = down > 0.1 ? min(dtop, ${DOOR_HIGH.toFixed(2)} - down) : dtop;
    bool inDoor = entrance && abs(dx) < 0.5 * dw && y < dtop;
    bool inside = abs(x) < hw && y < y1 && (y > y0 || inDoor);
    vec3 frameC = r0.rgb, stone = vec3(0.2, 0.19, 0.175), steel = vec3(0.42, 0.44, 0.46);
    if (y < (inDoor ? -down : 0.0) && abs(x) < hw && (y0 < 0.02 || inDoor)) {
      col = stone * (0.8 + 0.4 * stNoise(vec2(x, y) * 7.0));                      // the step, down to where a slope leaves it
    } else if (!inside) {
      if (r1.a < 0.5) discard;                                                     // the wall's own
      col = r1.rgb * (0.93 + 0.14 * stNoise(vec2(x, y) * 2.7));
      col *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.07, max(abs(x) - hw, max(y0 - y, y - y1))));
      col *= 1.0 - 0.45 * (1.0 - smoothstep(0.08 - pw.y, 0.08 + pw.y, y));
    } else {
      vec2 g = vec2(x, y) + par * 0.09;                                            // what is set back in the opening
      if (y < 0.0) g.y = max(g.y, 0.02);                                            // under the floor of a room there is none
      float glass = 0.0, fmask = 0.0, edgeX = hw - abs(x), edge = min(edgeX, y1 - y);
      vec3 solidC = frameC;
      if (kind < 2.5) {
        // ---- shop, gym and window: a frame, panes side by side, a bar near the top, and the entrance
        float ft = kind > 1.5 ? 0.07 : 0.06;
        fmask = 1.0 - stSpan(x, -hw + ft, hw - ft, pw.x) * smoothstep(-pw.y, pw.y, y1 - ft - y) * (inDoor ? 1.0 : smoothstep(-pw.y, pw.y, y - y0 - ft));
        float pitch = W / panes;
        if (panes > 1.5 && !inDoor) fmask = max(fmask, stSpan(abs(fract((x + hw) / pitch + 0.5) - 0.5) * pitch, -1.0, 0.028, pw.x));
        if (transom > 0.0) fmask = max(fmask, stSpan(y, y1 - transom - 0.032, y1 - transom + 0.032, pw.y));
        glass = 1.0;
        if (entrance) {
          float ex = 0.5 * dw - abs(dx);
          fmask = max(fmask, stSpan(ex, -0.03, 0.075, pw.x) * (1.0 - smoothstep(dtop - pw.y, dtop + pw.y, y)));      // the door's stiles, and the posts beside it
          if (inDoor) {
            fmask = max(fmask, max(stSpan(y, dhigh - 0.08, dhigh, pw.y), stSpan(yd, 0.95, 0.99, pw.y)));
            if (yd < 0.24) { solidC = mix(frameC, steel, stSpan(yd, 0.04, 0.2, pw.y) * stSpan(ex, 0.09, 9.0, pw.x)); fmask = 1.0; }   // the kick plate
            float grip = stSpan(dx, 0.5 * dw - 0.155, 0.5 * dw - 0.125, pw.x) * stSpan(yd, 0.92, 1.23, pw.y);
            if (grip > 0.5) { solidC = vec3(0.62, 0.64, 0.66); fmask = 1.0; }
          }
        }
      } else if (kind < 3.5) {
        // ---- a door: its frame, one leaf or two, boards, panels or glass, a kick plate, a handle and a step
        fmask = 1.0 - stSpan(edgeX, 0.065, 9.0, pw.x) * smoothstep(-pw.y, pw.y, y1 - 0.065 - y);
        if (transom > 0.0 && y > y1 - transom - 0.03) { glass = step(y1 - transom + 0.03, y); fmask = max(fmask, 1.0 - glass); }
        else {
          float leaves = W > 1.5 ? 2.0 : 1.0, lw = (W - 0.13) / leaves, at = x + hw - 0.065, one = min(floor(at / lw), leaves - 1.0), lx = at - (one + 0.5) * lw;
          float inLeaf = 0.5 * lw - abs(lx), high = y1 - max(transom, 0.0) - 0.065;
          solidC = r2.rgb;
          if (leaf < 0.5) {                                                         // glass in a frame
            glass = stSpan(inLeaf, 0.085, 9.0, pw.x) * stSpan(y, 0.27, high - 0.085, pw.y);
            solidC *= 1.0 - 0.3 * stSpan(y, 0.95, 0.99, pw.y); glass *= 1.0 - stSpan(y, 0.95, 0.99, pw.y);
          } else if (leaf < 1.5) {                                                  // wood: two raised panels and a glazed top
            solidC *= 0.82 + 0.36 * stNoise(vec2(x * 38.0, y * 2.4));
            float px_ = stSpan(inLeaf, 0.13, 9.0, pw.x), low_ = stSpan(y, 0.34, 0.82, pw.y), mid_ = stSpan(y, 1.02, high * 0.62, pw.y), raised = px_ * max(low_, mid_);
            float lip = px_ * max(stSpan(y, 0.78, 0.82, pw.y) + stSpan(y, high * 0.62 - 0.04, high * 0.62, pw.y), 0.0), shade = px_ * max(stSpan(y, 0.34, 0.38, pw.y), stSpan(y, 1.02, 1.06, pw.y));
            solidC *= (1.0 + 0.1 * raised) * (1.0 + 0.45 * lip) * (1.0 - 0.45 * shade);
            glass = stSpan(inLeaf, 0.15, 9.0, pw.x) * stSpan(y, high * 0.68, high - 0.16, pw.y) * (1.0 - stSpan(abs(lx), -1.0, 0.014, pw.x));
          } else if (leaf < 2.5) {                                                  // steel: flat, with a narrow window by the latch
            solidC *= 0.95 + 0.1 * stNoise(vec2(x * 2.0, y * 1.3));
            solidC *= 1.0 - 0.35 * stSpan(inLeaf, 0.07, 0.085, pw.x);
            glass = stSpan(lx, 0.5 * lw - 0.32, 0.5 * lw - 0.2, pw.x) * stSpan(y, 1.15, min(1.95, high - 0.15), pw.y);
          } else {                                                                  // slats
            float f_ = fract(y / 0.1); solidC *= mix(1.0, 0.55 + 0.75 * f_, 1.0 - smoothstep(0.025, 0.06, pw.y));
            solidC *= 1.0 - 0.3 * (1.0 - stSpan(inLeaf, 0.07, 9.0, pw.x));
          }
          if (leaves > 1.5) solidC *= 1.0 - 0.6 * stSpan(x, -0.006, 0.006, pw.x);
          solidC = mix(solidC, solidC * 0.5, 1.0 - stSpan(inLeaf, 0.008, 9.0, pw.x));
          if (y < 0.23 && leaf > 0.5) solidC = mix(solidC, steel, stSpan(y, 0.05, 0.21, pw.y) * stSpan(inLeaf, 0.04, 9.0, pw.x));
          float latch = leaves > 1.5 && one > 0.5 ? -lx : lx;
          float grip = stSpan(latch, 0.5 * lw - 0.11, 0.5 * lw - 0.075, pw.x) * stSpan(y, 0.91, 1.23, pw.y);
          solidC = mix(solidC, vec3(0.64, 0.66, 0.68), grip); glass *= 1.0 - grip;
          glass *= 1.0 - fmask;
        }
        if (y < 0.035) { solidC = stone * 1.3; fmask = 0.0; glass = 0.0; }
        solidC = mix(solidC, frameC, fmask); fmask = 1.0 - glass;
      } else if (kind < 4.5) {
        // ---- a garage door: sections one above another with their joints, side rails, a rubber seal, dirt at the foot
        float n = panes, sec = (H - 0.065) / n, k = floor((y - y0) / sec), f_ = fract((y - y0) / sec) * sec, seen = 1.0 - smoothstep(0.012, 0.03, pw.y);
        solidC = r2.rgb * (0.95 + 0.1 * stNoise(vec2(x * 1.7, y * 2.3)));
        if (leaf > 2.5) {                                                           // a roller door: round slats
          float s_ = fract(y / 0.085); solidC *= mix(0.95, 0.62 + 0.6 * sin(s_ * 3.14159) + 0.18 * s_, 1.0 - smoothstep(0.02, 0.05, pw.y));
        } else {
          if (leaf > 0.5 && leaf < 1.5) {                                           // boards
            float b_ = x / 0.12; solidC *= (0.8 + 0.4 * stH2(vec2(floor(b_), r6.a * 9.0))) * (0.9 + 0.2 * stNoise(vec2(x * 45.0, y * 3.0))) * (1.0 - 0.45 * (1.0 - stSpan(abs(fract(b_) - 0.5), -1.0, 0.46, pw.x / 0.12)) * (1.0 - smoothstep(0.02, 0.06, pw.x)));
          } else if (leaf > 1.5) {                                                  // steel: two pressed ribs in every section
            float rib = fract(f_ / sec * 2.0); solidC *= 1.0 + 0.1 * (stSpan(rib, 0.2, 0.3, pw.y * 2.0 / sec) - stSpan(rib, 0.7, 0.8, pw.y * 2.0 / sec)) * seen;
          }
          // The joint: a dark line, and over it the lip of the section below the next that catches the light.
          float joint = stSpan(f_, -0.02, 0.016, pw.y), lip = stSpan(f_, sec - 0.022, sec, pw.y);
          solidC *= mix(1.0, (1.0 - 0.6 * joint) * (1.0 + (0.2 + 0.5 * max(sunT.y, 0.0)) * lip), 1.0 - smoothstep(0.02, 0.05, pw.y));
          if (leaf < 0.5 && k > n - 2.5 && k < n - 1.5 + step(n, 1.5)) {            // windows in the second section from the top
            float cn = max(1.0, floor((W - 0.3) / 0.6)), cw = (W - 0.3) / cn, cx_ = fract((x + hw - 0.15) / cw) * cw;
            float win = stSpan(cx_, 0.07, cw - 0.07, pw.x) * stSpan(f_, sec * 0.24, sec * 0.76, pw.y) * stSpan(x, -hw + 0.15, hw - 0.15, pw.x);
            float rim = stSpan(cx_, 0.045, cw - 0.045, pw.x) * stSpan(f_, sec * 0.24 - 0.025, sec * 0.76 + 0.025, pw.y) * (1.0 - win);
            solidC = mix(solidC, frameC * 0.6, rim); glass = win;
          }
        }
        float rail = 1.0 - stSpan(edgeX, 0.075, 9.0, pw.x);
        solidC = mix(solidC, steel * (0.85 + 0.3 * step(0.5, fract(y / 0.3)) * stSpan(edgeX, 0.03, 0.05, pw.x)), rail * stSpan(edgeX, 0.012, 9.0, pw.x));
        solidC = mix(solidC, frameC, max(1.0 - stSpan(edgeX, 0.012, 9.0, pw.x), stSpan(y, y1 - 0.065, y1 + 0.1, pw.y)));
        solidC *= 1.0 - 0.4 * stSpan(y1 - 0.065 - y, 0.0, 0.05, pw.y);
        solidC *= 1.0 - 0.35 * smoothstep(0.5, 0.02, y) * (0.5 + stNoise(vec2(x * 4.0, y * 9.0)));
        solidC = mix(solidC, vec3(0.015), 1.0 - smoothstep(0.045 - pw.y, 0.045 + pw.y, y - y0));
        float grip = stSpan(x, -0.09, 0.09, pw.x) * stSpan(y, 0.93, 0.965, pw.y);
        solidC = mix(solidC, vec3(0.03), grip);
        glass *= 1.0 - rail; fmask = 1.0 - glass;
      } else {
        // ---- a gate: iron bars before a dark way through, or boards with their rails
        float post = 1.0 - stSpan(edgeX, 0.07, 9.0, pw.x), top_ = stSpan(y, y1 - 0.12, y1 - 0.06, pw.y);
        fmask = 1.0;
        if (leaf < 0.5 || (leaf > 1.5 && leaf < 2.5)) {
          float bar_ = stSpan(abs(fract(x / 0.12) - 0.5) * 0.12, -1.0, 0.011, pw.x); bar_ = mix(bar_, 0.22, smoothstep(0.025, 0.08, pw.x));
          float iron = max(max(bar_ * step(y, y1 - 0.06), max(post, top_)), max(stSpan(y, 0.18, 0.24, pw.y), max(stSpan(y, 1.0, 1.04, pw.y), stSpan(abs(x), -1.0, 0.035, pw.x))));
          solidC = mix(vec3(0.028, 0.027, 0.025) * (0.6 + 0.8 * smoothstep(1.8, 0.0, y)), r2.rgb, iron);
        } else {
          float b_ = x / 0.14, gap = (1.0 - stSpan(abs(fract(b_) - 0.5), -1.0, 0.45, pw.x / 0.14)) * (1.0 - smoothstep(0.02, 0.07, pw.x));
          solidC = r2.rgb * (0.8 + 0.4 * stH2(vec2(floor(b_), r6.a * 7.0))) * (0.9 + 0.2 * stNoise(vec2(x * 40.0, y * 2.0))) * (1.0 - 0.7 * gap);
          float rails = max(stSpan(y, 0.22, 0.34, pw.y), stSpan(y, H - 0.42, H - 0.3, pw.y));
          solidC = mix(solidC * (1.0 - 0.3 * stSpan(y, 0.18, 0.22, pw.y)), r2.rgb * 1.15, rails);
          solidC *= 1.0 - 0.7 * stSpan(x, -0.008, 0.008, pw.x);
          solidC = mix(solidC, frameC, post);
        }
        solidC *= 1.0 - 0.3 * smoothstep(0.4, 0.02, y) * stNoise(vec2(x * 5.0, y * 11.0));
      }
      // ---- behind the glass
      vec3 pane = vec3(0.0);
      if (glass > 0.001) {
        float lit = r5.a, s1 = fract(r6.a * 7.31), s2 = fract(r6.a * 13.7), s3 = fract(r6.a * 29.3);
        vec3 lamp = r6.rgb * lit * mix(max(0.12, 0.34 * dot(day, vec3(0.333))) * step(kind, 1.5), kind < 1.5 ? 1.7 : 1.15, stNight) * stGlowK * wider;
        vec3 dir3 = vec3(vt.xy, vz), behind;
        bool goods = kind < 0.5 && trade < 7.5, gym = kind < 1.5 && (kind > 0.5 || (trade > 7.5 && trade < 8.5));
        if (goods && (trade > 5.5 || (trade > 3.5 && trade < 4.5))) {
          // An office, a cafe and a salon have no shelves round them: a room, with what stands in the window before it.
          vec3 room = stRoom(g, dir3, vec2(-hw - 0.5, 0.0), vec2(hw + 0.5, max(y1 + 0.35, 2.9)), s1, s2, s3, lamp, day * 0.2);
          float r = 0.42 / max(dir3.z, 0.1); vec2 o = g + dir3.xy * r; vec4 show = stShow(vec2(o.x + r6.a * 19.0, o.y - max(y0, 0.0) - 0.05), trade, r6.a * 19.0, wide);
          behind = mix(room, show.rgb * (day * 0.44 + lamp * 0.62), show.a * step(0.0, o.y - max(y0, 0.0) - 0.05));
        } else if (goods) behind = stShop(g, dir3, hw, max(y0, 0.0), y1, s1, s2, s3, lamp, day, wide, r6.a * 19.0, trade, r6.a * 19.0);
        else if (gym) behind = ${plain ? 'vec3(0.5, 0.52, 0.55) * (day * 0.2 + lamp * 0.8)' : 'stGym(g, dir3, hw, max(y1, 2.6), lamp, day, wide, r6.a)'};
        else behind = stRoom(g, dir3, vec2(-hw - 0.35, kind > 1.5 && kind < 2.5 ? y0 - 0.7 : 0.0), vec2(hw + 0.35, max(y1 + 0.35, 2.7)), s1, s2, s3, lamp, day * 0.2);
        if (kind > 1.5 && kind < 2.5) {                                             // curtains beside the panes
          float drawn = hw * (0.34 + 0.3 * s2), cloth = smoothstep(hw - drawn - pw.x, hw - drawn + pw.x, abs(g.x));
          behind = mix(behind, mix(vec3(0.74, 0.72, 0.67), vec3(0.55, 0.47, 0.37), step(0.6, s1)) * (0.82 + 0.18 * sin(g.x * 46.0)) * (lamp * 0.62 + day * 0.3), cloth);
          // Some of the sky lies in an old pane, more near its top.
          behind = mix(behind, mix(stHaze, stZenith, 0.6), 0.28 * smoothstep(0.2, 1.0, (y - y0) / max(H, 0.1) + 0.3 * (s3 - 0.5)) * (1.0 - stNight));
        }
        float film = r4.z * stSpan(y, y0 + r4.x, y0 + r4.y, pw.y);
        behind = mix(behind, r5.rgb * (day * 0.3 + lamp * 0.55), film);
        pane = mix(stPane(behind, N, V, y), behind, film * 0.75);
      }
      glass *= 1.0 - fmask * step(kind, 2.5);
      // The frame and the leaf throw a thin shade into the opening.
      solidC *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.035, edge)) * step(3.5, kind);
      col = solidC * (1.0 - glass);
      stGlow = pane * glass; stGlass = glass; stRough = mix(kind > 2.5 && leaf > 1.5 ? 0.45 : 0.7, 0.5, glass);
    }
  } else if (part < 1.5) {
    // ---- a sign. r0: its place in the sheet, r1: letters and glow, r2: board, r3: how, words' width, size, relief, r4: warm and lit, r5: the board's edges
    vec2 c = vFrAt.xy, cx = dFdx(vFrAt.xy), cy = dFdy(vFrAt.xy);
    float how = r3.x, caps = r3.y, glow = r1.a, board = r2.a, relief = r3.w;
    float cw = max(fwidth(c.x), fwidth(c.y)), w = clamp(cw * 2.8, 0.008, 0.45);      // the field moves by 4 in a capital
    float f = stSignAt(r0, caps, c, cx, cy), letter = smoothstep(0.5 - w, 0.5 + w, f);
    float night = stNight * stGlowK;
    float side = 0.0, shade = 0.0;
    if (relief > 0.5 && (how > 0.5 && how < 2.5)) {                                  // letters and boxes stand out a tenth of a capital
      side = smoothstep(0.5 - w, 0.5 + w, stSignAt(r0, caps, c - par * 0.09, cx, cy)) * (1.0 - letter);
      shade = smoothstep(0.42 - w, 0.58 + w, stSignAt(r0, caps, c + clamp(sunT.xy / sz, -2.0, 2.0) * 0.11, cx, cy)) * (1.0 - letter) * (1.0 - side) * step(0.0, sunT.z);
    }
    float halo = smoothstep(0.14, 0.5, f) * (1.0 - letter);
    if (board < 0.5) {
      // Letters alone: everything between them is the wall or the glass behind.
      bool rim = glow > 1.5 && glow < 2.5 && stNight > 0.4 && f > 0.3;
      if (letter < 0.5 && side < 0.5 && !rim) discard;
      col = mix(r1.rgb * 0.45, r1.rgb, letter);
      if (rim && letter < 0.5) col = vec3(0.0);
    } else {
      col = r2.rgb * (0.95 + 0.1 * stNoise(c * 3.0));
      float rim = min(min(c.x - r5.x, r5.y - c.x), min(c.y - r5.z, r5.w - c.y));      // the board's own edge
      col *= 1.0 - 0.35 * (1.0 - smoothstep(0.07 - cw, 0.07 + cw, rim));
      col *= 1.0 - 0.35 * shade;
      col = mix(col, r1.rgb * 0.45, side);
      col = mix(col, r1.rgb, letter);
    }
    stRough = how > 1.5 && how < 2.5 ? 0.45 : 0.75;
    if (glow > 0.5 && glow < 1.5) {                                                   // the letters are lit; a box's face with them
      stGlow = r1.rgb * letter * 1.5 * night;
      if (how > 1.5 && how < 3.5) stGlow += r2.rgb * (1.0 - letter) * (1.0 - side) * 0.55 * night;
    } else if (glow > 1.5 && glow < 2.5) stGlow = r4.rgb * halo * 1.4 * night;        // a light behind them
    else if (glow > 2.5) stGlow = col * r4.rgb * (0.2 + 1.3 * pow(clamp(c.y / ${SIGN_ROW.toFixed(2)}, 0.0, 1.0), 2.0)) * night;   // small lamps over them
  } else if (part < 2.5) {
    // ---- a keypad or tag reader: a light, a tag field with a wave mark, three keys by four
    vec2 p = vFrAt.xy; float how = r7.a, px = max(max(fwidth(p.x), fwidth(p.y)) * 0.7, 1e-5);
    col = r7.rgb * (0.95 + 0.1 * stNoise(p * 90.0));
    col *= 1.0 - 0.4 * (1.0 - stSpan(p.x, 0.005, 0.115, px) * stSpan(p.y, 0.005, 0.175, px));
    float led = 1.0 - smoothstep(0.0045 - px, 0.0045 + px, length(p - vec2(0.06, 0.167)));
    col = mix(col, vec3(0.02, 0.09, 0.03), led); stGlow = vec3(0.05, 0.75, 0.16) * led * mix(0.35, 1.0, stNight) * stGlowK;
    if (how > 0.5) {                                                                  // the tag field
      vec2 c = how > 1.5 ? vec2(0.06, 0.135) : vec2(0.06, 0.082); float R = how > 1.5 ? 0.022 : 0.042;
      float field = 1.0 - smoothstep(R - px, R + px, length(p - c));
      vec2 q = p - c + vec2(R * 0.45, 0.0); float d = length(q), arc = step(abs(q.y), q.x) ;
      float wave = arc * max(stSpan(d, R * 0.22, R * 0.34, px), max(stSpan(d, R * 0.56, R * 0.68, px), stSpan(d, R * 0.9, R * 1.02, px)));
      col = mix(col, mix(vec3(0.025, 0.028, 0.032), vec3(0.5), mix(wave, 0.18, smoothstep(R * 0.12, R * 0.4, px))), field);
    }
    if (how < 0.5 || how > 1.5) {                                                     // twelve keys
      float lo = how > 1.5 ? 0.012 : 0.02, high = how > 1.5 ? 0.092 : 0.118;
      vec2 cell = vec2(0.03, high / 4.0), k = (p - vec2(0.015, lo)) / cell, f_ = abs(fract(k) - 0.5) * cell;
      float on = step(0.0, k.x) * step(k.x, 3.0) * step(0.0, k.y) * step(k.y, 4.0);
      float key = stSpan(f_.x, -1.0, cell.x * 0.38, px) * stSpan(f_.y, -1.0, cell.y * 0.36, px);
      // Its digit: the rows are read from the top. Too small to read, it is a pale spot.
      float high_ = cell.y * 0.56; int at = clamp(3 - int(floor(k.y)), 0, 3) * 3 + clamp(int(floor(k.x)), 0, 2);
      float mark = stKeyMark((fract(k) - 0.5) * cell / high_, at, px / high_);
      vec3 keys = mix(col, mix(vec3(0.035, 0.037, 0.042), vec3(0.75), mark), key);
      // Under one pixel a key they are one grey field, and nothing flickers.
      col = mix(col, mix(keys, mix(col, vec3(0.05), 0.5), smoothstep(cell.y * 0.3, cell.y * 0.8, px)), on);
    }
    stRough = 0.45;
  } else {
    // ---- the panel's side
    col = (r1.a > 0.5 ? r1.rgb : r0.rgb) * 0.8;
  }
  col *= mix(1.0, 0.85, stWet);
  diffuseColor.rgb = col;
}`;
