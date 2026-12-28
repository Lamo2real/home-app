/**
 * What the street's light needs to know, worked out once on flat maps seen from above (docs/STREET.md "Light"):
 * how high everything stands, below which height the sun is hidden, how much sky a place sees, and the street lamps'
 * light. The shaders look one place up instead of drawing shadows, so it costs the same on a phone.
 *
 * All maps are squares with row 0 in the south and column 0 in the west, in the street's own metres.
 */
import { groundAt, ownHouses, wallAt, type P2, type StreetFront, type StreetHouse, type StreetSpec } from '../../lib/street-spec';

export type Area = { x0: number; y0: number; size: number; cells: number; cell: number };
export const areaOf = (half: number, cells: number): Area => ({ x0: -half, y0: -half, size: half * 2, cells, cell: (half * 2) / cells });

/** Calls `put` for every cell whose middle lies in the ring (its holes left out). */
export function fillRing(a: Area, rings: readonly (readonly P2[])[], put: (i: number) => void): void {
  let lo = Infinity, hi = -Infinity;
  for (const r of rings) for (const p of r) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  const j0 = Math.max(0, Math.ceil((lo - a.y0) / a.cell - 0.5)), j1 = Math.min(a.cells - 1, Math.floor((hi - a.y0) / a.cell - 0.5));
  const xs: number[] = [];
  for (let j = j0; j <= j1; j++) {
    const y = a.y0 + (j + 0.5) * a.cell;
    xs.length = 0;
    for (const r of rings) for (let k = 0; k < r.length; k++) {
      const p = r[k]!, q = r[(k + 1) % r.length]!;
      if (p[1] <= y !== q[1] <= y) xs.push(p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]));
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k]! - a.x0) / a.cell - 0.5)), i1 = Math.min(a.cells - 1, Math.floor((xs[k + 1]! - a.x0) / a.cell - 0.5));
      for (let i = i0; i <= i1; i++) put(j * a.cells + i);
    }
  }
}

/** Over how many cells a side of an area or a path goes from all to nothing: wide enough that reading between the cells stays straight once the ground's shader sharpens it. */
export const EDGE_RAMP = 2.5;

/**
 * Like `fillRing`, but every cell near a side hears its share, 0..1, by how far its middle is from that side: read between
 * the cells, a side at any angle is then a straight line, no stairs and no saw teeth. A narrow strip goes over fewer
 * cells, so its middle stays whole.
 */
export function shareRing(a: Area, ring: readonly P2[], put: (i: number, share: number) => void): void {
  let twice = 0, round = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  ring.forEach((p, k) => { const q = ring[(k + 1) % ring.length]!; twice += p[0] * q[1] - q[0] * p[1]; round += Math.hypot(q[0] - p[0], q[1] - p[1]); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
  // Half the ramp, in metres. Twice the ground over the way round is about how wide a strip is.
  const half = (Math.min(EDGE_RAMP, Math.max(1, Math.abs(twice) / (round || 1) / a.cell)) * a.cell) / 2;
  const first = (v: number, from: number) => Math.max(0, Math.ceil((v - from) / a.cell - 0.5)), last = (v: number, from: number) => Math.min(a.cells - 1, Math.floor((v - from) / a.cell - 0.5));
  const i0 = first(x0 - half, a.x0), i1 = last(x1 + half, a.x0), j0 = first(y0 - half, a.y0), j1 = last(y1 + half, a.y0), w = i1 - i0 + 1;
  if (w <= 0 || j1 < j0) return;
  const near = new Float32Array(w * (j1 - j0 + 1)).fill(half), inside = new Uint8Array(near.length);
  fillRing(a, [ring], (i) => { inside[(Math.floor(i / a.cells) - j0) * w + (i % a.cells) - i0] = 1; });
  ring.forEach((p, k) => {
    const q = ring[(k + 1) % ring.length]!, dx = q[0] - p[0], dy = q[1] - p[1], long = dx * dx + dy * dy || 1;
    for (let j = first(Math.min(p[1], q[1]) - half, a.y0), end = last(Math.max(p[1], q[1]) + half, a.y0); j <= end; j++) {
      const y = a.y0 + (j + 0.5) * a.cell;
      // Only the piece of the side that comes near this row: a long slanted side would else cost its whole box.
      let t0 = 0, t1 = 1;
      if (dy) { const u = (y - half - p[1]) / dy, v = (y + half - p[1]) / dy; t0 = Math.max(0, Math.min(u, v)); t1 = Math.min(1, Math.max(u, v)); }
      if (t0 > t1) continue;
      const from = p[0] + dx * t0, to = p[0] + dx * t1;
      for (let i = first(Math.min(from, to) - half, a.x0), stop = last(Math.max(from, to) + half, a.x0); i <= stop; i++) {
        const x = a.x0 + (i + 0.5) * a.cell, t = Math.min(1, Math.max(0, ((x - p[0]) * dx + (y - p[1]) * dy) / long)), c = (j - j0) * w + i - i0;
        near[c] = Math.min(near[c]!, Math.hypot(x - p[0] - dx * t, y - p[1] - dy * t));
      }
    }
  });
  for (let c = 0; c < near.length; c++) {
    const share = 0.5 + ((inside[c] ? 1 : -1) * near[c]!) / (2 * half);
    if (share > 0.001) put((j0 + Math.floor(c / w)) * a.cells + i0 + (c % w), Math.min(1, share));
  }
}

/** The ground's height in every cell. */
export function groundMap(spec: StreetSpec, a: Area): Float32Array {
  const out = new Float32Array(a.cells * a.cells);
  if (!spec.ground.length) return out;
  // Worked out on every fourth cell and filled in between: the ground is smooth.
  const step = 4, n = Math.ceil(a.cells / step) + 1, c = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) c[j * n + i] = groundAt(spec.ground, a.x0 + (i * step + 0.5) * a.cell, a.y0 + (j * step + 0.5) * a.cell);
  for (let j = 0; j < a.cells; j++) for (let i = 0; i < a.cells; i++) {
    const u = (i % step) / step, v = (j % step) / step, k = Math.floor(j / step) * n + Math.floor(i / step);
    out[j * a.cells + i] = (c[k]! * (1 - u) + c[k + 1]! * u) * (1 - v) + (c[k + n]! * (1 - u) + c[k + n + 1]! * u) * v;
  }
  return out;
}

/** How much of a cell a house has to cover to throw its shadow from there. */
const RIM = 0.25;
/** As `fillRing`, for every cell the ring covers a part of: `put` gets that part, 0..1. Four lines a row, each cut exactly. */
export function coverRing(a: Area, rings: readonly (readonly P2[])[], put: (i: number, part: number) => void): void {
  let lo = Infinity, hi = -Infinity;
  for (const r of rings) for (const p of r) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  const n = a.cells, j0 = Math.max(0, Math.floor((lo - a.y0) / a.cell)), j1 = Math.min(n - 1, Math.floor((hi - a.y0) / a.cell)), row = new Float32Array(n), xs: number[] = [];
  for (let j = j0; j <= j1; j++) {
    row.fill(0);
    for (let s = 0; s < 4; s++) {
      const y = a.y0 + (j + (s + 0.5) / 4) * a.cell;
      xs.length = 0;
      for (const r of rings) for (let k = 0; k < r.length; k++) {
        const p = r[k]!, q = r[(k + 1) % r.length]!;
        if (p[1] <= y !== q[1] <= y) xs.push((p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]) - a.x0) / a.cell);
      }
      xs.sort((m, o) => m - o);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const from = Math.max(0, xs[k]!), to = Math.min(n, xs[k + 1]!);
        for (let i = Math.floor(from); i < to; i++) row[i]! += (Math.min(to, i + 1) - Math.max(from, i)) / 4;
      }
    }
    for (let i = 0; i < n; i++) if (row[i]! > 0) put(j * n + i, Math.min(1, row[i]!));
  }
}

/**
 * Everything that stands in the light's way, heights in the street's own zero: the ground, the houses, the home. `rim`
 * gets how far each house's edge lies past the middle of its cells, in cells, so a shadow's edge is a line and no staircase.
 */
export function heightMap(spec: StreetSpec, a: Area, ground: Float32Array, houseBase: (i: number) => number, rim?: Float32Array): Float32Array {
  const h = ground.slice();
  const up = (rings: P2[][], top: number) => (rim
    ? coverRing(a, rings, (i, part) => { if (part >= RIM && top > h[i]!) { h[i] = top; rim[i] = part - 0.5; } })
    : fillRing(a, rings, (i) => { if (top > h[i]!) h[i] = top; }));
  spec.houses.forEach((o, i) => {
    const base = houseBase(i);
    up([o.outline, ...o.holes], base + (o.roof.kind === 'flat' ? o.eaves : o.eaves + (o.roof.top - o.eaves) * 0.55));
  });
  for (const o of ownHouses(spec)) up(o.rings, o.top);
  return h;
}

/**
 * The lowest of each cell and the eight round it: every house a cell smaller all round. A wall that runs slantwise to the
 * map is a staircase in it, and in low sun along the wall every step that sticks out throws a dark scallop on the lit ground.
 */
export function drawnIn(h: Float32Array, a: Area): Float32Array {
  const n = a.cells, rows = new Float32Array(n * n), out = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0, k = j * n; i < n; i++, k++) rows[k] = Math.min(h[k]!, i ? h[k - 1]! : Infinity, i < n - 1 ? h[k + 1]! : Infinity);
  for (let j = 0; j < n; j++) for (let i = 0, k = j * n; i < n; i++, k++) out[k] = Math.min(rows[k]!, j ? rows[k - n]! : Infinity, j < n - 1 ? rows[k + n]! : Infinity);
  return out;
}

/**
 * Below which height each cell is in the shade: walks away from the sun, one line of cells at a time, and carries the
 * highest thing so far down with the sun's slope. `to`: the way to the sun on the ground (east, north), `rise`: how
 * much it climbs per metre. One look per cell, however long the shadows are.
 */
export function shadeMap(h: Float32Array, a: Area, to: P2, rise: number, out: Float32Array, rim?: Float32Array): Float32Array {
  const n = a.cells, len = Math.hypot(to[0], to[1]) || 1, ex = to[0] / len, ey = to[1] / len;
  const alongX = Math.abs(ex) >= Math.abs(ey), main = alongX ? ex : ey, side = (alongX ? ey : ex) / Math.abs(main || 1);
  const drop = (a.cell / Math.abs(main || 1)) * rise, s = main > 0 ? 1 : -1;
  const at = (line: number, k: number) => (alongX ? k * n + line : line * n + k);
  for (let l = 0; l < n; l++) {
    const line = s > 0 ? n - 1 - l : l, before = line + s;
    for (let k = 0; k < n; k++) {
      const i = at(line, k);
      if (before < 0 || before >= n) { out[i] = h[i]! - 3; continue; }
      const f = Math.min(n - 1, Math.max(0, k + side)), k0 = Math.min(n - 2, Math.floor(f)), t = f - k0, p = at(before, k0), q = at(before, k0 + 1);
      const hp = rim ? h[p]! + rim[p]! * drop : h[p]!, hq = rim ? h[q]! + rim[q]! * drop : h[q]!;
      const v = Math.max(hp, out[p]!) * (1 - t) + Math.max(hq, out[q]!) * t - drop;
      // Never far below the ground, or a shadow's edge would creep where the map is read between two cells.
      out[i] = Math.max(v, h[i]! - 3);
    }
  }
  return out;
}

/** How much of the sky each cell of the rows `from` up to `to` sees, 0..1: looks out in twelve directions for the highest edge. */
export function openMap(h: Float32Array, a: Area, ground: Float32Array, out: Float32Array, from = 0, to = a.cells): Float32Array {
  const n = a.cells, far = [1.6, 3, 5, 8, 12, 18, 27, 40, 60].map((m) => m / a.cell), dirs = 12;
  const dx: number[] = [], dy: number[] = [];
  for (let d = 0; d < dirs; d++) { const w = ((d + 0.5) / dirs) * Math.PI * 2; dx.push(Math.cos(w)); dy.push(Math.sin(w)); }
  for (let j = from; j < to; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, y = ground[k]! + 0.2;
    // Under a house nobody looks; its walls read the open cells next to it.
    let sum = 0;
    for (let d = 0; d < dirs; d++) {
      let top = 0;
      for (const r of far) {
        const x = Math.round(i + dx[d]! * r), z = Math.round(j + dy[d]! * r);
        if (x < 0 || z < 0 || x >= n || z >= n) break;
        const t = (h[z * n + x]! - y) / (r * a.cell);
        if (t > top) top = t;
      }
      sum += 1 / (1 + top * top);
    }
    out[k] = sum / dirs;
  }
  return out;
}

/** No two shops have the same lamps: a baker's are warm, a clothes shop's paler; but beside the street lamps anything near white is a cold patch on the pavement, so all are warm. Linear, equally bright. */
const SHOP_LIGHT = [[1.36, 0.92, 0.46], [1.28, 0.94, 0.54], [1.22, 0.96, 0.6], [1.17, 0.97, 0.67]] as const;
/** A front's own light by its lamps' colour: from candle warm to daylight, all about equally bright. */
function frontTint(kelvin: number): readonly number[] {
  const t = Math.min(1, Math.max(0, (kelvin - 2200) / 4300)), a = [1.42, 0.9, 0.38], b = [1.06, 1, 0.86];
  return a.map((v, i) => v + (b[i]! - v) * t);
}
export type LampLight = { /** Light on the flat ground. */ flat: Float32Array; /** Light at 5 m up, as an arrow toward where it comes from (east, north). */ east: Float32Array; north: Float32Array };
/** The street lamps' light, stopped by the houses. One lamp 8 m up gives 1 straight below it. */
/** Whether a wall of a house's outline is on a street: a road with a kerb runs close by, and the wall is wide enough to show its shops there (houses.ts). */
export function streetWall(kerbs: StreetSpec['streets'], a: P2, b: P2): boolean {
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= 5) return false;
  const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
  // The road whose edge is nearest.
  let best = Infinity, reach = 0;
  for (const r of kerbs) { const d = toLine(r.line, x, y).d - r.width / 2; if (d < best) { best = d; reach = Math.max(...r.pavement) + 9; } }
  return best < reach;
}

export function lampMap(spec: StreetSpec, a: Area, h: Float32Array, ground: Float32Array, /** The shops' light goes in here, red, green and blue apart, and not into `flat`. */ shops?: Float32Array): LampLight {
  const n = a.cells, flat = new Float32Array(n * n), east = new Float32Array(n * n), north = new Float32Array(n * n);
  for (const l of spec.lamps) {
    const ci = (l.at[0] - a.x0) / a.cell - 0.5, cj = (l.at[1] - a.y0) / a.cell - 0.5, reach = l.kind === 'park' ? 18 : 34, r = Math.ceil(reach / a.cell);
    const i0 = Math.max(0, Math.floor(ci - r)), i1 = Math.min(n - 1, Math.ceil(ci + r)), j0 = Math.max(0, Math.floor(cj - r)), j1 = Math.min(n - 1, Math.ceil(cj + r));
    if (i0 > i1 || j0 > j1) continue;
    const foot = ground[Math.min(n - 1, Math.max(0, Math.round(cj))) * n + Math.min(n - 1, Math.max(0, Math.round(ci)))]!, top = foot + l.height;
    // No two lamps are alike: each a little stronger or weaker, and turned its own way.
    const own = Math.abs(Math.sin(l.at[0] * 12.9898 + l.at[1] * 78.233) * 43758.5453) % 1, turn = own * 7 * Math.PI, wide = 1 + 0.35 * own, cx = Math.cos(turn), cy = Math.sin(turn);
    const power = (0.62 + 0.5 * own) * (l.kind === 'park' ? l.height * l.height : Math.min(64, 1.35 * l.height * l.height));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = (ci - i) * a.cell, dy = (cj - j) * a.cell, d2 = dx * dx + dy * dy;
      if (d2 > reach * reach) continue;
      const k = j * n + i, up = top - ground[k]!, steps = Math.min(24, Math.ceil(Math.sqrt(d2) / (a.cell * 1.5)));
      let clear = 1;
      for (let s = 1; s < steps && clear; s++) {
        const t = s / steps, q = Math.round(j + (cj - j) * t) * n + Math.round(i + (ci - i) * t);
        if (h[q]! > ground[k]! + up * t + 0.4) clear = 0;
      }
      if (!clear) continue;
      // Soft to nothing at the rim, so no lamp ends in a ring.
      const edge = 1 - d2 / (reach * reach), fade = edge * edge, s2 = d2 + up * up,
        // Its glass throws a little further one way than the other, and no two are set alike.
        o2 = ((dx * cx + dy * cy) / wide) ** 2 + ((dy * cx - dx * cy) * Math.sqrt(wide)) ** 2 + up * up,
        // Most of a lamp's light falls straight down, so each has a pool of its own; a little goes far out along the street, and between two lamps the road is dark.
        down = 1.15 * ((power * Math.pow(up, 4)) / Math.pow(o2, 3)) + (0.2 * power * up * up) / (s2 * s2);
      flat[k]! += down * fade;
      const u5 = up - 5, d5 = Math.pow(d2 + u5 * u5 + 1.5, 1.5);
      east[k]! += (power * dx * fade) / d5; north[k]! += (power * dy * fade) / d5;
    }
  }
  // A post, a parked van and a house's corner cut a lamp's light in hard rays, cell by cell; its glass is wide and the air is not clear, so they run soft. Only between open places: no light goes through a wall.
  for (let pass = 0; pass < 2; pass++) {
    const was = flat.slice();
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      if (!was[k] && !was[k - 1] && !was[k + 1] && !was[k - n] && !was[k + n]) continue;
      if (h[k]! > ground[k]! + 0.5) continue;
      let sum = 0, of = 0;
      for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const q = k + y * n + x; if (h[q]! <= ground[q]! + 0.5) { sum += was[q]!; of++; } }
      flat[k] = sum / of;
    }
  }
  // Shop windows and doorways light the pavement right before them: one pool at (x, y).
  const pool = (x: number, y: number, power: number, tint: readonly number[]) => {
    const ci = (x - a.x0) / a.cell - 0.5, cj = (y - a.y0) / a.cell - 0.5, r = Math.ceil(6 / a.cell), mi = Math.round(ci), mj = Math.round(cj), at = mj * n + mi;
    if (mi < r || mj < r || mi >= n - r || mj >= n - r || h[at]! > ground[at]! + 0.5) return;
    for (let j = mj - r; j <= mj + r; j++) for (let i = mi - r; i <= mi + r; i++) {
      const d2 = ((ci - i) ** 2 + (cj - j) ** 2) * a.cell * a.cell, edge = 1 - d2 / 36, o = j * n + i;
      if (edge <= 0 || h[o]! > ground[o]! + 0.5) continue;
      const e = (power * edge * edge) / (1 + d2 / 3);
      if (shops) for (let q = 0; q < 3; q++) shops[o * 3 + q]! += e * tint[q]!; else flat[o]! += e;
    }
  };
  const spill = (ring: readonly P2[], power: number, /** Which walls have shop windows; without it, all. */ lit?: (p: P2, q: P2) => boolean) => {
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k]!, q = ring[(k + 1) % ring.length]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]), many = Math.floor(l / 4);
      if (lit && !lit(p, q)) continue;
      for (let m = 0; m < many; m++) for (const side of [1, -1]) {
        const tint = SHOP_LIGHT[Math.floor(4 * (Math.abs(Math.sin(k * 12.9898 + Math.floor(m / 2) * 78.233 + p[0]) * 43758.5453) % 1))]!;
        const t = (m + 0.5) / many;
        pool(p[0] + (q[0] - p[0]) * t + (side * (q[1] - p[1])) / l, p[1] + (q[1] - p[1]) * t - (side * (q[0] - p[0])) / l, power, tint);
      }
    }
  };
  // A wall whose ground floor is listed: only before its lit fronts, as wide as each and in its own colour.
  const before = (house: StreetHouse, f: StreetFront) => {
    const wall = f.lit > 0 ? wallAt(house, f.at) : null;
    if (!wall) return;
    const dx = (wall.b[0] - wall.a[0]) / wall.length, dy = (wall.b[1] - wall.a[1]) / wall.length, many = Math.max(1, Math.ceil(f.width / 4));
    for (let m = 0; m < many; m++) {
      const t = ((m + 0.5) / many - 0.5) * f.width;
      // A metre out from the wall, on the side the street is.
      pool(f.at[0] + dx * t + dy, f.at[1] + dy * t - dx, (0.5 * (f.lit / 0.8) * f.width) / (4 * many), frontTint(f.warm));
    }
  };
  // A house with fronts draws its own shops on the street walls that have none, and only there.
  const kerbs = spec.streets.filter(hasKerb);
  for (const o of spec.houses) {
    if (!o.fronts) { if (o.shops) spill(o.outline, 0.5); continue; }
    const fronted = new Set<P2>();
    for (const f of o.fronts) { before(o, f); const wall = wallAt(o, f.at); if (wall) fronted.add(wall.a); }
    if (o.shops) spill(o.outline, 0.5, (p, q) => !fronted.has(p) && streetWall(kerbs, p, q));
  }
  if (spec.home) spill(spec.home.outline, 0.36);
  return { flat, east, north };
}

/**
 * What the lit ground sends back up (light/street-glow.ts): the shops' light in rgb, and in a how light the ground is round about,
 * every pool run into its neighbours over some six metres. Only open ground counts, so a wall reads the street it stands at and
 * never the dark inside of its house.
 */
export function glowOf(a: Area, h: Float32Array, ground: Float32Array, flat: Float32Array, shops: Float32Array): Uint8Array<ArrayBuffer> {
  const n = a.cells, sum = new Float32Array(n * n), of = new Float32Array(n * n), next = new Float32Array(n * n), r = Math.max(1, Math.round(2.6 / a.cell)), out = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) if (h[k]! <= ground[k]! + 0.5) { of[k] = 1; sum[k] = Math.min(1.2, flat[k]! + (shops[k * 3]! + shops[k * 3 + 1]! + shops[k * 3 + 2]!) / 3); }
  // Three runs of a plain mean each way are as good as a bell.
  const run = (m: Float32Array, step: number, line: number) => {
    for (let j = 0; j < n; j++) { let s = 0; for (let i = -r; i < n; i++) { if (i + r < n) s += m[j * line + (i + r) * step]!; if (i - r - 1 >= 0) s -= m[j * line + (i - r - 1) * step]!; if (i >= 0) next[j * line + i * step] = s / (2 * r + 1); } }
    m.set(next);
  };
  for (const m of [sum, of]) for (let k = 0; k < 3; k++) { run(m, 1, n); run(m, n, 1); }
  const root = (v: number) => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, v) / 2)));
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) { // the rim stays dark: beyond the map everything reads it
    const k = j * n + i;
    for (let q = 0; q < 3; q++) out[k * 4 + q] = root(shops[k * 3 + q]!);
    out[k * 4 + 3] = root(sum[k]! / Math.max(0.12, of[k]!));
  }
  return out;
}

// ---------- streets ----------

/** The distance of a place to a line of points, and on which side it lies (+1 left of its way, -1 right). */
export function toLine(line: readonly P2[], x: number, y: number): { d: number; side: number; t: number } {
  let best = Infinity, side = 1, at = 0, run = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const p = line[i]!, q = line[i + 1]!, dx = q[0] - p[0], dy = q[1] - p[1], l2 = dx * dx + dy * dy || 1e-9;
    const t = Math.min(1, Math.max(0, ((x - p[0]) * dx + (y - p[1]) * dy) / l2)), ox = x - p[0] - t * dx, oy = y - p[1] - t * dy, d = ox * ox + oy * oy;
    if (d < best) { best = d; side = dx * oy - dy * ox >= 0 ? 1 : -1; at = run + t * Math.sqrt(l2); }
    run += Math.sqrt(l2);
  }
  return { d: Math.sqrt(best), side, t: at };
}

/** A street with a kerb: cars drive on it. Paths are only a different paving. */
export const hasKerb = (s: { width: number; paving: string; pavement: [number, number] }): boolean => s.width >= 3 && (s.paving === 'asphalt' || s.paving === 'setts') && (s.width >= 5 || s.pavement[0] + s.pavement[1] > 0);

/** Exact distance (in cells) from every cell to the nearest one that is on. Two passes, columns then rows. */
export function distances(on: Uint8Array, n: number): Float32Array {
  const INF = 1e9, f = new Float32Array(n * n), v = new Int32Array(n), z = new Float32Array(n + 1), g = new Float32Array(n);
  for (let i = 0; i < n * n; i++) f[i] = on[i] ? 0 : INF;
  const pass = (at: (k: number) => number) => {
    for (let k = 0; k < n; k++) g[k] = f[at(k)]!;
    let q = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let k = 1; k < n; k++) {
      let s: number;
      do { const p = v[q]!; s = (g[k]! + k * k - g[p]! - p * p) / (2 * k - 2 * p); } while (s <= z[q]! && --q > -1);
      q++; v[q] = k; z[q] = s; z[q + 1] = INF;
    }
    q = 0;
    for (let k = 0; k < n; k++) { while (z[q + 1]! < k) q++; const p = v[q]!; f[at(k)] = (k - p) * (k - p) + g[p]!; }
  };
  for (let x = 0; x < n; x++) pass((k) => k * n + x);
  for (let y = 0; y < n; y++) pass((k) => y * n + k);
  for (let i = 0; i < n * n; i++) f[i] = Math.sqrt(f[i]!);
  return f;
}

export const KERB_ROUND = 4;
/**
 * How far each cell is from the edge of the carriageway, metres: below zero on it. Pavement corners are rounded with
 * a radius of `KERB_ROUND`, as at every real street corner.
 */
export function roadMap(spec: StreetSpec, a: Area): Float32Array {
  const n = a.cells, out = new Float32Array(n * n).fill(20), pad = 14;
  for (const s of spec.streets) {
    if (!hasKerb(s)) continue;
    for (let i = 0; i + 1 < s.line.length; i++) {
      const p = s.line[i]!, q = s.line[i + 1]!, w = s.width / 2, r = w + pad;
      const i0 = Math.max(0, Math.floor((Math.min(p[0], q[0]) - r - a.x0) / a.cell)), i1 = Math.min(n - 1, Math.ceil((Math.max(p[0], q[0]) + r - a.x0) / a.cell));
      const j0 = Math.max(0, Math.floor((Math.min(p[1], q[1]) - r - a.y0) / a.cell)), j1 = Math.min(n - 1, Math.ceil((Math.max(p[1], q[1]) + r - a.y0) / a.cell));
      const dx = q[0] - p[0], dy = q[1] - p[1], l2 = dx * dx + dy * dy || 1e-9;
      for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
        const x = a.x0 + (k + 0.5) * a.cell - p[0], y = a.y0 + (j + 0.5) * a.cell - p[1], t = Math.min(1, Math.max(0, (x * dx + y * dy) / l2));
        const d = Math.hypot(x - t * dx, y - t * dy) - w, c = j * n + k;
        if (d < out[c]!) out[c] = d;
      }
    }
  }
  // Round the corners: a disc of the kerb's radius has to fit on the pavement everywhere.
  const on = new Uint8Array(n * n);
  let any = false;
  for (let i = 0; i < n * n; i++) if (out[i]! >= KERB_ROUND) { on[i] = 1; any = true; }
  if (!any) return out;
  const d = distances(on, n);
  for (let i = 0; i < n * n; i++) {
    const o = out[i]!;
    if (o >= KERB_ROUND || o < -1) continue;
    const cut = o - (KERB_ROUND - d[i]! * a.cell) - a.cell * 0.75;
    if (cut > 0) out[i] = o - Math.min(cut, o + 1);
  }
  return out;
}

/** Reads a map between its cells. */
export function readMap(m: Float32Array, a: Area, x: number, y: number): number {
  const fx = Math.min(a.cells - 1, Math.max(0, (x - a.x0) / a.cell - 0.5)), fy = Math.min(a.cells - 1, Math.max(0, (y - a.y0) / a.cell - 0.5));
  const i = Math.min(a.cells - 2, Math.floor(fx)), j = Math.min(a.cells - 2, Math.floor(fy)), u = fx - i, v = fy - j, k = j * a.cells + i;
  return (m[k]! * (1 - u) + m[k + 1]! * u) * (1 - v) + (m[k + a.cells]! * (1 - u) + m[k + a.cells + 1]! * u) * v;
}

/** The lines where a map is `level`, as chains of points with the smaller side on their left. */
export function contours(m: Float32Array, a: Area, level: number, step = 1): P2[][] {
  const n = Math.floor((a.cells - 1) / step), v = (i: number, j: number) => m[j * step * a.cells + i * step]! - level;
  const px = (i: number) => a.x0 + (i * step + 0.5) * a.cell, py = (j: number) => a.y0 + (j * step + 0.5) * a.cell;
  // Every crossing sits on a grid edge; its number is the key that joins the pieces.
  const from = new Map<number, { p: P2; to: number }>(), point = new Map<number, P2>();
  const edge = (i: number, j: number, vert: number) => ((j * (n + 1) + i) << 1) | vert;
  const cross = (i: number, j: number, vert: number): number => {
    const k = edge(i, j, vert);
    if (!point.has(k)) { const p = v(i, j), q = vert ? v(i, j + 1) : v(i + 1, j), t = p / (p - q); point.set(k, vert ? [px(i), py(j) + t * step * a.cell] : [px(i) + t * step * a.cell, py(j)]); }
    return k;
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = (v(i, j) < 0 ? 1 : 0) | (v(i + 1, j) < 0 ? 2 : 0) | (v(i + 1, j + 1) < 0 ? 4 : 0) | (v(i, j + 1) < 0 ? 8 : 0);
    if (c === 0 || c === 15) continue;
    const S = () => cross(i, j, 0), N = () => cross(i, j + 1, 0), W = () => cross(i, j, 1), E = () => cross(i + 1, j, 1);
    const add = (p: number, q: number) => from.set(p, { p: point.get(p)!, to: q });
    // The low corner stays on the left of the way.
    switch (c) {
      case 1: add(S(), W()); break; case 2: add(E(), S()); break; case 3: add(E(), W()); break; case 4: add(N(), E()); break;
      case 5: add(S(), E()); add(N(), W()); break; case 6: add(N(), S()); break; case 7: add(N(), W()); break; case 8: add(W(), N()); break;
      case 9: add(S(), N()); break; case 10: add(W(), S()); add(E(), N()); break; case 11: add(E(), N()); break; case 12: add(W(), E()); break;
      case 13: add(S(), E()); break; case 14: add(W(), S()); break;
    }
  }
  const out: P2[][] = [], into = new Set([...from.values()].map((e) => e.to));
  const walk = (start: number) => {
    const line: P2[] = [];
    let k: number | undefined = start;
    while (k !== undefined) { const e = from.get(k); if (!e) { line.push(point.get(k)!); break; } line.push(e.p); from.delete(k); k = e.to; if (k === start) { line.push(line[0]!); break; } }
    if (line.length > 1) out.push(line);
  };
  for (const k of [...from.keys()]) if (!into.has(k) && from.has(k)) walk(k);
  for (const k of [...from.keys()]) if (from.has(k)) walk(k);
  return out;
}

/** Leaves out points that lie within `eps` of the line between their neighbours. */
export function simplify(line: P2[], eps: number): P2[] {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length); keep[0] = keep[line.length - 1] = 1;
  // A closed ring has the same point at both ends: split it at its far side first.
  const closed = Math.hypot(line[0]![0] - line.at(-1)![0], line[0]![1] - line.at(-1)![1]) < 1e-6, stack: [number, number][] = [];
  if (closed) { let m = 1, far = -1; for (let i = 1; i < line.length - 1; i++) { const d = Math.hypot(line[i]![0] - line[0]![0], line[i]![1] - line[0]![1]); if (d > far) { far = d; m = i; } } keep[m] = 1; stack.push([0, m], [m, line.length - 1]); } else stack.push([0, line.length - 1]);
  while (stack.length) {
    const [s, e] = stack.pop()!, p = line[s]!, q = line[e]!, dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1e-9;
    let far = eps, m = -1;
    for (let i = s + 1; i < e; i++) { const d = Math.abs((line[i]![0] - p[0]) * dy - (line[i]![1] - p[1]) * dx) / l; if (d > far) { far = d; m = i; } }
    if (m > 0) { keep[m] = 1; stack.push([s, m], [m, e]); }
  }
  return line.filter((_, i) => keep[i]);
}
