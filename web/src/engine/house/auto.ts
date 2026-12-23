/**
 * A believable house for a home that has no HouseSpec (docs/BUILDING.md "Without a HouseSpec"): worked out from what
 * OpenStreetMap knows, its outline, courtyards, floors and kind of roof. Everything else is chosen by a number made
 * from the outline, so a house looks the same every time and its neighbours look different: old plaster with stone
 * round the windows, brick, or a newer rendered block; a small house with a tiled roof; a tower with big plain windows.
 */
import type { Building } from '../../../../shared/contract';
import { buildingHeights, pointInRing, windowBays, type P2 } from '../../lib/building';
import { buildingSeed, facadeOf, hash32, PARAPET_M, PARAPET_T } from '../../lib/facade';
import { houseArea2, houseEdges, HOUSE_VERSION, type HouseFront, type HouseGrid, type HouseMaterial, type HousePoint, type HouseSpec, type HouseTrim, type HouseWindow } from '../../lib/house-spec';
import { insetRing, sameWay } from './build';

type Style = { wall: HouseMaterial; base: HouseMaterial; trim: HouseMaterial; sash: string; old: boolean };
const plaster = (wall: string, trim: string, base = '#a79c8a', sash = '#ece7db'): Style => ({ wall: { kind: 'plaster', colour: wall }, base: { kind: 'blocks', colour: base }, trim: { kind: 'plaster', colour: trim }, sash, old: true });
const brick = (wall: string, joint: string, trim: string, base = '#8f8a82'): Style => ({ wall: { kind: 'brick', colour: wall, joint }, base: { kind: 'ashlar', colour: base }, trim: { kind: 'plaster', colour: trim }, sash: '#e9e4d8', old: true });
const render = (wall: string, sash: string, base = '#77746f'): Style => ({ wall: { kind: 'render', colour: wall }, base: { kind: 'plaster', colour: base }, trim: { kind: 'plaster', colour: wall }, sash, old: false });
const CITY: readonly Style[] = [
  plaster('#d2b683', '#e4dac4'), plaster('#cfa287', '#e6dccb', '#a8988a'), plaster('#ddd3bd', '#efe9da', '#b0a797'), plaster('#b4b59f', '#dedbc9', '#9d998b'),
  brick('#8c5645', '#9d9186', '#d8cfbd'), brick('#a3714f', '#a99b8b', '#ded4c1'), plaster('#c6b69c', '#e5dcca', '#9f9585', '#4a4036'), plaster('#d9c7a8', '#ece4d2', '#a5998a'),
];
const NEWER: readonly Style[] = [render('#d8d2c4', '#3b3f42'), render('#c9b9a0', '#e8e4da'), render('#e2ddd2', '#5b4a3a'), { ...brick('#7f5a4c', '#8d837a', '#c9c2b4'), old: false }];
const round2 = (v: number) => Math.round(v * 100) / 100;

/** The furthest every wall can move in without any of them turning round or meeting another (at most `most`). */
function deepest(rings: HousePoint[][], most: number): number {
  const fits = (d: number) => {
    const all = rings.map((r) => insetRing(r, r.map(() => d)));
    if (!all.every((r, i) => sameWay(rings[i]!, r)) || houseArea2(all[0]!) <= 0) return false;
    return all.slice(1).every((h) => h.every((p) => pointInRing(p, all[0]!)) && all[0]!.every((p) => !pointInRing(p, h)));
  };
  let lo = 0, hi = most;
  if (fits(most)) return most;
  for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
  return lo;
}

/** The outline as the spec draws it (y up the plan), without corners that are not corners. */
function tidyRing(ring: readonly P2[], ccw: boolean): HousePoint[] {
  let r = ring.map(([x, z]): HousePoint => [round2(x), round2(-z)]);
  r = r.filter((p, i) => { const q = r[(i + r.length - 1) % r.length]!; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05; });
  r = r.filter((p, i) => {
    const a = r[(i + r.length - 1) % r.length]!, b = r[(i + 1) % r.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l > 0.02;
  });
  return houseArea2(r) > 0 === ccw ? r : r.reverse();
}

/** `toward`: the way (plan x, z) the first view looks from; the front door goes on the wall it sees best. */
export function autoHouse(b: Building, toward: P2 = [0, 1]): HouseSpec {
  const h = buildingHeights(b), seed = buildingSeed(b.footprint), pick = (n: number, of: number) => hash32(seed, n) % of;
  const outline = tidyRing(b.footprint, true), holes = (b.holes ?? []).map((r) => tidyRing(r, false)).filter((r) => r.length >= 3 && Math.abs(houseArea2(r)) > 4);
  const zero = h.ground, z = (y: number) => round2(y - zero);
  const floors = Array.from({ length: b.levels }, (_, i) => (i === 0 ? 0 : z(h.ground + h.groundFloor + (i - 1) * b.levelHeight)));
  const top = z(h.eaves), area = Math.abs(houseArea2(outline)) / 2, small = b.levels <= 2 && area < 320, tower = b.levels >= 9;
  const style = tower ? NEWER[pick(1, NEWER.length)]! : small ? CITY[pick(1, CITY.length)]! : pick(2, 5) === 0 ? NEWER[pick(1, NEWER.length)]! : CITY[pick(1, CITY.length)]!;
  const old = style.old && !small, edges = houseEdges({ outline, holes });

  // The front door: where the plain rules put it (lib/facade.ts), found again on the tidied outline.
  const f = facadeOf(outline.map(([x, y]): P2 => [x, -y]), [], toward), door = f.entrance ? f.edges[f.entrance.edge]! : null;
  const doorEdge = door ? edges.findIndex((e) => e.ring === 0 && Math.hypot((e.a[0] + e.b[0] - door.a[0] - door.b[0]) / 2, (e.a[1] + e.b[1] + door.a[1] + door.b[1]) / 2) < 0.05) : -1;
  const shops = b.levels >= 4 && old && pick(3, 3) > 0;

  // One column of windows per bay, but never more than the graphics card should draw.
  const columns = edges.reduce((n, e) => n + windowBays(e.length), 0), every = Math.max(1, Math.ceil((columns * b.levels) / 1500)), rich = columns * b.levels < 700 && old;
  const lh = b.levelHeight, sill = small || old ? 0.8 : 0.7, high = Math.min(old ? 1.72 : 1.5, lh - 1.15), wide = old ? 1.2 : tower ? 1.9 : 1.55;
  const around = rich ? { material: 'trim', width: 0.13, out: 0.045 } : undefined, windowsill = { material: rich ? 'trim' : 'cap', out: 0.07, height: rich ? 0.09 : 0.05 };
  const main: HouseWindow = { kind: 'window', width: wide, height: high, parts: 2, colour: style.sash, reveal: 0.15, sill: windowsill, ...(old || small ? { transom: round2(high * 0.68) } : {}), ...(around ? { surround: around } : {}) };
  const gf = h.groundFloor, lowSill = b.levels > 2 ? 1.15 : 0.85, lowHigh = Math.max(0.8, Math.min(1.75, gf - lowSill - 0.75));
  const doorHigh = Math.min(old ? 2.75 : 2.4, gf - 0.45);
  const types: Record<string, HouseWindow> = {
    main, slim: { ...main, width: 0.8, parts: 1 },
    first: rich ? { ...main, surround: { material: 'trim', width: 0.15, out: 0.06, top: pick(4, 2) ? 'hood' : 'gable' } } : main,
    low: { kind: 'window', width: Math.min(wide, 1.25), height: lowHigh, parts: 2, colour: style.sash, reveal: 0.2, sill: windowsill, ...(old ? { transom: round2(lowHigh * 0.68) } : {}) },
    lowslim: { kind: 'window', width: 0.75, height: lowHigh, parts: 1, colour: style.sash, reveal: 0.2, sill: windowsill },
    shop: { kind: 'shop', width: 2.1, height: Math.max(1.4, gf - 1.45), parts: 2, transom: round2(Math.max(1.4, gf - 1.45) * 0.74), colour: '#2f3b37', reveal: 0.25, sill: { material: 'base', out: 0.05, height: 0.1 } },
    door: { kind: 'door', width: 1.55, height: doorHigh, parts: 2, transom: round2(doorHigh - 0.55), bars: [1, 3], colour: old ? '#4b3322' : '#2f3b3f', reveal: 0.3, surround: { material: 'trim', width: 0.2, out: 0.08, ...(rich ? { top: 'hood' as const } : {}) } },
  };
  // Pictures only for what is used.
  const fronts = edges.map((e, i): HouseFront => {
    const n = windowBays(e.length), w = n ? e.length / n : 0, out: HouseGrid[] = [];
    const xs = Array.from({ length: n }, (_, k) => round2((k + 0.5) * w)).filter((_, k) => k % every === Math.floor(every / 2) % Math.max(1, Math.min(every, n)));
    const fits = (t: string) => { const q = types[t]!, need = q.width + 2 * (q.surround?.width ?? 0.06) + 0.3; return w >= need; };
    if (xs.length) {
      const upper = floors.slice(1).map((v) => round2(v + sill)), t = fits('main') ? 'main' : fits('slim') ? 'slim' : null;
      const inStreet = e.ring === 0, dx = i === doorEdge ? round2((Math.floor(n / 2) + 0.5) * w) : null;
      if (t && upper.length) {
        const first = t === 'main' && inStreet && rich && fits('first') && lh > sill + high + 0.55;
        if (first) out.push({ window: 'first', x: xs, z: upper.slice(0, 1) });
        const rest = first ? upper.slice(1) : upper;
        if (rest.length) out.push({ window: t, x: xs, z: rest });
      }
      const ground = xs.filter((x) => dx === null || Math.abs(x - dx) > 0.1), shop = shops && inStreet && e.length > 9 && w >= 2.6;
      const low = shop ? 'shop' : fits('low') ? 'low' : fits('lowslim') ? 'lowslim' : null;
      if (low && ground.length) out.push({ window: low, x: ground, z: [shop ? 0.55 : small ? 0.85 : lowSill] });
      if (dx !== null && w >= 1.9) out.push({ window: 'door', x: [dx], z: [0.03] });
    }
    const plain = e.ring > 0;
    return { edges: [i], walls: small ? [{ to: 0.45, material: 'base' }, { material: 'wall' }] : b.levels > 1 ? [{ to: plain ? 0.6 : round2(gf - 0.22), material: 'base' }, { material: 'wall' }] : [{ to: 0.45, material: 'base' }, { material: 'wall' }], ...(out.length ? { windows: out } : {}) };
  });

  const all = edges.map((_, i) => i), streets = all.filter((i) => edges[i]!.ring === 0), trims: HouseTrim[] = [];
  if (b.levels > 1 && !small) trims.push({ z: round2(gf - 0.25), profile: old ? [[0, 0], [0.06, 0.05], [0.06, 0.17], [0.13, 0.24], [0.13, 0.3], [0, 0.35]] : [[0, 0], [0.03, 0], [0.03, 0.12], [0, 0.14]], material: 'trim', edges: streets });
  const flat = !(b.roof === 'pitched' && !holes.length);
  if (old) trims.push({ z: round2(top - 0.42), profile: [[0, 0], [0.05, 0.05], [0.05, 0.16], [0.2, 0.3], [0.3, 0.36], [0.3, 0.46], [0, 0.52]], material: 'trim', edges: streets, ...(rich ? { blocks: { every: 0.6, width: 0.17, height: 0.14, out: 0.2, z: 0.14, material: 'trim' } } : {}) });
  const rise = z(h.top) - top, deep = flat ? 0 : deepest([outline], Math.max(1, rise / Math.tan((34 * Math.PI) / 180)));
  const roofTile: HouseMaterial = small || pick(5, 2) ? { kind: 'tiles', colour: ['#8f5642', '#7d4a3b', '#5a5450'][pick(6, 3)]! } : { kind: 'seam', colour: ['#3d4246', '#5b5f60', '#6f8f80'][pick(6, 3)]! };

  const things: NonNullable<HouseSpec['bodies'][number]['things']> = [];
  // A few chimneys and boxes on the roof's middle, well inside the walls.
  const spots = (n: number, clear: number) => {
    const x0 = Math.min(...outline.map((p) => p[0])), x1 = Math.max(...outline.map((p) => p[0])), y0 = Math.min(...outline.map((p) => p[1])), y1 = Math.max(...outline.map((p) => p[1])), found: HousePoint[] = [];
    for (let k = 0; k < 90 && found.length < n; k++) {
      const p: HousePoint = [round2(x0 + ((hash32(seed, 40 + k, 1) % 997) / 997) * (x1 - x0)), round2(y0 + ((hash32(seed, 40 + k, 2) % 997) / 997) * (y1 - y0))];
      const far = edges.every((e) => { const t = Math.max(0, Math.min(1, ((p[0] - e.a[0]) * (e.b[0] - e.a[0]) + (p[1] - e.a[1]) * (e.b[1] - e.a[1])) / (e.length * e.length || 1))); return Math.hypot(p[0] - e.a[0] - t * (e.b[0] - e.a[0]), p[1] - e.a[1] - t * (e.b[1] - e.a[1])) > clear; });
      if (far && pointInRing(p, outline) && !holes.some((q) => pointInRing(p, q)) && found.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 4)) found.push(p);
    }
    return found;
  };
  spots(small ? 1 : Math.min(8, 2 + Math.round(area / 160)), small ? 1.6 : 2.4).forEach((at, i) => things.push(
    old || small ? { kind: 'chimney', at, size: small ? [0.75, 0.6, 1.3] : [i % 2 ? 0.75 : 1.8, i % 2 ? 1.8 : 0.75, 1.35], material: 'chimney', cap: 'cap' }
      : i % 3 === 0 ? { kind: 'box', at, size: [2.6, 2.2, 1.9], material: 'wall', cap: 'cap' } : { kind: 'cowl', at, size: [0.55, 0.55, 0.9], material: 'cap' }));

  return {
    version: HOUSE_VERSION,
    frame: { on: 'plan', at: [0, 0], turn: 0 },
    ground: 0,
    materials: {
      wall: style.wall, base: small ? { kind: 'ashlar', colour: '#8f8a82' } : style.base, trim: style.trim,
      lid: { kind: 'felt', colour: '#5d5b57' }, slope: roofTile, cap: { kind: 'plain', colour: old ? '#54585a' : '#7b7d7e', rough: 0.55 },
      chimney: { kind: 'brick', colour: '#86584a', joint: '#a0968a' },
    },
    windows: types,
    bodies: [{
      name: 'house', outline, ...(holes.length ? { holes } : {}), foot: -0.6, top, floors, fronts, ...(trims.length ? { trims } : {}),
      roof: flat ? { material: 'lid', parapet: { height: PARAPET_M, thick: PARAPET_T, material: 'wall', cap: 'cap' } }
        : { material: 'lid', slopes: [{ in: round2(Math.max(0.5, deep * 0.985)), up: round2(rise - 0.1), material: 'slope' }], eaves: 0.35 },
      ...(things.length ? { things } : {}),
    }],
    home: { body: 0, floor: b.floor },
  };
}
