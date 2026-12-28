/**
 * The demo home's house (docs/BUILDING.md "The demo house"): a made-up block of about 1900 round a courtyard, on the
 * demo building's outline (providers/demo.ts DEMO_BUILDING). It is nobody's real house. Three parts:
 *
 * - the front house on the main street and the side street: ochre plaster, shops, bay windows, an iron balcony, lower
 *   than the rest, so from the air and from the home itself one looks over its roof and sees the sky;
 * - the yard house at the back, six floors: a wing with the home on its third floor, and its stairs beside it. The
 *   living room and the kitchen look into the yard; every window of the home has its opening here, on every floor;
 * - a low gate house in the corner between them.
 *
 * Outlines are drawn on the home's own plan: x as there, y up it (the plan's -z). The body's edges are named below.
 */
import type { Building } from '../../../../shared/contract';
import { outlineSize } from '../../lib/building';
import type { HouseBalcony, HouseFace, HouseGrid, HouseSpec, HouseTrim, HouseWindow } from '../../lib/house-spec';

/** Each floor over the pavement: the ground floor lies a step or two up (the same heights as lib/building.ts buildingHeights). */
const FLOORS = [0.34, 4.24, 7.24, 10.24, 13.24, 16.24];
/** Where the walls of the yard house and of the lower front house end. */
const TOP = 16.69, FRONT_TOP = 10.69;
/** The front house's sills, over its shops. */
const SILLS = [4.9, 8.1];
/** The upstairs floors of the yard house: all alike. */
const UP = FLOORS.slice(1, 5);
/** The home's own windows sit this high over their floor (the demo layout's), and so do the neighbours' over and under it. */
const LOW = 0.45, HIGH = 1.1, BATH = 1.4;
const on = (over: number, floors = UP) => floors.map((z) => Math.round((z + over) * 100) / 100);

const cornice = (top: number, edges: number[]): HouseTrim => ({
  z: top - 0.8, profile: [[0, 0], [0.06, 0.05], [0.06, 0.3], [0.2, 0.42], [0.42, 0.52], [0.46, 0.6], [0.46, 0.74], [0.5, 0.8], [0, 0.9]], material: 'cream', edges,
  blocks: { every: 0.62, width: 0.2, height: 0.24, out: 0.36, z: 0.24, material: 'cream' },
});
const course = (z: number, out: number, h: number, edges: number[], material = 'cream'): HouseTrim => ({ z, profile: [[0, 0], [out * 0.5, h * 0.15], [out * 0.5, h * 0.55], [out, h * 0.7], [out, h * 0.92], [0, h * 1.08]], material, edges });
const plinth = (edges: number[]): HouseTrim => ({ z: 0.5, profile: [[0.05, -1], [0.05, 0.02], [0, 0.08]], material: 'granite', edges });

const street = [{ to: 0.55, material: 'granite' }, { to: 3.96, material: 'blocks' }, { material: 'ochre' }];
const yardWalls = [{ to: 0.7, material: 'stone' }, { material: 'yard' }];
/** The front house's rows: grand over the shops, arched under the roof. */
const rows = (x: number[], skip: number[] = []): HouseGrid[] => [{ window: 'grand', x: x.filter((v) => !skip.includes(v)), z: [SILLS[0]!] }, { window: 'arched', x, z: [SILLS[1]!] }];
const bayFace = (wide: number): HouseFace => ({
  walls: [{ to: 4.8, material: 'cream' }, { material: 'ochre' }],
  windows: [{ window: wide > 1.6 ? 'bay' : 'bayside', x: [wide / 2], z: [SILLS[0]!] }],
});
const slant = Math.hypot(0.75, 0.85);
const bay = (x: number) => ({
  x: [x - 1.8, x + 1.8] as [number, number], z: [4.29, 7.05] as [number, number], out: 0.85, shape: 'canted' as const, cant: 0.75,
  faces: [bayFace(slant), bayFace(2.1), bayFace(slant)], foot: { material: 'cream', down: 0.62 }, roof: { material: 'copper', rise: 0.62 },
});
/** A yard side of the front house: plain, with a door or two. */
const back = (x: number[], doors: number[] = [], ground = x): HouseFace => ({
  walls: [{ to: 0.7, material: 'stone' }, { to: 6.94, material: 'scored' }, { material: 'yard' }],
  windows: [{ window: 'plain', x: ground.filter((v) => !doors.includes(v)), z: [1.45] }, { window: 'plain', x, z: SILLS.map((z) => z + 0.12) }, ...(doors.length ? [{ window: 'yarddoor', x: doors, z: [0.05] }] : [])],
});
const balcony = (x: [number, number], z: number[]): HouseBalcony => ({ x, z, out: 1.3, slab: { material: 'slab', thick: 0.16 }, rail: { kind: 'bars', material: 'iron', height: 1.05 } });
const dormers = (edge: number, x: number[], top: number, round = true) => ({
  edge, x, z: top + 0.28, window: 'dormer', width: 1.35, height: 1.5, back: 0.42, deep: 1.7, material: 'dormer', roof: 'roof', top: round ? 'round' as const : 'flat' as const,
});
const slopes = [{ in: 0.3, up: 0.06, material: 'roof' }, { in: 1.1, up: 2.5, material: 'roof' }, { in: 1.45, up: 0.55, material: 'roof' }];
/** The front house's roof is lower and its dormers small: from the home's windows one sees over it to the sky. */
const FRONT_SLOPES = [{ in: 0.3, up: 0.06, material: 'sheet' }, { in: 0.8, up: 1.66, material: 'sheet' }, { in: 1.75, up: 0.3, material: 'sheet' }];
const small = (edge: number, x: number[]) => ({ ...dormers(edge, x, FRONT_TOP, false), z: FRONT_TOP + 0.08, window: 'attic', width: 1.2, height: 1.24, back: 0.2, deep: 1.9, material: 'sheetside', roof: 'sheet', top: 'gable' as const });
/** A window of the yard house: its stone band is plain, or has a hood on the first floor. */
const flat = (width: number, height: number, parts: number, hood = false): HouseWindow => ({
  kind: 'window', width, height, parts, ...(height > 1.2 ? { transom: Math.round(height * 68) / 100 } : {}), colour: '#ece6d8', reveal: 0.22,
  surround: { material: 'cream', width: 0.12, out: 0.045, ...(hood ? { top: 'hood' as const } : {}) }, sill: { material: 'cream', out: 0.12, height: 0.09 },
});

/** The front house's window axes on the main street and on the side street. */
const FRONT = [1.4, 8.5, 11, 13.6, 16, 18, 20.4, 23, 25.5, 32.6];
const SIDE = [1.5, 4.1, 6.7, 9.3, 16.7, 19.3, 21.9, 24.5];

export const DEMO_HOUSE: HouseSpec = {
  version: 1,
  // On the map, so it goes along when the home is moved or turned in Settings: north is down the demo's plan.
  frame: { on: 'map', at: [-5.2, 18], turn: 180 },
  ground: 0,
  materials: {
    ochre: { kind: 'plaster', colour: '#eed1a3' },
    cream: { kind: 'plaster', colour: '#f0eadb', rough: 0.86 },
    corner: { kind: 'plaster', colour: '#d3cab6', rough: 0.88 },
    blocks: { kind: 'blocks', colour: '#d0c5ab' },
    granite: { kind: 'granite', colour: '#625e5a' },
    stone: { kind: 'ashlar', colour: '#8f8a80' },
    yard: { kind: 'render', colour: '#eaddc6' },
    // The front house's yard side has cut joints up to its second floor, as many a plain one has.
    scored: { kind: 'blocks', colour: '#dccfb6' },
    roof: { kind: 'seam', colour: '#4d5254', rough: 0.62 },
    // The front house's roof is sheet metal too, painted the red-brown of its time and faded since.
    sheet: { kind: 'seam', colour: '#664738', rough: 0.72 },
    sheetside: { kind: 'plain', colour: '#573e35', rough: 0.75 },
    pipe: { kind: 'plain', colour: '#8b8577', rough: 0.55 },
    patch: { kind: 'render', colour: '#d9cfb8' },
    zinc: { kind: 'plain', colour: '#6d7274', rough: 0.55 },
    leaves: { kind: 'plain', colour: '#4c6636', rough: 0.9 },
    bloom: { kind: 'plain', colour: '#a8413a', rough: 0.9 },
    clay: { kind: 'plain', colour: '#7a4c38', rough: 0.9 },
    lid: { kind: 'felt', colour: '#4b4d4f' },
    copper: { kind: 'seam', colour: '#8b9a86', tile: [1.8, 1.8], rough: 0.78 },
    dormer: { kind: 'plain', colour: '#5d5e5f', rough: 0.75 },
    iron: { kind: 'plain', colour: '#1d2021', rough: 0.45 },
    slab: { kind: 'plaster', colour: '#b5ad9c' },
    brick: { kind: 'brick', colour: '#8a6352', joint: '#9a8f83' },
    // Pale letters that show at night, for a sign on the house. A house with shops has room for 26 materials of its own.
    signink: { kind: 'plain', colour: '#f3ecd8', rough: 0.6, glow: 0.5 },
    cap: { kind: 'plain', colour: '#66615a', rough: 0.8 },
    lift: { kind: 'render', colour: '#b3ab9c' },
  },
  windows: {
    grand: { kind: 'window', width: 1.2, height: 2, parts: 2, transom: 1.38, colour: '#ece6d8', reveal: 0.17, surround: { material: 'cream', width: 0.17, out: 0.07, top: 'gable' }, sill: { material: 'cream', out: 0.12, height: 0.12 }, flowers: { box: 'clay', leaves: 'leaves', bloom: 'bloom' } },
    // The yard house: as wide as the home's own windows (engine/demo-layout.json).
    w18: flat(1.8, 1.7, 3), w16: flat(1.6, 1.7, 2), w14: flat(1.4, 1.7, 2), w12: flat(1.2, 1.7, 2), w11: flat(1.1, 1.7, 2), w10: flat(1, 1.7, 2), kitchen: flat(1, 1.05, 2), side: flat(0.9, 1.05, 1), bath: flat(0.7, 0.75, 1),
    h18: flat(1.8, 1.7, 3, true), h14: flat(1.4, 1.7, 2, true), h12: flat(1.2, 1.7, 2, true),
    stairs: flat(1.1, 1.6, 2), archway: { kind: 'gate', width: 2.8, height: 2.65, head: 'segment', rise: 0.4, colour: '#1d2322', reveal: 0.4, frame: 0.07, surround: { material: 'cream', width: 0.2, out: 0.06, top: 'key' } },
    arched: { kind: 'window', width: 1.15, height: 1.55, head: 'segment', rise: 0.16, parts: 2, transom: 1.02, colour: '#ece6d8', reveal: 0.17, surround: { material: 'cream', width: 0.13, out: 0.04 }, sill: { material: 'cream', out: 0.08, height: 0.09 }, flowers: { box: 'clay', leaves: 'leaves', bloom: 'bloom' } },
    bay: { kind: 'window', width: 1.5, height: 1.9, parts: 2, transom: 1.3, colour: '#ece6d8', reveal: 0.12, surround: { material: 'cream', width: 0.09, out: 0.03 }, sill: { material: 'cream', out: 0.06, height: 0.08 } },
    bayside: { kind: 'window', width: 0.66, height: 1.9, parts: 1, transom: 1.3, colour: '#ece6d8', reveal: 0.12, surround: { material: 'cream', width: 0.08, out: 0.03 }, sill: { material: 'cream', out: 0.06, height: 0.08 } },
    shop: { kind: 'shop', width: 2.35, height: 2.7, head: 'segment', rise: 0.4, parts: 3, transom: 1.95, colour: '#2c3a34', reveal: 0.32, sill: { material: 'granite', out: 0.06, height: 0.14 } },
    portal: { kind: 'door', width: 1.9, height: 3.05, head: 'round', parts: 2, transom: 2.15, bars: [1, 3], colour: '#4a2f1c', reveal: 0.42, frame: 0.08, surround: { material: 'cream', width: 0.3, out: 0.12, top: 'key' } },
    plain: { kind: 'window', width: 1.15, height: 1.55, parts: 2, transom: 1.05, colour: '#e6e0d1', reveal: 0.3, surround: { material: 'cream', width: 0.15, out: 0.055, top: 'hood' }, sill: { material: 'slab', out: 0.13, height: 0.1 }, flowers: { box: 'clay', leaves: 'leaves', bloom: 'bloom' } },
    carport: { kind: 'garage', width: 2.7, height: 2.5, colour: '#46606e', reveal: 0.22, surround: { material: 'cream', width: 0.14, out: 0.05 } },
    yarddoor: { kind: 'door', width: 1.05, height: 2.2, parts: 1, bars: [1, 3], colour: '#3f4f47', reveal: 0.2, lamp: 'iron' },
    balcony: { kind: 'window', width: 1.3, height: 2.15, parts: 2, transom: 1.6, colour: '#e6e0d1', reveal: 0.3, surround: { material: 'cream', width: 0.15, out: 0.055, top: 'hood' }, sill: { material: 'slab', out: 0.05, height: 0.05 } },
    french: { kind: 'window', width: 1.3, height: 2.35, parts: 2, transom: 1.72, colour: '#ece6d8', reveal: 0.17, surround: { material: 'cream', width: 0.17, out: 0.07, top: 'gable' } },
    vent: { kind: 'louvre', width: 0.3, height: 0.3, colour: '#8b8577', reveal: 0.03 },
    attic: { kind: 'window', width: 0.9, height: 1.05, parts: 2, transom: 0.72, colour: '#ece6d8', reveal: 0.08, surround: { material: 'cream', width: 0.08, out: 0.03 }, sill: { material: 'sheet', out: 0.05, height: 0.05 } },
    dormer: { kind: 'window', width: 0.95, height: 1.25, parts: 2, transom: 0.86, colour: '#ece6d8', reveal: 0.09, surround: { material: 'cream', width: 0.08, out: 0.03 }, sill: { material: 'roof', out: 0.05, height: 0.05 } },
  },
  bodies: [
    {
      // Edges: 0 the back street, 1 the east street, 2 against the front house, 3 and 4 the stairs' yard sides, 5 to 7
      // the home's wing: its kitchen side, its long side to the yard, its end.
      name: 'yard-house',
      outline: [[-5.4, -4], [16.8, -4], [16.8, 14], [8.8, 14], [8.8, -0.4], [5.4, -0.4], [5.4, 4], [-5.4, 4]],
      foot: -0.6,
      top: TOP,
      floors: FLOORS,
      fronts: [
        {
          // The home's own stairs' side, seen from the air: a garage with a code panel by it, and a name over a door (made up).
          edges: [0], walls: street,
          signs: [{ text: 'Quillmoss Paper', x: 14.55, z: 3.42, size: 0.3, board: 'iron', letters: 'signink' }],
          access: [{ how: 'code', x: 19.5, z: 1.3, body: 'zinc', keys: 'iron' }],
          windows: [
            { window: 'h18', x: [2.2], z: on(LOW, UP.slice(0, 1)) }, { window: 'h14', x: [5.7], z: on(LOW, UP.slice(0, 1)) }, { window: 'h12', x: [11.9, 14.3, 16.5, 18.7, 20.9], z: on(LOW, UP.slice(0, 1)) },
            { window: 'w18', x: [2.2], z: on(LOW, UP.slice(1)) }, { window: 'w14', x: [5.7], z: on(LOW, UP.slice(1)) }, { window: 'w12', x: [11.9, 14.3, 16.5, 18.7, 20.9], z: on(LOW, UP.slice(1)) },
            { window: 'bath', x: [8.2], z: on(BATH) },
            { window: 'plain', x: [2.2, 5.7, 8.2, 14.3, 20.9], z: [1.45] }, { window: 'portal', x: [11.9], z: [0.02] }, { window: 'carport', x: [17.6], z: [0.02] },
          ],
        },
        { edges: [1], walls: street, windows: [{ window: 'h12', x: [1.6, 4.5, 7.4, 10.3, 13.2, 16.2], z: on(LOW, UP.slice(0, 1)) }, { window: 'w12', x: [1.6, 4.5, 7.4, 10.3, 13.2, 16.2], z: on(LOW, UP.slice(1)) }, { window: 'shop', x: [3, 6.8, 11, 15], z: [0.62] }] },
        {
          // Against the front house, and bare above it: a mended strip where a chimney once stood, small windows at the top.
          edges: [2], walls: yardWalls, panels: [{ x: [3.1, 4.7], z: [10.2, 16.05], material: 'patch' }],
          windows: [{ window: 'bath', x: [1.7, 6.3], z: on(BATH, [13.24]) }, { window: 'vent', x: [2.6, 5.4], z: [15.3] }],
        },
        {
          edges: [3], walls: yardWalls,
          windows: [{ window: 'w12', x: [1.7, 9.8, 12.4], z: on(LOW) }, { window: 'balcony', x: [4.4, 7.2], z: on(0.1) }, { window: 'plain', x: [1.7, 4.4, 9.8, 12.4], z: [1.45] }, { window: 'yarddoor', x: [7.2], z: [0.05] }],
          balconies: [balcony([3, 8.6], on(0.06))],
        },
        // Stairs: their windows sit between the floors.
        { edges: [4], walls: yardWalls, windows: [{ window: 'stairs', x: [1.7], z: on(1.05) }, { window: 'yarddoor', x: [1.7], z: [0.05] }] },
        { edges: [5], walls: yardWalls, windows: [{ window: 'side', x: [2.7], z: [1.45, ...on(HIGH)] }, { window: 'vent', x: [1.5], z: on(2.3) }] },
        { edges: [6], walls: yardWalls, windows: [{ window: 'kitchen', x: [1.2], z: [1.45, ...on(HIGH)] }, { window: 'w14', x: [3.6], z: [1.2, ...on(LOW)] }, { window: 'w16', x: [6.7], z: [1.2, ...on(LOW)] }, { window: 'w18', x: [9], z: [1.2, ...on(LOW)] }, { window: 'vent', x: [2.25], z: on(2.3) }] },
        { edges: [7], walls: yardWalls, windows: [{ window: 'w10', x: [4.15], z: [1.2, ...on(LOW)] }, { window: 'w11', x: [6.95], z: on(LOW) }, { window: 'vent', x: [1.9], z: on(2.35) }] },
      ],
      trims: [cornice(TOP, [0, 1]), course(16.09, 0.24, 0.5, [2, 3, 4, 5, 6, 7], 'slab'), course(3.94, 0.17, 0.32, [0, 1]), course(3.8, 0.07, 0.16, [3, 4, 5, 6, 7]), course(6.94, 0.05, 0.14, [3, 4, 5, 6, 7]), course(9.92, 0.06, 0.16, [3, 4, 5, 6, 7]), plinth([0, 1])],
      quoins: [{ edges: [0, 1], material: 'corner', z: [4.34, 15.84], long: 0.62, short: 0.4, height: 0.39, out: 0.05 }],
      pipes: [
        { edge: 0, x: 9.9, z: [0.35, 15.75], material: 'pipe' }, { edge: 1, x: 8.85, z: [0.35, 15.75], material: 'pipe' }, { edge: 2, x: 7.55, z: [10.8, 15.95], material: 'pipe' }, { edge: 3, x: 14.05, z: [0.3, 15.95], material: 'pipe' },
        { edge: 5, x: 0.4, z: [0.3, 15.95], material: 'pipe' }, { edge: 6, x: 5.12, z: [0.3, 15.95], material: 'pipe' }, { edge: 6, x: 10.45, z: [0.3, 15.95], material: 'pipe' }, { edge: 7, x: 0.45, z: [0.3, 15.95], material: 'pipe' },
      ],
      roof: { material: 'lid', slopes, dormers: [dormers(0, [2.2, 5.7, 11.9, 16.5, 20.2], TOP), dormers(1, [3, 7.4, 11.7, 16], TOP), dormers(3, [3, 7.2, 11.4], TOP, false), dormers(6, [1.9, 5.4, 8.9], TOP, false)] },
      things: [
        { kind: 'chimney', at: [-1.2, 0.2], size: [2.2, 0.75, 1.6], material: 'brick', cap: 'cap', pot: 'sheetside' },
        { kind: 'chimney', at: [12.9, 9.6], size: [0.75, 2.2, 1.5], material: 'brick', cap: 'cap', pot: 'sheetside' },
        { kind: 'box', at: [11.8, -1], size: [2.6, 2.1, 1.7], material: 'lift', cap: 'zinc' },
        { kind: 'hatch', at: [12.6, 4.6], size: [0.9, 0.9, 0.35], material: 'zinc' },
        { kind: 'cowl', at: [2.4, -0.4], size: [0.42, 0.42, 0.85], material: 'cap' },
        { kind: 'cowl', at: [13.4, 6.8], size: [0.42, 0.42, 0.85], material: 'cap' },
        { kind: 'pipe', at: [-2.9, -0.5], size: [0.16, 0.16, 0.9], material: 'cap' }, { kind: 'pipe', at: [5.2, 0.4], size: [0.14, 0.14, 0.7], material: 'cap' }, { kind: 'pipe', at: [12.4, 3], size: [0.14, 0.14, 0.7], material: 'cap' },
        { kind: 'box', at: [13.6, 1.8], size: [0.8, 1, 0.5], material: 'zinc' },
      ],
    },
    {
      // Edges: 0 its end on the back street, 1 and 2 the yard, 3 its end on the east street, 4 the main street, 5 the west street.
      name: 'front-house',
      outline: [[-17.2, -4], [-10.6, -4], [-10.6, 14], [16.8, 14], [16.8, 22], [-17.2, 22]],
      foot: -0.6,
      top: FRONT_TOP,
      floors: FLOORS.slice(0, 4),
      fronts: [
        {
          edges: [4], walls: street,
          windows: [
            { window: 'grand', x: FRONT.filter((x) => x !== 16 && x !== 18), z: [SILLS[0]!] }, { window: 'french', x: [16, 18], z: [4.32] }, { window: 'arched', x: [...FRONT, 5.1, 28.9], z: [SILLS[1]!] },
            { window: 'shop', x: [2, 6.25, 9.7, 13.05, 20.95, 24.3, 27.75, 32], z: [0.62] }, { window: 'portal', x: [17], z: [0.02] },
          ],
          bays: [bay(5.1), bay(28.9)],
          balconies: [{ x: [14.75, 19.25], z: [4.3], out: 0.95, slab: { material: 'cream', thick: 0.17 }, rail: { kind: 'bars', material: 'iron', height: 1 } }],
        },
        { edges: [5], walls: street, windows: [...rows([...SIDE, 13], [13]), { window: 'shop', x: [3, 6.4, 13, 19.6, 22.9], z: [0.62] }], bays: [bay(13)] },
        { edges: [3], walls: street, windows: [...rows([1.5, 4, 6.5]), { window: 'shop', x: [2.1, 5.9], z: [0.62] }] },
        { edges: [0], walls: street, windows: [...rows([1.7, 4.9]), { window: 'plain', x: [1.7, 4.9], z: [1.45] }] },
        { edges: [1], ...back([1.7, 4.9, 8.1, 11.3, 14.5], [8.1], [4.9, 8.1, 11.3, 14.5]) },
        {
          edges: [2], ...back([1.6, 4.4, 10, 15.6, 18], [10], [1.6, 4.4, 7.2, 10, 12.8, 15.6, 18]),
          windows: [...back([1.6, 4.4, 10, 15.6, 18], [10], [1.6, 4.4, 7.2, 10, 12.8, 15.6, 18]).windows!, { window: 'balcony', x: [7.2, 12.8], z: [4.34, 7.34] }],
          balconies: [balcony([6, 8.4], [4.3, 7.3]), balcony([11.6, 14], [4.3, 7.3])],
        },
      ],
      trims: [cornice(FRONT_TOP, [0, 3, 4, 5]), course(FRONT_TOP - 0.6, 0.24, 0.5, [1, 2], 'slab'), course(3.8, 0.07, 0.16, [1, 2]), course(6.94, 0.09, 0.24, [1, 2]), course(3.94, 0.17, 0.32, [0, 3, 4, 5]), plinth([0, 3, 4, 5])],
      quoins: [{ edges: [0, 3, 4, 5], material: 'corner', z: [4.34, FRONT_TOP - 0.85], long: 0.62, short: 0.4, height: 0.39, out: 0.05 }],
      pipes: [
        { edge: 4, x: 7.54, z: [0.35, 9.75], material: 'pipe' }, { edge: 4, x: 26.46, z: [0.35, 9.75], material: 'pipe' }, { edge: 5, x: 7.95, z: [0.35, 9.75], material: 'pipe' }, { edge: 5, x: 18.05, z: [0.35, 9.75], material: 'pipe' },
        { edge: 1, x: 12.9, z: [0.3, 9.95], material: 'pipe' }, { edge: 2, x: 8.9, z: [0.3, 9.95], material: 'pipe' }, { edge: 2, x: 19.4, z: [0.3, 9.95], material: 'pipe' },
      ],
      roof: { material: 'lid', slopes: FRONT_SLOPES, dormers: [small(4, [1.9, 5.1, 8.5, 12.3, 17, 21.7, 25.5, 28.9, 32.1]), small(5, [2.6, 6.2, 9.6, 13, 16.4, 19.8, 23.4]), small(2, [4.4, 10, 15.6]), small(1, [6.5, 12.9])] },
      things: [
        { kind: 'chimney', at: [-7.4, 18.2], size: [2.2, 0.75, 1.5], material: 'brick', cap: 'cap', pot: 'sheetside' },
        { kind: 'chimney', at: [3.4, 18], size: [2.6, 0.75, 1.6], material: 'brick', cap: 'cap', pot: 'sheetside' },
        { kind: 'chimney', at: [12.6, 18.2], size: [2.2, 0.75, 1.5], material: 'brick', cap: 'cap', pot: 'sheetside' },
        { kind: 'chimney', at: [-13.9, 5], size: [0.75, 2, 1.5], material: 'brick', cap: 'cap', pot: 'sheetside' },
        { kind: 'hatch', at: [-1.6, 18.4], size: [0.8, 0.8, 0.3], material: 'zinc' },
        { kind: 'cowl', at: [8.2, 18.2], size: [0.42, 0.42, 0.85], material: 'cap' },
        { kind: 'cowl', at: [-13.8, 11], size: [0.42, 0.42, 0.85], material: 'cap' },
        { kind: 'pipe', at: [0.6, 18.1], size: [0.16, 0.16, 0.9], material: 'cap' }, { kind: 'pipe', at: [-10.4, 17.4], size: [0.14, 0.14, 0.7], material: 'cap' }, { kind: 'pipe', at: [-14.6, 8.2], size: [0.14, 0.14, 0.7], material: 'cap' },
        // The sweep's walkway along the back of the ridge, clear of all that stands there; an air box, a hatch and a vent.
        { kind: 'walkway', at: [2.6, 17.14], size: [16, 0.36, 0.24], material: 'zinc' },
        { kind: 'box', at: [10, 18.6], size: [0.95, 0.75, 0.5], material: 'zinc', cap: 'zinc' }, { kind: 'hatch', at: [-4.6, 18.5], size: [0.8, 0.8, 0.3], material: 'zinc' }, { kind: 'cowl', at: [-9.6, 19], size: [0.34, 0.34, 0.6], material: 'cap' },
      ],
    },
    {
      name: 'gate-house',
      outline: [[-10.6, -4], [-5.4, -4], [-5.4, -0.4], [-10.6, -0.4]],
      foot: -0.6,
      top: 3.35,
      floors: [0.1],
      fronts: [{ edges: [0], walls: [{ to: 0.55, material: 'granite' }, { material: 'blocks' }], windows: [{ window: 'archway', x: [2.6], z: [0.02] }] }, { edges: [2], walls: yardWalls, windows: [{ window: 'archway', x: [2.6], z: [0.02] }] }, { edges: [1, 3], walls: yardWalls }],
      trims: [course(3.05, 0.14, 0.3, [0, 2])],
      roof: { material: 'roof', slopes: [{ in: 1.6, up: 0.5, material: 'roof' }], edges: [0, 2], gable: 'yard' },
    },
  ],
  // From the main street's side one looks over the front house at the wing the home is in.
  home: { body: 0, floor: 3, seen: [-0.3, 1] },
};

/** The demo's own house while the demo stands in it: null once another building, other floors or a colour are chosen in Settings. */
export function demoHouse(b: Building | undefined): HouseSpec | null {
  if (!b || b.levels !== FLOORS.length || b.roof !== 'flat' || b.colour) return null;
  const [long, short] = outlineSize(b.footprint);
  return Math.abs(long - 34) < 0.5 && Math.abs(short - 26) < 0.5 ? DEMO_HOUSE : null;
}
