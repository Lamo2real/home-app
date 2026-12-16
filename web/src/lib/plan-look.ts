/**
 * The Plan's picture look (docs/LAYOUT-EDITOR.md "The picture look", drawing UI-PLAN-002). Pure, so
 * vitest covers it: plank direction, texture sizes and cache keys, the top-down drawing of every
 * furniture kind, which doors are front doors, where daylight falls, and which photo goes behind
 * the home. The SVG side is ui/plan/look.tsx; the canvas painting is ui/plan/textures.ts.
 */
import type { HomeLayout, LayoutRoom, Opening, Wall } from '../../../shared/contract';
import { pointInPolygon, pointOnWall, wallLength, type Point } from './layout-edit';

export type FloorKind = NonNullable<LayoutRoom['floor']>;

// ---------- floors ----------

/** Plank width and length in metres (sheet SIZES, PW · PL). */
export const PLANK = { w: 0.14, l: 1.2 } as const;

/**
 * One repeat of each floor texture, in metres along x (planks run along x) and y. Each repeat
 * holds whole planks, tiles or slabs, so the seams line up across repeats.
 */
export const TILE_M: Record<FloorKind, { w: number; h: number }> = {
  wood: { w: PLANK.l * 3, h: PLANK.w * 12 },
  tile: { w: 1.2, h: 1.2 },
  carpet: { w: 1, h: 1 },
  stone: { w: 1.8, h: 1.8 },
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

/**
 * The planks of one wood repeat, in metres: rows of 3 whole planks, each row shifted so the end
 * joints never line up with the row next to it. `tone` picks light, base or dark oak.
 */
export function plankLayout(seed = 7): { x: number; y: number; w: number; h: number; tone: number }[] {
  const t = TILE_M.wood, rnd = seeded(seed), rows = Math.round(t.h / PLANK.w);
  const out: { x: number; y: number; w: number; h: number; tone: number }[] = [];
  let prev = -1;
  for (let r = 0; r < rows; r++) {
    // Shift by a whole number of 10 cm steps, at least 30 cm away from the row before.
    let shift = 0;
    for (let k = 0; k < 8; k++) {
      shift = Math.round(rnd() * 11) * 0.1;
      if (prev < 0 || Math.abs(shift - prev) >= 0.3 - 1e-9) break;
    }
    prev = shift;
    for (let i = -1; i < 3; i++) {
      const x = shift + i * PLANK.l;
      out.push({ x: r6(x), y: r6(r * PLANK.w), w: PLANK.l, h: PLANK.w, tone: Math.floor(rnd() * 3) });
    }
  }
  return out;
}

// ---------- furniture drawings ----------

/** Colour roles of a drawing, each one a `--plan-<name>` token in app.css. */
export type SymbolTone =
  | 'fabric' | 'cushion' | 'accent' | 'wood-d' | 'wood-m' | 'wood-l' | 'stone-top' | 'white'
  | 'ink' | 'leaf-1' | 'leaf-2' | 'rug-1' | 'rug-2' | 'glass' | 'pot' | 'line';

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
      return [top, E(0, 0, W / 2 - m * 0.06, D / 2 - m * 0.06, 'line'),
        E(W * 0.12, D * 0.08, m * 0.16, m * 0.16, 'stone-top'),
        R(-W * 0.24, -D * 0.22, m * 0.3, m * 0.22, 'white', 0.01, -8)];
    }
    case 'tv_console': {
      const out: SymbolShape[] = [R(x0, y0, W, D, 'wood-m', m * 0.06)];
      const n = Math.max(2, Math.min(5, Math.round(W / 0.55)));
      for (let i = 1; i < n; i++) out.push(Ln(x0 + (W * i) / n, y0 + D * 0.12, x0 + (W * i) / n, y0 + D * 0.88));
      out.push(Ln(x0 + W * 0.04, y0 + D * 0.82, x0 + W * 0.96, y0 + D * 0.82));
      return out;
    }
    case 'tv': return [R(x0, y0, W, Math.max(D, 0.02), 'ink', 0.005), R(-W * 0.18, y0 + Math.max(D, 0.02), W * 0.36, Math.min(0.06, W * 0.05), 'ink', 0.01)];
    case 'bookshelf': case 'shelf': return shelf(W, D, kind === 'bookshelf');
    case 'dining_table': {
      const round = Math.abs(W - D) / Math.max(W, D) < 0.12;
      const top = round ? E(0, 0, W / 2, D / 2, 'wood-l') : R(x0, y0, W, D, 'wood-l', m * 0.1);
      const grain: SymbolShape[] = round ? [E(0, 0, W * 0.36, D * 0.36, 'line')] : [Ln(x0 + W * 0.06, 0, x0 + W * 0.94, 0)];
      return [top, ...grain, E(0, 0, m * 0.09, m * 0.09, 'white'), E(0, 0, m * 0.04, m * 0.04, 'leaf-2')];
    }
    case 'chair': {
      return [R(x0 + W * 0.06, y0 + D * 0.16, W * 0.88, D * 0.8, 'cushion', m * 0.18),
        R(x0, y0, W, D * 0.22, 'wood-d', m * 0.1)];
    }
    case 'bench': {
      const out: SymbolShape[] = [R(x0, y0, W, D, 'wood-m', m * 0.1)];
      for (let i = 1; i < 3; i++) out.push(Ln(x0 + W * 0.03, y0 + (D * i) / 3, x0 + W * 0.97, y0 + (D * i) / 3));
      return out;
    }
    case 'counter': {
      return [R(x0, y0, W, D, 'stone-top', 0.01), R(x0, y0, W, D * 0.07, 'line'),
        Ln(x0, y0 + D * 0.93, x0 + W, y0 + D * 0.93)];
    }
    case 'island': {
      return [R(x0, y0, W, D, 'stone-top', m * 0.04), R(x0 + m * 0.06, y0 + m * 0.06, W - m * 0.12, D - m * 0.12, 'line', m * 0.03)];
    }
    case 'fridge': {
      return [R(x0, y0, W, D, 'white', m * 0.06), Ln(x0 + W * 0.5, y0 + D * 0.06, x0 + W * 0.5, y0 + D * 0.94),
        Ln(x0 + W * 0.06, y0 + D * 0.86, x0 + W * 0.94, y0 + D * 0.86, 'ink')];
    }
    case 'bed': return bed(W, D);
    case 'nightstand': {
      return [R(x0, y0, W, D, 'wood-m', m * 0.08), Ln(x0 + W * 0.1, y0 + D * 0.78, x0 + W * 0.9, y0 + D * 0.78),
        E(0, -D * 0.08, m * 0.2, m * 0.2, 'cushion')];
    }
    case 'wardrobe': case 'cabinet': {
      const out: SymbolShape[] = [R(x0, y0, W, D, kind === 'wardrobe' ? 'wood-l' : 'wood-m', m * 0.06)];
      const n = Math.max(1, Math.min(6, Math.round(W / 0.5)));
      for (let i = 1; i < n; i++) out.push(Ln(x0 + (W * i) / n, y0 + D * 0.06, x0 + (W * i) / n, y0 + D * 0.94));
      out.push(Ln(x0 + W * 0.02, y0 + D * 0.88, x0 + W * 0.98, y0 + D * 0.88));
      return out;
    }
    case 'desk': {
      return [R(x0, y0, W, D, 'wood-l', m * 0.04),
        R(-W * 0.16, y0 + D * 0.18, Math.min(W * 0.3, 0.34), Math.min(D * 0.36, 0.24), 'ink', 0.01),
        R(W * 0.16, y0 + D * 0.26, Math.min(W * 0.18, 0.21), Math.min(D * 0.36, 0.28), 'white', 0.004, 6)];
    }
    case 'bathtub': {
      const k = m * 0.1;
      return [R(x0, y0, W, D, 'white', m * 0.12), R(x0 + k, y0 + k, W - 2 * k, D - 2 * k, 'glass', m * 0.3),
        E(x0 + W * 0.15, 0, m * 0.04, m * 0.04, 'ink')];
    }
    case 'sink': {
      return [R(x0, y0, W, D, 'white', m * 0.1), E(0, D * 0.06, W * 0.34, D * 0.3, 'glass'), E(0, y0 + D * 0.12, m * 0.04, m * 0.04, 'ink')];
    }
    case 'toilet': {
      return [R(x0, y0, W, D * 0.3, 'white', m * 0.06), E(0, D * 0.12, W * 0.42, D * 0.36, 'white'), E(0, D * 0.14, W * 0.26, D * 0.24, 'glass')];
    }
    case 'mirror': return [R(x0, y0, W, Math.max(D, 0.02), 'glass', 0.004), Ln(x0, y0, x0 + W, y0, 'ink')];
    case 'shower': {
      return [R(x0, y0, W, D, 'white', m * 0.04), R(x0 + m * 0.05, y0 + m * 0.05, W - m * 0.1, D - m * 0.1, 'glass', m * 0.03),
        Ln(x0 + m * 0.05, y0 + m * 0.05, x0 + W - m * 0.05, y0 + D - m * 0.05), Ln(x0 + W - m * 0.05, y0 + m * 0.05, x0 + m * 0.05, y0 + D - m * 0.05),
        E(0, 0, m * 0.05, m * 0.05, 'white')];
    }
    case 'washing_machine': {
      return [R(x0, y0, W, D, 'white', m * 0.08), E(0, D * 0.06, m * 0.34, m * 0.34, 'line'), E(0, D * 0.06, m * 0.24, m * 0.24, 'glass')];
    }
    case 'rug': return rug(W, D);
    case 'plant': return plant(W, D);
    default:
      return [R(x0, y0, W, D, 'wood-l', m * 0.12), R(x0 + m * 0.08, y0 + m * 0.08, W - m * 0.16, D - m * 0.16, 'line', m * 0.06)];
  }
}

/** The main colour of a kind, for the plain block of a small piece. */
export function toneOf(kind: string): SymbolTone {
  switch (kind) {
    case 'sofa': case 'armchair': return 'fabric';
    case 'chair': return 'cushion';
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
  const out: SymbolShape[] = [R(x0, y0, W, D, 'fabric', m * 0.12)];
  out.push(R(x0, y0, arm, D, 'fabric', m * 0.1), R(x0 + W - arm, y0, arm, D, 'fabric', m * 0.1));
  const inner = W - 2 * arm, n = Math.max(1, Math.min(4, Math.round(inner / 0.7)));
  const gap = Math.min(0.02, inner * 0.01), cw = (inner - gap * (n + 1)) / n;
  for (let i = 0; i < n; i++) {
    const cx = x0 + arm + gap + i * (cw + gap);
    out.push(R(cx, y0 + gap, cw, back - gap, 'cushion', m * 0.06));
    out.push(R(cx, y0 + back + gap, cw, D - back - 2 * gap, 'cushion', m * 0.07));
  }
  const p = Math.min(0.36, D * 0.36);
  out.push(R(x0 + arm + 0.04, y0 + back + 0.03, p, p * 0.42, 'accent', 0.04, 14));
  out.push(R(x0 + W - arm - 0.04 - p, y0 + back + 0.03, p, p * 0.42, 'fabric', 0.04, -12));
  out.push(Ln(x0 + arm, y0 + back, x0 + W - arm, y0 + back));
  return out;
}

function armchair(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  const arm = W * 0.17, back = D * 0.26;
  return [
    R(x0, y0, W, D, 'fabric', m * 0.14),
    R(x0, y0, arm, D, 'fabric', m * 0.1), R(x0 + W - arm, y0, arm, D, 'fabric', m * 0.1),
    R(x0 + arm + 0.01, y0 + back, W - 2 * arm - 0.02, D - back - 0.03, 'cushion', m * 0.1),
    R(-W * 0.18, y0 + back + 0.02, W * 0.36, D * 0.16, 'accent', 0.03, -10),
    Ln(x0 + arm, y0 + back, x0 + W - arm, y0 + back),
  ];
}

function bed(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2, m = Math.min(W, D);
  const head = Math.min(0.08, D * 0.05), pillowH = Math.min(0.32, D * 0.16);
  const out: SymbolShape[] = [R(x0, y0, W, D, 'wood-m', m * 0.03), R(x0, y0, W, head, 'wood-d', 0.01)];
  const ix = x0 + 0.04, iw = W - 0.08;
  out.push(R(ix, y0 + head, iw, D - head - 0.04, 'white', 0.03));
  const n = W >= 1.2 ? 2 : 1, pw = (iw - 0.06 * (n + 1)) / n;
  for (let i = 0; i < n; i++) out.push(R(ix + 0.06 + i * (pw + 0.06), y0 + head + 0.05, pw, pillowH, 'cushion', 0.06));
  const fold = y0 + head + 0.05 + pillowH + 0.1;
  out.push(R(ix, fold, iw, D - (fold - y0) - 0.04, 'fabric', 0.03));
  out.push(Ln(ix, fold + 0.12, ix + iw, fold + 0.12));
  out.push(R(ix, y0 + D - 0.04 - Math.min(0.4, D * 0.18), iw, Math.min(0.4, D * 0.18), 'accent', 0.02));
  return out;
}

function shelf(W: number, D: number, books: boolean): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2;
  const out: SymbolShape[] = [R(x0, y0, W, D, books ? 'wood-m' : 'wood-l', Math.min(W, D) * 0.06)];
  if (!books || D < 0.12) return out;
  const tones: SymbolTone[] = ['cushion', 'accent', 'wood-d', 'white', 'fabric', 'leaf-2', 'wood-l'];
  const rnd = seeded(Math.round(W * 100) * 31 + Math.round(D * 100));
  let x = x0 + 0.03;
  let i = 0;
  while (x < x0 + W - 0.06 && i < 60) {
    const bw = 0.025 + rnd() * 0.03;
    const bd = D * (0.55 + rnd() * 0.3);
    if (rnd() < 0.12) { x += 0.06; i++; continue; }
    out.push(R(x, y0 + D - 0.02 - bd, Math.min(bw, x0 + W - 0.03 - x), bd, tones[Math.floor(rnd() * tones.length)]!));
    x += bw + 0.004;
    i++;
  }
  return out;
}

function rug(W: number, D: number): SymbolShape[] {
  const x0 = -W / 2, y0 = -D / 2;
  const band = Math.min(0.12, Math.min(W, D) * 0.08);
  const out: SymbolShape[] = [R(x0, y0, W, D, 'rug-1', 0.02)];
  out.push(R(x0 + band * 0.5, y0 + band * 0.5, W - band, D - band, 'line', 0.01));
  // A checked field of short dashes, like a woven pattern; whole cells only.
  const cell = 0.2;
  const iw = W - band * 3, ih = D - band * 3;
  const nx = Math.max(1, Math.floor(iw / cell)), ny = Math.max(1, Math.floor(ih / cell));
  if (nx * ny > 400) return out;
  const cx0 = -nx * cell / 2, cy0 = -ny * cell / 2;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if ((i + j) % 2) continue;
      out.push(R(cx0 + i * cell + cell * 0.18, cy0 + j * cell + cell * 0.3, cell * 0.64, cell * 0.4, 'rug-2', 0.01));
    }
  }
  return out;
}

function plant(W: number, D: number): SymbolShape[] {
  const r = Math.min(W, D) / 2;
  const out: SymbolShape[] = [E(0, 0, r * 0.62, r * 0.62, 'pot'), E(0, 0, r * 0.5, r * 0.5, 'wood-d')];
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 360 + (i % 2 ? 12 : 0);
    const len = r * (i % 2 ? 0.82 : 0.98);
    const t = (a * Math.PI) / 180;
    out.push(E(Math.cos(t) * len * 0.52, Math.sin(t) * len * 0.52, len * 0.5, r * 0.17, i % 2 ? 'leaf-2' : 'leaf-1', Math.round(a)));
  }
  out.push(E(0, 0, r * 0.18, r * 0.18, 'leaf-2'));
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

/**
 * Soft daylight pools on the floor inside each outside window (sheet LP): centre, half sizes along
 * and across the wall (metres) and the wall's angle in degrees. Static: no time, no motion.
 */
export function daylightPools(l: HomeLayout): { c: Point; along: number; across: number; deg: number }[] {
  const pools: { c: Point; along: number; across: number; deg: number }[] = [];
  for (const w of l.walls) {
    const len = wallLength(w);
    if (len === 0) continue;
    const u: Point = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
    const n: Point = [-u[1], u[0]];
    for (const o of w.openings ?? []) {
      if (o.kind !== 'window') continue;
      const s = outsideSide(l, w, o);
      if (!s) continue;
      const p = pointOnWall(w, o.at);
      const across = 1.2, inward = -s;
      const k = (w.thickness ?? 0.12) / 2 + across * 0.55;
      pools.push({
        c: [r6(p[0] + n[0] * k * inward), r6(p[1] + n[1] * k * inward)],
        along: r6(o.width / 2 + 0.45), across: r6(across * 0.62),
        deg: r6((Math.atan2(u[1], u[0]) * 180) / Math.PI),
      });
    }
  }
  return pools;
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
