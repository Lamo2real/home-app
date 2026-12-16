/**
 * Scale maths for "Draw a line over something you know the length of, and type it in cm"
 * (docs/LAYOUT-IMPORT.md, step 1). Pure: pixels of the uploaded JPEG in, centimetres out.
 */
import type { PageMm, PlanResult, PlanScale } from './layoutImport';

export type Px = [number, number];
export type ScaleLine = { a: Px; b: Px };

/** The shortest line Lumen trusts, in image pixels: shorter and a pixel of error is too much. */
export const MIN_LINE_PX = 20;
/** The known length the owner may type, in cm: 10 cm .. 50 m (the longest wall the editor draws). */
export const CM_RANGE = [10, 5000] as const;

export const lineLengthPx = (l: ScaleLine) => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);

/**
 * Parses the owner's length field into centimetres: "540", "347,5", "540 cm", "5.4 m", "5400 mm".
 * A comma works as the decimal point; a bare number is centimetres.
 */
export function parseCm(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
  const m = /^(\d+(?:\.\d+)?)(cm|mm|m)?$/.exec(t);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  const cm = m[2] === 'm' ? v * 100 : m[2] === 'mm' ? v / 10 : v;
  return Math.round(cm * 1e6) / 1e6;
}

/** Why this line and length cannot set the scale, in plain words, or null when they can. */
export function scaleProblem(line: ScaleLine, cm: number | null): string | null {
  if (cm === null) return 'Type how long the line is, in cm.';
  if (cm < CM_RANGE[0] || cm > CM_RANGE[1]) return `The length must be ${CM_RANGE[0]} to ${CM_RANGE[1]} cm.`;
  if (!(lineLengthPx(line) >= MIN_LINE_PX)) return 'Make the line longer.';
  return null;
}

/** Centimetres per image pixel, or null when the line or length cannot be used. */
export function cmPerPx(line: ScaleLine, cm: number | null): number | null {
  if (scaleProblem(line, cm) !== null) return null;
  return cm! / lineLengthPx(line);
}

/** What the API's plan-read takes: `{ pxLength, cm }`, the line in pixels of the uploaded JPEG. */
export function scaleBody(line: ScaleLine, cm: number): { pxLength: number; cm: number } {
  return { pxLength: Math.round(lineLengthPx(line) * 100) / 100, cm };
}

/**
 * The line to start from: across the widest part of the plan, 10 % in from each side, a little
 * below the top, where a plan's longest outside wall usually is. The owner drags its ends onto it.
 */
export function defaultLine(widthPx: number, heightPx: number): ScaleLine {
  const y = Math.round(heightPx * 0.12);
  return { a: [Math.round(widthPx * 0.1), y], b: [Math.round(widthPx * 0.9), y] };
}

/** A point kept inside the image. */
export const clampPx = (p: Px, w: number, h: number): Px => [Math.min(w, Math.max(0, p[0])), Math.min(h, Math.max(0, p[1]))];

/** Image pixels → plan metres (origin at the image's top-left, x right, z down). */
export const pxToPlan = (p: Px, cmPerPixel: number): [number, number] => [(p[0] * cmPerPixel) / 100, (p[1] * cmPerPixel) / 100];
/** Plan metres → image pixels. */
export const planToPx = (p: [number, number], cmPerPixel: number): Px => [(p[0] * 100) / cmPerPixel, (p[1] * 100) / cmPerPixel];

/** The plan image's size on the plan, in metres. */
export const imageSizeM = (widthPx: number, heightPx: number, cmPerPixel: number): [number, number] =>
  [(widthPx * cmPerPixel) / 100, (heightPx * cmPerPixel) / 100];

// ---------- the scale read from the plan (docs/LAYOUT-IMPORT.md "Scale from the plan") ----------


/** The page sizes the API uses, in mm (over 10, at most 5000). */
export const PAGE_MM_RANGE = [10, 5000] as const;
const pageSideOk = (mm: number) => Number.isFinite(mm) && mm > PAGE_MM_RANGE[0] && mm <= PAGE_MM_RANGE[1];

/**
 * The page size to send with a plan read, rounded to 0.1 mm, or undefined when there is none or the API cannot
 * use it (an SVG exported 1:1 in real units, a huge custom PDF page): the plan is still read, just without it.
 */
export function pageForRead(pageMm: readonly [number, number] | undefined): PageMm | undefined {
  if (!pageMm) return undefined;
  const page = { widthMm: Math.round(pageMm[0] * 10) / 10, heightMm: Math.round(pageMm[1] * 10) / 10 };
  return pageSideOk(page.widthMm) && pageSideOk(page.heightMm) ? page : undefined;
}

/** True when the API found the scale on the plan (or the owner set it): the proposal can be shown straight away. */
export const scaleFound = (plan: PlanResult): boolean => !plan.scale || plan.scale.source !== 'none';

/** "4.20 m": centimetres as metres with two decimals, as plans print them. */
export const metres = (cm: number): string => `${(cm / 100).toFixed(2)} m`;

/** What the proposal screen says about the scale, so the owner can trust it. Null when there is nothing to say. */
export function scaleSummary(plan: PlanResult): string | null {
  const s = plan.scale;
  if (!s) return null;
  if (s.source === 'dimensions' && s.example) return `Scale read from your plan: ${metres(s.example.cm)} wall`;
  if (s.source === 'stated' && s.stated) return `Scale read from your plan: ${s.stated}`;
  if (s.source === 'owner') return 'Scale from your line';
  return null;
}

/** Where the scale line starts when the owner fixes the scale: on the dimension Lumen read, if it read one. */
export function lineFromPlan(plan: PlanResult | null, widthPx: number, heightPx: number): { line: ScaleLine; cmText: string } {
  const ex = plan?.scale?.example;
  if (ex) {
    const line = { a: clampPx(ex.a, widthPx, heightPx), b: clampPx(ex.b, widthPx, heightPx) };
    if (lineLengthPx(line) >= MIN_LINE_PX) return { line, cmText: String(Math.round(ex.cm * 10) / 10) };
  }
  return { line: defaultLine(widthPx, heightPx), cmText: '' };
}

const WALL_THICKNESS_CM = [5, 60] as const;
const OPENING_WIDTH_CM = [30, 600] as const;
const MIN_WALL_CM = 10;
const r1 = (v: number) => Math.round(v * 10) / 10 + 0; // + 0 turns -0 into 0
const clampTo = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The same proposal at another scale (the owner's scale line), without asking the AI again. Every length is
 * multiplied by `cmPerPx / plan.cmPerPx` and kept inside the API's ranges: wall thickness 5–60 cm, doors and
 * windows 30–600 cm and on their wall (one under 15 cm is dropped, as the API does), walls at least 10 cm. Ids stay, so what the owner left out stays out.
 * A default thickness (`thicknessDefault`) is not measured from the picture, so it stays as it is. On a `none` read the
 * API leaves these lengths unclamped, so they are clamped once, here, at the owner's scale.
 */
export function rescalePlan(plan: PlanResult, cmPerPx: number): PlanResult {
  if (!(cmPerPx > 0) || !(plan.cmPerPx > 0)) return plan;
  const k = cmPerPx / plan.cmPerPx;
  const pt = (p: readonly number[]): [number, number] => [r1(p[0]! * k), r1(p[1]! * k)];
  const walls = plan.walls.flatMap((w) => {
    const a = pt(w.a), b = pt(w.b);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < MIN_WALL_CM) return [];
    const openings = (w.openings ?? []).flatMap((o) => {
      const width = o.widthCm * k;
      if (width > len || width < OPENING_WIDTH_CM[0] / 2) return []; // as the API: it no longer fits, or is too small to be real
      const wCm = clampTo(width, OPENING_WIDTH_CM[0], Math.min(OPENING_WIDTH_CM[1], len));
      return [{ ...o, widthCm: r1(wCm), atCm: r1(clampTo(o.atCm * k, 0, len - wCm)) }];
    });
    return [{
      ...w, a, b, openings,
      ...(w.thicknessCm !== undefined
        ? { thicknessCm: r1(clampTo(w.thicknessDefault ? w.thicknessCm : w.thicknessCm * k, ...WALL_THICKNESS_CM)) }
        : {}),
    }];
  });
  const scale: PlanScale = {
    source: 'owner', cmPerPx, confidence: 1, agreeing: 0,
    readings: plan.scale?.readings ?? 0, stated: plan.scale?.stated ?? null, example: null,
  };
  return { ...plan, cmPerPx, scale, walls, rooms: plan.rooms.map((r) => ({ ...r, polygon: r.polygon.map(pt) })) };
}

/**
 * A wall of a read plan made `cm` long before it is used: its start stays, its end slides along the
 * wall, and every wall end and room corner that sat on that end moves with it, so the walls stay joined.
 */
export function setProposedWallLength(plan: PlanResult, id: string, cm: number): PlanResult {
  const w = plan.walls.find((x) => x.id === id);
  if (!w || !(cm > 0)) return plan;
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return plan;
  // Wall ends are already in centimetres (docs/LAYOUT-IMPORT.md "API"), so no pixel scale is needed.
  const k = cm / len;
  const to: [number, number] = [w.a[0] + dx * k, w.a[1] + dy * k];
  const from = w.b;
  const near = (p: [number, number]) => Math.hypot(p[0] - from[0], p[1] - from[1]) <= 1.5;
  const move = (p: [number, number]): [number, number] => (near(p) ? [to[0], to[1]] : p);
  return {
    ...plan,
    walls: plan.walls.map((x) => (x.id === id ? { ...x, b: to } : { ...x, a: move(x.a), b: move(x.b) })),
    rooms: plan.rooms.map((r) => ({ ...r, polygon: r.polygon.map(move) })),
  };
}
