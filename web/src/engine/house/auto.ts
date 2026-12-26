/**
 * A believable house for a home that has no HouseSpec (docs/BUILDING.md "Without a HouseSpec"): worked out from what
 * OpenStreetMap knows, its outline, courtyards, floors and kind of roof. Everything else is chosen by a number made
 * from the outline, so a house looks the same every time and its neighbours look different: old plaster with stone
 * round the windows, brick, or a newer rendered block; a small house with a tiled roof, a coloured front
 * door and a back door; a tower with big plain windows. A long block has a door for every stair, and the roof is the
 * map's: a pitched one stays pitched round a courtyard. Windows are divided in one of a few ways, some with flower boxes.
 * An old street front gets what such fronts have: bay windows one in from its ends or one in its middle, a balcony over
 * the door, stones at its corners, arches under the cornice, dormers in a pitched roof. A newer one has balconies in columns.
 */
import type { Building } from '../../../../shared/contract';
import { buildingHeights, HOUSE_COLOURS, pointInRing, SLAB_M, windowBays, type P2 } from '../../lib/building';
import { buildingSeed, facadeOf, hash32, PARAPET_M, PARAPET_T } from '../../lib/facade';
import { EAVES_M, houseArea2, houseEdges, HOUSE_LIMITS, HOUSE_VERSION, type HouseBay, type HouseFace, type HouseFront, type HouseGrid, type HouseMaterial, type HousePoint, type HouseSpec, type HouseTrim, type HouseWindow } from '../../lib/house-spec';
import { roofRoom } from './build';

/** The material on top of a flat roof: the photo from above may be laid on it. */
export const ROOF_LID = 'lid';

type Style = { wall: HouseMaterial; base: HouseMaterial; trim: HouseMaterial; sash: string; old: boolean };
const plaster = (wall: string, trim: string, base = '#a79c8a', sash = '#ece7db'): Style => ({ wall: { kind: 'plaster', colour: wall }, base: { kind: 'blocks', colour: base }, trim: { kind: 'plaster', colour: trim }, sash, old: true });
const brick = (wall: string, joint: string, trim: string, base = '#8f8a82'): Style => ({ wall: { kind: 'brick', colour: wall, joint }, base: { kind: 'ashlar', colour: base }, trim: { kind: 'plaster', colour: trim }, sash: '#e9e4d8', old: true });
const render = (wall: string, sash: string, base = '#77746f'): Style => ({ wall: { kind: 'render', colour: wall }, base: { kind: 'plaster', colour: base }, trim: { kind: 'plaster', colour: wall }, sash, old: false });
const CITY: readonly Style[] = [
  plaster('#d2b683', '#e4dac4'), plaster('#cfa287', '#e6dccb', '#a8988a'), plaster('#ddd3bd', '#efe9da', '#b0a797'), plaster('#b4b59f', '#dedbc9', '#9d998b'),
  brick('#8c5645', '#9d9186', '#d8cfbd'), brick('#a3714f', '#a99b8b', '#ded4c1'), plaster('#c6b69c', '#e5dcca', '#9f9585', '#4a4036'), plaster('#d9c7a8', '#ece4d2', '#a5998a'),
];
/** A small house's front door: green, blue, red, oak or near black. */
const DOORS = ['#33503f', '#2f4560', '#7c3229', '#6b4a2b', '#2c2c2e'] as const;
/** On a long street wall there is another way in about every so many metres. */
const STAIR_M = 18;
const NEWER: readonly Style[] = [render('#d8d2c4', '#3b3f42'), render('#c9b9a0', '#e8e4da'), render('#e2ddd2', '#5b4a3a'), { ...brick('#7f5a4c', '#8d837a', '#c9c2b4'), old: false }];
const round2 = (v: number) => Math.round(v * 100) / 100;

/** What the two brick swatches are painted with: the light lifts a wall a long way, so the brick itself is deeper than its swatch. */
const BRICK_PAINT: Record<string, string> = { '#8c4a38': '#722415', '#6f5040': '#5a3828' };

/** The style in the colour the owner said the walls are (docs/BUILDING.md "Saving your place"): bricks for a brick colour. */
function painted(s: Style, colour: string): Style {
  const bricks = HOUSE_COLOURS.some((c) => c.brick && c.hex === colour);
  const wall: HouseMaterial = bricks ? { kind: 'brick', colour: BRICK_PAINT[colour] ?? colour, joint: '#8a766c' } : { kind: s.old ? 'plaster' : 'render', colour };
  // A newer house has its trim in the wall's own colour.
  return { ...s, wall, trim: s.old ? (bricks ? { kind: 'plaster', colour: '#d8cfbd' } : s.trim) : { kind: 'plaster', colour } };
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

/** A tower's floors in lists no longer than a house file takes (lib/house-spec.ts): the same things, in more than one. */
const inLists = (z: number[], most: number) => Array.from({ length: Math.ceil(z.length / most) }, (_, i) => z.slice(i * most, (i + 1) * most));

/** `toward`: the way (plan x, z) the first view looks from; the front door goes on the wall it sees best. */
export function autoHouse(b: Building, toward: P2 = [0, 1]): HouseSpec {
  const h = buildingHeights(b), seed = buildingSeed(b.footprint), pick = (n: number, of: number) => hash32(seed, n) % of;
  const outline = tidyRing(b.footprint, true), holes = (b.holes ?? []).map((r) => tidyRing(r, false)).filter((r) => r.length >= 3 && Math.abs(houseArea2(r)) > 4);
  const zero = h.ground, z = (y: number) => round2(y - zero);
  // Where one stands on each floor: its slab's thickness over the line buildingHeights counts from.
  const floors = Array.from({ length: b.levels }, (_, i) => round2(SLAB_M + (i === 0 ? 0 : h.groundFloor + (i - 1) * b.levelHeight)));
  const top = z(h.eaves), line = floors[1] ?? top, area = Math.abs(houseArea2(outline)) / 2, small = b.levels <= 2 && area < 320, tower = b.levels >= 9;
  const chosen = tower ? NEWER[pick(1, NEWER.length)]! : small ? CITY[pick(1, CITY.length)]! : pick(2, 5) === 0 ? NEWER[pick(1, NEWER.length)]! : CITY[pick(1, CITY.length)]!;
  const style = b.colour ? painted(chosen, b.colour) : chosen;
  const old = style.old && !small, edges = houseEdges({ outline, holes });

  // The front door: where the plain rules put it (lib/facade.ts), found again on the tidied outline.
  const f = facadeOf(outline.map(([x, y]): P2 => [x, -y]), [], toward), door = f.entrance ? f.edges[f.entrance.edge]! : null;
  const doorEdge = door ? edges.findIndex((e) => e.ring === 0 && Math.hypot((e.a[0] + e.b[0] - door.a[0] - door.b[0]) / 2, (e.a[1] + e.b[1] + door.a[1] + door.b[1]) / 2) < 0.05) : -1;
  const shops = b.levels >= 4 && old && pick(3, 3) > 0;

  // One column of windows per bay, but never more than the graphics card should draw.
  const columns = edges.reduce((n, e) => n + windowBays(e.length), 0), every = Math.max(1, Math.ceil((columns * b.levels) / 1500)), rich = columns * b.levels < 700 && old;
  const lh = b.levelHeight, sill = small || old ? 0.8 : 0.7, high = Math.min(old ? 1.72 : 1.5, lh - 1.15), wide = old ? 1.2 : tower ? 1.9 : 1.55;
  const around = rich ? { material: 'trim', width: 0.13, out: 0.045 } : small ? { material: 'trim', width: 0.1, out: 0.025 } : undefined, windowsill = { material: rich ? 'trim' : 'cap', out: 0.07, height: rich ? 0.09 : 0.05 };
  // How the windows are divided: a bar high up, many small panes (not on a big block: too much to draw), or three sashes.
  const panes = columns * b.levels < 150 ? pick(16, 3) : 0;
  const glazing: Partial<HouseWindow> = old || small ? (panes === 1 ? { bars: [1, 3] } : panes === 2 && small ? { bars: [2, 3] } : { transom: round2(high * 0.68) }) : panes === 2 && wide >= 1.5 ? { parts: 3 } : {};
  const flowers = small && pick(17, 2) === 0 ? { flowers: { box: 'iron', leaves: 'leaves', bloom: 'bloom' } } : {};
  const main: HouseWindow = { kind: 'window', width: wide, height: high, parts: 2, colour: style.sash, reveal: 0.15, sill: windowsill, ...glazing, ...(around ? { surround: around } : {}) };
  const gf = h.groundFloor, lowSill = b.levels > 2 ? 1.15 : 0.85, lowHigh = Math.max(0.8, Math.min(1.75, gf - lowSill - 0.75));
  const doorHigh = Math.min(old ? 2.75 : 2.4, gf - 0.45);
  // Over the front door, never more than there is room for: a small house has a lamp, a little roof or a gable (that one, and on one floor
  // the lamp, would run into the eaves), a rich old front a hood.
  const over = pick(19, 3), lamp = small && over === 0 && (b.levels > 1 || gf - doorHigh >= 0.55);
  const doorTop = small ? (lamp ? undefined : over === 2 && b.levels > 1 ? 'gable' : over === 0 ? 'key' : 'hood') : rich ? 'hood' : undefined;
  const types: Record<string, HouseWindow> = {
    main, slim: { ...main, width: 0.8, parts: 1 },
    first: rich ? { ...main, surround: { material: 'trim', width: 0.15, out: 0.06, top: pick(4, 2) ? 'hood' : 'gable' } } : main,
    low: { kind: 'window', width: Math.min(wide, 1.25), height: lowHigh, parts: 2, colour: style.sash, reveal: 0.2, sill: windowsill, ...(old ? { transom: round2(lowHigh * 0.68) } : {}), ...(small ? { surround: around } : {}) },
    lowslim: { kind: 'window', width: 0.75, height: lowHigh, parts: 1, colour: style.sash, reveal: 0.2, sill: windowsill },
    shop: { kind: 'shop', width: 2.1, height: Math.max(1.4, gf - 1.45), parts: 2, transom: round2(Math.max(1.4, gf - 1.45) * 0.74), colour: '#2f3b37', reveal: 0.25, sill: { material: 'base', out: 0.05, height: 0.1 } },
    door: {
      kind: 'door', width: small ? 1.1 : 1.55, height: doorHigh, parts: small ? 1 : 2, transom: round2(doorHigh - (small ? 0.45 : 0.55)), ...(small ? {} : { bars: [1, 3] as HousePoint }), colour: small ? DOORS[pick(18, DOORS.length)]! : old ? '#4b3322' : '#2f3b3f', reveal: 0.3, ...(lamp ? { lamp: 'iron' } : {}),
      surround: { material: 'trim', width: small ? 0.14 : 0.2, out: 0.08, ...(doorTop ? { top: doorTop } : {}) },
    },
  };
  // The other stairs' doors are the front door's colour, in a plainer frame and without its bars.
  types.stair = { kind: 'door', width: 1.25, height: doorHigh, parts: 1, transom: round2(doorHigh - 0.5), colour: types.door!.colour!, reveal: 0.25, surround: { material: 'trim', width: 0.14, out: 0.05 } };
  if (flowers.flowers) types.boxed = { ...main, ...flowers };
  // A small house has a second, plain door at its back.
  const faces = (i: number): P2 => { const e = edges[i]!; return [(e.b[1] - e.a[1]) / (e.length || 1), (e.a[0] - e.b[0]) / (e.length || 1)]; };
  const behind = small && doorEdge >= 0 ? edges.map((_, i) => i).filter((i) => edges[i]!.ring === 0 && i !== doorEdge && windowBays(edges[i]!.length) >= 2 && faces(i)[0] * faces(doorEdge)[0] + faces(i)[1] * faces(doorEdge)[1] < -0.7).sort((i, j) => edges[j]!.length - edges[i]!.length)[0] ?? -1 : -1;
  if (behind >= 0) types.back = { kind: 'door', width: 0.95, height: Math.min(2.15, gf - 0.45), parts: 1, colour: types.door!.colour!, reveal: 0.2 };
  // What an old front is dressed with: bay windows (two, or one in the middle), a balcony over the door, arches at the top.
  const dressed = rich && b.levels >= 4, bays = dressed ? pick(7, 5) : 0, arches = dressed && pick(8, 2) > 0, topFloor = floors.length - 1, tall = round2(high + sill - 0.1);
  if (arches) types.top = { ...main, head: 'segment', rise: 0.16 };
  types.french = { ...main, height: tall, transom: round2(tall * 0.76), ...(around ? { surround: { ...around, top: 'hood' as const } } : {}) };
  const slant = Math.hypot(0.55, 0.75), bayTop = topFloor > 1 ? round2(floors[topFloor - 1]! + sill + high + 0.32) : 0;
  const bay = (x: number, W: number): HouseBay => {
    const middle = W - 1.1, name = `bay${Math.round(middle * 100)}`, zs = floors.slice(1, topFloor).map((v) => round2(v + sill));
    types[name] = { ...main, width: round2(Math.min(1.7, middle - 0.36)), surround: { material: 'trim', width: 0.09, out: 0.03 } };
    types.bayside = { ...main, width: 0.58, parts: 1, surround: { material: 'trim', width: 0.08, out: 0.03 } };
    const face = (window: string, wide: number): HouseFace => ({ walls: [{ to: round2(zs[0]! - 0.12), material: 'trim' }, { material: 'wall' }], panels: zs.slice(1).map((v) => ({ x: [0.1, round2(wide - 0.1)], z: [round2(v - 0.72), round2(v - 0.14)], material: 'trim' })), windows: [{ window, x: [round2(wide / 2)], z: zs }] });
    return { x: [round2(x - W / 2), round2(x + W / 2)], z: [round2(line + 0.06), bayTop], out: 0.75, shape: 'canted', cant: 0.55, faces: [face('bayside', slant), face(name, middle), face('bayside', slant)], foot: { material: 'trim', down: 0.55 }, roof: { material: 'bay', rise: 0.5 } };
  };
  // Pictures only for what is used.
  const fronts = edges.map((e, i): HouseFront => {
    const n = windowBays(e.length), w = n ? e.length / n : 0, out: HouseGrid[] = [], front: Pick<HouseFront, 'bays' | 'balconies'> = {};
    const xs = Array.from({ length: n }, (_, k) => round2((k + 0.5) * w)).filter((_, k) => k % every === Math.floor(every / 2) % Math.max(1, Math.min(every, n)));
    const fits = (t: string) => { const q = types[t]!, need = q.width + 2 * (q.surround?.width ?? 0.06) + 0.3; return w >= need; };
    if (xs.length) {
      const upper = floors.slice(1).map((v) => round2(v + sill)), t = fits('main') ? 'main' : fits('slim') ? 'slim' : null;
      const inStreet = e.ring === 0, dx = i === doorEdge ? round2((Math.floor(n / 2) + 0.5) * w) : null;
      if (t && upper.length) {
        const first = t === 'main' && inStreet && rich && fits('first') && lh > sill + high + 0.55;
        // Bay windows: never so wide that they touch the windows beside them, and none over the door.
        const W = round2(Math.min(3.1, 2 * w - wide - 0.7)), spots = !bays || !inStreet || t !== 'main' || n < 5 || W < 2.3 || every > 1 ? [] : bays < 4 && n >= 6 ? [1, n - 2] : n % 2 ? [(n - 1) / 2] : [];
        const at = spots.map((k) => xs[k]!).filter((x) => dx === null || Math.abs(x - dx) > W / 2 + 0.6);
        front.bays = at.map((x) => bay(x, W));
        // A balcony over the front door; in a newer house a column of them at every third window.
        const over = dressed && dx !== null && t === 'main' && !at.some((x) => Math.abs(x - dx) < W) ? xs.filter((x) => Math.abs(x - dx) < 0.1) : [];
        const stack = !old && !small && t === 'main' && n >= 4 && w > 2.6 && every === 1 ? xs.filter((_, k) => k % 3 === 1) : [];
        // The one over the door is as wide as its wall lets it: on a wall of one or two windows the door stands near a corner.
        const half = (x: number) => Math.min(1.2, Math.floor((Math.min(x, e.length - x) - 0.05) * 100) / 100);
        front.balconies = [
          ...over.map((x) => ({ x: [round2(x - half(x)), round2(x + half(x))] as [number, number], z: [round2(line + 0.06)], out: 0.85, slab: { material: 'trim', thick: 0.16 }, rail: { kind: 'bars' as const, material: 'iron', height: 1 } })),
          ...stack.flatMap((x) => inLists(floors.slice(1).map((v) => round2(v + 0.02)), 60).map((z) => ({ x: [round2(x - 1.25), round2(x + 1.25)] as [number, number], z, out: 1.3, slab: { material: 'cap', thick: 0.16 }, rail: { kind: 'sheet' as const, material: 'balcony', height: 1.02 } }))),
        ];
        // Every floor's windows, then rows that are alike as one grid.
        const rows = new Map<string, HouseGrid>();
        const put = (window: string, x: number[], z: number) => { const key = `${window} ${x}`, was = rows.get(key); if (!x.length) return; if (was) was.z.push(z); else rows.set(key, { window, x, z: [z] }); };
        upper.forEach((z, i) => {
          const top = i === upper.length - 1, tallHere = i === 0 ? [...over, ...stack] : stack;
          const kind = first && i === 0 ? 'first' : top && arches && inStreet && t === 'main' ? 'top' : t === 'main' && flowers.flowers && i === 0 ? 'boxed' : t;
          put(kind, xs.filter((x) => !tallHere.includes(x) && (top || !at.includes(x))), z);
          put('french', tallHere, round2(z - sill + 0.1));
        });
        out.push(...[...rows.values()].flatMap((r) => inLists(r.z, 100).map((z) => ({ ...r, z }))));
      }
      // The ways in on this wall: the front door, and on a long block a door for every further stair.
      const doors = dx !== null && w >= 1.9 ? [dx] : [];
      if (dx !== null && !small && b.levels >= 3 && w >= 1.9 && e.length >= STAIR_M * 1.5) {
        const stairs = Math.round(e.length / STAIR_M);
        for (let k = 0; k < stairs; k++) { const x = round2((Math.floor(((k + 0.5) * n) / stairs) + 0.5) * w); if (doors.every((d) => Math.abs(d - x) > STAIR_M * 0.6)) doors.push(x); }
      }
      const back = i === behind && w >= 1.9 ? round2((n - 0.5) * w) : null, ways = back === null ? doors : [back];
      const ground = xs.filter((x) => ways.every((d) => Math.abs(x - d) > 0.1)), shop = shops && inStreet && e.length > 9 && w >= 2.6;
      const low = shop ? 'shop' : fits('low') ? 'low' : fits('lowslim') ? 'lowslim' : null;
      if (low && ground.length) out.push({ window: low, x: ground, z: [shop ? 0.55 : small ? 0.85 : lowSill] });
      if (back !== null) out.push({ window: 'back', x: [back], z: [0.03] });
      else if (doors.length) {
        out.push({ window: 'door', x: [doors[0]!], z: [0.03] });
        if (doors.length > 1) out.push({ window: 'stair', x: doors.slice(1).sort((p, q) => p - q), z: [0.03] });
      }
    }
    const plain = e.ring > 0;
    return { edges: [i], walls: small ? [{ to: 0.45, material: 'base' }, { material: 'wall' }] : b.levels > 1 ? [{ to: plain ? 0.6 : round2(line - 0.27), material: 'base' }, { material: 'wall' }] : [{ to: 0.45, material: 'base' }, { material: 'wall' }], ...(out.length ? { windows: out } : {}), ...(front.bays?.length ? { bays: front.bays } : {}), ...(front.balconies?.length ? { balconies: front.balconies } : {}) };
  });

  const all = edges.map((_, i) => i), streets = all.filter((i) => edges[i]!.ring === 0), trims: HouseTrim[] = [];
  if (b.levels > 1 && !small) trims.push({ z: round2(line - 0.3), profile: old ? [[0, 0], [0.06, 0.05], [0.06, 0.17], [0.13, 0.24], [0.13, 0.3], [0, 0.35]] : [[0, 0], [0.03, 0], [0.03, 0.12], [0, 0.14]], material: 'trim', edges: streets });
  // A thin line under the top floor's windows.
  if (dressed && topFloor > 1 && pick(9, 2)) trims.push({ z: round2(floors[topFloor]! + sill - 0.24), profile: [[0, 0], [0.05, 0.03], [0.05, 0.1], [0, 0.13]], material: 'trim', edges: streets, round: true });
  // The roof the map says: a pitched one round a courtyard too, when its wings are deep enough to carry one.
  const flat = b.roof !== 'pitched' || (holes.length > 0 && roofRoom([outline, ...holes], () => true) < 1.5);
  if (old) trims.push({ z: round2(top - 0.42), profile: [[0, 0], [0.05, 0.05], [0.05, 0.16], [0.2, 0.3], [0.3, 0.36], [0.3, 0.46], [0, 0.52]], material: 'trim', edges: streets, ...(rich ? { blocks: { every: 0.6, width: 0.17, height: 0.14, out: 0.2, z: 0.14, material: 'trim' } } : {}) });
  const rise = z(h.top) - top, deep = flat ? 0 : roofRoom([outline, ...holes], () => true, Math.max(1, rise / Math.tan((34 * Math.PI) / 180)));
  const roofTile: HouseMaterial = small || pick(5, 2) ? { kind: 'tiles', colour: ['#8f5642', '#7d4a3b', '#5a5450'][pick(6, 3)]! } : { kind: 'seam', colour: ['#454340', '#5f5c57', '#7f9384'][pick(6, 3)]! };

  // A plain oblong under a pitched roof has a gable at each end, as most have; anything else a roof that slopes on every side.
  const gables = !flat && edges.length === 4 && pick(10, 4) > 0 ? (edges[0]!.length >= edges[1]!.length ? [0, 2] : [1, 3]) : null;
  const pitch = !flat && b.levels >= 3 && old && deep > 3.2 ? all.filter((i) => (gables?.includes(i) ?? true) && edges[i]!.length > 8) : [];
  if (pitch.length) types.dormer = { kind: 'window', width: 0.95, height: 1.1, parts: 2, colour: style.sash, reveal: 0.06 };
  const dormers = pitch.map((i) => { const e = edges[i]!, n = windowBays(e.length); return { edge: i, x: Array.from({ length: n }, (_, k) => round2(((k + 0.5) * e.length) / n)).filter((x, k) => k % 2 === 1 && x > 3 && x < e.length - 3), z: round2(top + 0.75), window: 'dormer', width: 1.35, height: 1.35, back: 0.75, deep: 2.6, material: 'cap', roof: 'slope', top: (pick(11, 2) ? 'gable' : 'flat') as 'gable' | 'flat' }; }).filter((d) => d.x.length);

  // A house file holds so many windows and no more (lib/house-spec.ts). A tower of very many floors and walls would
  // have more, each wall keeping a column of them: its narrowest walls are left blank until the rest fit. Walls within
  // half a metre count as one width, and among those every other one goes first, then every other one of what is left,
  // and so on, so that a round tower has no blind side. Never the wall with the front door.
  const held = (f: HouseFront) => (f.windows ?? []).reduce((n, g) => n + g.x.length * g.z.length, 0);
  let tooMany = fronts.reduce((n, f) => n + held(f), 0) + dormers.reduce((n, d) => n + d.x.length, 0) - HOUSE_LIMITS.openings;
  const narrowFirst = all.filter((i) => i !== doorEdge).sort((i, j) => edges[i]!.length - edges[j]!.length), width: number[] = [];
  let from = -1;
  for (const i of narrowFirst) { if (edges[i]!.length > from + 0.5) from = edges[i]!.length; width[i] = from; }
  const turn = (i: number) => i & -i || edges.length; // odd walls 1, then 2, 4, 8 ..., the first wall last
  for (const i of narrowFirst.sort((i, j) => width[i]! - width[j]! || turn(i) - turn(j) || i - j)) {
    if (tooMany <= 0) break;
    tooMany -= held(fronts[i]!);
    delete fronts[i]!.windows;
  }

  const things: NonNullable<HouseSpec['bodies'][number]['things']> = [];
  // A few chimneys and boxes on the roof's middle, well inside the walls. A real house's flat roof stays bare: its
  // photo from above shows what really stands on it.
  const spots = (n: number, clear: number) => {
    const x0 = Math.min(...outline.map((p) => p[0])), x1 = Math.max(...outline.map((p) => p[0])), y0 = Math.min(...outline.map((p) => p[1])), y1 = Math.max(...outline.map((p) => p[1])), found: HousePoint[] = [];
    for (let k = 0; k < 90 && found.length < n; k++) {
      const p: HousePoint = [round2(x0 + ((hash32(seed, 40 + k, 1) % 997) / 997) * (x1 - x0)), round2(y0 + ((hash32(seed, 40 + k, 2) % 997) / 997) * (y1 - y0))];
      const far = edges.every((e) => { const t = Math.max(0, Math.min(1, ((p[0] - e.a[0]) * (e.b[0] - e.a[0]) + (p[1] - e.a[1]) * (e.b[1] - e.a[1])) / (e.length * e.length || 1))); return Math.hypot(p[0] - e.a[0] - t * (e.b[0] - e.a[0]), p[1] - e.a[1] - t * (e.b[1] - e.a[1])) > clear; });
      if (far && pointInRing(p, outline) && !holes.some((q) => pointInRing(p, q)) && found.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 4)) found.push(p);
    }
    return found;
  };
  if (!flat || !b.osmId) spots(small ? 1 : Math.min(8, 2 + Math.round(area / 160)), small ? 1.6 : 2.4).forEach((at, i) => things.push(
    old || small || !flat ? { kind: 'chimney', at, size: small ? [0.75, 0.6, 1.3] : [i % 2 ? 0.75 : 1.8, i % 2 ? 1.8 : 0.75, 1.35], material: 'chimney', cap: 'cap', pot: 'pot' }
      : i % 3 === 0 ? { kind: 'box', at, size: [2.6, 2.2, 1.9], material: 'wall', cap: 'cap' } : { kind: 'cowl', at, size: [0.55, 0.55, 0.9], material: 'cap' }));

  const pipes = small ? [] : streets.filter((i) => edges[i]!.length > 6 && !(fronts[i]!.windows ?? []).some((g) => g.x.some((x) => x - types[g.window]!.width / 2 < 0.5))).map((edge) => ({ edge, x: 0.28, z: [0.3, round2(top - 0.5)] as [number, number], material: 'cap' })).slice(0, 80); // (as many as a house file takes)

  return {
    version: HOUSE_VERSION,
    frame: { on: 'plan', at: [0, 0], turn: 0 },
    ground: 0,
    materials: {
      wall: style.wall, base: small ? { kind: 'ashlar', colour: '#8f8a82' } : style.base, trim: style.trim,
      lid: { kind: 'felt', colour: '#5d5b57' }, slope: roofTile, cap: { kind: 'plain', colour: old ? '#5f5b54' : '#7d7a74', rough: 0.8 }, bay: { kind: 'seam', colour: pick(12, 2) ? '#87988a' : '#625e57', rough: 0.8 }, iron: { kind: 'plain', colour: '#24272a', rough: 0.5 },
      pot: { kind: 'plain', colour: '#6f4a3b', rough: 0.9 },
      ...(flowers.flowers ? { leaves: { kind: 'plain' as const, colour: '#4d6b38', rough: 0.9 }, bloom: { kind: 'plain' as const, colour: ['#b8413a', '#d9a62e', '#c76b8e', '#e8e2d4'][pick(20, 4)]!, rough: 0.8 } } : {}),
      chimney: { kind: 'brick', colour: '#86584a', joint: '#a0968a' },
      balcony: { kind: 'plain', colour: style.old ? '#24272a' : ['#8d9a94', '#b9b1a2', '#6b5647'][pick(13, 3)]!, rough: 0.7 },
    },
    windows: types,
    bodies: [{
      name: 'house', outline, ...(holes.length ? { holes } : {}), foot: -0.6, top, floors, fronts, ...(trims.length ? { trims } : {}), ...(dressed && pick(14, 3) ? { quoins: [{ edges: streets.filter((i) => edges[i]!.length > 4), material: 'trim', z: [round2(line + 0.06), round2(top - 0.46)], long: 0.6, short: 0.38, height: 0.38, out: 0.03 }] } : {}),
      ...(pipes.length ? { pipes } : {}),
      roof: flat ? { material: 'lid', parapet: { height: PARAPET_M, thick: PARAPET_T, material: 'wall', cap: 'cap' } }
        : { material: 'lid', slopes: [{ in: round2(Math.max(0.5, deep * 0.985)), up: round2(rise - EAVES_M), material: 'slope' }], eaves: 0.35, ...(gables ? { edges: gables, gable: 'wall' } : {}), ...(dormers.length ? { dormers } : {}) },
      ...(things.length ? { things } : {}),
    }],
    home: { body: 0, floor: b.floor },
  };
}
