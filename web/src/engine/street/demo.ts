/**
 * The sample home's street (docs/STREET.md "The sample street"): a made-up quarter of a made-up town. No real street
 * was copied; it is laid out here by rules and a fixed row of numbers, so it is the same on every visit. The sample
 * home's building (providers/demo.ts DEMO_BUILDING) fills its own small block in the middle.
 */
import { DEMO_BUILDING, DEMO_SITE } from '../../providers/demo';
import { buildingHeights, planToEnu } from '../../lib/building';
import { carColor, wallAt, type AreaKind, type CarKind, type FrontSign, type P2, type RoofKind, type RoofLook, type StreetCar, type StreetFront, type StreetHouse, type StreetLamp, type StreetSpec, type StreetThing, type StreetTree, type WallLook, type WindowStyle } from '../../lib/street-spec';
import { chance } from './solid';

const between = (v: number, a: number, b: number) => a + (b - a) * v;
const pick = <T>(v: number, all: readonly T[]): T => all[Math.min(all.length - 1, Math.floor(v * all.length))]!;
const soft = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Streets that are all straight look drawn: past the home's own corner everything bends a little. */
function bend([e, n]: P2): P2 {
  const k = soft(48, 190, Math.hypot(e, n));
  return [e + k * (15 * Math.sin(n / 118 + 0.4) + 6 * Math.sin(n / 47)), n + k * (13 * Math.sin(e / 131 + 1.1) + 5 * Math.sin(e / 53 + 2))];
}
/** Level by the home, a hill to the north-west, lower to the south-east. */
function hill(e: number, n: number): number {
  const k = soft(40, 230, Math.hypot(e, n));
  return k * (7.5 * Math.sin((n - e) / 260) + 3 * Math.sin(e / 97 + n / 141) - 0.5);
}

type Way = { along: 'n' | 'e'; at: number; width: number; walk: number; wire: boolean; posts?: boolean; lanes: boolean; trees: 'lime' | 'cherry' | null };
/** Streets that run north (`at`: metres east) and east (`at`: metres north). The four round the home come first. */
const NORTH: Way[] = [
  { along: 'n', at: -29.5, width: 9, walk: 3, wire: false, posts: true, lanes: false, trees: null }, { along: 'n', at: 19.5, width: 9, walk: 3, wire: false, posts: true, lanes: false, trees: null },
  { along: 'n', at: 103, width: 15, walk: 4.5, wire: false, lanes: true, trees: 'lime' }, { along: 'n', at: -118, width: 10, walk: 3, wire: true, lanes: false, trees: 'cherry' },
  { along: 'n', at: 186, width: 9, walk: 3, wire: true, lanes: false, trees: null }, { along: 'n', at: -198, width: 12, walk: 3.5, wire: false, lanes: true, trees: null },
];
const EAST: Way[] = [
  { along: 'e', at: -13, width: 12, walk: 3, wire: false, posts: true, lanes: false, trees: 'cherry' }, { along: 'e', at: 29.5, width: 9, walk: 3, wire: false, posts: true, lanes: false, trees: null },
  { along: 'e', at: -98, width: 10, walk: 3, wire: true, lanes: false, trees: null }, { along: 'e', at: 108, width: 13, walk: 4, wire: false, lanes: true, trees: 'lime' },
  { along: 'e', at: 184, width: 9, walk: 3, wire: true, lanes: false, trees: null }, { along: 'e', at: -182, width: 12, walk: 3.5, wire: false, lanes: true, trees: null },
];
const END = 262;

/** A town was painted by many hands: most fronts are sand and grey, light and dark; one in six is a clear colour, one in eight nearly white. */
const PLASTER = ['#dfc897', '#e8e2d5', '#a8957a', '#d0b6a2', '#c08a3e', '#bfbbb3', '#8f8878', '#d6b67e', '#cba67c', '#a4b392', '#bf9a85', '#e6dccb', '#d5cab4', '#98806a', '#b26a4a', '#d3c7a6', '#a9a69d', '#d6c19d', '#d6bd8c', '#e9e5dc', '#93a6a8', '#c4b190', '#dccfb4', '#b9bcab'] as const, BRICK = ['#8a6153', '#6b4a40', '#a0664e', '#6e5850', '#a88a6c'] as const, STONE = ['#b5aea1', '#c3bcae'] as const;
const FRAMES = ['#ece6d8', '#ece6d8', '#e4e0d6', '#5a3a26', '#e9e2d2', '#f0ede6'] as const;

function house(outline: P2[], id: number, shops: boolean, floors: number): StreetHouse {
  const c = (k: number) => chance(id, k, 4099), modern = c(1) < 0.16, look: WallLook = modern ? pick(c(2), ['plaster', 'brick', 'stone'] as const) : c(2) < 0.76 ? 'plaster' : c(2) < 0.94 ? 'brick' : 'stone';
  const ground = shops ? between(c(3), 3.9, 4.4) : between(c(3), 3.2, 3.7), each = modern ? 2.85 : between(c(4), 3.05, 3.4), eaves = ground + each * (floors - 1) + 0.7;
  const kind: RoofKind = modern ? 'flat' : pick(c(5), ['pitched', 'pitched', 'mansard', 'mansard', 'hipped', 'flat'] as const), cover: RoofLook = kind === 'flat' ? 'felt' : pick(c(6), ['seam', 'seam', 'clay', 'seam', 'clay', 'seam'] as const);
  const style: WindowStyle = modern ? pick(c(7), ['broad', 'one'] as const) : pick(c(7), ['cross', 'cross', 'cross', 'two', 'cross'] as const);
  return {
    outline, holes: [], base: null, eaves,
    roof: { kind, top: eaves + (kind === 'flat' ? 0.6 : kind === 'mansard' ? 3.6 : between(c(8), 3.4, 4.8)), look: cover, ridge: null, color: cover === 'clay' ? pick(c(9), ['#7a5341', '#5c3d31', '#96593f', '#84604c', '#a06c50'] as const) : cover === 'seam' ? pick(c(9), ['#5d6468', '#2f3337', '#8e979b', '#54483f', '#5f8272', '#6e3a2d', '#474d52', '#6f5a4c'] as const) : pick(c(9), ['#6c6f70', '#a89f90', '#4b4e51', '#8b877e', '#5e635c'] as const) },
    wall: { look, color: look === 'plaster' ? pick(c(10), PLASTER) : look === 'brick' ? pick(c(10), BRICK) : pick(c(10), STONE) },
    windows: { style, floors, ground, bay: modern ? between(c(11), 3.2, 4) : between(c(11), 2.15, 2.75), width: modern ? 2.4 : between(c(12), 1.1, 1.4), height: modern ? 1.55 : between(c(13), 1.75, 2.05), frame: modern ? '#2f3336' : pick(c(14), FRAMES) },
    shops,
  };
}

/** Houses side by side round a block, with a yard in the middle. The block runs from (w, s) to (e, n). */
function block(w: number, s: number, e: number, n: number, seed: number, out: StreetHouse[], shop: (x: number, y: number) => boolean): { yard: P2[] | null } {
  const W = e - w, D = n - s, deep = Math.min(12.5, D * 0.42, W * 0.42), corners = (a: number, b: number, c: number, d: number): P2[] => [bend([a, b]), bend([c, b]), bend([c, d]), bend([a, d])];
  let id = seed * 64;
  const row = (from: number, to: number, put: (a: number, b: number) => P2[], mid: (m: number) => P2) => {
    const at = mid((from + to) / 2), wide = Math.hypot(at[0], at[1]) > 150 ? 1.35 : 1, count = Math.max(1, Math.round((to - from) / (wide * between(chance(seed, id, 5), 15, 23))));
    let a = from;
    for (let k = 0; k < count; k++) { const b = k === count - 1 ? to : a + ((to - from) / count) * between(chance(id, 2), 0.88, 1.12); const m = mid((a + b) / 2); out.push(house(put(a, b), id++, shop(m[0], m[1]), pick(chance(id, 6), [4, 5, 5, 5, 6, 6] as const))); a = b; }
  };
  row(w, e, (a, b) => corners(a, s, b, s + deep), (m) => [m, s]);
  row(w, e, (a, b) => corners(a, n - deep, b, n), (m) => [m, n]);
  if (D - 2 * deep > 14) { row(s + deep, n - deep, (a, b) => corners(w, a, w + deep, b), (m) => [w, m]); row(s + deep, n - deep, (a, b) => corners(e - deep, a, e, b), (m) => [e, m]); }
  return { yard: W - 2 * deep > 8 && D - 2 * deep > 8 ? corners(w + deep, s + deep, e - deep, n - deep) : null };
}

export function demoStreet(): StreetSpec {
  const h = buildingHeights(DEMO_BUILDING), place = (p: P2): P2 => { const [e, n] = planToEnu(p, DEMO_SITE.northDeg, DEMO_BUILDING.origin); return [e, n]; };
  const home = { outline: DEMO_BUILDING.footprint.map((p) => place(p as P2)), holes: (DEMO_BUILDING.holes ?? []).map((r) => r.map((p) => place(p as P2))), top: h.eaves - h.ground + 0.9, yard: [] };
  const houses: StreetHouse[] = [], areas: { ring: P2[]; kind: AreaKind }[] = [], trees: StreetTree[] = [], cars: StreetCar[] = [], lamps: StreetLamp[] = [], things: StreetThing[] = [], crossings: StreetSpec['crossings'] = [];
  const north = NORTH.slice().sort((a, b) => a.at - b.at), east = EAST.slice().sort((a, b) => a.at - b.at), side = (w: Way, s: 1 | -1) => w.at + s * (w.width / 2 + w.walk);
  const shop = (x: number, y: number) => Math.abs(x - 103) < 14 || (Math.abs(y + 13) < 12 && Math.abs(x) < 105) || Math.abs(y - 108) < 13 || (Math.hypot(x, y) < 100 && chance(Math.round(x), Math.round(y), 77) < 0.5);
  const cell = (list: Way[], i: number): [number, number] => [i < 0 ? -END : side(list[i]!, 1), i + 1 >= list.length ? END : side(list[i + 1]!, -1)];
  let seed = 1;
  const tree = (at: P2, kind: StreetTree['kind'], k: number) => trees.push({ at: bend(at), kind, height: kind === 'lime' ? between(k, 11.5, 16) : kind === 'cherry' ? between(k, 4.8, 6.6) : kind === 'pine' ? between(k, 9, 15) : between(k, 0.9, 1.7), crown: kind === 'lime' ? between(k, 3.1, 4.6) : kind === 'cherry' ? between(k, 2.3, 3.1) : kind === 'pine' ? between(k, 1.8, 2.6) : between(k, 0.6, 1) });
  for (let i = -1; i < north.length; i++) for (let j = -1; j < east.length; j++) {
    const [w, e] = cell(north, i), [s, n] = cell(east, j), mx = (w + e) / 2, my = (s + n) / 2;
    seed++;
    if (w < 0 && e > 0 && s < 0 && n > 0) continue; // the home's own block
    if (mx < -30 && mx > -110 && my < -20 && my > -90) { park(w, s, e, n, areas, trees, things, houses); continue; }
    if (mx > 110 && mx < 180 && my > 115 && my < 180) { areas.push({ ring: [[w, s], [e, s], [e, n], [w, n]].map((p) => bend(p as P2)), kind: 'grass' }); for (let k = 0; k < 26; k++) tree([between(chance(seed, k, 1), w + 4, e - 4), between(chance(seed, k, 2), s + 4, n - 4)], chance(seed, k, 3) < 0.65 ? 'lime' : 'pine', chance(seed, k, 4)); continue; }
    const { yard } = block(w, s, e, n, seed, houses, shop);
    if (yard) {
      // Setts along the walls, so people walk dry from door to door, and something softer in the middle.
      const inside = pick(chance(seed, 9), ['gravel', 'grass', 'grass', 'asphalt', 'grass'] as const), hx = (e - w) / 2 - 14.4, hy = (n - s) / 2 - 14.4;
      areas.push({ ring: yard, kind: 'setts' });
      if (hx > 3 && hy > 3) areas.push({ ring: rounded(mx, my, hx, hy, 2.2).map(bend), kind: inside });
      const c: P2 = [mx, my];
      for (let k = 0; k < 2 + Math.floor(chance(seed, 10) * 3); k++) { const p: P2 = [c[0] + (chance(seed, k, 11) - 0.5) * (e - w - 40), c[1] + (chance(seed, k, 12) - 0.5) * (n - s - 40)]; if (Math.abs(p[0] - mx) < (e - w) / 2 - 16 && Math.abs(p[1] - my) < (n - s) / 2 - 16) { tree(p, chance(seed, k, 13) < 0.5 ? 'cherry' : 'lime', chance(seed, k, 14)); things.push({ at: bend([p[0] + 3.4, p[1] + 1]), angle: 90 * Math.floor(chance(seed, k, 15) * 4), kind: chance(seed, k, 16) < 0.5 ? 'bench' : 'hedge' }); } }
      furnish(mx, my, (e - w) / 2 - 13, (n - s) / 2 - 13, seed, areas, trees, things, lamps);
    }
  }
  for (const hole of home.holes) ownYard(hole, areas, trees, things, lamps);
  // ---------- along the streets: cars, lamps, trees, small things
  const KINDS: readonly CarKind[] = ['estate', 'estate', 'hatch', 'hatch', 'suv', 'van'];
  const all = [...NORTH, ...EAST];
  all.forEach((w, wi) => {
    const cross = w.along === 'n' ? EAST : NORTH, at = (along: number, off: number): P2 => (w.along === 'n' ? [w.at + off, along] : [along, w.at - off]), dir = w.along === 'n' ? 0 : 90, free = (v: number, m: number) => cross.every((c) => Math.abs(c.at - v) > c.width / 2 + m);
    // The way things point after the bend.
    const turned = (v: number, off: number, d: number) => { const p = bend(at(v - 1, off)), q = bend(at(v + 1, off)); return d - dir + ((Math.atan2(q[0] - p[0], q[1] - p[1]) * 180) / Math.PI); };
    for (const s of [1, -1] as const) {
      let k = 0;
      for (let v = -END + 6; v < END - 6; v += 5.75, k++) {
        const r = (q: number) => chance(wi, s + 2, k, q);
        if (!free(v, 8.5)) continue;
        const gap = w.trees && k % (w.trees === 'lime' ? 2 : 3) === 1;
        if (w.trees && gap && w.trees === 'cherry') { tree(at(v, s * (w.width / 2 - 0.4)), 'cherry', r(1)); continue; }
        if (gap && w.trees === 'lime') tree(at(v, s * (w.width / 2 + 1.1)), 'lime', r(1));
        // By the home every street has one place for bicycles between the cars: hoops in a row, most of them in use.
        if (w.posts && s === (wi % 2 ? -1 : 1) && v > 0 && v < 5.75) { for (let q = 0; q < 6; q++) { const p = bend(at(v - 2 + q * 0.8, s * (w.width / 2 - 1.05))), a = turned(v, 0, dir + 90); things.push({ at: p, angle: a + 90, kind: 'stand' }); if (r(20 + q) < 0.75) things.push({ at: bend(at(v - 1.72 + q * 0.8, s * (w.width / 2 - 1.05))), angle: a + (r(30 + q) < 0.5 ? 180 : 0) + (r(40 + q) - 0.5) * 12, kind: 'bike' }); } continue; }
        if (w.width < 9.5 && s < 0 && !(w.posts && r(8) < 0.6)) continue; // narrow streets: cars on one side, and a few on the other by the home
        if (r(2) < (w.posts ? 0.9 : 0.78) && Math.hypot(...at(v, 0)) < 238) cars.push({ at: bend(at(v + (r(3) - 0.5) * 0.7, s * (w.width / 2 - 1.12 + (r(4) - 0.5) * 0.12))), angle: turned(v, 0, dir + (s > 0 ? 0 : 180)) + (r(5) - 0.5) * 2.5, kind: pick(r(6), KINDS), color: carColor(r(7), cars) });
      }
      k = 0;
      for (let v = -END + 11; v < END - 6; v += 17, k++) {
        const r = (q: number) => chance(wi, s + 5, k, q);
        if (!free(v, w.walk + 9)) continue;
        const wall = w.width / 2 + w.walk - 0.5, kerb = w.width / 2 + 0.55, a = turned(v, 0, dir + (s > 0 ? -90 : 90));
        if (r(1) < (w.posts ? 0.62 : 0.36)) { things.push({ at: bend(at(v, s * wall)), angle: a + 90, kind: 'bike' }); if (r(2) < 0.6) things.push({ at: bend(at(v + 2, s * wall)), angle: a + 90 + (r(3) - 0.5) * 20, kind: 'bike' }); }
        else if (r(1) < (w.posts ? 0.7 : 0.46)) things.push({ at: bend(at(v, s * wall)), angle: a, kind: 'box' });
        if (r(4) < 0.3) things.push({ at: bend(at(v + 4, s * kerb)), angle: a, kind: 'bin' });
        if (r(5) < 0.5) things.push({ at: bend(at(v - 3, s * kerb)), angle: turned(v, 0, dir), kind: 'sign' });
      }
      if (!w.wire && !w.posts) for (let v = -END + 8; v < END - 6; v += 27) if (free(v + (s > 0 ? 0 : 13), 4)) lamps.push({ at: bend(at(v + (s > 0 ? 0 : 13), s * (w.width / 2 - 0.35))), height: 8, kind: 'post', angle: turned(v, 0, dir + (s > 0 ? -90 : 90)) });
    }
    // Round the home stand lower iron posts, now on this side, now on the other: clear of the trees, and nobody parks under one.
    if (w.posts) for (let v = -END + 8, k = 0; v < END - 6; v += 17.25, k++) {
      const s = k % 2 ? 1 : -1, foot = (q: number) => bend(at(q, s * (w.width / 2 + 0.55))), clear = (q: number) => free(q, 4.5) && trees.every((t) => t.kind === 'bush' || Math.hypot(t.at[0] - foot(q)[0], t.at[1] - foot(q)[1]) > t.crown + 1.3), spot = [0, 1.5, -1.5, 3, -3, 4.5, -4.5].map((d) => v + d).find(clear);
      if (spot === undefined) continue;
      lamps.push({ at: bend(at(spot, s * (w.width / 2 - 0.35))), height: 5.6, kind: 'post', angle: turned(spot, 0, dir + (s > 0 ? -90 : 90)) });
    }
    if (w.wire) for (let v = -END + 4; v < END; v += 25.5) lamps.push({ at: bend(at(v + 3.5, 0)), height: 8.4, kind: 'wire', angle: turned(v + 3.5, 0, dir + 90) });
    for (const c of cross) for (const s of [1, -1] as const) {
      const v = c.at + s * (c.width / 2 + 3.4);
      if (Math.abs(v) > 190 || chance(wi, Math.round(c.at), s + 2) > 0.62) continue;
      crossings.push({ at: bend(at(v, 0)), length: w.width - 0.6, width: 3.2, angle: turned(v, 0, dir + 90) });
      for (const o of [1, -1] as const) if (w.lanes || c.lanes) things.push({ at: bend(at(v + s * 2, o * (w.width / 2 + 0.6))), angle: turned(v, 0, dir + (s > 0 ? 0 : 180)), kind: w.lanes && c.lanes ? 'signal' : 'sign' });
    }
  });
  // One post on the home block's corners as well, where the crossings are: people cross in the light. Not on the corner that shows under an open lamp panel.
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1]] as const) {
    const at: P2 = [x < 0 ? -25 + 1.6 : 15 - 1.6, y < 0 ? -7 + 1.6 : 25 - 1.6];
    if (lamps.every((l) => Math.hypot(l.at[0] - at[0], l.at[1] - at[1]) > 6) && trees.every((t) => t.kind === 'bush' || Math.hypot(t.at[0] - at[0], t.at[1] - at[1]) > t.crown + 1.3)) lamps.push({ at, height: 5.6, kind: 'post', angle: (Math.atan2(x, y) * 180) / Math.PI });
  }
  for (const l of lamps) if (l.kind === 'post' && l.height < 7) for (let i = cars.length; i--;) if (Math.hypot(cars[i]!.at[0] - l.at[0], cars[i]!.at[1] - l.at[1]) < 3) cars.splice(i, 1);
  // ---------- people, cafés and benches on the pavements round the home; everybody stands still, and nobody right under the home, where the eye is on its rooms, nor on the corner that shows under an open lamp panel
  const roomy = (p: P2, m: number) => things.every((t) => Math.hypot(t.at[0] - p[0], t.at[1] - p[1]) > (t.kind === 'cafe' ? m + 1.2 : m)) && lamps.every((l) => Math.hypot(l.at[0] - p[0], l.at[1] - p[1]) > m) && trees.every((t) => t.kind === 'bush' || Math.hypot(t.at[0] - p[0], t.at[1] - p[1]) > m) && cars.every((c) => Math.hypot(c.at[0] - p[0], c.at[1] - p[1]) > m + 1.4);
  const apart = (p: P2) => Math.hypot(...p) > 15 && Math.hypot(p[0] + 22, p[1] - 23) > 5;
  // By the home people meet under the lamps: two who talk, or one on the way through the light.
  lamps.forEach((l, i) => {
    if (l.kind !== 'post' || l.height > 7 || Math.hypot(...l.at) > 100 || chance(i, 95) > 0.7) return;
    const a = (l.angle * Math.PI) / 180, side = chance(i, 96) < 0.5 ? 1 : -1, spot = (back: number, along: number): P2 => [l.at[0] - Math.sin(a) * back + Math.cos(a) * along * side, l.at[1] - Math.cos(a) * back - Math.sin(a) * along * side], p = spot(1.75, 0.95), q = spot(1.85, 1.9);
    if (![p, q].every((o) => apart(o) && roomy(o, 0.7))) return;
    if (chance(i, 97) < 0.6) things.push({ at: p, angle: l.angle + 90 * side, kind: 'person' }, { at: q, angle: l.angle - 90 * side + 12, kind: 'person' }); else things.push({ at: p, angle: l.angle + 90 * side, kind: 'walker' });
  });
  // A few more people, put down after everything else: a thing's colour goes by its place in the list, and no parasol may change for them.
  const more: (() => void)[] = [];
  all.forEach((w, wi) => {
    const cross = w.along === 'n' ? EAST : NORTH, dir = w.along === 'n' ? 0 : 90, at = (along: number, off: number): P2 => bend(w.along === 'n' ? [w.at + off, along] : [along, w.at - off]), free = (v: number, m: number) => cross.every((c) => Math.abs(c.at - v) > c.width / 2 + m);
    if (Math.abs(w.at) > 125) return;
    for (const s of [1, -1] as const) {
      const wall = w.width / 2 + w.walk, street = dir + (s > 0 ? -90 : 90), put = (v: number, off: number, kind: StreetThing['kind'], angle: number, m: number) => { const p = at(v, s * off), mid = at(v, 0); if (Math.hypot(p[0] - mid[0], p[1] - mid[1]) > w.width / 2 + (kind === 'cafe' ? 1.4 : 0.5) && Math.hypot(...p) < 135 && (kind === 'cafe' || kind === 'bench' || (Math.hypot(...p) > 15 && Math.hypot(p[0] + 22, p[1] - 23) > 5)) && roomy(p, m)) return things.push({ at: p, angle, kind }) > 0; return false; };
      // The home's own fronts keep their doors clear: tables stand across the street.
      for (let v = -118, k = 0; v < 120; v += 13, k++) {
        const r = (q: number) => chance(wi, s + 8, k, q), own = Math.abs(at(v, s * wall)[0] + 5) < 23 && Math.abs(at(v, s * wall)[1] - 8) < 20;
        if (!free(v, w.walk + 4)) continue;
        if (r(1) < (w.posts ? 0.42 : 0.3) && !own) for (let q = 0; q < 2 + Math.floor(r(2) * 2); q++) if (free(v + q * 2.9, w.walk + 2)) put(v + q * 2.9, wall - 1.35, 'cafe', 90 * q + 20, 0.9);
        else if (r(1) < (w.posts ? 0.62 : 0.55)) put(v + 1, wall - 0.5, 'bench', street, 1);
      }
      for (let v = -120, k = 0; v < 120; v += 6.5, k++) {
        const r = (q: number) => chance(wi, s + 11, k, q);
        if (r(1) > (w.posts ? 0.84 : 0.66) || !free(v, 0.5)) continue;
        const off = between(r(2), w.width / 2 + 0.8, wall - 0.75), way = dir + (r(3) < 0.5 ? 0 : 180);
        if (r(1) > (w.posts ? 0.7 : 0.5)) { more.push(() => put(v, off, 'walker', way + (r(6) - 0.5) * 16, 0.8)); continue; }
        if (r(4) < 0.16) { if (put(v, off, 'person', dir, 0.7) && !put(v + 0.95, off, r(5) < 0.3 ? 'caller' : 'person', dir + 180 + 14, 0.7)) things.pop(); } // two who talk, or nobody
        else if (r(4) < 0.26) { const [x, y] = at(v, s * off); if (Math.abs(x + 5) > 23 || Math.abs(y - 8) > 20) put(v, off, 'caller', street, 0.8); } // round the home's own house nobody stands alone
        else { put(v, off, 'walker', way + (r(6) - 0.5) * 16, 0.8); if (r(7) < 0.3) put(v + 0.25, off + (off > wall - 1.5 ? -0.75 : 0.75), 'walker', way + (r(6) - 0.5) * 16, 0.6); }
      }
    }
  });
  // On the crossings: round the home one or two at once, each on another stripe and some the other way; further off now and then one.
  crossings.forEach((c, i) => {
    const near = Math.hypot(...c.at) < 48, a = (c.angle * Math.PI) / 180, many = near ? 1 + Math.floor(chance(i, 91) * 2) : Math.hypot(...c.at) < 110 && chance(i, 91) < 0.5 ? 1 : 0;
    for (let k = 0; k < many; k++) {
      const t = ((k + 0.2 + 0.6 * chance(i, k, 92)) / many - 0.5) * c.length * 0.8, o = many > 1 ? (k % 2 ? 0.85 : -0.7) + 0.3 * chance(i, k, 94) : 0, p: P2 = [c.at[0] + Math.sin(a) * t + Math.cos(a) * o, c.at[1] + Math.cos(a) * t - Math.sin(a) * o];
      if (apart(p)) things.push({ at: p, angle: c.angle + (chance(i, k, 93) < 0.5 ? 0 : 180), kind: 'walker' });
    }
  });
  // Added late: a thing's colour goes by its place in the list, and hardly any comes after.
  furniture(things);
  for (const hole of home.holes) yardExtras(hole, areas, things);
  things.push({ at: [-6, -7.6], angle: 90, kind: 'bike' }, { at: [-4.7, -7.6], angle: 92, kind: 'bike' }, { at: [-5.4, -7.6], angle: 90, kind: 'stand' }, { at: [5.5, -6.4], angle: 0, kind: 'bench' });
  more.forEach((add) => add());
  // Small things at the far end of the quarter are never drawn: left out, so the street keeps to its limits.
  for (let i = things.length; i--;) if (Math.hypot(...things[i]!.at) > 160 && ['bike', 'stand', 'bin', 'box', 'sign'].includes(things[i]!.kind)) things.splice(i, 1);
  // ---------- what the home's windows look at: the houses are all made, so no number of chance changes for them
  shopRow(houses);
  // ---------- the town further out
  const far: StreetSpec['far'] = [];
  for (let gx = -15; gx <= 15; gx++) for (let gy = -15; gy <= 15; gy++) {
    const r = (q: number) => chance(gx + 40, gy + 40, q), cx = gx * 78 + between(r(1), -7, 7), cy = gy * 70 + between(r(2), -6, 6);
    if (Math.max(Math.abs(cx), Math.abs(cy)) < END + 34 || Math.hypot(cx, cy) > 1180 || r(3) < 0.1) continue;
    const hw = between(r(4), 24, 33), hd = between(r(5), 20, 29), base = hill(cx, cy), w = (gx * 0.05 + gy * 0.03) % 0.3, turn = (p: P2): P2 => bend([cx + p[0] * Math.cos(w) - p[1] * Math.sin(w), cy + p[0] * Math.sin(w) + p[1] * Math.cos(w)]);
    const bar = (a: number, b: number, c: number, d: number, k: number, tall = 0) => far.push({ ring: [turn([a, b]), turn([c, b]), turn([c, d]), turn([a, d])], base, top: base + (tall || between(r(k), 14, 24)) });
    if (r(6) < 0.05) { bar(-9, -9, 9, 9, 7, between(r(8), 38, 58)); continue; }
    bar(-hw, -hd, hw, -hd + 12, 10); bar(-hw, hd - 12, hw, hd, 11);
    if (Math.hypot(cx, cy) < 820) { bar(-hw, -hd + 12, -hw + 12, hd - 12, 12); bar(hw - 12, -hd + 12, hw, hd - 12, 13); }
  }
  const G = 91, cm: number[] = [];
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) cm.push(Math.round(100 * hill(-450 + i * 10, -450 + j * 10)));
  const lane = (w: Way) => { const line: P2[] = []; for (let v = -END; v <= END; v += 14) line.push(bend(w.along === 'n' ? [w.at, v] : [v, w.at])); return { line, width: w.width, pavement: [w.walk, w.walk] as [number, number], paving: 'asphalt' as const, lanes: w.lanes }; };
  return { v: 1, credits: [], latitude: DEMO_SITE.lat, ground: [{ x: -450, y: -450, cell: 10, cols: G, rows: G, cm }], streets: all.map(lane), areas, crossings, home, houses, far, trees, lamps, cars, things, photos: [] };
}

/** A front with only what differs from a plain window; a sign with only what differs from a plain board. */
const front = (f: Pick<StreetFront, 'kind' | 'width' | 'height'> & Partial<StreetFront>): Omit<StreetFront, 'at'> => ({
  trade: 'empty', sill: 0, panes: 2, transom: null, frame: '#2e3236', clad: null, leaf: 'glass', leafColor: '#33383d', door: null, film: null, awning: null, lit: 0.8, warm: 3000, access: null, signs: [], ...f,
});
const sign = (s: Pick<FrontSign, 'text' | 'z' | 'size'> & Partial<FrontSign>): FrontSign => ({ how: 'board', font: 'sans', color: '#f4f1e8', back: null, icon: 'none', x: 0, wide: null, glow: 'none', ...s });

/**
 * The street fronts across from the home's back windows (docs/STREET.md "The sample street"): the two houses on the
 * other side of the narrow street. Every name is made up. Metres east of the home's pin; the walls stand 37 m north.
 */
const FRONTS: readonly [east: number, front: Omit<StreetFront, 'at'>][] = [
  [-20.9, front({ kind: 'window', width: 1.3, height: 1.6, sill: 1, panes: 2, transom: 0.45, frame: '#e9e2d2', lit: 0.45, warm: 2700 })],
  [-18.1, front({
    kind: 'garage', width: 2.9, height: 2.5, panes: 4, frame: '#d9d4c7', clad: '#d9d4c7', leaf: 'steel', leafColor: '#46606e', lit: 0,
    access: { how: 'code', side: 'right', z: 1.25, color: '#c3c7cb' },
    signs: [sign({ text: 'No parking', how: 'plate', font: 'bold', color: '#b3261e', back: '#f4f1e8', z: 2.78, size: 0.15 })],
  })],
  [-14.9, front({
    kind: 'door', width: 1.3, height: 2.75, transom: 0.45, frame: '#e9e2d2', clad: '#e9e2d2', leaf: 'wood', leafColor: '#2f5a48', lit: 0.55, warm: 2700,
    access: { how: 'both', side: 'right', z: 1.3, color: '#c3c7cb' },
  })],
  [-10.95, front({
    kind: 'shop', trade: 'cafe', width: 4.5, height: 2.75, sill: 0.35, panes: 3, transom: 0.5, door: 1, frame: '#f0e6d2', clad: '#7c2f2a', lit: 0.9, warm: 2600,
    awning: { color: '#8c2f2a', stripe: '#f1e8d5', out: 1.25, drop: 0.2 },
    signs: [
      sign({ text: 'Puddle & Crumb', font: 'script', color: '#f7edd6', back: '#7c2f2a', icon: 'cup', z: 3.38, size: 0.31, glow: 'lamps' }),
      sign({ text: '', how: 'blade', color: '#f7edd6', back: '#7c2f2a', icon: 'cup', x: -2.3, z: 2.95, size: 0.34, glow: 'face' }),
    ],
  })],
  [-6.3, front({
    kind: 'shop', trade: 'books', width: 4, height: 2.85, sill: 0.35, panes: 3, transom: 0.55, door: 0, frame: '#d8c9a0', clad: '#1f3a30', lit: 0.85, warm: 2900,
    signs: [sign({ text: 'Tinderleaf Books', font: 'serif', color: '#f0d589', back: '#1f3a30', icon: 'book', z: 3.38, size: 0.31, wide: 4, glow: 'lamps' })],
  })],
  [0.4, front({
    kind: 'gym', trade: 'gym', width: 7, height: 2.6, sill: 0.3, panes: 5, door: 0, frame: '#23262b', clad: '#2b2e33', lit: 1, warm: 4600,
    film: { from: 0, to: 0.55, color: '#dbe4e8', cover: 0.85 },
    signs: [sign({ text: 'Bramblewick Gym', how: 'box', font: 'condensed', color: '#ffffff', back: '#1b5a86', icon: 'barbell', z: 3.12, size: 0.44, glow: 'face' })],
  })],
  [6.6, front({
    kind: 'shop', trade: 'flowers', width: 3.6, height: 2.5, sill: 0.4, panes: 2, door: 1, frame: '#31513f', clad: '#e8e2d3', lit: 0.85, warm: 3200,
    signs: [sign({ text: 'Fernwhistle Flowers', how: 'letters', font: 'slab', color: '#1f4632', icon: 'leaf', z: 3.32, size: 0.27, glow: 'halo' })],
  })],
  [10.35, front({ kind: 'window', width: 1.3, height: 1.6, sill: 1, panes: 2, transom: 0.45, frame: '#e9e2d2', lit: 0.3, warm: 2700 })],
];
function shopRow(houses: StreetHouse[]): void {
  for (const [east, f] of FRONTS) {
    const at: P2 = [east, 37], house = houses.find((h) => (wallAt(h, at)?.off ?? 9) < 0.5);
    if (!house) continue;
    const w = wallAt(house, at)!, k = w.along / w.length;
    (house.fronts ??= []).push({ at: [w.a[0] + (w.b[0] - w.a[0]) * k, w.a[1] + (w.b[1] - w.a[1]) * k], ...structuredClone(f) });
  }
}

/** Before those fronts: a row of recycling containers in four colours, and two litter baskets. */
function furniture(things: StreetThing[]): void {
  things.push(
    { at: [11.4, 34.75], angle: 180, kind: 'container', row: 4, colors: ['#2f6b45', '#2a5d8f', '#c9992b', '#6b7075'] },
    { at: [-8.55, 34.4], angle: 180, kind: 'litter' },
    { at: [4.4, 34.4], angle: 180, kind: 'litter' },
  );
  // Tables stand before the café only, so that no parasol hides another name. Changed where they are in the list: a thing's
  // colour goes by its place in it.
  let table = 0;
  for (const t of things) {
    if (t.kind !== 'cafe' || t.at[1] < 34 || t.at[1] > 37 || t.at[0] < -13 || t.at[0] > 8.6) continue;
    if (table < 2) t.at = [table++ ? -9.9 : -12.3, t.at[1]];
    else { t.kind = 'walker'; t.angle = 90; }
  }
}

/** More in the home's own yard: yard bins at the east wall, a small pergola with a planter by it, and flowers in a bed along the south wall. */
function yardExtras(hole: P2[], areas: { ring: P2[]; kind: AreaKind }[], things: StreetThing[]): void {
  const xs = hole.map((p) => p[0]), ys = hole.map((p) => p[1]), w = Math.min(...xs), e = Math.max(...xs), s = Math.min(...ys), n = Math.max(...ys);
  if (e - w < 16 || n - s < 9) return;
  areas.push({ ring: [[w + 3.8, s + 0.25], [w + 11.6, s + 0.25], [w + 11.6, s + 1.25], [w + 3.8, s + 1.25]], kind: 'bed' });
  for (const x of [w + 4.4, w + 8.3]) things.push({ at: [x, s + 0.75], angle: 0, kind: 'flowers', row: 4, colors: ['#c8496b', '#e0b43a', '#8f7fd0', '#e9e2ee'] });
  things.push(
    { at: [e - 0.55, s + 2.2], angle: 270, kind: 'wheelie', row: 3, colors: ['#3d4347', '#2f6b45', '#2a5d8f'] },
    { at: [e - 3.5, s + 2.6], angle: 0, kind: 'pergola' },
    { at: [e - 3.5, s + 0.55], angle: 0, kind: 'planter' },
  );
}

/** What people put in a yard: a bed with bushes along its north side and a hedge before it, tables, bikes under the wall, a low lamp. */
function furnish(mx: number, my: number, hw: number, hd: number, seed: number, areas: { ring: P2[]; kind: AreaKind }[], trees: StreetTree[], things: StreetThing[], lamps: StreetLamp[]): void {
  if (hw < 7 || hd < 7) return;
  const c = (k: number) => chance(seed, k, 613), long = Math.min(hw - 1.5, between(c(1), 6, 11)), from = mx - long * between(c(2), 0.4, 1), put = (x: number, y: number, kind: StreetThing['kind'], angle: number) => things.push({ at: bend([x, y]), angle, kind });
  areas.push({ ring: [[from, my + hd - 4.4], [from + long, my + hd - 4.4], [from + long, my + hd - 0.6], [from, my + hd - 0.6]].map((p) => bend(p as P2)), kind: 'bed' });
  for (let x = from + 0.9, k = 0; x < from + long; x += 1.6, k++) trees.push({ at: bend([x, my + hd - 1.3 - 1.2 * c(20 + k)]), kind: 'bush', height: between(c(40 + k), 0.8, 1.9), crown: between(c(60 + k), 0.6, 1.05) });
  for (let x = from + 1.1; x < from + long; x += 2.2) put(x, my + hd - 4.1, 'hedge', 180);
  for (let k = 0; k < 1 + Math.floor(c(3) * 2.4); k++) put(from + 1.4 + k * 2.9, my + hd - 6.4, 'table', 180);
  for (let k = 0; k < 2 + Math.floor(c(4) * 4); k++) put(mx - hw + 1.2, my - hd * 0.3 + k * 0.62, k % 3 === 2 ? 'stand' : 'bike', 270);
  if (c(5) < 0.6) { put(mx - hw + 2.4, my - hd + 2.2, 'shelter', 0); put(mx - hw + 5.4, my - hd + 2.2, 'shelter', 0); }
  put(mx + hw - 1, my - hd + 1.2, 'bin', 0);
  // Gravel under the tables, a path to them, and lamps where people come in.
  const last = from + 1.4 + Math.floor(c(3) * 2.4) * 2.9 + 1.9;
  areas.push({ ring: rounded((from + last) / 2 - 0.2, my + hd - 6.3, (last - from) / 2 + 0.5, 1.7, 0.9).map(bend), kind: 'gravel' }, { ring: [[from + 0.9, my - hd], [from + 2.3, my - hd], [from + 2.3, my + hd - 7.4], [from + 0.9, my + hd - 7.4]].map((p) => bend(p as P2)), kind: 'gravel' });
  for (const p of [[mx + hw * 0.35, my + hd - 5.6], [from + 2.7, my - hd * 0.25], [mx + hw * 0.75, my - hd * 0.45]] as P2[]) lamps.push({ at: bend(p), height: 3.6, kind: 'park', angle: 0 });
}

/** A rectangle with round corners, by its middle and half its width and depth. */
function rounded(x: number, y: number, hw: number, hd: number, r: number): P2[] {
  const out: P2[] = [], k = Math.min(r, hw, hd);
  for (const [a, b, from] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]] as const) for (let i = 0; i <= 4; i++) { const v = ((from + i * 22.5) * Math.PI) / 180; out.push([x + a * (hw - k) + Math.cos(v) * k, y + b * (hd - k) + Math.sin(v) * k]); }
  return out;
}

/**
 * The yard inside the home's own block, which its back windows look down on: setts, a small lawn with a tree that
 * blooms, beds under two walls, a table, bikes and a lamp. It fits itself to the yard's size.
 */
function ownYard(hole: P2[], areas: { ring: P2[]; kind: AreaKind }[], trees: StreetTree[], things: StreetThing[], lamps: StreetLamp[]): void {
  const xs = hole.map((p) => p[0]), ys = hole.map((p) => p[1]), w = Math.min(...xs), e = Math.max(...xs), s = Math.min(...ys), n = Math.max(...ys);
  if (e - w < 7 || n - s < 6) return;
  const put = (x: number, y: number, kind: StreetThing['kind'], angle: number) => things.push({ at: [x, y], angle, kind }), box = (a: number, b: number, c: number, d: number): P2[] => [[a, b], [c, b], [c, d], [a, d]];
  const lawn: P2 = [w + (e - w) * 0.36, s + (n - s) * 0.44], lw = (e - w) * 0.26, ld = (n - s) * 0.27;
  areas.push({ ring: hole, kind: 'setts' }, { ring: rounded(lawn[0], lawn[1], lw + 0.25, ld + 0.25, 1.6), kind: 'slabs' }, { ring: rounded(lawn[0], lawn[1], lw, ld, 1.4), kind: 'grass' }, { ring: box(w + 0.5, n - 1.7, e - 2.6, n - 0.25), kind: 'bed' }, { ring: box(w + 0.25, s + 0.4, w + 1.1, n - 2.4), kind: 'bed' });
  // A round bed in the lawn with the old tree in it.
  const bed: P2 = [lawn[0] - lw * 0.5, lawn[1] + ld * 0.35];
  areas.push({ ring: Array.from({ length: 14 }, (_, i): P2 => { const v = (i / 14) * Math.PI * 2, r = 1.25 + 0.16 * Math.sin(v * 3); return [bed[0] + Math.cos(v) * r, bed[1] + Math.sin(v) * r]; }), kind: 'bed' });
  trees.push({ at: bed, kind: 'lime', height: 7.2, crown: 2.3 }, { at: [w + 2, s + 1.6], kind: 'cherry', height: 3.6, crown: 1.4 });
  for (const [k, v] of [0.7, 2.5, 4.4].entries()) trees.push({ at: [bed[0] + Math.cos(v) * 0.85, bed[1] + Math.sin(v) * 0.85], kind: 'bush', height: 0.45 + 0.12 * k, crown: 0.42 + 0.06 * k });
  // Under the north wall no two alike: tall, wide and low ones, with gaps, and a piece of clipped hedge.
  for (let x = w + 1.1, k = 0; x < e - 5.2; k++) {
    const c = between(chance(k, 812), 0.38, 1.15), tall = chance(k, 811) ** 1.6;
    x += c * 0.7;
    trees.push({ at: [x, n - 0.6 - 0.7 * chance(k, 815)], kind: 'bush', height: between(tall, 0.45, 2.3), crown: c });
    x += c * 0.7 + 0.9 * chance(k, 816) ** 2;
  }
  put(e - 4, n - 0.7, 'hedge', 180);
  for (let y = s + 3.2, k = 0; y < n - 2.6; k++) { const c = between(chance(k, 814), 0.3, 0.66); y += c + 0.5 * chance(k, 817); trees.push({ at: [w + 0.68, y], kind: 'bush', height: between(chance(k, 813), 0.4, 1.5), crown: c }); y += c; }
  put(e - 2.6, s + (n - s) * 0.5, 'table', 90); put(lawn[0] + lw * 0.4, lawn[1] - ld * 0.35, 'bench', 0);
  for (let k = 0; k < 4; k++) put(e - 0.95, n - 0.9 - k * 0.62, k === 1 ? 'stand' : 'bike', 90);
  put(e - 0.6, s + 0.7, 'bin', 270); put(e - 1.3, s + 0.6, 'bin', 0);
  lamps.push({ at: [lawn[0] + lw + 0.7, lawn[1] + ld * 0.75], height: 3.4, kind: 'park', angle: 0 });
}

/** A small park with winding paths, old trees, benches, and a church with its tower at one end. */
function park(w: number, s: number, e: number, n: number, areas: { ring: P2[]; kind: AreaKind }[], trees: StreetTree[], things: StreetThing[], houses: StreetHouse[]): void {
  const at = (x: number, y: number): P2 => bend([between(x, w, e), between(y, s, n)]), strip = (line: P2[], half: number): P2[] => { const l: P2[] = [], r: P2[] = []; line.forEach((p, i) => { const a = line[Math.max(0, i - 1)]!, b = line[Math.min(line.length - 1, i + 1)]!, d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / d, ny = (b[0] - a[0]) / d; l.push([p[0] + nx * half, p[1] + ny * half]); r.unshift([p[0] - nx * half, p[1] - ny * half]); }); return [...l, ...r]; };
  areas.push({ ring: [at(0, 0), at(0.5, 0), at(1, 0), at(1, 0.5), at(1, 1), at(0.5, 1), at(0, 1), at(0, 0.5)], kind: 'grass' });
  const path = (f: (t: number) => [number, number]) => { const line: P2[] = []; for (let i = 0; i <= 14; i++) line.push(at(...f(i / 14))); areas.push({ ring: strip(line, 1.35), kind: 'gravel' }); return line; };
  const a = path((t) => [t, 0.95 - 0.62 * t + 0.1 * Math.sin(t * 7)]), b = path((t) => [0.45 + 0.13 * Math.sin(t * 5), t]);
  areas.push({ ring: Array.from({ length: 16 }, (_, i) => { const v = (i / 16) * Math.PI * 2, c = at(0.53, 0.62); return [c[0] + Math.cos(v) * 5.5, c[1] + Math.sin(v) * 5.5] as P2; }), kind: 'gravel' });
  [...a, ...b].forEach((p, i) => { if (i % 3 === 1) things.push({ at: [p[0] + 2, p[1] + 1.2], angle: 200 + ((i * 37) % 90), kind: 'bench' }); });
  // A pond with a crooked rim, a bed of flowers by the round place, and benches that look at the water.
  const pond = at(0.23, 0.6), shore = (v: number, more = 0): P2 => { const r = 1 + 0.13 * Math.sin(v * 2 + 1) + 0.08 * Math.sin(v * 5); return [pond[0] + Math.cos(v) * (8.4 * r + more), pond[1] + Math.sin(v) * (5.6 * r + more)]; }, around = (n: number, more: number) => Array.from({ length: n }, (_, i) => shore((i / n) * Math.PI * 2, more));
  areas.push({ ring: around(28, 0.9), kind: 'gravel' }, { ring: around(28, 0), kind: 'water' });
  areas.push({ ring: [at(0.62, 0.6), at(0.72, 0.6), at(0.72, 0.67), at(0.62, 0.67)], kind: 'bed' });
  for (const v of [0.3, 1.5, 2.6]) things.push({ at: shore(v, 2), angle: 270 - (v * 180) / Math.PI, kind: 'bench' });
  for (const v of [3.6, 4.4, 5.1]) trees.push({ at: shore(v, 1.6), kind: 'bush', height: 1.4 + 0.2 * v / 5, crown: 1.1 });
  const clear = (p: P2) => Math.hypot(p[0] - pond[0], (p[1] - pond[1]) * 1.4) > 13 && [...a, ...b].every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 3.1);
  for (let k = 0; k < 74; k++) {
    const x = 0.03 + 0.94 * chance(k, 71), y = 0.03 + 0.94 * chance(k, 72), p = at(x, y);
    if (!clear(p) || (x < 0.42 && y < 0.36)) continue;
    const rim = Math.min(x, y, 1 - x, 1 - y) < 0.1, kind = rim ? (chance(k, 73) < 0.75 ? 'lime' : 'bush') : pick(chance(k, 73), ['lime', 'cherry', 'cherry', 'bush', 'lime'] as const), v = chance(k, 74);
    trees.push({ at: p, kind, height: kind === 'lime' ? between(v, 12, 17) : kind === 'cherry' ? between(v, 5, 6.8) : between(v, 1, 1.9), crown: kind === 'lime' ? between(v, 3.4, 4.9) : kind === 'cherry' ? between(v, 2.4, 3.2) : between(v, 0.7, 1.2) });
  }
  const box = (x0: number, y0: number, x1: number, y1: number): P2[] => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)], wall = { look: 'plaster' as const, color: '#e3d6bb' }, windows = { style: 'two' as const, floors: 1, ground: 8, bay: 5.2, width: 1.5, height: 4, frame: '#4b4338' };
  houses.push({ outline: box(0.14, 0.08, 0.4, 0.26), holes: [], base: null, eaves: 9, roof: { kind: 'pitched', top: 15.5, look: 'seam', color: '#5d776b', ridge: null }, wall, windows, shops: false });
  houses.push({ outline: box(0.04, 0.115, 0.138, 0.225), holes: [], base: null, eaves: 25, roof: { kind: 'hipped', top: 39, look: 'seam', color: '#5d776b', ridge: null }, wall, windows: { ...windows, floors: 0 }, shops: false });
}
