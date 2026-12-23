/**
 * The demo home's house (docs/BUILDING.md "The demo house"): a made-up corner house of about 1900 on the demo building's
 * outline (providers/demo.ts DEMO_BUILDING). Ochre plaster with cream stone round the windows, a ground floor of cut
 * blocks with shops, an arched front door under an iron balcony, copper-topped bay windows, a dark sheet-metal roof with
 * dormers, and a plain yard with balconies. It is nobody's real house.
 *
 * Edges: 2 is the street the home looks onto, 3 the side street with the gate to the yard, 0 and 1 the back streets,
 * 4 to 7 the yard. Heights count from the pavement.
 */
import type { Building } from '../../../../shared/contract';
import { outlineSize } from '../../lib/building';
import type { HouseFace, HouseGrid, HouseSpec, HouseTrim } from '../../lib/house-spec';

/** Each floor over the pavement: the ground floor lies a step or two up (the same heights as lib/building.ts buildingHeights). */
const FLOORS = [0.34, 4.24, 7.24, 10.24, 13.24, 16.24];
/** Sills on the four floors between the shops and the roof. */
const SILLS = [4.9, 8, 11, 14.1];
const TOP = 16.69;

const cornice: HouseTrim = {
  z: 15.89, profile: [[0, 0], [0.06, 0.05], [0.06, 0.3], [0.2, 0.42], [0.42, 0.52], [0.46, 0.6], [0.46, 0.74], [0.5, 0.8], [0, 0.9]], material: 'cream', edges: [2, 3],
  blocks: { every: 0.62, width: 0.2, height: 0.24, out: 0.36, z: 0.24, material: 'cream' },
};
const course = (z: number, out: number, h: number, edges: number[], material = 'cream'): HouseTrim => ({ z, profile: [[0, 0], [out * 0.5, h * 0.15], [out * 0.5, h * 0.55], [out, h * 0.7], [out, h * 0.92], [0, h * 1.08]], material, edges });

/** The street fronts: shops below, then rows that get plainer towards the roof. */
const rows = (x: number[]): HouseGrid[] => [
  { window: 'grand', x, z: [SILLS[0]!] },
  { window: 'hooded', x, z: [SILLS[1]!] },
  { window: 'framed', x, z: [SILLS[2]!] },
  { window: 'arched', x, z: [SILLS[3]!] },
];
const street = [{ to: 0.55, material: 'granite' }, { to: 3.96, material: 'blocks' }, { material: 'ochre' }];
const bayFace = (wide: number): HouseFace => ({
  walls: [{ to: 4.8, material: 'cream' }, { to: 12.75, material: 'ochre' }, { material: 'cream' }],
  panels: SILLS.slice(1, 3).map((z) => ({ x: [0.12, wide - 0.12], z: [z - 0.75, z - 0.12], material: 'cream' })),
  windows: [{ window: wide > 1.6 ? 'bay' : 'bayside', x: [wide / 2], z: SILLS.slice(0, 3) }],
});
const slant = Math.hypot(0.75, 0.85);
const bay = (x: number) => ({
  x: [x - 1.8, x + 1.8] as [number, number], z: [4.29, 13.3] as [number, number], out: 0.85, shape: 'canted' as const, cant: 0.75,
  faces: [bayFace(slant), bayFace(2.1), bayFace(slant)], foot: { material: 'cream', down: 0.62 }, roof: { material: 'copper', rise: 0.62 },
});

const yardWalls = [{ to: 0.7, material: 'stone' }, { material: 'yard' }];
const back = (x: number[], doors: number[] = [], skip: number[] = []): HouseFace => ({
  walls: yardWalls,
  windows: [
    { window: 'plain', x: x.filter((v) => !doors.includes(v)), z: [1.45] },
    { window: 'plain', x: x.filter((v) => !skip.includes(v)), z: SILLS.map((z) => z + 0.12) },
    ...(doors.length ? [{ window: 'yarddoor', x: doors, z: [0.05] }] : []),
  ],
});
const range = (from: number, to: number, n: number): number[] => Array.from({ length: n }, (_, i) => Math.round((from + ((to - from) * i) / (n - 1)) * 100) / 100);

/** The front's window axes: the four in the middle right are the home's own (its rooms' windows sit behind them). */
const FRONT = [1.4, 8.5, 11, 13.6, 16, 18, 20.4, 23, 25.5, 32.6];
const SIDE = [1.5, 4.1, 6.7, 9.3, 16.7, 19.3, 21.9, 24.5];

export const DEMO_HOUSE: HouseSpec = {
  version: 1,
  // On the map, so it goes along when the home is moved or turned in Settings: north is down the demo's plan.
  frame: { on: 'map', at: [0, 0], turn: 180 },
  ground: 0,
  materials: {
    ochre: { kind: 'plaster', colour: '#c9b083' },
    cream: { kind: 'plaster', colour: '#d9cfba', rough: 0.86 },
    blocks: { kind: 'blocks', colour: '#c2b496' },
    granite: { kind: 'granite', colour: '#6f6a66' },
    stone: { kind: 'ashlar', colour: '#8f8a80' },
    yard: { kind: 'render', colour: '#dccfb0' },
    roof: { kind: 'seam', colour: '#5a6166', rough: 0.55 },
    lid: { kind: 'felt', colour: '#55534f' },
    copper: { kind: 'seam', colour: '#7b9688', tile: [1.8, 1.8], rough: 0.7 },
    dormer: { kind: 'plain', colour: '#5d6468', rough: 0.55 },
    iron: { kind: 'plain', colour: '#1d2021', rough: 0.45 },
    slab: { kind: 'plaster', colour: '#b5ad9c' },
    brick: { kind: 'brick', colour: '#8a6352', joint: '#9a8f83' },
    cap: { kind: 'plain', colour: '#5d5f60', rough: 0.6 },
    lift: { kind: 'render', colour: '#b3ab9c' },
  },
  windows: {
    grand: { kind: 'window', width: 1.2, height: 2, parts: 2, transom: 1.38, colour: '#ece6d8', reveal: 0.17, surround: { material: 'cream', width: 0.17, out: 0.07, top: 'gable' }, sill: { material: 'cream', out: 0.12, height: 0.12 } },
    hooded: { kind: 'window', width: 1.2, height: 1.8, parts: 2, transom: 1.22, colour: '#ece6d8', reveal: 0.17, surround: { material: 'cream', width: 0.15, out: 0.06, top: 'hood' }, sill: { material: 'cream', out: 0.1, height: 0.1 } },
    framed: { kind: 'window', width: 1.2, height: 1.75, parts: 2, transom: 1.2, colour: '#ece6d8', reveal: 0.17, surround: { material: 'cream', width: 0.14, out: 0.05, top: 'key' }, sill: { material: 'cream', out: 0.09, height: 0.1 } },
    arched: { kind: 'window', width: 1.15, height: 1.55, head: 'segment', rise: 0.16, parts: 2, transom: 1.02, colour: '#ece6d8', reveal: 0.17, surround: { material: 'cream', width: 0.13, out: 0.04 }, sill: { material: 'cream', out: 0.08, height: 0.09 } },
    bay: { kind: 'window', width: 1.5, height: 1.9, parts: 2, transom: 1.3, colour: '#ece6d8', reveal: 0.12, surround: { material: 'cream', width: 0.09, out: 0.03 }, sill: { material: 'cream', out: 0.06, height: 0.08 } },
    bayside: { kind: 'window', width: 0.66, height: 1.9, parts: 1, transom: 1.3, colour: '#ece6d8', reveal: 0.12, surround: { material: 'cream', width: 0.08, out: 0.03 }, sill: { material: 'cream', out: 0.06, height: 0.08 } },
    shop: { kind: 'shop', width: 2.35, height: 2.7, head: 'segment', rise: 0.4, parts: 3, transom: 1.95, colour: '#2c3a34', reveal: 0.32, sill: { material: 'granite', out: 0.06, height: 0.14 } },
    portal: { kind: 'door', width: 1.9, height: 3.05, head: 'round', parts: 2, transom: 2.15, bars: [1, 3], colour: '#4a2f1c', reveal: 0.42, frame: 0.08, surround: { material: 'cream', width: 0.3, out: 0.12, top: 'key' } },
    gate: { kind: 'gate', width: 2.9, height: 3.1, head: 'segment', rise: 0.55, colour: '#1d2322', reveal: 0.5, frame: 0.07, surround: { material: 'cream', width: 0.24, out: 0.08, top: 'key' } },
    plain: { kind: 'window', width: 1.15, height: 1.55, parts: 2, transom: 1.05, colour: '#e6e0d1', reveal: 0.15, sill: { material: 'cap', out: 0.05, height: 0.04 } },
    yarddoor: { kind: 'door', width: 1.05, height: 2.2, parts: 1, bars: [1, 3], colour: '#3f4f47', reveal: 0.2 },
    balcony: { kind: 'window', width: 1.3, height: 2.15, parts: 2, transom: 1.6, colour: '#e6e0d1', reveal: 0.15, sill: { material: 'cap', out: 0.03, height: 0.04 } },
    french: { kind: 'window', width: 1.3, height: 2.35, parts: 2, transom: 1.72, colour: '#ece6d8', reveal: 0.17, surround: { material: 'cream', width: 0.17, out: 0.07, top: 'gable' } },
    dormer: { kind: 'window', width: 0.95, height: 1.25, parts: 2, transom: 0.86, colour: '#ece6d8', reveal: 0.06 },
  },
  bodies: [{
    name: 'corner-house',
    outline: [[-12, -22], [22, -22], [22, 4], [-12, 4]],
    holes: [[[0, -8], [12, -8], [12, -16], [0, -16]]],
    foot: -0.6,
    top: TOP,
    floors: FLOORS,
    fronts: [
      {
        edges: [2], walls: street,
        windows: [
          ...rows(FRONT).map((r, i) => (i === 0 ? { ...r, x: r.x.filter((x) => x !== 16 && x !== 18) } : r)),
          { window: 'french', x: [16, 18], z: [4.32] },
          { window: 'arched', x: [5.1, 28.9], z: [SILLS[3]!] },
          { window: 'shop', x: [3, 6.35, 9.7, 13.05, 20.95, 24.3, 27.65, 31], z: [0.62] },
          { window: 'portal', x: [17], z: [0.02] },
        ],
        bays: [bay(5.1), bay(28.9)],
        balconies: [{ x: [14.75, 19.25], z: [4.3], out: 0.95, slab: { material: 'cream', thick: 0.17 }, rail: { kind: 'bars', material: 'iron', height: 1 } }],
      },
      {
        edges: [3], walls: street,
        windows: [...rows(SIDE), { window: 'shop', x: [3, 6.4, 19.6, 22.9], z: [0.62] }, { window: 'gate', x: [13], z: [0.02] }, { window: 'arched', x: [13], z: [SILLS[3]!] }],
        bays: [bay(13)],
      },
      { edges: [0], ...back(range(1.7, 32.3, 12), [17.18]) },
      { edges: [1], ...back(range(1.7, 24.3, 9)) },
      {
        edges: [4], ...back([1.6, 4.5, 7.5, 10.4], [4.5], [4.5, 7.5]),
        windows: [...back([1.6, 4.5, 7.5, 10.4], [4.5], [4.5, 7.5]).windows!, { window: 'balcony', x: [4.5, 7.5], z: FLOORS.slice(1, 5).map((z) => z + 0.1) }],
        balconies: [{ x: [3.1, 8.9], z: FLOORS.slice(1, 5).map((z) => z + 0.06), out: 1.35, slab: { material: 'slab', thick: 0.16 }, rail: { kind: 'bars', material: 'iron', height: 1.05 } }],
      },
      { edges: [6], ...back([1.6, 4.5, 7.5, 10.4], [7.5]) },
      { edges: [5, 7], ...back([1.5, 4, 6.5]) },
    ],
    trims: [
      cornice,
      course(16.09, 0.24, 0.5, [0, 1, 4, 5, 6, 7], 'slab'),
      course(3.94, 0.17, 0.32, [2, 3]),
      { ...course(13.06, 0.1, 0.22, [2, 3]), round: true },
      { z: 0.5, profile: [[0.05, -1], [0.05, 0.02], [0, 0.08]], material: 'granite', edges: [2, 3] },
    ],
    quoins: [{ edges: [2, 3], material: 'cream', z: [4.34, 15.84], long: 0.62, short: 0.4, height: 0.39, out: 0.035 }],
    roof: {
      material: 'lid',
      slopes: [{ in: 0.3, up: 0.06, material: 'roof' }, { in: 1.1, up: 2.5, material: 'roof' }, { in: 1.45, up: 0.55, material: 'roof' }],
      dormers: [
        { edge: 2, x: [1.9, 5.1, 8.5, 12.3, 17, 21.7, 25.5, 28.9, 32.1], z: TOP + 0.28, window: 'dormer', width: 1.35, height: 1.5, back: 0.42, deep: 1.7, material: 'dormer', roof: 'roof', top: 'round' },
        { edge: 3, x: [2.6, 6.2, 9.6, 13, 16.4, 19.8, 23.4], z: TOP + 0.28, window: 'dormer', width: 1.35, height: 1.5, back: 0.42, deep: 1.7, material: 'dormer', roof: 'roof', top: 'round' },
        { edge: 0, x: [4, 10.5, 17.2, 23.8, 30], z: TOP + 0.28, window: 'dormer', width: 1.3, height: 1.45, back: 0.42, deep: 1.7, material: 'dormer', roof: 'roof', top: 'flat' },
        { edge: 4, x: [3, 9], z: TOP + 0.28, window: 'dormer', width: 1.3, height: 1.45, back: 0.42, deep: 1.7, material: 'dormer', roof: 'roof', top: 'flat' },
      ],
    },
    things: [
      { kind: 'chimney', at: [-7.4, -1.6], size: [2.2, 0.75, 1.5], material: 'brick', cap: 'cap' },
      { kind: 'chimney', at: [3.4, -2], size: [2.6, 0.75, 1.6], material: 'brick', cap: 'cap' },
      { kind: 'chimney', at: [15.8, -1.7], size: [2.2, 0.75, 1.5], material: 'brick', cap: 'cap' },
      { kind: 'chimney', at: [17, -13], size: [0.75, 2.2, 1.5], material: 'brick', cap: 'cap' },
      { kind: 'chimney', at: [-6, -14.5], size: [0.75, 1.9, 1.5], material: 'brick', cap: 'cap' },
      { kind: 'box', at: [8.4, -2.3], size: [2.6, 2.1, 1.7], material: 'lift', cap: 'cap' },
      { kind: 'hatch', at: [-2.4, -1.4], size: [1, 1, 0.35], material: 'cap' },
      { kind: 'hatch', at: [17.4, -6.6], size: [1, 1, 0.35], material: 'cap' },
      { kind: 'cowl', at: [-4.2, -3.3], size: [0.42, 0.42, 0.85], material: 'cap' },
      { kind: 'cowl', at: [12.2, -3.1], size: [0.42, 0.42, 0.85], material: 'cap' },
      { kind: 'cowl', at: [-5.8, -8.5], size: [0.42, 0.42, 0.85], material: 'cap' },
      { kind: 'pipe', at: [5.9, -3.4], size: [0.16, 0.16, 0.9], material: 'cap' },
      { kind: 'pipe', at: [16.6, -9.2], size: [0.16, 0.16, 0.9], material: 'cap' },
      { kind: 'mast', at: [9.4, -3], size: [0.06, 0.06, 4.2], material: 'cap' },
    ],
  }],
  home: { body: 0, floor: 3 },
};

/** The demo's own house while the demo stands in it: null once another building, or other floors, are chosen in Settings. */
export function demoHouse(b: Building | undefined): HouseSpec | null {
  if (!b || b.levels !== FLOORS.length || b.roof !== 'flat') return null;
  const [long, short] = outlineSize(b.footprint);
  return Math.abs(long - 34) < 0.5 && Math.abs(short - 26) < 0.5 ? DEMO_HOUSE : null;
}
