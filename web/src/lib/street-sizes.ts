/**
 * The sizes of the street that the drawing (engine/street) and walking outside (lib/street-walk.ts) both go by, so that
 * what stops you is what you see (docs/STREET.md "Trees, cars and small things"; docs/WALK.md "Outside"). Pure, metres.
 */
import { groundAt, type CarKind, type P2, type StreetHouse, type StreetSpec, type StreetThing, type ThingKind } from './street-spec';

/** How high the pavement lies over the road. */
export const KERB_M = 0.12;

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

/** The ground a house stands on: what the data says, else the middle of the ground round it. */
export function baseOf(spec: StreetSpec, h: StreetHouse): number {
  if (h.base !== null) return h.base;
  if (!spec.ground.length) return 0;
  const all = h.outline.map((p) => groundAt(spec.ground, p[0], p[1])).sort((a, b) => a - b);
  return all[all.length >> 1]!;
}

/** Other bodies out of the one car model: length, how much taller over the belt line, how much higher it stands. */
export const BODY: Record<CarKind, [number, number, number]> = { estate: [1.04, 0, 0], hatch: [0.9, 0.06, 0], suv: [1.02, 0.2, 0.1], van: [1.06, 0.58, 0.07] };
/** Each kind of thing: its sort, and half how deep and half how wide the soft dark under it is, metres. */
export const THING: Record<ThingKind, readonly [string, number, number]> = { bin: ['bin', 0.4, 0.4], bench: ['bench', 0.5, 1.15], bike: ['bike', 0.85, 0.3], stand: ['stand', 0.12, 0.5], sign: ['sign', 0.14, 0.14], box: ['box', 0.32, 0.6], bollard: ['bollard', 0.12, 0.12], signal: ['signal', 0.18, 0.18], hedge: ['hedge', 0.5, 1.2], table: ['table', 0.95, 1.0], shelter: ['shelter', 1.75, 1.75], dome: ['dome', 0.75, 0.75], cafe: ['cafe', 1.1, 1.1], walker: ['man', 0.86, 0.72], person: ['long', 0.74, 0.74], caller: ['long', 0.74, 0.74],
  litter: ['litter', 0.26, 0.24], container: ['container', 0.6, 0.6], wheelie: ['wheelie', 0.38, 0.3], reader: ['reader', 0.09, 0.09], planter: ['planter', 0.22, 0.5], flowers: ['flowers', 0.4, 0.4], sandpit: ['sandpit', 0.75, 0.75], swing: ['swing', 0.65, 1.2], pergola: ['pergola', 0.95, 1.25] };
/** How wide one piece of a row is, metres, where that is not twice the half width above; and what lies between two. */
export const PIECE: Partial<Record<ThingKind, number>> = { bench: 1.7, hedge: 2.2, table: 1.8, shelter: 3, dome: 1.24, cafe: 2.66 }, ROW_GAP = 0.06;
/** A thing's pieces: `row` of them side by side, from where it stands toward its own right. */
export function pieces(t: StreetThing): P2[] {
  const step = (PIECE[t.kind] ?? 2 * THING[t.kind][2]) + ROW_GAP, a = (t.angle * Math.PI) / 180;
  return Array.from({ length: t.row ?? 1 }, (_, k): P2 => [t.at[0] + Math.cos(a) * step * k, t.at[1] - Math.sin(a) * step * k]);
}

/** Metres of the tree models as they are made: the lime 14.9 m high with a crown 4.2 m wide each way, the cherry 5.4 and 2.8. */
export const GROWN = { lime: [14.9, 4.2], cherry: [5.4, 2.8] } as const;

/**
 * What hangs over the pavement, as it is drawn (engine/street: trees.ts, shapes.ts `bush`, `pine` and `cafe`): where it
 * begins and ends and how far it reaches each way. The camera behind you stays out of it (lib/street-walk.ts); a test
 * measures the shapes against these. Lime and cherry in metres of their models (GROWN), the lowest leaves but for a
 * few strays; a bush and a pine in shares of their own height and of `crown`; the café's parasol in metres.
 */
export const HANGS = {
  lime: { under: 3.1, top: 15, reach: 4.3 }, cherry: { under: 1.55, top: 5.5, reach: 3 },
  bush: { under: 0, top: 1.05, reach: 0.82 }, pine: { under: 0.16, top: 1, reach: 0.97 },
  parasol: { under: 2.02, top: 2.68, reach: 1.33 },
} as const;
