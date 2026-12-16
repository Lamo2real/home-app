/**
 * The Plan's picture look (docs/LAYOUT-EDITOR.md "The picture look", drawing UI-PLAN-002). Pure, so
 * vitest covers it: plank direction, texture sizes and cache keys, the top-down drawing of every
 * furniture kind, which doors are front doors and which photo goes behind the home (the light is
 * lib/plan-light.ts). The SVG side is ui/plan/look.tsx; the canvas painting is ui/plan/textures.ts.
 */
import type { HomeLayout, LayoutRoom, Opening, Wall } from '../../../shared/contract';
import { pointInPolygon, pointOnWall, wallLength, type Point } from './layout-edit';

export type FloorKind = NonNullable<LayoutRoom['floor']>;

// ---------- floors ----------

/** Plank width and its shortest and longest length in metres (sheet SIZES, PW · PL). */
export const PLANK = { w: 0.14, l: 1.6, min: 1.0, max: 2.3 } as const;

/**
 * One repeat of each floor texture, in metres along x (planks run along x) and y. Each repeat
 * holds whole planks, tiles or slabs, so the seams line up across repeats.
 */
export const TILE_M: Record<FloorKind, { w: number; h: number }> = {
  wood: { w: 4.8, h: PLANK.w * 24 },
  tile: { w: 2.4, h: 2.4 },
  carpet: { w: 1, h: 1 },
  stone: { w: 3.6, h: 3.6 },
};

/** Largest side of a texture canvas in device pixels (sheet REDUCED: low phones ≤ 256). */
export const TEXTURE_MAX_PX = { high: 2048, low: 256 } as const;

/** The zoom step a texture is made for: the nearest power of two of px per metre (sheet ZB). */
export function zoomBucket(scale: number): number {
  if (!(scale > 0) || !Number.isFinite(scale)) return 1;
  return 2 ** Math.round(Math.log2(scale));
}

/** Texture pixels per metre for one floor at one zoom step, capped so the canvas stays small. */
export function texturePpm(floor: FloorKind, bucket: number, dpr: number, low: boolean): number {
  const t = TILE_M[floor];
  const cap = (low ? TEXTURE_MAX_PX.low : TEXTURE_MAX_PX.high) / Math.max(t.w, t.h);
  const want = bucket * Math.min(2, Math.max(1, dpr));
  return Math.max(8, Math.min(cap, want));
}

/** Cache key of a texture: one per floor, pixel density and quality. */
export const textureKey = (floor: FloorKind, ppm: number, low: boolean) => `${floor}@${Math.round(ppm)}${low ? ':low' : ''}`;

/**
 * Angle (degrees, -90 < a ≤ 90, clockwise on screen) of a room's longest side: wood planks run
 * along it. Works on plan or screen points alike (plan y runs down, as on screen).
 */
export function plankAngle(poly: readonly Point[]): number {
  let best = -1, ang = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > best + 1e-9) { best = len; ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; }
  }
  while (ang > 90) ang -= 180;
  while (ang <= -90) ang += 180;
  return Math.round(ang * 1000) / 1000 || 0;
}

/** Floors turned to their room: only wood (tile, carpet and stone stay square to the plan). */
export const floorAngle = (floor: FloorKind, poly: readonly Point[]) => (floor === 'wood' ? plankAngle(poly) : 0);

const shoelace = (poly: readonly Point[]) => {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i]!, q = poly[(i + 1) % poly.length]!; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) / 2;
};

/**
 * One plank direction for the whole home, as one floor laid through open rooms: along the longest
 * side of the biggest wooden room. Null when no room is wood.
 */
export function homePlankAngle(rooms: readonly Pick<LayoutRoom, 'polygon' | 'floor'>[]): number | null {
  let best: Pick<LayoutRoom, 'polygon' | 'floor'> | null = null, area = -1;
  for (const r of rooms) {
    if ((r.floor ?? 'wood') !== 'wood' || r.polygon.length < 3) continue;
    const a = shoelace(r.polygon);
    if (a > area) { area = a; best = r; }
  }
  return best ? plankAngle(best.polygon) : null;
}

// ---------- seeded noise, so a texture looks the same every time ----------

/** A small seeded random number generator (mulberry32), 0 ≤ x < 1. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Plank = { x: number; y: number; w: number; h: number; tone: number; jitter: number };

/**
 * The planks of one wood repeat, in metres: each row a run of planks of mixed lengths that fills the
 * repeat exactly, starting at its own offset (a plank may run over the right edge; the painter wraps
 * it round). No end joint comes within 15 cm of a joint in the row next to it. `tone` picks light,
 * base or dark oak; `jitter` (-1..1) nudges its lightness.
 */
export function plankLayout(seed = 7): Plank[] {
  const t = TILE_M.wood, rnd = seeded(seed), rows = Math.round(t.h / PLANK.w);
  const out: Plank[] = [];
  const wrap = (x: number) => ((x % t.w) + t.w) % t.w;
  const near = (a: number, b: number) => { const d = Math.abs(wrap(a) - wrap(b)); return Math.min(d, t.w - d) < 0.15 - 1e-9; };
  let prev: number[] = [];
  for (let r = 0; r < rows; r++) {
    let joints: number[] = [], lens: number[] = [];
    for (let k = 0; k < 60; k++) {
      const off = Math.round(rnd() * (t.w / 0.05 - 1)) * 0.05;
      lens = []; joints = [off];
      let left = t.w;
      while (left > 1e-9) {
        let l = Math.round((PLANK.min + rnd() * (PLANK.max - PLANK.min)) / 0.05) * 0.05;
        if (left - l < PLANK.min) l = left > PLANK.max ? left - PLANK.min : left;
        l = Math.min(l, left);
        lens.push(l); left = r6(left - l);
        if (left > 1e-9) joints.push(joints[joints.length - 1]! + l);
      }
      if (!joints.some((j) => prev.some((q) => near(j, q)))) break;
    }
    let x = joints[0]!;
    for (const l of lens) {
      out.push({ x: r6(x), y: r6(r * PLANK.w), w: r6(l), h: PLANK.w, tone: Math.floor(rnd() * 3), jitter: r6(rnd() * 2 - 1) });
      x += l;
    }
    prev = joints;
  }
  return out;
}

// ---------- furniture drawings ----------

/**
 * Colour roles of a drawing, each one a `--plan-<name>` token in app.css. The last group are
 * overlays laid on the shape under them: `puff` (a soft rounded cushion light), `shade` (light at
 * the back, darker at the front), `grain` (wood grain), `speck` (stone), `weave` (a rug's weave),
 * `rim` (a light edge line), `edge` (a darker front edge), `basin` (a sunk bowl), `hob` (a cooking
 * ring). `rug-field` is the rug's woven picture (lib/plan-floors.ts) and `fringe` its tassels.
 */
export type SymbolTone =
  | 'fabric' | 'cushion' | 'accent' | 'accent-2' | 'wood-d' | 'wood-m' | 'wood-l' | 'stone-top' | 'white' | 'chair'
  | 'ink' | 'leaf-1' | 'leaf-2' | 'leaf-3' | 'rug-1' | 'rug-2' | 'rug-3' | 'glass' | 'pot' | 'soil' | 'line'
  | 'rug-field' | 'rug-soft' | 'fringe' | 'puff' | 'seat' | 'shade' | 'grain' | 'speck' | 'weave' | 'rim' | 'edge' | 'basin' | 'hob';

/** One shape of a drawing, in metres, in the piece's own box (centre 0,0; back edge at y = -d/2). */
export type SymbolShape =
  | { t: 'rect'; x: number; y: number; w: number; h: number; rx?: number; c: SymbolTone; rot?: number }
  | { t: 'ellipse'; cx: number; cy: number; rx: number; ry: number; c: SymbolTone; rot?: number }
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; c: SymbolTone }
  | { t: 'path'; d: string; c: SymbolTone; fill?: boolean };

/** Below this many screen px across, a piece is one plain block: detail would only be noise. */
export const SYMBOL_DETAIL_PX = 10;

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const R = (x: number, y: number, w: number, h: number, c: SymbolTone, rx = 0, rot?: number): SymbolShape =>
  ({ t: 'rect', x: r6(x), y: r6(y), w: r6(Math.max(0, w)), h: r6(Math.max(0, h)), rx: r6(Math.max(0, Math.min(rx, w / 2, h / 2))), c, ...(rot ? { rot } : {}) });
const E = (cx: number, cy: number, rx: number, ry: number, c: SymbolTone, rot?: number): SymbolShape =>
  ({ t: 'ellipse', cx: r6(cx), cy: r6(cy), rx: r6(Math.max(0, rx)), ry: r6(Math.max(0, ry)), c, ...(rot ? { rot } : {}) });
const Ln = (x1: number, y1: number, x2: number, y2: number, c: SymbolTone = 'line'): SymbolShape =>
  ({ t: 'line', x1: r6(x1), y1: r6(y1), x2: r6(x2), y2: r6(y2), c });
/** A shape again with an overlay tone on top (same outline). */
const over = (s: SymbolShape, c: SymbolTone): SymbolShape => ({ ...s, c });
const withO = (s: SymbolShape, ...tones: SymbolTone[]): SymbolShape[] => [s, ...tones.map((c) => over(s, c))];

/** Kinds with their own drawing (every kind in the catalogue). */
export const DRAWN_KINDS = [
  'sofa', 'armchair', 'coffee_table', 'tv_console', 'tv', 'bookshelf', 'dining_table', 'chair', 'bench',
  'counter', 'island', 'fridge', 'bed', 'nightstand', 'wardrobe', 'desk', 'bathtub', 'sink', 'toilet',
  'mirror', 'shower', 'cabinet', 'shelf', 'washing_machine', 'rug', 'plant',
] as const;
const DRAWN = new Set<string>(DRAWN_KINDS);
export const hasDrawing = (kind: string) => DRAWN.has(kind);

/**
 * The top-down drawing of one piece: `w` wide (x) and `d` deep (y) in metres, back edge at the top.
 * `px` is how many screen pixels the piece's short side covers; small pieces get a plain block.
 */
export function furnitureSymbol(kind: string, w: number, d: number, px = Infinity): SymbolShape[] {
  const W = Math.max(0.01, w), D = Math.max(0.01, d);
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  if (px < SYMBOL_DETAIL_PX) return [R(x0, y0, W, D, toneOf(kind), m * 0.08)];
  switch (kind) {
    case 'sofa': return sofa(W, D);
    case 'armchair': return armchair(W, D);
    case 'coffee_table': {
      const round = W / D < 1.25;
      const top: SymbolShape = round || W / D < 2.2 ? E(0, 0, W / 2, D / 2, 'wood-d') : R(x0, y0, W, D, 'wood-d', m * 0.2);
      const inset = top.t === 'ellipse' ? E(0, 0, W / 2 - m * 0.04, D / 2 - m * 0.04, 'rim') : R(x0 + m * 0.04, y0 + m * 0.04, W - m * 0.08, D - m * 0.08, 'rim', m * 0.16);
      // A marble tray and a little stack of books, as on a real table.
      return [...withO(top, 'grain', 'shade'), inset,
        ...withO(E(W * 0.14, D * 0.1, m * 0.17, m * 0.17, 'stone-top'), 'speck', 'puff'),
        R(-W * 0.26, -D * 0.24, m * 0.34, m * 0.24, 'white', 0.008, -8),
        R(-W * 0.24, -D * 0.2, m * 0.26, m * 0.15, 'ink', 0.006, -8)];
    }
    case 'tv_console': {
      const out: SymbolShape[] = [...withO(R(x0, y0, W, D, 'wood-m', m * 0.06), 'grain'), R(x0, y0 + D - Math.min(0.03, D * 0.1), W, Math.min(0.03, D * 0.1), 'wood-d')];
      if (W > 0.9 && D > 0.25) {
        out.push(...withO(E(x0 + W * 0.12, 0, m * 0.16, m * 0.16, 'pot'), 'puff'), E(x0 + W * 0.12, 0, m * 0.11, m * 0.11, 'leaf-1'));
        out.push(R(x0 + W * 0.8, y0 + D * 0.22, W * 0.1, D * 0.5, 'ink', 0.01));
      }
      return out;
    }
    case 'tv': return [R(x0, y0, W, Math.max(D, 0.02), 'ink', 0.005), R(-W * 0.18, y0 + Math.max(D, 0.02), W * 0.36, Math.min(0.06, W * 0.05), 'ink', 0.01)];
    case 'bookshelf': case 'shelf': return shelf(W, D, kind === 'bookshelf');
    case 'dining_table': {
      const round = Math.abs(W - D) / Math.max(W, D) < 0.12;
      const top = round ? E(0, 0, W / 2, D / 2, 'wood-l') : R(x0, y0, W, D, 'wood-l', m * 0.08);
      const k = m * 0.035;
      const rim = round ? E(0, 0, W / 2 - k, D / 2 - k, 'rim') : R(x0 + k, y0 + k, W - 2 * k, D - 2 * k, 'rim', m * 0.06);
      // A wood top with a light bevel, and a vase of flowers in the middle.
      return [...withO(top, 'grain', 'shade'), rim,
        ...withO(E(0, 0, m * 0.09, m * 0.09, 'white'), 'puff'), E(0, 0, m * 0.045, m * 0.045, 'leaf-2'), E(m * 0.015, -m * 0.012, m * 0.02, m * 0.02, 'leaf-3')];
    }
    case 'chair': {
      // Seen from above: a seat with its back along the back edge, both a little rounded.
      return [...withO(R(x0 + W * 0.08, y0 + D * 0.16, W * 0.84, D * 0.8, 'chair', m * 0.22), 'puff', 'seat'),
        ...withO(R(x0 + W * 0.02, y0, W * 0.96, D * 0.2, 'chair', m * 0.1), 'shade')];
    }
    case 'bench': {
      // A wooden frame with a long seat cushion on it, piped at the edge and sewn across in two.
      const k = Math.min(0.04, m * 0.12);
      const out: SymbolShape[] = withO(R(x0, y0, W, D, 'wood-m', m * 0.1), 'grain', 'shade');
      out.push(R(x0, y0 + D - Math.min(0.025, D * 0.08), W, Math.min(0.025, D * 0.08), 'edge', 0.005));
      const n = W > 0.9 ? 2 : 1, cw = (W - 2 * k - (n - 1) * 0.01) / n;
      for (let i = 0; i < n; i++) {
        const cx = x0 + k + i * (cw + 0.01);
        out.push(...withO(R(cx, y0 + k, cw, D - 2 * k, 'fabric', m * 0.16), 'puff', 'weave'));
        out.push(R(cx + 0.015, y0 + k + 0.015, cw - 0.03, D - 2 * k - 0.03, 'line', m * 0.12));
      }
      return out;
    }
    case 'counter': return counter(W, D);
    case 'island': {
      // A quartz top with fine flecks, its eased edge, a darker front edge on the seating side, and a fruit bowl.
      const e = Math.min(0.025, D * 0.05), r = Math.min(0.14, m * 0.16);
      return [...withO(R(x0, y0, W, D, 'stone-top', m * 0.04), 'speck', 'shade'), R(x0 + m * 0.03, y0 + m * 0.03, W - m * 0.06, D - m * 0.06, 'rim', m * 0.03),
        R(x0, y0 + D - e, W, e, 'edge', 0.004),
        ...(W > 0.9 ? [...withO(E(x0 + W * 0.72, y0 + D * 0.38, r, r, 'white'), 'puff', 'basin'),
          E(x0 + W * 0.72 - r * 0.3, y0 + D * 0.38 - r * 0.15, r * 0.3, r * 0.3, 'accent'), E(x0 + W * 0.72 + r * 0.25, y0 + D * 0.38 + r * 0.1, r * 0.28, r * 0.28, 'leaf-3'),
          E(x0 + W * 0.72 + r * 0.05, y0 + D * 0.38 - r * 0.42, r * 0.24, r * 0.24, 'accent')] : [])];
    }
    case 'fridge': {
      return [...withO(R(x0, y0, W, D, 'white', m * 0.06), 'shade'), Ln(x0 + W * 0.5, y0 + D * 0.06, x0 + W * 0.5, y0 + D * 0.94),
        R(x0 + W * 0.1, y0 + D * 0.9, W * 0.8, D * 0.04, 'ink', 0.01)];
    }
    case 'bed': return flipY(bed(W, D));
    case 'nightstand': {
      return [...withO(R(x0, y0, W, D, 'wood-m', m * 0.08), 'grain', 'shade'), R(x0, y0 + D * 0.9, W, D * 0.1, 'wood-d', 0.01),
        ...withO(E(0, -D * 0.08, m * 0.22, m * 0.22, 'cushion'), 'puff')];
    }
    case 'wardrobe': case 'cabinet': {
      const out: SymbolShape[] = withO(R(x0, y0, W, D, kind === 'wardrobe' ? 'wood-l' : 'wood-m', m * 0.05), 'grain', 'shade');
      const n = Math.max(1, Math.min(6, Math.round(W / 0.5)));
      // The doors meet at thin split lines; each pair of doors has two bar handles by its split, at the front.
      for (let i = 1; i < n; i++) out.push(Ln(x0 + (W * i) / n, y0 + D * 0.04, x0 + (W * i) / n, y0 + D * 0.88));
      out.push(R(x0, y0 + D * 0.88, W, D * 0.12, 'wood-d', 0.01), R(x0, y0 + D * 0.88, W, D * 0.03, 'edge', 0.004));
      const hw = Math.min(0.012, W * 0.02), hl = Math.min(0.16, W / n * 0.3), hy = y0 + D * 0.9;
      for (let i = 0; i < n; i++) {
        const sx = n === 1 ? x0 + W * 0.85 : x0 + (W * (i + (i % 2 ? 0 : 1))) / n;
        const hx = n === 1 ? sx - hl / 2 : i % 2 ? sx + 0.02 : sx - 0.02 - hl;
        out.push(R(hx, hy, hl, Math.max(hw, D * 0.04), 'ink', 0.004));
      }
      return out;
    }
    case 'desk': return flipY(desk(W, D));
    case 'bathtub': {
      const k = m * 0.1;
      return [...withO(R(x0, y0, W, D, 'white', m * 0.12), 'shade'), ...withO(R(x0 + k, y0 + k, W - 2 * k, D - 2 * k, 'glass', m * 0.3), 'basin'),
        E(x0 + W * 0.15, 0, m * 0.04, m * 0.04, 'ink')];
    }
    case 'sink': {
      return [...withO(R(x0, y0, W, D, 'white', m * 0.1), 'shade'), ...withO(E(0, D * 0.06, W * 0.34, D * 0.3, 'glass'), 'basin'), E(0, y0 + D * 0.12, m * 0.04, m * 0.04, 'ink')];
    }
    case 'toilet': {
      return [...withO(R(x0, y0, W, D * 0.3, 'white', m * 0.06), 'shade', 'seat'), ...withO(E(0, D * 0.12, W * 0.42, D * 0.36, 'white'), 'puff', 'seat'), ...withO(E(0, D * 0.14, W * 0.26, D * 0.24, 'glass'), 'basin')];
    }
    case 'mirror': return [R(x0, y0, W, Math.max(D, 0.02), 'glass', 0.004), Ln(x0, y0, x0 + W, y0, 'ink')];
    case 'shower': {
      return [...withO(R(x0, y0, W, D, 'white', m * 0.04), 'shade'), ...withO(R(x0 + m * 0.05, y0 + m * 0.05, W - m * 0.1, D - m * 0.1, 'glass', m * 0.03), 'basin'),
        Ln(x0 + m * 0.05, y0 + m * 0.05, x0 + W - m * 0.05, y0 + D - m * 0.05), Ln(x0 + W - m * 0.05, y0 + m * 0.05, x0 + m * 0.05, y0 + D - m * 0.05),
        E(0, 0, m * 0.05, m * 0.05, 'white')];
    }
    case 'washing_machine': {
      return [...withO(R(x0, y0, W, D, 'white', m * 0.08), 'shade'), E(0, D * 0.06, m * 0.34, m * 0.34, 'line'), ...withO(E(0, D * 0.06, m * 0.24, m * 0.24, 'glass'), 'basin')];
    }
    case 'rug': return rug(W, D);
    case 'plant': return plant(W, D);
    default:
      return [...withO(R(x0, y0, W, D, 'wood-l', m * 0.12), 'shade'), R(x0 + m * 0.08, y0 + m * 0.08, W - m * 0.16, D - m * 0.16, 'line', m * 0.06)];
  }
}

/** The main colour of a kind, for the plain block of a small piece. */
export function toneOf(kind: string): SymbolTone {
  switch (kind) {
    case 'sofa': case 'armchair': return 'fabric';
    case 'chair': return 'chair';
    case 'coffee_table': case 'tv': return kind === 'tv' ? 'ink' : 'wood-d';
    case 'counter': case 'island': return 'stone-top';
    case 'fridge': case 'bathtub': case 'sink': case 'toilet': case 'shower': case 'washing_machine': case 'bed': return 'white';
    case 'mirror': return 'glass';
    case 'rug': return 'rug-1';
    case 'plant': return 'leaf-1';
    case 'tv_console': case 'bookshelf': case 'nightstand': case 'cabinet': case 'bench': return 'wood-m';
    default: return 'wood-l';
  }
}

function sofa(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  const arm = Math.min(0.2, W * 0.1), back = Math.min(0.24, D * 0.26);
  const out: SymbolShape[] = withO(R(x0, y0, W, D, 'fabric', m * 0.12), 'weave');
  out.push(...withO(R(x0, y0, arm, D, 'fabric', m * 0.1), 'puff', 'weave'), ...withO(R(x0 + W - arm, y0, arm, D, 'fabric', m * 0.1), 'puff', 'weave'));
  const inner = W - 2 * arm, n = Math.max(1, Math.min(4, Math.round(inner / 0.7)));
  const gap = Math.min(0.02, inner * 0.01), cw = (inner - gap * (n + 1)) / n;
  for (let i = 0; i < n; i++) {
    const cx = x0 + arm + gap + i * (cw + gap);
    out.push(...withO(R(cx, y0 + gap, cw, back - gap, 'cushion', m * 0.06), 'shade', 'weave'));
    out.push(...withO(R(cx, y0 + back + gap, cw, D - back - 2 * gap, 'cushion', m * 0.07), 'puff', 'weave', 'seat'));
  }
  // Two throw pillows leaning on the back cushions: one warm, one patterned grey.
  const p = Math.min(0.4, D * 0.4), ph = p * 0.5;
  out.push(...withO(R(x0 + W - arm - 0.05 - p, y0 + back - ph * 0.2, p, ph, 'accent', 0.06, -12), 'puff'));
  out.push(...withO(R(x0 + W - arm - 0.1 - p * 1.8, y0 + back - ph * 0.15, p * 0.9, ph, 'accent-2', 0.06, 8), 'puff'));
  return out;
}

function armchair(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  const arm = W * 0.15, back = D * 0.24;
  return [
    ...withO(R(x0, y0, W, D, 'wood-l', m * 0.1), 'grain'),
    ...withO(R(x0 + arm * 0.35, y0 + D * 0.03, W - arm * 0.7, back, 'fabric', m * 0.08), 'shade', 'weave'),
    ...withO(R(x0 + arm, y0 + back, W - 2 * arm, D - back - D * 0.05, 'cushion', m * 0.1), 'puff', 'weave', 'seat'),
    ...withO(R(-W * 0.2, y0 + back - D * 0.02, W * 0.4, D * 0.18, 'accent-2', 0.04, -10), 'puff'),
  ];
}

/**
 * A bed's headboard and a desk's screen are on their wall side, which the engine puts at local +z (the
 * piece's front, web/src/engine/build.ts `bed`, `desk`; the importer turns them to match,
 * api importer/proposals.py BACK_AT_FRONT_KINDS). Their drawings are made back-at-top like every
 * other kind, then turned over here, so the plan shows them the way the 3D view does.
 */
function flipY(shapes: SymbolShape[]): SymbolShape[] {
  return shapes.map((sh) => {
    switch (sh.t) {
      case 'rect': return { ...sh, y: r6(-sh.y - sh.h), ...(sh.rot ? { rot: -sh.rot } : {}) };
      case 'ellipse': return { ...sh, cy: r6(-sh.cy), ...(sh.rot ? { rot: -sh.rot } : {}) };
      case 'line': return { ...sh, y1: r6(-sh.y1), y2: r6(-sh.y2) };
      case 'path': return sh;
    }
  });
}

/** A desk: its top, the screen at the wall side, then the keyboard and mouse (drawn back at top). */
function desk(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  const mw = Math.min(W * 0.4, 0.6), mh = Math.min(0.05, D * 0.08);
  return [...withO(R(x0, y0, W, D, 'wood-l', m * 0.04), 'grain', 'shade'), R(x0 + 0.01, y0 + D - 0.025, W - 0.02, 0.02, 'rim'),
    // The screen seen from above: a thin dark bar on its stand, then the keyboard and mouse.
    R(-mw / 2, y0 + D * 0.12, mw, mh, 'ink', 0.01), R(-0.06, y0 + D * 0.12 + mh, 0.12, Math.min(0.08, D * 0.14), 'ink', 0.01),
    R(-Math.min(0.22, W * 0.2), y0 + D * 0.58, Math.min(0.44, W * 0.4), Math.min(0.13, D * 0.2), 'white', 0.01),
    ...withO(E(Math.min(0.32, W * 0.3), y0 + D * 0.64, 0.03, 0.045, 'white'), 'puff'),
    ...(W > 1.1 ? withO(E(x0 + W * 0.1, y0 + D * 0.3, m * 0.1, m * 0.1, 'pot'), 'puff').concat([E(x0 + W * 0.1, y0 + D * 0.3, m * 0.07, m * 0.07, 'leaf-2')]) : [])];
}

function bed(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  const head = Math.min(0.08, D * 0.05), pillowH = Math.min(0.34, D * 0.16);
  const out: SymbolShape[] = [...withO(R(x0, y0, W, D, 'wood-m', m * 0.03), 'grain'), R(x0, y0, W, head, 'wood-d', 0.01)];
  const ix = x0 + 0.04, iw = W - 0.08;
  out.push(R(ix, y0 + head, iw, D - head - 0.04, 'white', 0.03));
  const n = W >= 1.2 ? 2 : 1, pw = (iw - 0.06 * (n + 1)) / n;
  for (let i = 0; i < n; i++) out.push(...withO(R(ix + 0.06 + i * (pw + 0.06), y0 + head + 0.05, pw, pillowH, 'cushion', 0.07), 'puff'));
  // The duvet, turned down at the top in a band, with one soft fold and a throw at the foot.
  const fold = y0 + head + 0.05 + pillowH + 0.08;
  const duvet = R(ix - 0.01, fold, iw + 0.02, D - (fold - y0) - 0.02, 'fabric', 0.04);
  out.push(...withO(duvet, 'shade'));
  out.push(R(ix - 0.01, fold, iw + 0.02, Math.min(0.2, D * 0.09), 'white', 0.04), Ln(ix, fold + Math.min(0.2, D * 0.09), ix + iw, fold + Math.min(0.2, D * 0.09)));
  out.push(Ln(ix + iw * 0.62, fold + D * 0.16, ix + iw * 0.7, y0 + D * 0.78));
  out.push(...withO(R(ix - 0.01, y0 + D - 0.02 - Math.min(0.42, D * 0.18), iw + 0.02, Math.min(0.42, D * 0.18), 'accent', 0.03), 'weave'));
  return out;
}

/** A shelf seen from above: its wooden top with a darker front lip, and a few things standing on it. */
function shelf(W: number, D: number, tall: boolean): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  const lip = Math.min(0.03, D * 0.12);
  const out: SymbolShape[] = [...withO(R(x0, y0, W, D, tall ? 'wood-m' : 'wood-l', m * 0.06), 'grain', 'shade'), R(x0, y0 + D - lip, W, lip, 'wood-d', 0.005)];
  if (D < 0.16 || W < 0.5) return out;
  const rnd = seeded(Math.round(W * 100) * 31 + Math.round(D * 100));
  // Spaced things: a stack of books, a small vase, a plant, one after another along the shelf.
  let x = x0 + 0.08;
  let i = 0;
  while (x < x0 + W - 0.22 && i < 12) {
    const k = i % 3;
    if (k === 0) {
      const bw = Math.min(0.24, D * 0.75, x0 + W - 0.04 - x), bd = Math.min(0.17, D * 0.55);
      const cy = -bd / 2 - lip / 2;
      out.push(R(x, cy, bw, bd, 'white', 0.006, (rnd() - 0.5) * 8), R(x + 0.015, cy + 0.02, bw - 0.03, bd - 0.04, rnd() < 0.5 ? 'accent' : 'accent-2', 0.006, (rnd() - 0.5) * 10));
      x += bw + 0.16 + rnd() * 0.12;
    } else if (k === 1) {
      const r = Math.min(0.06, D * 0.22);
      out.push(...withO(E(x + r, -lip / 2, r, r, rnd() < 0.5 ? 'white' : 'pot'), 'puff'));
      x += r * 2 + 0.2 + rnd() * 0.15;
    } else {
      const r = Math.min(0.08, D * 0.26);
      out.push(E(x + r, -lip / 2, r * 0.7, r * 0.7, 'pot'), E(x + r, -lip / 2, r, r * 0.85, 'leaf-1', 30), E(x + r * 1.1, -lip / 2 - r * 0.2, r * 0.5, r * 0.4, 'leaf-3', -20));
      x += r * 2 + 0.22 + rnd() * 0.15;
    }
    i++;
  }
  return out;
}

/** A kitchen worktop in pale stone; a long one has a sink and a four-ring hob let into it. */
function counter(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2;
  const out: SymbolShape[] = [...withO(R(x0, y0, W, D, 'stone-top', 0.01), 'speck', 'shade'), R(x0, y0, W, Math.min(0.03, D * 0.06), 'line'),
    R(x0 + 0.005, y0 + D - 0.022, W - 0.01, 0.016, 'rim')];
  out.push(R(x0, y0 + D - Math.min(0.022, D * 0.04), W, Math.min(0.022, D * 0.04), 'edge', 0.004));
  if (D < 0.5) return out;
  if (W < 1.95) {
    // Too short for a sink and a hob: a chopping board and a bowl stand on it instead.
    if (W < 0.9) return out;
    const bw = Math.min(0.42, W * 0.24), bd = Math.min(0.28, D * 0.45);
    out.push(...withO(R(x0 + W * 0.18, y0 + D * 0.2, bw, bd, 'wood-l', 0.03, -4), 'grain', 'shade'));
    const r = Math.min(0.13, D * 0.2);
    out.push(...withO(E(x0 + W * 0.72, y0 + D * 0.42, r, r, 'white'), 'puff', 'basin'), E(x0 + W * 0.72 - r * 0.25, y0 + D * 0.42, r * 0.32, r * 0.32, 'accent'),
      E(x0 + W * 0.72 + r * 0.3, y0 + D * 0.42 + r * 0.15, r * 0.3, r * 0.3, 'leaf-3'));
    return out;
  }
  const sw = Math.min(0.5, W * 0.22), sd = D * 0.58, sx = x0 + W * 0.3 - sw / 2, sy = y0 + D * 0.2;
  out.push(R(sx - 0.02, sy - 0.02, sw + 0.04, sd + 0.04, 'white', 0.04), ...withO(R(sx, sy, sw, sd, 'glass', 0.04), 'basin'),
    E(sx + sw * 0.75, sy + sd * 0.7, 0.02, 0.02, 'ink'), R(sx + sw / 2 - 0.012, y0 + D * 0.05, 0.024, D * 0.13, 'ink', 0.01));
  const hw = Math.min(0.6, W * 0.26), hd = D * 0.82, hx = x0 + W * 0.72 - hw / 2, hy = y0 + D * 0.09;
  out.push(R(hx, hy, hw, hd, 'ink', 0.02));
  const rings: [number, number, number][] = [[0.28, 0.3, 0.1], [0.72, 0.3, 0.08], [0.28, 0.72, 0.08], [0.72, 0.72, 0.1]];
  for (const [fx, fy, r] of rings) out.push(E(hx + hw * fx, hy + hd * fy, Math.min(r, hw * 0.2), Math.min(r, hw * 0.2), 'hob'));
  return out;
}

function rug(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  const band = Math.min(0.12, m * 0.07), f = Math.min(0.05, m * 0.03);
  // A soft edge first (the border colour, half seen, a little wider), the woven border, a fine cream line, then the woven field.
  const k = Math.min(0.008, m * 0.01);
  const out: SymbolShape[] = [R(x0 + f, y0, W - 2 * f, D, 'rug-soft', 0.03),
    ...withO(R(x0 + f + k, y0 + k, W - 2 * f - 2 * k, D - 2 * k, 'rug-2', 0.02), 'weave'),
    R(x0 + f + band * 0.55, y0 + band * 0.55, W - 2 * f - band * 1.1, D - band * 1.1, 'rug-1', 0.01),
    ...withO(R(x0 + f + band, y0 + band, W - 2 * f - band * 2, D - band * 2, 'rug-field', 0.006), 'weave')];
  // Tassels along the two short ends, unless the rug is so big they would be hundreds of lines.
  const n = Math.round((D - 0.04) / 0.035);
  if (n > 0 && n <= 120) for (let i = 0; i <= n; i++) {
    const y = y0 + 0.02 + ((D - 0.04) * i) / n;
    out.push(Ln(x0, y, x0 + f, y, 'fringe'), Ln(x0 + W - f, y, x0 + W, y, 'fringe'));
  }
  return out;
}

function plant(W: number, D: number): SymbolShape[] {
  const r = Math.min(W, D) / 2;
  // A pot with its rim and soil, then three layers of leaves, each leaf its own length, width, turn and
  // green (dark ones low down, light ones on top), so it reads as a real plant and not a star.
  const out: SymbolShape[] = [...withO(E(0, 0, r * 0.6, r * 0.6, 'pot'), 'puff'), E(0, 0, r * 0.5, r * 0.5, 'soil')];
  const rnd = seeded(Math.round(W * 1000) * 31 + Math.round(D * 1000));
  const layer = (n: number, reach: number, wide: number, tones: SymbolTone[], turn: number) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 360 + turn + (rnd() - 0.5) * (300 / n);
      const t = (a * Math.PI) / 180, l = reach * (0.68 + rnd() * 0.32);
      const tone = tones[Math.floor(rnd() * tones.length)]!;
      out.push(E(Math.cos(t) * l * 0.5, Math.sin(t) * l * 0.5, l * 0.5, wide * (0.75 + rnd() * 0.5), tone, Math.round(a)));
    }
  };
  layer(11, r, r * 0.15, ['leaf-1', 'leaf-1', 'leaf-2'], 0);
  layer(9, r * 0.8, r * 0.15, ['leaf-1', 'leaf-2', 'leaf-2'], 17);
  layer(7, r * 0.56, r * 0.13, ['leaf-2', 'leaf-3', 'leaf-3'], 41);
  out.push(...withO(E(0, 0, r * 0.14, r * 0.14, 'leaf-2'), 'puff'));
  return out;
}

// ---------- doors, daylight, backdrop ----------

const ROOM_STEP = 0.15;

/** Rooms on each side of a point on a wall: [left of a→b, right of a→b]. */
function sides(l: HomeLayout, w: Wall, at: number): [boolean, boolean] {
  const len = wallLength(w);
  if (len === 0) return [false, false];
  const p = pointOnWall(w, at);
  const u: Point = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
  const n: Point = [-u[1], u[0]];
  const k = (w.thickness ?? 0.12) / 2 + ROOM_STEP;
  const L: Point = [p[0] + n[0] * k, p[1] + n[1] * k], Rt: Point = [p[0] - n[0] * k, p[1] - n[1] * k];
  const inRoom = (q: Point) => l.rooms.some((r) => r.polygon.length >= 3 && pointInPolygon(q, r.polygon));
  return [inRoom(L), inRoom(Rt)];
}

/**
 * Which way is outside at an opening: +1 = the wall's left (normal [-uy, ux]), -1 = its right,
 * 0 = rooms on both sides (or neither). A door with outside on one side is a front door.
 */
export function outsideSide(l: HomeLayout, w: Wall, o: Pick<Opening, 'at'>): -1 | 0 | 1 {
  const [left, right] = sides(l, w, o.at);
  if (left === right) return 0;
  return left ? -1 : 1;
}

/** A wall inside the home: a room on both sides at its middle. */
export function innerWall(l: HomeLayout, w: Wall): boolean {
  const [left, right] = sides(l, w, wallLength(w) / 2);
  return left && right;
}

/** Front doors: doors with a room on one side only. */
export function frontDoors(l: HomeLayout): { wall: number; index: number; out: -1 | 1 }[] {
  const out: { wall: number; index: number; out: -1 | 1 }[] = [];
  l.walls.forEach((w, wi) => (w.openings ?? []).forEach((o, oi) => {
    if (o.kind !== 'door') return;
    const s = outsideSide(l, w, o);
    if (s) out.push({ wall: wi, index: oi, out: s });
  }));
  return out;
}

/** A photo that can go behind the home: only what the app already holds. */
export type BackdropPhoto = { roomId?: string; kind?: string | null; thumbUrl: string };

/**
 * The photo behind the home (sheet BACKDROP SOURCE): a living-room photo first (a corner or doorway
 * shot before others), then any room's, then a day window view. Null: the warm gradient.
 */
export function pickBackdrop(
  rooms: readonly Pick<LayoutRoom, 'id' | 'archetype'>[],
  roomPhotos: readonly { roomId: string; photos: readonly { thumbUrl: string; shot: { kind: string } | null }[] }[],
  windowViews: readonly { views: readonly { time: string; thumbUrl: string }[] }[],
): string | null {
  const wide = (k: string | undefined) => (k === 'corner' || k === 'doorway' ? 0 : k === 'wall' ? 1 : 2);
  const living = new Set(rooms.filter((r) => r.archetype === 'living_room').map((r) => r.id));
  const known = new Set(rooms.map((r) => r.id));
  const best = (list: typeof roomPhotos) => {
    const all = list.flatMap((rp) => rp.photos.filter((p) => !!p.thumbUrl));
    all.sort((a, b) => wide(a.shot?.kind) - wide(b.shot?.kind));
    return all[0]?.thumbUrl ?? null;
  };
  return best(roomPhotos.filter((rp) => living.has(rp.roomId)))
    ?? best(roomPhotos.filter((rp) => known.has(rp.roomId)))
    ?? windowViews.flatMap((w) => w.views).find((v) => v.time === 'day' && !!v.thumbUrl)?.thumbUrl
    ?? null;
}

/** The grid: gone while selecting, faint while drawing walls or rooms, or on an empty plan. */
export function gridShown(tool: string, empty: boolean): boolean {
  return empty || tool === 'wall' || tool === 'room';
}
