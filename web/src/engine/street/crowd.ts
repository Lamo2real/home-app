/**
 * Everything on the street that comes in numbers: trees, parked cars, lamps, bikes, benches, bins
 * (docs/STREET.md "Trees, cars and small things"). Each kind has a few models from fine to plain; before a frame is
 * drawn the crowd picks one for every thing by how far it is (levels.ts) and leaves out what the camera cannot see.
 * Nothing runs between frames.
 */
import * as THREE from 'three';
import { groundAt, ownHouses, seasonOf, type CarKind, type P2, type Season, type StreetCar, type StreetLamp, type StreetSpec, type StreetThing, type StreetTree, type ThingKind } from '../../lib/street-spec';
import { STREET_FILES, geometryOf, pack, plain, tile } from './assets';
import { KERB_M } from './ground';
import { keptOut } from './keep';
import { drawsPlain } from '../light/no-card';
import { registerMaterial } from '../light/materials';
import { PAST } from '../light/shared';
import { outside, type Quality, type StreetLight } from './light';
import { hasKerb, readMap, toLine, type Area } from './maps';
import { HIDDEN, pickLevels, type Kind } from './levels';
import { TINT, airBike, bin, bollard, bush, cabinet, cafe, container, dome, farBike, farCafe, farCar, farPerson, flowers, hedge, lampStandIn, litter, parkLamp, pergola, pine, planter, post, reader, ready, sandpit, shelter, sign, signal, swing, table, treeStandIn, wheelie } from './shapes';
import { CAR_COLOR, CAR_FRAGMENT_HEAD, CAR_LAST, CAR_SHAPE, CAR_VERTEX, CAR_VERTEX_HEAD, carMark } from './paint';
import { Solid, chance } from './solid';
import { driving } from './traffic';
import { CROWN, CUT, grownTree, spraySheet } from './trees';
import { outlook, outward } from '../sectors';

type Look = { file?: string; mesh?: string; stand: () => THREE.BufferGeometry; upTo: number; most?: number };
type Sort = { name: string; looks: Look[]; wood?: boolean };
type Item = { sort: number; m: THREE.Matrix4; at: THREE.Vector3; r: number; color: THREE.Color; body: [number, number, number, number]; /** Where it stands on the ground, for whether that is in your home: places, how far round each, how high it reaches. */ foot?: { at: THREE.Vector3[]; r: number; tall: number }; /** It grows on this house's plot, and is only to be seen when the house has stepped aside. */ plot?: number };

/** Metres of the models as they are made: the lime 14.9 m high with a crown 4.2 m wide each way, the cherry 5.4 and 2.8. */
const GROWN = { lime: [14.9, 4.2], cherry: [5.4, 2.8] } as const;
/** Other bodies out of the one car model: length, how much taller over the belt line, how much higher it stands. */
const BODY: Record<CarKind, [number, number, number]> = { estate: [1.04, 0, 0], hatch: [0.9, 0.06, 0], suv: [1.02, 0.2, 0.1], van: [1.06, 0.58, 0.07] };
/** How each is cut behind: a steep back, or (every other estate) a boot. See paint.ts `CAR_SHAPE`. */
const TAIL: Record<CarKind, number> = { estate: -0.24, hatch: 0, suv: -0.12, van: -0.29 }, BOOT = 0.48;

/**
 * Sorts whose every piece brings a colour of its own. Flower clumps do too, but theirs goes with them in `body`: they
 * are drawn with the bushes' material, where a second kind of colour would be one more shader program.
 */
const TINTED: ReadonlySet<string> = new Set(['car', 'bike', 'cafe', 'man', 'coat', 'pack', 'long', 'skirt', 'litter', 'container', 'slot', 'wheelie', 'reader', 'planter', 'sandpit', 'swing', 'pergola']);
const FARTHER: Record<Quality, number> = { high: 1, low: 0.62 };
const tree = (name: 'lime' | 'cherry', q: Quality): Sort => ({ name, wood: true, looks: [
  { stand: treeStandIn, upTo: name === 'lime' ? 17 : 11, most: q === 'high' ? 3 : 1 },
  { stand: treeStandIn, upTo: q === 'high' ? 125 : 34, most: q === 'high' ? 34 : 7 },
  { stand: treeStandIn, upTo: 900 },
] });
const sorts = (q: Quality): Sort[] => {
  const f = FARTHER[q];
  /** A small thing made by code: whole from near by (never more than so many), a few corners as far as it is seen. */
  const small = (name: string, make: (far: boolean) => THREE.BufferGeometry, near: number, seen: number, wood = false): Sort => ({ name, wood, looks: [{ stand: () => make(false), upTo: near * f, most: q === 'high' ? 40 : 12 }, { stand: () => make(true), upTo: seen * f }] });
  return [
    tree('lime', q), tree('cherry', q),
    { name: 'bush', wood: true, looks: [{ stand: () => bush(150), upTo: 22 * f, most: 14 }, { stand: () => bush(56), upTo: 60 * f, most: 60 }, { stand: () => bush(28), upTo: 260 * f }] },
    { name: 'pine', looks: [{ stand: () => pine(12), upTo: 70 * f }, { stand: () => pine(6), upTo: 500 * f }] },
    { name: 'car', looks: [{ file: 'car', mesh: 'near', stand: () => farCar(), upTo: 12, most: q === 'high' ? 3 : 1 }, { file: 'car', mesh: 'mid', stand: () => farCar(), upTo: q === 'high' ? 84 : 24, most: q === 'high' ? 22 : 6 }, { file: 'car', mesh: 'far', stand: () => farCar(), upTo: q === 'high' ? 150 : 60, most: q === 'high' ? 70 : 26 }, { stand: () => farCar(drawsPlain()), upTo: 240, most: q === 'high' ? 260 : 80 }, { stand: () => farCar(true), upTo: 480 * f }] },
    { name: 'wire', looks: [{ file: 'things', mesh: 'lamp', stand: lampStandIn, upTo: 24 * f }, { file: 'things', mesh: 'lamp-far', stand: lampStandIn, upTo: 110 * f }, { stand: lampStandIn, upTo: 420 * f }] },
    { name: 'post', looks: [{ stand: () => post(1), upTo: 420 * f }] },
    { name: 'park', looks: [{ stand: () => parkLamp(3.6), upTo: 260 * f }] },
    { name: 'bike', looks: [{ file: 'things', mesh: 'bike', stand: none, upTo: 12 * f, most: q === 'high' ? 8 : 2 }, ...(drawsPlain() ? [{ file: 'things', mesh: 'bike-far', stand: none, upTo: 60 * f }] : [{ file: 'things', mesh: 'bike-far', stand: airBike, upTo: 34 * f }, { stand: airBike, upTo: q === 'high' ? 150 : 90, most: q === 'high' ? 48 : 12 }, { stand: farBike, upTo: 320 }])] },
    { name: 'stand', looks: [{ file: 'things', mesh: 'stand', stand: none, upTo: 40 * f }] },
    { name: 'bench', looks: [{ file: 'things', mesh: 'bench', stand: none, upTo: 20 * f }, { file: 'things', mesh: 'bench-far', stand: none, upTo: 90 * f }] },
    { name: 'bin', looks: [{ stand: bin, upTo: 90 * f }] }, { name: 'box', looks: [{ stand: cabinet, upTo: 110 * f }] }, { name: 'bollard', looks: [{ stand: bollard, upTo: 70 * f }] },
    { name: 'sign', looks: [{ stand: sign, upTo: 120 * f }] }, { name: 'signal', looks: [{ stand: signal, upTo: 160 * f }] }, 
    { name: 'hedge', wood: true, looks: [{ stand: () => hedge(210), upTo: 18 * f, most: q === 'high' ? 14 : 5 }, { stand: () => hedge(120), upTo: 52 * f, most: q === 'high' ? 60 : 20 }, { stand: () => hedge(q === 'high' ? 96 : 0), upTo: 220 * f }] },
    { name: 'table', looks: [{ stand: table, upTo: 90 * f }] }, { name: 'shelter', looks: [{ stand: shelter, upTo: 260 * f }] }, { name: 'dome', looks: [{ stand: dome, upTo: 160 * f }] },
    { name: 'cafe', looks: [{ stand: cafe, upTo: q === 'high' ? 110 : 50 }, { stand: farCafe, upTo: 420 }] },
    small('litter', litter, 28, 90), small('container', (far) => container(false, far), 45, 160), small('slot', (far) => container(true, far), 45, 160), small('wheelie', wheelie, 28, 90),
    small('reader', reader, 22, 60), small('planter', planter, 30, 90), small('flowers', flowers, 22, 60, true), small('sandpit', sandpit, 45, 160), small('swing', swing, 60, 160), small('pergola', pergola, 60, 160),
    ...[...WALKING[q], ...STANDING[q]].map((p): Sort => { const stand = () => ready(farPerson(WALKING.high.includes(p))); return { name: p, looks: [...(q === 'high' ? [{ file: 'people', mesh: p, stand, upTo: 105, most: 9 }] : []), { file: 'people', mesh: `${p}-far`, stand, upTo: q === 'high' ? 120 : 100, most: q === 'high' ? 14 : 5 }, { stand: () => ready(farPerson(true)), upTo: SEEN_TO }] }; }),
  ];
};
/** From the air people are still seen this far off, metres; so far away all of them share one plain body and one draw. */
const SEEN_TO = 460;
/** The people in the file: a man in a jumper, a woman in a coat with a bag, someone with a backpack; a long coat and a scarf, a skirt and a bag. A phone has three of them. */
const WALKING: Record<Quality, readonly string[]> = { high: ['man', 'coat', 'pack'], low: ['man', 'coat'] }, STANDING: Record<Quality, readonly string[]> = { high: ['long', 'skirt'], low: ['long'] };
/** How far each model's left foot stands in front of its hip, metres, and the steps of a walk people are caught in. */
const STRIDE: Readonly<Record<string, number>> = { man: 0.2, coat: -0.16, pack: -0.12 }, STEPS = [1, -0.15, -1, 0.5, 0.05, -0.6] as const, WOMEN: ReadonlySet<string> = new Set(['coat', 'skirt']);
/** Each kind of thing: its sort, and half how deep and half how wide the soft dark under it is, metres. */
const THING: Record<ThingKind, readonly [string, number, number]> = { bin: ['bin', 0.4, 0.4], bench: ['bench', 0.5, 1.15], bike: ['bike', 0.85, 0.3], stand: ['stand', 0.12, 0.5], sign: ['sign', 0.14, 0.14], box: ['box', 0.32, 0.6], bollard: ['bollard', 0.12, 0.12], signal: ['signal', 0.18, 0.18], hedge: ['hedge', 0.5, 1.2], table: ['table', 0.95, 1.0], shelter: ['shelter', 1.75, 1.75], dome: ['dome', 0.75, 0.75], cafe: ['cafe', 1.1, 1.1], walker: ['man', 0.86, 0.72], person: ['long', 0.74, 0.74], caller: ['long', 0.74, 0.74],
  litter: ['litter', 0.26, 0.24], container: ['container', 0.6, 0.6], wheelie: ['wheelie', 0.38, 0.3], reader: ['reader', 0.09, 0.09], planter: ['planter', 0.22, 0.5], flowers: ['flowers', 0.4, 0.4], sandpit: ['sandpit', 0.75, 0.75], swing: ['swing', 0.65, 1.2], pergola: ['pergola', 0.95, 1.25] };
/** How wide one piece of a row is, metres, where that is not twice the half width above; and what lies between two. */
const PIECE: Partial<Record<ThingKind, number>> = { bench: 1.7, hedge: 2.2, table: 1.8, shelter: 3, dome: 1.24, cafe: 2.66 }, ROW_GAP = 0.06;
/** A thing's pieces: `row` of them side by side, from where it stands toward its own right. */
function pieces(t: StreetThing): P2[] {
  const step = (PIECE[t.kind] ?? 2 * THING[t.kind][2]) + ROW_GAP, a = (t.angle * Math.PI) / 180;
  return Array.from({ length: t.row ?? 1 }, (_, k): P2 => [t.at[0] + Math.cos(a) * step * k, t.at[1] - Math.sin(a) * step * k]);
}
/** Under an open frame the sky comes in: the dark there is faint. */
const AIRY: ReadonlySet<ThingKind> = new Set(['swing', 'pergola']), ROUND: ReadonlySet<ThingKind> = new Set(['litter', 'flowers']);
/** A recycling container for paper takes it through a slot: such a lid is blue. Every other one has a round mouth. */
const slotted = (c: THREE.Color) => c.b > c.r * 1.3 && c.b > c.g;
/** A plain body that throws a shadow: its middle and half its size, x, y, z. */
type Body = readonly [number, number, number, number, number, number];
const BODIES: Partial<Record<ThingKind, readonly Body[]>> = {
  bin: [[0, 0.54, 0, -0.24, 0.42, 0.24]], bench: [[0, 0.42, 0, 0.85, 0.04, 0.24], [0, 0.66, -0.24, 0.85, 0.16, 0.03]], box: [[0, 0.65, 0, 0.46, 0.63, 0.2]], bollard: [[0, 0.43, 0, -0.055, 0.43, 0.055]],
  sign: [[0, 1.37, 0, 0.03, 1.37, 0.03], [0, 2.35, 0.03, 0.26, 0.32, 0.02]], signal: [[0, 1.65, 0, 0.055, 1.65, 0.055], [0, 2.72, 0.13, 0.15, 0.43, 0.1]], hedge: [[0, 0.58, 0, 1.12, 0.58, 0.33]], table: [[0, 0.71, 0, 0.9, 0.03, 0.38], [0, 0.42, 0, 0.9, 0.03, 0.74]],
  shelter: [[0, 2.5, 0, 1.51, 0.08, 1.51]], dome: [[0, 0.22, 0, 0.62, 0.22, 0.62]], cafe: [[0, 2.24, 0, -1.28, 0.2, 1.28], [0, 0.66, 0, -0.82, 0.12, 0.82]],
  litter: [[0, 0.85, 0.02, -0.23, 0.34, 0.23], [0, 0.55, -0.21, -0.035, 0.55, 0.035]], container: [[0, 0.8, 0, 0.6, 0.8, 0.6]], wheelie: [[0, 0.55, 0, 0.29, 0.53, 0.33]], reader: [[0, 1.35, 0, 0.08, 0.14, 0.04], [0, 0.61, 0, 0.035, 0.61, 0.035]],
  planter: [[0, 0.23, 0, 0.5, 0.23, 0.21], [0, 0.57, 0, 0.42, 0.11, 0.13]], flowers: [[0, 0.14, 0, -0.32, 0.14, 0.32]], sandpit: [[0, 0.12, 0, 0.75, 0.12, 0.75]],
  // More than two bodies are thrown two at a time: a swing's beam and its ends, a pergola's beams, posts and rafters.
  swing: [[0, 2.12, 0, 1.2, 0.05, 0.05], [-1.14, 1.06, 0, 0.05, 1.06, 0.24], [1.14, 1.06, 0, 0.05, 1.06, 0.24]],
  pergola: [[0, 2.24, -0.75, 1.25, 0.06, 0.05], [0, 2.24, 0.75, 1.25, 0.06, 0.05], [-1.12, 1.11, -0.75, 0.055, 1.11, 0.055], [1.12, 1.11, -0.75, 0.055, 1.11, 0.055], [-1.12, 1.11, 0.75, 0.055, 1.11, 0.055], [1.12, 1.11, 0.75, 0.055, 1.11, 0.055], [-0.44, 2.34, 0, 0.03, 0.04, 0.95], [0.44, 2.34, 0, 0.03, 0.04, 0.95]],
};
/** What comes in more than one colour: bicycles, parasols, the coats and jumpers people wear. */
const CLOTHES = ['#2b3442', '#5a2f2d', '#a3967f', '#46544a', '#74787e', '#b9b3a6', '#26282b', '#6f5641', '#4d5b70', '#50483f', '#5f6152', '#3a3f47', '#735457', '#8d877c'], COLOURS: Partial<Record<ThingKind, readonly string[]>> = { bike: ['#23372f', '#7d2722', '#2b4a68', '#c2c6c8', '#26272a', '#4c7a70', '#d6cdb8', '#a9762b'], cafe: ['#e9e2d2', '#e9e2d2', '#8e2f2a', '#3c5b4b', '#d9b36a'], walker: CLOTHES, person: CLOTHES, caller: CLOTHES,
  litter: ['#2f4a3a'], container: ['#2f6b45'], wheelie: ['#3d4347'], reader: ['#5b6166'], planter: ['#8a5a41'], flowers: ['#c8496b'], sandpit: ['#9a7450'], swing: ['#9a7450'], pergola: ['#8d7459'] }, PEOPLE: ReadonlySet<ThingKind> = new Set(['walker', 'person', 'caller']);
function none(): THREE.BufferGeometry { const g = new Solid({ tone: 4, look: 4 }).geometry(); g.setIndex([]); return g; }

/**
 * A tree's shadow is a flat picture of it from the side (trees-bare-cards.webp and trees-leaf-cards.webp, upper half).
 * Places in the sheet, and how big the tree on it is in metres.
 */
export const SHEET = {
  lime: { side: [[0, 0, 296, 512], [296, 0, 296, 512]], size: [8.7, 15.05] },
  cherry: { side: [[592, 0, 256, 256], [592, 256, 256, 256]], size: [6, 6] },
} as const;

/** What the season does to the colour of a leaf: lime, cherry, bush (times the leaf picture's own green). */
const LEAVES: Record<Season, readonly [Rgb, Rgb, Rgb]> = {
  winter: [[1, 1, 1], [1, 1, 1], [0.98, 0.72, 0.95]], spring: [[1.25, 1.25, 1.0], [1.35, 1.15, 1.1], [1.2, 1.2, 1.0]],
  summer: [[1.03, 0.94, 1.12], [1.03, 0.95, 1.1], [1.03, 0.94, 1.12]], autumn: [[3.0, 1.45, 0.7], [3.3, 0.8, 0.8], [1.8, 0.95, 0.8]],
};
type Rgb = readonly [number, number, number];
/** The leaf picture's green turned into the brown of a flower bed in winter. */
const WITHERED: Rgb = [1.7, 0.74, 0.8];

export type Crowd = THREE.LOD & { stats: () => number; still: number; load: (anisotropy: number) => Promise<void>; setSeason: (s: Season) => void; dispose: () => void; changed: () => void };

export function buildCrowd(spec: StreetSpec, light: StreetLight, quality: Quality, room: number, roads: { map: Float32Array; area: Area }, wake: () => void, away?: (house: number) => boolean): Crowd {
  const list = sorts(quality), of = (n: string) => list.findIndex((s) => s.name === n), items: Item[] = [], shadows: { at: THREE.Vector3; w: number; h: number; name: 'lime' | 'cherry'; slope: [number, number]; item: number }[] = [];
  const dark = new Solid({ blob: 4 }), under: { item: number }[] = [], wires: number[] = [], onRoad = (e: number, n: number) => (Math.abs(e) < roads.area.size / 2 && Math.abs(n) < roads.area.size / 2 ? readMap(roads.map, roads.area, e, n) < 0 : spec.streets.some((s) => hasKerb(s) && toLine(s.line, e, n).d < s.width / 2));
  const y = (e: number, n: number) => groundAt(spec.ground, e, n) + (onRoad(e, n) ? 0 : KERB_M);
  const blob = (e: number, n: number, l: number, w: number, turn: number, k: number, round = 0) => { const c = Math.cos(turn), q = Math.sin(turn), Y = y(e, n) + 0.02, v = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => { const x = a * w, z = b * l, ex = e + c * x + q * z, no = n - (-q * x + c * z); return dark.corner(ex, Math.max(Y, groundAt(spec.ground, ex, no) + 0.02 + (Y - 0.02 - groundAt(spec.ground, e, n))), -no, 0, 1, 0, [a, b, round ? -k : k, round]); }); for (let q = 0; q < 4; q++) under.push({ item: items.length - 1 }); dark.tri(v[0]!, v[2]!, v[1]!); dark.tri(v[0]!, v[3]!, v[2]!); };
  const add = (name: string, e: number, h: number, n: number, turn: number, scale: [number, number, number], r: number, color = '#ffffff', body: Item['body'] = [1, 0, 0, 0]) => {
    const at = new THREE.Vector3(e, h, -n), m = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(...scale));
    items.push({ sort: of(name), m, at, r, color: new THREE.Color(color), body });
    stands([at]);
  };
  /** Where the thing just added stands on the ground. */
  const stands = (at: THREE.Vector3[], r = 0.4, tall = 3.5) => { items.at(-1)!.foot = { at, r, tall }; };
  /** The same for what is long, `l` by `w` half as its shadow is: its middle, its ends and half way there. */
  const standsLong = (turn: number, l: number, w: number, tall = 3.5) => {
    const at = items.at(-1)!.at, along = new THREE.Vector3(w > l ? Math.abs(w - l) : 0, 0, w > l ? 0 : Math.abs(l - w)).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
    stands([-1, -0.5, 0, 0.5, 1].map((t) => at.clone().addScaledVector(along, t)), Math.min(l, w), tall);
  };
  // What throws a shadow on the ground, as one or two plain bodies: middle and half size of each, in the thing's own axes; a round one has a negative first half.
  const casts: { item: number; at: THREE.Vector3; turn: number; a: Body; b: Body; slope: [number, number] }[] = [];
  const cast = (at: THREE.Vector3, turn: number, a: Body, b: Body = a) => { const e = at.x, n = -at.z; if (!drawsPlain() && Math.hypot(e, n) < (quality === 'high' ? 150 : 80)) casts.push({ item: items.length - 1, at, turn, a, b, slope: [(groundAt(spec.ground, e + 2, n) - groundAt(spec.ground, e - 2, n)) / 4, (groundAt(spec.ground, e, n - 2) - groundAt(spec.ground, e, n + 2)) / 4] }); };
  /** From a compass way to a turn about the upright axis, for a model whose front looks south (+z). */
  const facing = (deg: number) => Math.PI - (deg * Math.PI) / 180;
  const plant = (t: StreetTree, i: number) => {
    const [e, n] = t.at, h = y(e, n), turn = chance(i, 3) * Math.PI * 2;
    if (t.kind === 'bush') { add('bush', e, h, n, turn, [t.crown * 1.1, t.height, t.crown * 1.1], t.crown + t.height, '#ffffff', [1, 0, 0, 2 + chance(Math.round(e * 10), Math.round(n * 10), 29)]); stands([items.at(-1)!.at], t.crown, t.height); blob(e, n, t.crown * 1.2, t.crown * 1.2, 0, 0.9, 1); return; }
    if (t.kind === 'pine') { add('pine', e, h, n, turn, [t.crown * 4.6, t.height, t.crown * 4.6], t.height); stands([items.at(-1)!.at], 0.4, t.height); blob(e, n, t.crown, t.crown, 0, 0.6, 1); return; }
    const [gh, gc] = GROWN[t.kind], up = t.height / gh, wide = THREE.MathUtils.clamp(t.crown / gc, up * 0.7, up * 1.45);
    add(t.kind, e, h - 0.02, n, turn, [wide, up, wide], t.height * 0.75);
    // Only the trunk: a crown may stand against your wall, and what of it would come in is not drawn (keep.ts).
    stands([items.at(-1)!.at], 0.4, t.height);
    blob(e, n, 0.75 * up + 0.3, 0.75 * up + 0.3, 0, 0.6, 1);
    if (Math.hypot(e, n) < (quality === 'high' ? 150 : 70)) shadows.push({ at: new THREE.Vector3(e, h, -n), w: SHEET[t.kind].size[0] * wide, h: SHEET[t.kind].size[1] * up, name: t.kind, item: items.length - 1, slope: [(groundAt(spec.ground, e + 4, n) - groundAt(spec.ground, e - 4, n)) / 8, (groundAt(spec.ground, e, n - 4) - groundAt(spec.ground, e, n + 4)) / 8] });
  };
  spec.trees.forEach(plant);
  // The small gardens where houses step aside (clear.ts). A machine without a graphics card keeps the plain lawn.
  if (away && !drawsPlain()) gardens(spec).forEach((g, i) => { if (g.kind === 'bench') { add('bench', g.at[0], y(...g.at), g.at[1], facing(g.angle), [1, 1, 1], 1.6); standsLong(facing(g.angle), 0.5, 1.15); } else plant(g, 1000 + i); items.at(-1)!.plot = g.plot; });
  const rich = !drawsPlain(), onTheirWay = rich ? driving(spec) : [], carsAt = items.length;
  [...spec.cars, ...onTheirWay].forEach((c, i) => {
    const drives = i >= spec.cars.length, tail = c.kind === 'estate' && chance(i, 9) < 0.5 ? BOOT : TAIL[c.kind];
    const [e, n] = c.at, w = facing(c.angle), b = BODY[c.kind], fx = Math.sin((c.angle * Math.PI) / 180), fy = Math.cos((c.angle * Math.PI) / 180), rise = Math.atan2(groundAt(spec.ground, e + fx * 1.3, n + fy * 1.3) - groundAt(spec.ground, e - fx * 1.3, n - fy * 1.3), 2.6), h = y(e, n);
    const at = new THREE.Vector3(e, h, -n), turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(-rise, w, 0, 'YXZ')), k = 0.97 + 0.06 * chance(i, 8);
    items.push({ sort: of('car'), m: new THREE.Matrix4().compose(at, turn, new THREE.Vector3(1, 1, 1)), at, r: 2.6, color: new THREE.Color(c.color), body: [b[0] * k, b[1], b[2], rich ? carMark(tail, drives) : 0] });
    stands([-2, -1, 0, 1, 2].map((t) => new THREE.Vector3(e + fx * t * b[0], h, -(n + fy * t * b[0]))), 0.9, 2);
    blob(e, n, 2.55 * b[0], 1.28, w, 1, rich ? 3 : 0);
    // Drawn at the height of the pavement: a shadow that runs over the kerb goes on there.
    cast(new THREE.Vector3(e, h + KERB_M, -n), w, [0, 0.55 + b[2] / 2, 0, 0.87, 0.38 + b[2] / 2, 2.1 * b[0]], [0, 1.1 + b[1] * 0.3 + b[2], -0.5 * b[0], 0.7, 0.34 + b[1] * 0.25, 1.22 * b[0]]);
  });
  const heads: number[] = [], lit: number[] = []; // each lamp's glass, and which thing it is
  spec.lamps.forEach((l) => {
    const [e, n] = l.at, foot = groundAt(spec.ground, e, n);
    // The middle of its glass, as the shapes have it (shapes.ts): a post stands on the pavement and hangs its ball over the road.
    heads.push(e, l.kind === 'wire' ? foot + l.height + 0.04 : l.kind === 'park' ? y(e, n) + l.height * 0.926 : y(e - Math.sin((l.angle * Math.PI) / 180) * 0.9, n - Math.cos((l.angle * Math.PI) / 180) * 0.9) + l.height - 0.03, -n);
    if (l.kind === 'wire') {
      add('wire', e, foot + l.height + 0.38, n, facing(l.angle) + Math.PI / 2, [1, 1, 1], 0.6);
      stands([items.at(-1)!.at], 0.3, 0.5);
      lit.push(items.length - 1);
      // The wire goes to the houses on both sides.
      const ux = Math.sin((l.angle * Math.PI) / 180), uy = Math.cos((l.angle * Math.PI) / 180), Y = foot + l.height + 0.4;
      for (const s of [1, -1]) { const d = wireTo(spec, e, n, ux * s, uy * s); let px = e, py = Y, pn = n; for (let q = 1; q <= 4; q++) { const t = q / 4, x = e + ux * s * d * t, o = n + uy * s * d * t, h = Y + 1.1 * t * t; wires.push(px, py, -pn, x, h, -o); px = x; py = h; pn = o; } }
    } else if (l.kind === 'park') { add('park', e, y(e, n), n, 0, [1, l.height / 3.6, 1], l.height); lit.push(items.length - 1); stands([items.at(-1)!.at], 0.3, l.height); cast(new THREE.Vector3(e, y(e, n), -n), 0, [0, l.height / 2, 0, 0.05, l.height / 2, 0.05], [0, l.height * 0.93, 0, -0.2, l.height * 0.06, 0.2]); }
    else { const w = (l.angle * Math.PI) / 180, pe = e - Math.sin(w) * 0.9, pn = n - Math.cos(w) * 0.9; add('post', e, y(pe, pn), n, facing(l.angle) - Math.PI / 2, [1, 1, 1], l.height, '#ffffff', [0, 0, 0, l.height]); lit.push(items.length - 1); stands([items.at(-1)!.at, new THREE.Vector3(pe, y(pe, pn), -pn)], 0.3, l.height + 0.4); blob(pe, pn, 0.3, 0.3, 0, 0.6); cast(new THREE.Vector3(e, y(pe, pn), -n), facing(l.angle) - Math.PI / 2, [-0.9, l.height / 2 + 0.3, 0, 0.055, l.height / 2 + 0.3, 0.055], [0, l.height + 0.1, 0, -0.26, 0.1, 0.26]); }
  });
  // A machine without a graphics card keeps to what stood there before: no people, no cafés, nothing more to fetch.
  const life = (k: ThingKind) => k === 'cafe' || PEOPLE.has(k), all = drawsPlain() ? spec.things.filter((t) => !life(t.kind)) : [...spec.things, ...passersBy(spec)];
  const folk: { item: number; at: THREE.Vector3; turn: number; wide: number; tall: number; who: number; slope: [number, number] }[] = [], who = [...WALKING[quality], ...STANDING[quality]];
  // A bicycle's shadow is its outline too, kept a little smaller in the sheet so that its length fits.
  const bikes: typeof folk = [];
  let walkers = 0;
  all.forEach((t, i) => pieces(t).forEach(([e, n], k) => {
    // The first of a row has the numbers its thing always had, so no colour or coat changes; each further one has its own.
    const id = i + k * 4096, [first, l, w] = THING[t.kind], turn = facing(t.angle), own = COLOURS[t.kind], person = PEOPLE.has(t.kind);
    // Nobody is quite like the next: which of them, how tall and how broad.
    const some = (t.kind === 'walker' ? WALKING : STANDING)[quality], step = t.kind === 'walker' ? walkers++ : 0, name = person ? some[(t.kind === 'walker' ? step + (step >> 2) : Math.floor(chance(id, 21) * some.length)) % some.length]! : first, tall = person ? 0.89 + 0.17 * chance(id, 6) : 1, wide = person ? tall * (0.95 + 0.1 * chance(id, 22)) : 1;
    // Which step of the walk (never the same as the last one or the one before), and which hair: short, long, a knot, a hat.
    const pose: Item['body'] = person ? [STRIDE[name] ?? 0, t.kind === 'walker' ? STEPS[step % STEPS.length]! : 1, (WOMEN.has(name) ? [0, 1, 2, 0, 0, 3] : [0, 0, 0, 3, 0, 1])[Math.floor(chance(id, 23) * 6)]! + 0.02 + 0.96 * chance(id, 24), WOMEN.has(name) ? -1.53 : -1.6] : [1, 0, 0, 0];
    const hex = t.colors?.[k % t.colors.length] ?? (own ? own[Math.floor(chance(id, 4) * own.length)]! : '#ffffff'), c = new THREE.Color(hex);
    add(t.kind === 'container' && slotted(c) ? 'slot' : name, e, y(e, n), n, turn, [wide, tall, wide], t.kind === 'shelter' || t.kind === 'cafe' || AIRY.has(t.kind) ? 3 : 1.6, hex, t.kind === 'flowers' ? [c.r, c.g, c.b, 0] : pose);
    if (person) items.at(-1)!.color.multiplyScalar(0.8 + 0.4 * chance(id, 25));
    if (person) stands([items.at(-1)!.at], 0.3, 2); else standsLong(turn, l, w);
    blob(e, n, l, w, turn, person ? 1 : AIRY.has(t.kind) ? 0.25 : 0.75, person ? 2 : ROUND.has(t.kind) ? 1 : 0);
    const body = BODIES[t.kind];
    if (body) for (let j = 0; j < body.length; j += 2) cast(new THREE.Vector3(e, y(e, n), -n), turn, body[j]!, body[j + 1]);
    if (rich && t.kind === 'bike' && Math.hypot(e, n) < 150) bikes.push({ item: items.length - 1, at: new THREE.Vector3(e, y(e, n), -n), turn, wide: 1 / BIKE_K, tall: 1 / BIKE_K, who: who.length, slope: [(groundAt(spec.ground, e + 1, n) - groundAt(spec.ground, e - 1, n)) / 2, (groundAt(spec.ground, e, n - 1) - groundAt(spec.ground, e, n + 1)) / 2] });
    if (person) folk.push({ item: items.length - 1, at: new THREE.Vector3(e, y(e, n), -n), turn, wide, tall, who: who.indexOf(name), slope: [(groundAt(spec.ground, e + 1, n) - groundAt(spec.ground, e - 1, n)) / 2, (groundAt(spec.ground, e, n - 1) - groundAt(spec.ground, e, n + 1)) / 2] });
  }));

  // ---------- materials
  const lod = new THREE.LOD() as Crowd, drop: { dispose: () => void }[] = [];
  const bodyShape = /* glsl */ `
  if (body.w < -0.5) {
    // Somebody: the one model stands in other steps of a walk (body.y: 1 its own stride, -1 the other foot in front, near 0 one foot passing the other),
    // is slighter or stouter round the middle, and wears hair or a hat of its own (body.z). body.x: how far its left foot stands in front, body.w: how high the middle of its head is (below nought), metres.
    float side = clamp(transformed.x / 0.04, -1.0, 1.0), limb = look.w / 255.0, up = transformed.y, other = body.y - 1.0, low = clamp((0.92 - up) / 0.92, 0.0, 1.0), pass = 1.0 - smoothstep(0.1, 0.6, abs(body.y)), style = floor(body.z), stout = fract(body.z) - 0.5;
    bool bag = abs(look.z - 13.0) < 0.5, hair = abs(look.z - 11.0) < 0.5;
    if (!bag && up < 0.92) { transformed.z += (1.0 - limb) * other * body.x * side * low; if (up < 0.6) { float lift = (1.0 - limb) * pass * max(side, 0.0); transformed.z += lift * (0.1 * smoothstep(0.6, 0.45, up) - 0.24 * smoothstep(0.5, 0.05, up)); transformed.y += lift * 0.1 * smoothstep(0.5, 0.1, up); } }
    transformed.xz *= 1.0 + stout * 0.26 * smoothstep(0.6, 0.85, up) * smoothstep(1.46, 1.25, up);
    if (hair) {
      vec3 c = vec3(0.0, -body.w, 0.03), d = transformed - c; float nape = smoothstep(0.03, -0.03, d.z), top = smoothstep(0.02, 0.09, d.y);
      transformed = c + d * vec3(1.14, 1.12, 1.12);
      if (style > 0.5 && style < 1.5) { float fall = smoothstep(0.05, -0.05, d.y) * smoothstep(0.08, 0.0, d.z); transformed.y -= 0.17 * fall; transformed.x *= 1.0 + 0.25 * fall; transformed.z -= 0.03 * fall; }
      else if (style > 1.5 && style < 2.5) { float knot = smoothstep(0.02, -0.07, d.z) * smoothstep(0.0, 0.05, d.y) * smoothstep(0.1, 0.05, d.y); transformed.yz += vec2(0.015, -0.055) * knot; }
      else if (style > 2.5) { transformed.xz *= 1.08; transformed.y += 0.035 * top; }
    } else if (up > 1.5) transformed.x *= 0.93;
  }
  else if (body.w > 0.5) { if (transformed.y > 0.5) transformed.y += body.w - 1.0; }
${rich ? CAR_SHAPE : ''}
  else if (abs(look.z - 8.0) < 0.5) { float ax = transformed.z > 0.0 ? 1.33 : -1.33; transformed.z += ax * (body.x - 1.0); }
  else { transformed.z *= body.x; transformed.y += body.z + max(0.0, transformed.y - 0.93) * body.y; }`;
  const things = outside(new THREE.MeshStandardMaterial(), light, {
    key: 'things', rise: '1.2', off: 0.5, vertexHead: 'attribute vec4 tone; attribute vec4 look; attribute vec4 body; varying vec3 vTone; varying vec3 vLook; varying vec3 vPaint;' + (rich ? CAR_VERTEX_HEAD : ''), shape: bodyShape,
    vertex: 'vTone = tone.rgb; vLook = look.xyz; vPaint = instanceColor; if (body.w < -0.5 && body.z >= 3.0 && abs(look.z - 11.0) < 0.5) vLook.z = 13.0;' + (rich ? CAR_VERTEX : ''), fragmentHead: 'varying vec3 vTone; varying vec3 vLook; varying vec3 vPaint; float stMirror; float stPane; vec3 stGlow;' + (rich ? CAR_FRAGMENT_HEAD : ''),
    color: /* glsl */ `
  { ${rich ? 'stCoat = 0.0; stGlassy = 0.0; stThrough = 0.0;' : ''} stPane = 0.0; float kind = floor(vLook.z + 0.5); vec3 c = vTone; stMirror = 0.0; stGlow = vec3(0.0);
    if (kind == 1.0) { c *= vPaint; stMirror = 0.95; }
    else if (kind == ${TINT}.0) c *= vPaint; // a bin, a planter, a frame of timber: its own colour, matte
    else if (kind == 2.0) { c = vec3(0.011, 0.0125, 0.0145); stMirror = 2.3; stPane = 1.0; } // a car's window: dark and without a colour of its own, with the sky in it
    else if (kind == 3.0) { stMirror = 0.8; }
    else if (kind == 4.0) { stMirror = 0.9; }
    else if (kind == 5.0) stGlow = vec3(stNight * stGlowK); // milk glass: its own light is worked out below
    else if (kind == 7.0) { c *= 0.7 + 0.6 * stNoise(vStP.xz * 6.0 + vStP.y * 5.0); c = mix(c, c * vec3(1.3, 0.95, 0.75), stSnow * 0.5); }
    else if (kind == 9.0) { c *= vPaint * (0.84 + 0.32 * stNoise(vec2((vStP.x - vStP.z) * 13.0, (vStP.x + vStP.z) * 4.0 + vStP.y * 6.0))); } // cloth, in soft folds
    else if (kind == 10.0) { float w = fract(dot(vPaint, vec3(37.3, 71.9, 19.7))); c *= w < 0.2 ? vec3(0.03, 0.042, 0.075) : w < 0.38 ? vec3(0.022) : w < 0.52 ? vec3(0.23, 0.18, 0.12) : w < 0.66 ? vec3(0.1, 0.11, 0.12) : w < 0.8 ? vec3(0.065, 0.09, 0.135) : w < 0.9 ? vec3(0.1, 0.095, 0.06) : vec3(0.085, 0.045, 0.035); }
    else if (kind == 11.0) { float w = fract(dot(vPaint, vec3(13.1, 47.7, 91.3))); c *= w < 0.34 ? vec3(0.018, 0.012, 0.009) : w < 0.66 ? vec3(0.05, 0.028, 0.014) : w < 0.8 ? vec3(0.17, 0.115, 0.05) : w < 0.88 ? vec3(0.11, 0.035, 0.014) : vec3(0.2, 0.195, 0.19); }
    else if (kind == 12.0) { float w = fract(dot(vPaint, vec3(61.7, 23.9, 53.3))); c *= w < 0.5 ? vec3(0.58, 0.34, 0.24) : w < 0.75 ? vec3(0.44, 0.25, 0.16) : w < 0.9 ? vec3(0.24, 0.12, 0.07) : vec3(0.1, 0.05, 0.03); }
    else if (kind == 13.0) { float w = fract(dot(vPaint, vec3(83.1, 11.9, 41.3))); c *= w < 0.3 ? vec3(0.12, 0.055, 0.025) : w < 0.5 ? vec3(0.025) : w < 0.65 ? vec3(0.22, 0.05, 0.04) : w < 0.8 ? vec3(0.05, 0.09, 0.12) : vec3(0.3, 0.24, 0.15); } // a bag, a scarf
    if (kind > 8.5 && kind < ${TINT}.5) c += stNight * vec3(0.02, 0.022, 0.026) * (1.0 - smoothstep(0.02, 0.1, max(c.r, max(c.g, c.b)))); // black cloth is a dark grey once a lamp falls on it
    ${rich ? CAR_COLOR : ''}
    c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * smoothstep(0.55, 0.85, vStN.y) * (kind == 5.0 ? 0.0 : 0.93));
    stMirror *= 1.0 - 0.85 * stSnow * smoothstep(0.55, 0.85, vStN.y);
    diffuseColor.rgb = c; }`,
    rough: 'roughnessFactor = clamp(vLook.x / 255.0, 0.45, 1.0); metalnessFactor = vLook.y / 255.0 * 0.5 * (1.0 - stPane);', glow: /* glsl */ `
  // A lamp's milk glass: the bulb shines through its middle, the holder it hangs from is a shadow over that, and toward the rim the light falls off and grows warmer. No part of it is one flat white.
  if (vLook.z > 4.5 && vLook.z < 5.5) { vec3 g = normalize(normal); float k = clamp(abs(dot(g, normalize(vViewPosition))), 0.0, 1.0), bulb = 1.0 - smoothstep(0.12, 0.62, length(g.xy * vec2(1.35, 0.95) - vec2(0.0, -0.06)));
    float held = (1.0 - smoothstep(0.1, 0.2, abs(g.x))) * smoothstep(0.24, 0.42, g.y), under = smoothstep(0.72, 0.95, -vStN.y);
    stGlow *= (mix(vec3(0.62, 0.27, 0.075), vec3(1.5, 0.92, 0.42), k * k) + vec3(1.5, 1.15, 0.72) * bulb) * (1.0 - 0.45 * held) * (1.0 - 0.4 * under); }
  totalEmissiveRadiance += stGlow;`, mirror: 'stMirror', road: 0.28, seen: (rich ? 'vCar.w != 0.0 ? vec3(0.0) : ' : '') + 'stPane > 0.5 ? mix(vec3(dot(stIn, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.9, 1.0, 1.13), stIn, 0.25) : stIn',
    // The sun on a door is a sheen, not a pale patch with a hard edge.
    // At night people and what stands about are lit by the lamps on the side that turns to them, by the pavement from below and by the town's sky all round: nobody is a black cut-out.
    light: `if (stMirror < 0.05 && vLook.z != 5.0) { float one = length(stTo), to = one > 1e-3 ? dot(vStN.xz, vec2(stTo.x, -stTo.y)) / one : 0.0;
    stLamps += stLamp * (min(one, 0.8) * (0.06 + 0.24 * max(0.0, 0.35 + 0.65 * to)) + 0.05 * stFlat) + stNight * stGlowK * vec3(0.3, 0.37, 0.5) * (0.55 + 0.45 * vStN.y); }`,
    last: `if (stMirror > 0.5) reflectedLight.directSpecular *= 0.35;${rich ? CAR_LAST : ''}`,
  });
  // Every instanced draw brings its own colour; three only declares it for `vColor`, which is not wanted here.
  const seen = things.onBeforeCompile;
  things.onBeforeCompile = (s, r) => { seen(s, r); s.vertexShader = s.vertexShader.replace('attribute vec4 body;', 'attribute vec4 body;\n#ifndef USE_INSTANCING_COLOR\n#define instanceColor vec3(1.0)\n#endif\n'); };
  const bark = { value: plain('#867a6f') }, leaf = { value: noLeaves() as THREE.Texture }, spray = { value: noLeaves() as THREE.Texture }, soft = { value: 0 }, bushTint = { value: new THREE.Color(1, 1, 1) }, leafTint = { value: new THREE.Color(1, 1, 1) }, cherryTint = { value: new THREE.Color(1, 1, 1) }, flowerTint = { value: new THREE.Color(1, 1, 1) }, bloom = { value: 1 }, sheet = { value: plain('#000000') as THREE.Texture }, outlines = { value: plain('#000000') as THREE.Texture };
  // Where the picture has more than one point a pixel, a leaf's edge covers a part of them and is soft. The picture under it keeps its own alpha.
  const cut = () => new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaToCoverage: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor });
  const isTree = (name: string) => name === 'lime' || name === 'cherry';
  const wood = (name: string) => outside(cut(), light, {
    key: 'wood', rise: '(instanceMatrix * vec4(transformed, 1.0)).y - instanceMatrix[3].y', off: 0.3, uniforms: { stBark: bark, stLeaf: isTree(name) ? spray : leaf, stSoft: soft, stBloom: bloom, stLeafTint: name === 'cherry' ? cherryTint : name === 'bush' || name === 'hedge' ? bushTint : name === 'flowers' ? flowerTint : leafTint, stCrown: { value: new THREE.Vector3(...(name === 'lime' || name === 'cherry' ? CROWN[name] : [0, 0, 0])) } },
    vertexHead: 'uniform vec3 stSunTo; uniform vec3 stCrown; varying float vSelf; attribute vec4 tone; attribute vec4 look; attribute vec4 body; attribute vec2 uv1x; varying vec3 vTone; varying float vKind; varying vec2 vLeafUv; varying float vTree;', vertex: /* glsl */ `vTone = tone.rgb; vKind = look.z; vLeafUv = uv1x; vTree = body.w; vSelf = 1.0;
  if (look.z > ${TINT - 0.5}) vTone *= body.rgb; // a flower: its clump's own colour
  #ifdef USE_INSTANCING
  // How much of its own crown the sun has to come through before it gets here: the far side and the inside are darker, with no edge anywhere.
  if (stCrown.y > 0.0) {
    mat3 im = mat3(instanceMatrix); vec3 k = vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])), rr = vec3(stCrown.y, stCrown.z, stCrown.y), d = normalize((transpose(im) * stSunTo) / k) / rr, q = (position - vec3(0.0, stCrown.x, 0.0)) / rr;
    float a = dot(d, d), b = dot(q, d), c = min(0.0, dot(q, q) - 1.0);
    vSelf = 0.1 + 0.9 * exp(-((-b + sqrt(b * b - a * c)) / a) / (stCrown.y * 0.62));
  }
  #endif`,
    fragmentHead: 'varying vec3 vTone; varying float vKind; varying vec2 vLeafUv; varying float vTree; varying float vSelf; uniform sampler2D stBark; uniform sampler2D stLeaf; uniform vec3 stLeafTint; uniform float stSoft; uniform float stBloom; float stThin;\n// No two shrubs side by side are of one kind: a dark evergreen, a plain green, a grey-green, a yellow one.\nvec3 stShrub(float w) { return w < 0.28 ? vec3(0.62, 0.8, 0.72) : w < 0.56 ? vec3(1.0, 1.06, 0.9) : w < 0.8 ? vec3(1.3, 1.3, 1.75) : vec3(1.75, 1.5, 0.7); }',
    color: /* glsl */ `
  { vec3 c = vTone; stThin = 0.0; vec2 dx = dFdx(vLeafUv), dy = dFdy(vLeafUv);
    if (vKind > ${TINT - 0.5}) { if (stBloom < 0.5) discard; stThin = 1.0; } // a bloom, gone in winter; light comes through it as through a leaf
    else if (vKind > 6.5) { vec4 l = textureGrad(stLeaf, vLeafUv, dx, dy); 
      // A spray seen from its side would be a hard line: it goes instead.
      float a = l.a * smoothstep(0.04, 0.3, abs(dot(normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))), normalize(vViewPosition))));
      a = stSoft > 0.5 ? clamp((a - ${CUT}) / max(fwidth(a), 0.02) + 0.5, 0.0, 1.0) : step(${CUT}, a); if (a < 0.02) discard;
      diffuseColor.a = a; c = vTone * l.rgb * stLeafTint * (vTree < 1.5 ? vec3(0.92 + 0.16 * vTree) : stShrub(vTree - 2.0)); stThin = 1.0; }
    else if (vKind > 5.5) { vec3 b = textureGrad(stBark, vLeafUv, dx, dy).rgb * vTone; c = mix(vec3(dot(b, vec3(0.3, 0.6, 0.1))) * vec3(1.06, 1.0, 0.93), b, 0.22) * 1.9; }
    else c *= stLeafTint * (vTree < 1.5 ? vec3(1.0) : stShrub(vTree - 2.0)) * (0.65 + 0.7 * stNoise(vStP.xz * 5.0 + vStP.y * 3.7)); // what lies behind the leaves of a bush or a hedge
    c *= 1.0 - 0.3 * stWet;
    c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * smoothstep(0.35, 0.8, vStN.y * (gl_FrontFacing ? 1.0 : -1.0)) * 0.75);
    diffuseColor.rgb = c; }`,
    // A leaf is lit the same from both sides: it keeps the crown's own way of facing.
    normal: '#ifdef DOUBLE_SIDED\n  if (stThin > 0.5) normal *= faceDirection;\n#endif',
    // A leaf lets some light through, so the shady side of a crown is never black.
    light: /* glsl */ `if (stThin > 0.5) {
    stOpen = min(1.35, stOpen * 1.6 + 0.12) * (0.62 + 0.38 * vSelf);
    // A house's shadow creeps softly over a crown: read in five places, and each twig stands a little nearer or further.
    float wide = 1.5 * stMap.z, jit = (stNoise(vStP.xz * 2.7 + vStP.y * 2.1) - 0.5) * 1.6, w = max(stMap.w, 1.3), y = stAt.y + jit; vec2 o = vec2(jit * stMap.z, -jit * stMap.z);
    stLit = 0.2 * (smoothstep(-w, w, y - stDark) + smoothstep(-w, w, y - texture2D(stSunMap, stUv + o + vec2(wide, 0.0)).r) + smoothstep(-w, w, y - texture2D(stSunMap, stUv + o - vec2(wide, 0.0)).r) + smoothstep(-w, w, y - texture2D(stSunMap, stUv + o + vec2(0.0, wide)).r) + smoothstep(-w, w, y - texture2D(stSunMap, stUv + o - vec2(0.0, wide)).r));
    stLit *= vSelf;
    // A lamp's light falls on the leaves round it: most on those that turn to it, some comes through, and none is left high over it.
    float under = 1.0 - smoothstep(4.6, 8.0, vStRise), side = length(stTo);
    stLamps = stLamps * 0.55 + vec3(0.95, 0.9, 1.05) * stLamp * under * ((0.2 + 0.5 * max(0.0, 0.45 - vStN.y)) * stFlat + 0.2 * side * (0.55 + 0.45 * dot(vStN.xz, vec2(stTo.x, -stTo.y) / max(side, 1e-3))));
    // At night the town's own light finds every crown: from the sky over the roofs on its top, from windows on its sides.
    stLamps += stNight * stGlowK * (vec3(0.62, 0.66, 0.6) * (0.3 + 0.7 * max(0.0, vStN.y)) * (0.4 + 0.6 * vSelf) + vec3(0.8, 0.58, 0.3) * stSide * (0.3 + 0.7 * (1.0 - stS.r)) * (1.0 - 0.6 * smoothstep(6.0, 16.0, vStRise)));
    #if NUM_DIR_LIGHTS > 0
    { float one = 1.0;
      #ifdef LT_LIT
      one = ltMode.y > 0.5 ? 0.0 : 1.0; // the still view's pieces of the sky come through no leaf
      #endif
      vec3 to = directionalLights[0].direction;
      #ifdef LT_LIT
      to = ltSunWay(to);
      #endif
      float away = max(0.0, -dot(normal, to)), through = pow(max(0.0, dot(normalize(vViewPosition), -to)), 3.0);
      stLamps += one * directionalLights[0].color * stLit * (1.0 - 0.85 * stBare) * (0.06 + 0.26 * away + 0.36 * through) * vec3(1.1, 1.12, 0.72); }
    #endif
  }`, rough: 'roughnessFactor = 0.9;',
    // A crown under a blue sky stays one green: the sky's blue is dulled on it, and it has next to no shine.
    last: /* glsl */ `if (stThin > 0.5) {
    vec3 own = diffuseColor.rgb / max(diffuseColor.g, 1e-4) * vec3(1.02, 1.0, 1.12);
    vec3 a = reflectedLight.directDiffuse, b = reflectedLight.indirectDiffuse;
    reflectedLight.directDiffuse = vec3(max(a.r, a.g * own.r), a.g, min(a.b, a.g * own.b)); reflectedLight.indirectDiffuse = vec3(max(b.r, b.g * own.r), b.g, min(b.b, b.g * own.b));
    reflectedLight.directSpecular *= 0.35; reflectedLight.indirectSpecular *= 0.35; }`,
  });

  // ---------- one draw for every kind and level
  type Set1 = { mesh: THREE.InstancedMesh; look: Look; tris: number };
  const kindOf = Uint8Array.from(items, (i) => i.sort), dist = new Float32Array(items.length), inView = new Float32Array(items.length), pick = new Uint8Array(items.length), sets: Set1[][] = [], byKind = list.map((_, k) => items.reduce((s, i) => s + (i.sort === k ? 1 : 0), 0));
  const levels: { levels: { tris: number; upTo: number; most?: number }[] }[] = [];
  const dress = (g: THREE.BufferGeometry, n: number, isWood: boolean) => { g.setAttribute('body', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 4), 4)); if (isWood) { g.setAttribute('uv1x', g.getAttribute('uv') ?? new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2)); } return g; };
  let far1: Set1 | null = null;
  list.forEach((s, k) => {
    const row: Set1[] = [], folks = who.includes(s.name);
    levels.push({ levels: s.looks.map((l) => ({ tris: 0, upTo: l.upTo, ...(l.most ? { most: l.most } : {}) })) });
    s.looks.forEach((look, j) => {
      const shared = folks && j === s.looks.length - 1, n = shared ? folk.length : byKind[k]!;
      if (shared && far1) { levels[k]!.levels[j]!.tris = far1.tris; row.push(far1); return; }
      const g = dress(look.stand(), n, !!s.wood), m = s.wood ? wood(s.name) : things, mesh = new THREE.InstancedMesh(g, m, Math.max(1, n));
      if (m !== things) drop.push(m);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.count = 0; mesh.frustumCulled = false; mesh.name = `street-${s.name}-${j}`; mesh.visible = n > 0;
      if (TINTED.has(s.name)) mesh.setColorAt(0, new THREE.Color(1, 1, 1));
      // Only a picture with several points a pixel can hold a soft edge; the still view smooths them its own way.
      if (s.wood) mesh.onBeforeRender = (r) => { const to = r.getRenderTarget(); soft.value = (to ? to.samples > 1 : r.getContext().getContextAttributes()?.antialias) ? 1 : 0; };
      const tris = (g.index?.count ?? 0) / 3;
      levels[k]!.levels[j]!.tris = tris; row.push({ mesh, look, tris });
      if (shared) far1 = row[j]!;
      if (n) lod.add(mesh);
    });
    sets.push(row);
  });
  drop.push(things);

  // ---------- soft dark under everything that stands, the trees' shadows, the lamps' wires
  let still = 0;
  // A shadow goes with its thing: what is too far off, or too much for this machine to draw, throws none.
  const follow: { on: THREE.BufferAttribute; item: number[] }[] = [];
  // A tree's shadow and a lamp's glow are drawn however its thing is, or not at all: they go only with what is not put in your home.
  const withThing: typeof follow = [];
  const onlyWith = (g: THREE.BufferGeometry, item: number[], per: typeof THREE.BufferAttribute) => { const on = new per(new Float32Array(item.length).fill(1), 1); g.setAttribute('on', on); withThing.push({ on, item }); };
  if (dark.triangles) {
    const m = keptOut(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, vertexShader: 'attribute vec4 blob; attribute float on; varying vec4 vB; void main() { vB = blob; gl_Position = on > 0.5 ? projectionMatrix * modelViewMatrix * vec4(position, 1.0) : vec4(2.0, 2.0, 2.0, 1.0); }', fragmentShader: `varying vec4 vB; void main() {
      // Under a car: black below its floor, a dark edge along the sills, then a wide soft rim.
      if (vB.w > 2.5) { vec2 c = abs(vB.xy) * vec2(1.28, 2.55), o = max(c - vec2(0.5, 1.72), 0.0); float r = length(o); gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - (1.0 - 0.9 * (1.0 - smoothstep(0.2, 0.46, r))) * (1.0 - 0.42 * pow(max(0.0, 1.0 - r / 0.78), 1.5))); return; }
      // Under a person: darkest between the feet, and round that the wide soft dark a body leaves in the light of the sky, in the shade as in the sun.
      if (vB.w > 1.5) { float r = length(vB.xy), out1 = max(0.0, 1.0 - r); gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0 - (1.0 - 0.5 * (1.0 - smoothstep(0.05, 0.55, r))) * (1.0 - 0.44 * out1 * sqrt(out1))); return; }
      vec2 q = abs(vB.xy); float a = vB.z < 0.0 ? 1.0 - smoothstep(0.1, 1.0, length(q)) : (1.0 - smoothstep(0.45, 1.0, q.x)) * (1.0 - smoothstep(0.62, 1.0, q.y)); gl_FragColor = vec4(0.0, 0.0, 0.0, 0.76 * abs(vB.z) * a * a); }` }), light.keep, 'position');
    const g = dark.geometry(), on = new THREE.Float32BufferAttribute(new Float32Array(under.length).fill(1), 1), mesh = new THREE.Mesh(g, m); g.setAttribute('on', on); follow.push({ on, item: under.map((u) => u.item) }); mesh.name = 'street-under'; mesh.renderOrder = 2; lod.add(mesh); drop.push(g, m); still += dark.triangles;
  }
  if (shadows.length) {
    const g = new THREE.InstancedBufferGeometry(), n = shadows.length, at = new Float32Array(n * 3), size = new Float32Array(n * 4), rect = new Float32Array(n * 4);
    shadows.forEach((s, i) => { at.set([s.at.x, s.at.y + 0.03, s.at.z], i * 3); size.set([s.w, s.h, ...s.slope], i * 4); const r = SHEET[s.name].side[i % 2]!; rect.set([r[0] / 1024, 1 - (r[1] + r[3]) / 512, r[2] / 1024, r[3] / 512], i * 4); });
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 3)); g.setAttribute('size', new THREE.InstancedBufferAttribute(size, 4)); g.setAttribute('rect', new THREE.InstancedBufferAttribute(rect, 4)); g.instanceCount = n;
    onlyWith(g, shadows.map((s) => s.item), THREE.InstancedBufferAttribute);
    const u = light.uniforms, m = keptOut(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -5, side: THREE.DoubleSide, uniforms: { stSunTo: u.stSunTo, stSunPart: u.stSunPart, stSunMap: u.stSunMap, stMap: u.stMap, stSheet: sheet },
      vertexShader: 'attribute float on; attribute vec3 at; attribute vec4 size; attribute vec4 rect; uniform vec3 stSunTo; varying vec2 vUv2; varying vec3 vP; varying float vUp; void main() { vUp = position.y; vec2 to = -stSunTo.xz / max(stSunTo.y, 0.12), across = normalize(vec2(-stSunTo.z, stSunTo.x) + 1e-5); vec2 d = across * position.x * size.x + to * position.y * size.y; vP = vec3(at.x + d.x, at.y + d.x * size.z + d.y * size.w, at.z + d.y); vUv2 = rect.xy + vec2(position.x + 0.5, position.y) * rect.zw; gl_Position = on > 0.5 ? projectionMatrix * modelViewMatrix * vec4(vP, 1.0) : vec4(2.0, 2.0, 2.0, 1.0); }',
      fragmentShader: 'uniform sampler2D stSheet; uniform sampler2D stSunMap; uniform vec4 stMap; uniform float stSunPart; varying vec2 vUv2; varying vec3 vP; varying float vUp; void main() { float dark = texture2D(stSunMap, (vec2(vP.x, -vP.z) - stMap.xy) * stMap.z).g, a = smoothstep(0.08, 0.85, texture2D(stSheet, vec2(vUv2.x, vUv2.y * 0.5 + 0.5), 1.6 + 1.8 * vUp).r); gl_FragColor = vec4(0.0, 0.0, 0.0, a * mix(0.88, 0.74, vUp) * stSunPart * smoothstep(-stMap.w, stMap.w, vP.y + 0.1 - dark)); }',
    }), light.keep, 'vP');
    const mesh = new THREE.Mesh(g, m); mesh.name = 'street-tree-shade'; mesh.frustumCulled = false; mesh.renderOrder = 2; lod.add(mesh); drop.push(g, m); still += n * 2;
    mesh.onBeforeRender = () => {};
  }
  const goesWith = (g: THREE.BufferGeometry, of4: readonly { item: number }[]) => { const on = new THREE.InstancedBufferAttribute(new Float32Array(of4.length).fill(1), 1); g.setAttribute('on', on); follow.push({ on, item: of4.map((c) => c.item) }); };
  // People's shadows: each one's outline as the sun sees it, laid on the ground away from the sun. One draw for all.
  const shades = [...folk, ...bikes], rows = who.length + (bikes.length ? 1 : 0);
  if (shades.length) {
    const g = new THREE.InstancedBufferGeometry(), at = new Float32Array(shades.length * 4), size = new Float32Array(shades.length * 4), row = new Float32Array(shades.length);
    shades.forEach((p, i) => { at.set([p.at.x, p.at.y + 0.03, p.at.z, p.turn], i * 4); size.set([p.wide, p.tall, ...p.slope], i * 4); row[i] = p.who; });
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4)); g.setAttribute('size', new THREE.InstancedBufferAttribute(size, 4)); g.setAttribute('who', new THREE.InstancedBufferAttribute(row, 1)); g.instanceCount = shades.length; goesWith(g, shades);
    const u = light.uniforms, m = keptOut(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -5, side: THREE.DoubleSide, uniforms: { stSunTo: u.stSunTo, stSunPart: u.stSunPart, stSunMap: u.stSunMap, stMap: u.stMap, stSheet: outlines },
      vertexShader: `attribute vec4 at; attribute vec4 size; attribute float who; attribute float on; uniform vec3 stSunTo; varying vec2 vUv2; varying vec3 vP; varying float vUp;
      void main() {
        vec2 to = -stSunTo.xz / max(stSunTo.y, 0.16), across = normalize(vec2(-stSunTo.z, stSunTo.x) + 1e-5);
        // The way across as this person has it: which of the eight outlines the sun sees.
        float c = cos(at.w), s = sin(at.w), way = mod(floor(atan(s * across.x + c * across.y, c * across.x - s * across.y) / 6.2831853 * ${WAYS}.0 + 0.5), ${WAYS}.0);
        vec2 d = across * position.x * size.x * ${CELL_M[0].toFixed(2)} + to * position.y * size.y * ${CELL_M[1].toFixed(2)};
        vP = vec3(at.x + d.x, at.y + d.x * size.z + d.y * size.w, at.z + d.y); vUp = position.y; vUv2 = vec2((way + position.x + 0.5) / ${WAYS}.0, (who + position.y) / ${rows}.0);
        gl_Position = stSunPart > 0.02 && on > 0.5 ? projectionMatrix * modelViewMatrix * vec4(vP, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`.replace('uniform vec3 stSunTo;', 'uniform vec3 stSunTo; uniform float stSunPart;'),
      fragmentShader: 'uniform sampler2D stSheet; uniform sampler2D stSunMap; uniform vec4 stMap; uniform float stSunPart; varying vec2 vUv2; varying vec3 vP; varying float vUp; void main() { float dark = texture2D(stSunMap, (vec2(vP.x, -vP.z) - stMap.xy) * stMap.z).g, a = texture2D(stSheet, vUv2).r; gl_FragColor = vec4(0.0, 0.0, 0.0, a * mix(0.72, 0.6, vUp) * stSunPart * smoothstep(-stMap.w, stMap.w, vP.y + 0.1 - dark)); }',
    }), light.keep, 'vP');
    const mesh = new THREE.Mesh(g, m); mesh.name = 'street-people-shade'; mesh.frustumCulled = false; mesh.renderOrder = 2; lod.add(mesh); drop.push(g, m); still += shades.length * 2;
  }
  // Cars, lamps and the rest: how far the sun's way to a point on the ground runs through the thing. One draw for all.
  if (casts.length) {
    const g = new THREE.InstancedBufferGeometry(), put = (name: string, of4: (c: (typeof casts)[number]) => number[]) => g.setAttribute(name, new THREE.InstancedBufferAttribute(Float32Array.from(casts.flatMap(of4)), 4));
    const reach = (b: Body) => Math.hypot(Math.abs(b[0]) + Math.abs(b[3]), Math.abs(b[2]) + b[5]);
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = casts.length; goesWith(g, casts);
    put('at', (c) => [c.at.x, c.at.y + 0.03, c.at.z, c.turn]); put('a1', (c) => c.a.slice(0, 4)); put('a2', (c) => [c.a[4], c.a[5], Math.max(reach(c.a), reach(c.b)) + 0.05, Math.max(c.a[1] + c.a[4], c.b[1] + c.b[4])]); put('b1', (c) => c.b.slice(0, 4)); put('b2', (c) => [c.b[4], c.b[5], ...c.slope]);
    const u = light.uniforms, m = keptOut(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -5, side: THREE.DoubleSide, uniforms: { stSunTo: u.stSunTo, stSunPart: u.stSunPart, stSunMap: u.stSunMap, stMap: u.stMap },
      vertexShader: `attribute float on; attribute vec4 at; attribute vec4 a1; attribute vec4 a2; attribute vec4 b1; attribute vec4 b2; uniform vec3 stSunTo; uniform float stSunPart;
      varying vec2 vAt; varying vec3 vP; varying vec4 vA1; varying vec4 vB1; varying vec4 vHalf; varying vec3 vTo;
      vec2 own(vec2 w) { float c = cos(at.w), s = sin(at.w); return vec2(c * w.x - s * w.y, s * w.x + c * w.y); }
      void main() {
        vec3 sun = normalize(vec3(stSunTo.x, max(stSunTo.y, 0.16), stSunTo.z)); vec2 to = -sun.xz / max(length(sun.xz), 1e-4), across = vec2(-to.y, to.x);
        vec2 d = across * position.x * a2.z + to * mix(-a2.z, a2.z + a2.w * length(sun.xz) / sun.y, position.y);
        vP = vec3(at.x + d.x, at.y + d.x * b2.z + d.y * b2.w, at.z + d.y); vAt = own(d); vec2 t = own(sun.xz); vTo = vec3(t.x, sun.y, t.y); vA1 = a1; vB1 = b1; vHalf = vec4(a2.xy, b2.xy);
        vec4 p = modelViewMatrix * vec4(vP, 1.0);
        gl_Position = stSunPart > 0.02 && on > 0.5 && -p.z < 260.0 ? projectionMatrix * p : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
      fragmentShader: `uniform sampler2D stSunMap; uniform vec4 stMap; uniform float stSunPart; varying vec2 vAt; varying vec3 vP; varying vec4 vA1; varying vec4 vB1; varying vec4 vHalf; varying vec3 vTo;
      // Metres of the way to the sun that lie inside a box, or inside an upright drum.
      float through(vec3 c, vec3 h) {
        vec3 p = vec3(vAt.x, 0.0, vAt.y) - c, to = vTo + vec3(1e-4), k = abs(h) / abs(to), m = -p / to; vec3 n = m - k, f = m + k;
        if (h.x < 0.0) { float q = dot(to.xz, to.xz), b = dot(p.xz, to.xz) / q, w = sqrt(max(0.0, b * b - (dot(p.xz, p.xz) - h.x * h.x) / q)); n.xz = vec2(-b - w); f.xz = vec2(-b + w); }
        return min(f.x, min(f.y, f.z)) - max(n.x, max(n.y, n.z));
      }
      float dark(float d, float soft) { return clamp(d / max(soft, 1.2 * fwidth(d)), 0.0, 1.0); }
      void main() {
        float a = max(dark(through(vA1.xyz, vec3(vA1.w, vHalf.xy)), min(0.3, 1.2 * abs(vA1.w))), dark(through(vB1.xyz, vec3(vB1.w, vHalf.zw)), min(0.3, 1.2 * abs(vB1.w))));
        float roof = texture2D(stSunMap, (vec2(vP.x, -vP.z) - stMap.xy) * stMap.z).r;
        gl_FragColor = vec4(0.0, 0.0, 0.0, 0.66 * a * stSunPart * smoothstep(-stMap.w, stMap.w, vP.y + 0.1 - roof));
      }`,
    }), light.keep, 'vP');
    const mesh = new THREE.Mesh(g, m); mesh.name = 'street-cast'; mesh.frustumCulled = false; mesh.renderOrder = 2; lod.add(mesh); drop.push(g, m); still += casts.length * 2;
  }
  if (wires.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)); // A wire is thin and a line always one pixel: the further off, the fainter. From the air it stays, or the lamp would hang on nothing.
    const px = { value: 1 }, m = keptOut(new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { stPx: px, stBounce: light.uniforms.stBounce }, vertexShader: 'uniform float stPx; varying float vA; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); float up = cameraPosition.y - (modelMatrix * vec4(position, 1.0)).y; vA = clamp(0.03 * stPx / max(0.1, -p.z), 0.3, 0.9) * (1.0 - smoothstep(90.0, 170.0, -p.z)); gl_Position = projectionMatrix * p; }', fragmentShader: 'uniform vec3 stBounce; varying float vA; void main() { if (vA < 0.01) discard; gl_FragColor = vec4(stBounce * 0.02, vA); }' }), light.keep, 'position'), l = new THREE.LineSegments(g, m), view = new THREE.Vector2();
    l.onBeforeRender = (r, _s, c) => { px.value = r.getDrawingBufferSize(view).y * 0.5 * (c as THREE.PerspectiveCamera).projectionMatrix.elements[5]!; m.uniformsNeedUpdate = true; }; l.name = 'street-wires'; l.renderOrder = 4; lod.add(l); drop.push(g, m); }

  // The small soft glow round each lamp's glass at night, fainter with distance; the glass itself is lit by its own material. One draw call.
  // A machine without a graphics card does without it.
  if (heads.length && !drawsPlain()) {
    const g = new THREE.BufferGeometry(), px = { value: 1 }, view = new THREE.Vector2(); g.setAttribute('position', new THREE.Float32BufferAttribute(heads, 3));
    onlyWith(g, lit, THREE.Float32BufferAttribute);
    const m = registerMaterial(keptOut(new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { stPx: px, stNight: light.uniforms.stNight, stGlowK: light.uniforms.stGlowK },
      vertexShader: `attribute float on; uniform float stPx; uniform float stNight; varying float vFar; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); p.xyz *= 1.0 - 0.4 / max(1.0, -p.z); gl_Position = stNight > 0.02 && on > 0.5 ? projectionMatrix * p : vec4(2.0, 2.0, 2.0, 1.0); vFar = 1.0 / (1.0 + pow(max(0.0, -p.z - ${PAST}) / 150.0, 2.0)); gl_PointSize = clamp(2.3 * stPx / max(0.1, -p.z), 5.0, 220.0); }`,
      fragmentShader: `uniform float stNight; uniform float stGlowK; varying float vFar; void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0, soft = max(0.0, 1.0 - r);
        #ifdef TONE_MAPPING
          soft *= 0.72; // while the view moves it is added to a finished picture, where the same light looks twice as strong as in the still one
        #endif
        gl_FragColor = vec4(vec3(1.0, 0.55, 0.23) * stNight * stGlowK * (1.7 * pow(soft, 5.0) + 0.09 * soft * soft) * vFar, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }), light.keep, 'position'));
    const p = new THREE.Points(g, m); p.name = 'street-lamp-glow'; p.renderOrder = 5; p.raycast = () => {};
    p.onBeforeRender = (r, _s, c) => { px.value = r.getDrawingBufferSize(view).y * 0.5 * (c as THREE.PerspectiveCamera).projectionMatrix.elements[5]!; m.uniformsNeedUpdate = true; };
    lod.add(p); drop.push(g, m); still += heads.length / 3;
  }

  // ---------- which model for which thing
  const eye = new THREE.Vector3(), last = new THREE.Vector3(Infinity, 0, 0), way = new THREE.Vector3(), lastWay = new THREE.Vector3(), inv = new THREE.Matrix4(), view = new THREE.Matrix4(), frustum = new THREE.Frustum(), ball = new THREE.Sphere();
  let drawn = 0, stale = true, fov = 0;
  // What would stand in your home whole, a car or a person, is not put there (keep.ts): worked out again for another home or place.
  const inHome = new Uint8Array(items.length), placed = new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0), spot = new THREE.Vector3();
  let kept = -1;
  const sort = () => {
    if (kept === light.keep.version && placed.equals(lod.matrixWorld)) return;
    kept = light.keep.version; placed.copy(lod.matrixWorld); stale = true;
    items.forEach((it, i) => { const f = it.foot!; inHome[i] = f.at.some((a) => { spot.copy(a).applyMatrix4(placed); return light.keep.hits(spot.x, spot.z, f.r, spot.y + f.tall); }) ? 1 : 0; });
    for (const { on, item } of withThing) { item.forEach((i, j) => on.setX(j, inHome[i] ? 0 : 1)); on.needsUpdate = true; }
    // Nor does it light anything: no pool round a lamp's foot, no headlights on the road.
    light.leaveOut(new Set<StreetLamp | StreetCar>([...spec.lamps.filter((_, i) => inHome[lit[i]!]), ...onTheirWay.filter((_, i) => inHome[carsAt + spec.cars.length + i])]));
  };
  lod.autoUpdate = true;
  lod.update = (camera: THREE.Camera) => {
    sort();
    inv.copy(lod.matrixWorld).invert();
    eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv);
    way.set(0, 0, -1).transformDirection(camera.matrixWorld);
    // The lens, and where the picture lies on the screen: an open panel moves it aside, and other things come into view.
    const p = camera.projectionMatrix.elements, f = p[0]! + 7 * p[5]! + 31 * Math.round((p[8] ?? 0) * 50) + 977 * Math.round((p[9] ?? 0) * 50) + (outlook.camera === camera && outlook.box ? outlook.box.reduce((a, v, i) => a + v * 13 ** (i + 1), 1e5) : 0);
    if (!stale && eye.distanceToSquared(last) < 0.16 && way.dot(lastWay) > 0.9994 && f === fov) return;
    const moved = stale || eye.distanceToSquared(last) >= 0.16;
    stale = false; fov = f; last.copy(eye); lastWay.copy(way);
    if (moved) for (let i = 0; i < items.length; i++) dist[i] = Math.max(0, items[i]!.at.distanceTo(eye) - items[i]!.r * 0.4);
    outward(camera, view).multiply(lod.matrixWorld);
    frustum.setFromProjectionMatrix(view);
    // What the camera does not see takes no room from what it does.
    for (let i = 0; i < items.length; i++) { const it = items[i]!; ball.center.copy(it.at); ball.center.y += it.r * 0.6; ball.radius = it.r * 1.25 + 1; inView[i] = !inHome[i] && (it.plot === undefined || away!(it.plot)) && frustum.intersectsSphere(ball) ? dist[i]! : Infinity; }
    drawn = pickLevels(kindOf, inView, levels as Kind[], room - still, pick);
    // One that stands just outside the picture still throws its shadow into it.
    for (const { on, item } of follow) item.forEach((i, j) => { const o = inHome[i] || (pick[i] === HIDDEN && (inView[i]! < Infinity || dist[i]! > levels[kindOf[i]!]!.levels.at(-1)!.upTo)) ? 0 : 1; if (on.getX(j) !== o) { on.setX(j, o); on.needsUpdate = true; } });
    for (const row of sets) for (const s of row) s.mesh.count = 0;
    // Near to far, so that what is hidden is not worked out.
    const order = [...items.keys()].sort((a, b) => dist[a]! - dist[b]!);
    for (const i of order) {
      const it = items[i]!, l = pick[i]!;
      if (l === HIDDEN) continue;
      const s = sets[it.sort]![l]!, k = s.mesh.count++;
      s.mesh.setMatrixAt(k, it.m);
      const b = s.mesh.geometry.getAttribute('body') as THREE.InstancedBufferAttribute;
      b.setXYZW(k, it.body[3] < -0.5 && !s.look.file ? 0.2 : it.body[0], it.body[1], it.body[2], list[it.sort]!.wood ? chance(i, 19) : it.body[3] < -0.5 && !s.look.file ? -1.64 : it.body[3]);
      if (s.mesh.instanceColor) s.mesh.setColorAt(k, it.color);
    }
    for (const row of sets) for (const s of row) if (s.mesh.count) { s.mesh.instanceMatrix.needsUpdate = true; (s.mesh.geometry.getAttribute('body') as THREE.InstancedBufferAttribute).needsUpdate = true; if (s.mesh.instanceColor) s.mesh.instanceColor.needsUpdate = true; }
  };
  lod.stats = () => still + drawn;
  lod.still = still;
  lod.changed = () => { stale = true; };

  // ---------- files
  let leafAsked = false, grown = false, gone = false, season: Season = seasonOf(new Date().getMonth() + 1, spec.latitude), asked = '', anis = 4;
  /** Flower beds need no tree: their season is set straight away. In winter the blooms are gone and a brown clump stays. */
  const flowering = () => { bloom.value = season === 'winter' ? 0 : 1; flowerTint.value.setRGB(...(season === 'winter' ? WITHERED : LEAVES[season][2])); };
  flowering();
  const swap = (kind: number, j: number, g: THREE.BufferGeometry) => { const s = sets[kind]![j]!; dress(g, byKind[kind]!, !!list[kind]!.wood); s.mesh.geometry.dispose(); s.mesh.geometry = g; s.tris = (g.index?.count ?? 0) / 3; levels[kind]!.levels[j]!.tris = s.tris; stale = true; };
  const fetchMeshes = async (file: string, real: string) => { const p = await pack(real); if (gone) return; list.forEach((s, k) => { if (byKind[k]) s.looks.forEach((l, j) => { const m = l.file === file && l.mesh ? p.get(l.mesh) : undefined; if (m) swap(k, j, file === 'people' ? ready(geometryOf(m), true) : geometryOf(m)); }); }); };
  const outline = () => { if (!gone && shades.length) wear(outlines, outlineSheet([...who.map((n) => { const k = of(n); return sets[k]![list[k]!.looks.findIndex((l) => l.mesh?.endsWith('-far'))]!.mesh.geometry; }), ...(bikes.length ? [airBike().scale(BIKE_K, BIKE_K, BIKE_K)] : [])])); };
  const wear = (u: { value: THREE.Texture }, t: THREE.Texture) => { if (gone) { t.dispose(); return; } const old = u.value; u.value = t; old.dispose(); };
  const grow = async () => {
    const bare = season === 'winter', name = bare ? 'trees-bare' : 'trees-leaf';
    const [lime, cherry, bush] = LEAVES[season];
    leafTint.value.setRGB(...lime); cherryTint.value.setRGB(...cherry); bushTint.value.setRGB(...bush);
    if ((byKind[of('bush')] || byKind[of('hedge')] || byKind[of('flowers')]) && !leafAsked) { leafAsked = true; wear(leaf, spraySheet()); }
    if (!byKind[0] && !byKind[1]) return;
    if (asked === name) return;
    asked = name;
    // The same trees all year: only what their sprays carry changes.
    if (!grown) { grown = true; for (const n of ['lime', 'cherry'] as const) { const k = of(n); if (byKind[k]) list[k]!.looks.forEach((_, j) => swap(k, j, grownTree(n, (j === 2 && quality === 'low' ? 3 : j) as 0 | 1 | 2 | 3))); } }
    wear(spray, spraySheet(bare));
    await tile(`${STREET_FILES}${name}-cards.webp`, true, anis).then((t) => { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; if (asked === name) wear(sheet, t); else t.dispose(); }, () => {});
  };
  lod.setSeason = (s) => { if (s === season) return; season = s; flowering(); if (asked) void grow().then(wake); };
  lod.load = async (an) => {
    anis = an;
    await Promise.allSettled([
      byKind[of('car')] ? fetchMeshes('car', 'car-1') : null, spec.things.length || spec.lamps.length ? fetchMeshes('things', 'things-1') : null, all.some((t) => PEOPLE.has(t.kind)) ? fetchMeshes('people', 'people-2').then(outline, outline) : bikes.length ? outline() : null, grow(),
      byKind[0] || byKind[1] ? tile(`${STREET_FILES}bark-c.webp`, true, an).then((t) => wear(bark, t)) : null,
    ]);
  };
  lod.dispose = () => { gone = true; for (const d of drop) d.dispose(); for (const row of sets) for (const s of row) { s.mesh.geometry.dispose(); s.mesh.dispose(); } for (const u of [bark, leaf, spray, sheet, outlines]) u.value.dispose(); };
  return lod;
}

/** A person's outline from so many ways round, and the metres one of them covers. */
const WAYS = 8, CELL_M = [1.2, 1.92] as const, BIKE_K = 0.6;
/** Every person's outline from eight ways round, white on black: a column a way, a row a person, feet at the bottom. */
export function outlineSheet(people: readonly THREE.BufferGeometry[]): THREE.DataTexture {
  const W = 48, H = 77, F = 3, w = W * F, h = H * F, wide = W * WAYS, out = new Uint8Array(wide * H * people.length), cell = new Uint8Array(w * h), k = w / CELL_M[0];
  people.forEach((g, row) => {
    const p = g.getAttribute('position'), index = g.index!, x = new Float32Array(p.count), y = new Float32Array(p.count);
    for (let way = 0; way < WAYS; way++) {
      const c = Math.cos((way / WAYS) * Math.PI * 2), s = Math.sin((way / WAYS) * Math.PI * 2);
      cell.fill(0);
      for (let i = 0; i < p.count; i++) { x[i] = w / 2 + (p.getX(i) * c + p.getZ(i) * s) * k; y[i] = p.getY(i) * k; }
      for (let t = 0; t < index.count; t += 3) {
        const a = index.getX(t), b = index.getX(t + 1), d = index.getX(t + 2), x0 = Math.max(F, Math.floor(Math.min(x[a]!, x[b]!, x[d]!))), x1 = Math.min(w - 1 - F, Math.ceil(Math.max(x[a]!, x[b]!, x[d]!))), y0 = Math.max(0, Math.floor(Math.min(y[a]!, y[b]!, y[d]!))), y1 = Math.min(h - 1 - F, Math.ceil(Math.max(y[a]!, y[b]!, y[d]!))), way2 = (x[b]! - x[a]!) * (y[d]! - y[a]!) - (y[b]! - y[a]!) * (x[d]! - x[a]!) < 0 ? -1 : 1;
        const in1 = (i: number, j: number, X: number, Y: number) => way2 * ((x[j]! - x[i]!) * (Y - y[i]!) - (y[j]! - y[i]!) * (X - x[i]!)) >= 0;
        for (let Y = y0; Y <= y1; Y++) for (let X = x0; X <= x1; X++) if (!cell[Y * w + X] && in1(a, b, X, Y) && in1(b, d, X, Y) && in1(d, a, X, Y)) cell[Y * w + X] = 1;
      }
      for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) { let n = 0; for (let j = 0; j < F; j++) for (let i = 0; i < F; i++) n += cell[(Y * F + j) * w + X * F + i]!; out[(row * H + Y) * wide + way * W + X] = (n * 255) / (F * F); }
    }
  });
  const t = new THREE.DataTexture(out, wide, H * people.length, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

/** So far from the home a house may step aside for the view of it, metres; a smaller plot stays a lawn. */
const GARDEN_M = 105, GARDEN_SIDE = 4;
/** Shrubs of a garden, half as wide and as high as they grow: a cushion, a low spreading one, a round one, a tall old one, an upright one. */
const SHRUBS = [[0.45, 0.45], [0.95, 0.75], [0.8, 1.25], [1.3, 2.1], [0.65, 2.0]] as const;
/**
 * What grows on the plots of the houses that may step aside: bushes of all sizes along the rim with gaps between them, a small tree or two in the
 * lawns, a bench by the crossing of the paths (ground.ts lays those). While the house stands nothing of it is drawn.
 */
export function gardens(spec: StreetSpec): ((StreetTree | { kind: 'bench'; at: P2; angle: number }) & { plot: number })[] {
  const out: ReturnType<typeof gardens> = [];
  spec.houses.forEach((h, plot) => {
    const o = h.outline, mid: P2 = [0, 1].map((k) => (Math.min(...o.map((p) => p[k]!)) + Math.max(...o.map((p) => p[k]!))) / 2) as P2;
    if (Math.hypot(...mid) > GARDEN_M) return;
    const r = (q: number, k = 0) => chance(plot, q, k, 517), rim = [...o, o[0]!];
    let long = 0, ux = 1, uy = 0;
    o.forEach((a, i) => { const b = rim[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > long) { long = l; ux = (b[0] - a[0]) / l; uy = (b[1] - a[1]) / l; } });
    const at = (u: number, v: number): P2 => [mid[0] + ux * u - uy * v, mid[1] + uy * u + ux * v], fits = (p: P2, m: number) => within(o, p) && toLine(rim, p[0], p[1]).d > m;
    const wide = Math.max(...o.map((p) => Math.abs((p[0] - mid[0]) * ux + (p[1] - mid[1]) * uy))), deep = Math.max(...o.map((p) => Math.abs((p[1] - mid[1]) * ux - (p[0] - mid[0]) * uy)));
    if (Math.min(wide, deep) < GARDEN_SIDE) return;
    // Along both long sides and the two ends, in groups: never a row of one size. Where a path comes out it is open.
    const row = (from: number, to: number, put: (t: number) => P2, k: number) => { for (let t = from, q = 0; t < to; q++) { const s = SHRUBS[Math.floor(r(k + 40, q) * SHRUBS.length)]!, c = s[0] * (0.85 + 0.3 * r(k, q)), p = put(t + c); if (Math.abs(t + c) > 1.5 && r(k + 10, q) < 0.88 && fits(p, 0.9)) out.push({ at: p, kind: 'bush', height: s[1] * (0.85 + 0.3 * r(k + 20, q)), crown: c, plot }); t += c * 1.4 + (r(k + 30, q) < 0.2 ? 1.6 : 0); } };
    for (const s of [1, -1]) { row(-wide, wide, (t) => at(t, s * (deep - 1.75 - 0.5 * r(1, Math.round(t)))), 2 + s); row(-deep, deep, (t) => at(s * (wide - 1.75), t), 6 + s); }
    // One tree or two, in lawns that lie across from each other.
    const turn = r(40) < 0.5 ? 1 : -1;
    for (const s of [1, -1]) { const p = at(s * wide * (0.42 + 0.14 * r(41, s + 1)), s * turn * deep * 0.45); if ((s === 1 || r(42) < 0.6) && fits(p, 2)) out.push({ at: p, kind: r(43, s + 1) < 0.6 ? 'cherry' : 'lime', height: 4.8 + 2.4 * r(44, s + 1), crown: 2.1 + 0.8 * r(45, s + 1), plot }); }
    const seat = at(2.6, -turn * 1.45);
    if (fits(seat, 1.2)) out.push({ kind: 'bench', at: seat, angle: (Math.atan2(-uy * turn, ux * turn) * 180) / Math.PI, plot });
  });
  return out;
}

/** A real street's data knows no people: a few walk on its pavements, clear of all that stands there. None where the data has its own. */
export function passersBy(spec: StreetSpec): StreetThing[] {
  if (spec.things.some((t) => PEOPLE.has(t.kind))) return [];
  const big: ReadonlySet<ThingKind> = new Set(['hedge', 'table', 'shelter', 'sandpit', 'swing', 'pergola']);
  const out: StreetThing[] = [], taken: { at: P2; r: number }[] = [...spec.things.flatMap((t) => pieces(t).map((at) => ({ at, r: big.has(t.kind) ? 2 : 1 }))), ...spec.lamps.map((l) => ({ at: l.at, r: 0.9 })), ...spec.trees.map((t) => ({ at: t.at, r: t.kind === 'bush' ? t.crown + 0.4 : 0.9 })), ...spec.cars.map((c) => ({ at: c.at, r: 2.4 }))];
  spec.streets.filter(hasKerb).forEach((s, si) => s.line.slice(1).forEach((b, i) => {
    const a = s.line[i]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, way = (Math.atan2(ux, uy) * 180) / Math.PI;
    for (let t = 3, k = 0; t < l - 2 && out.length < 110; t += 5.5, k++) for (const e of [1, -1]) {
      const r = (q: number) => chance(si, i, k, e + 2, q), walk = s.pavement[e > 0 ? 0 : 1], off = e * (s.width / 2 + 0.7 + r(1) * (walk - 1.4)), p: P2 = [a[0] + ux * t - uy * off, a[1] + uy * t + ux * off];
      if (r(2) > 0.5 || walk < 1.6 || Math.hypot(p[0], p[1]) > 110 || taken.some((o) => Math.hypot(o.at[0] - p[0], o.at[1] - p[1]) < o.r)) continue;
      if (spec.streets.some((o) => o !== s && toLine(o.line, p[0], p[1]).d < o.width / 2 + 0.5) || [...spec.houses.map((h) => h.outline), ...ownHouses(spec).map((o) => o.rings[0]!)].some((ring) => within(ring, p))) continue;
      out.push({ at: p, kind: r(3) < 0.75 ? 'walker' : r(3) < 0.88 ? 'person' : 'caller', angle: way + (r(4) < 0.5 ? 0 : 180) + (r(5) - 0.5) * 16 }); taken.push({ at: p, r: 1 });
    }
  }));
  return out;
}
function within(ring: readonly P2[], p: P2): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd; }
  return odd;
}

/** Until the leaves' picture has come there are none, rather than green squares. */
function noLeaves(): THREE.Texture { const t = new THREE.DataTexture(new Uint8Array([93, 107, 52, 0]), 1, 1); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t; }

/** How far a lamp's wire runs that way before it meets a house. */
function wireTo(spec: StreetSpec, e: number, n: number, ux: number, uy: number): number {
  let best = 14;
  const rings = [...spec.houses.map((h) => h.outline), ...ownHouses(spec).map((o) => o.rings[0]!)];
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!, dx = q[0] - p[0], dy = q[1] - p[1], den = ux * dy - uy * dx;
    if (Math.abs(den) < 1e-6) continue;
    const t = ((p[0] - e) * dy - (p[1] - n) * dx) / den, s = ((p[0] - e) * uy - (p[1] - n) * ux) / den;
    if (t > 0.5 && t < best && s >= 0 && s <= 1) best = t;
  }
  return best;
}
