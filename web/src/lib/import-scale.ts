/**
 * Scale maths for "Draw a line over something you know the length of, and type it in cm"
 * (docs/LAYOUT-IMPORT.md, step 1). Pure: pixels of the uploaded JPEG in, centimetres out.
 */
export type Px = [number, number];
export type ScaleLine = { a: Px; b: Px };

/** The shortest line Lumen trusts, in image pixels: shorter and a pixel of error is too much. */
export const MIN_LINE_PX = 20;
/** The known length the owner may type, in cm: 10 cm .. 50 m (the longest wall the editor draws). */
export const CM_RANGE = [10, 5000] as const;

export const lineLengthPx = (l: ScaleLine) => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);

/** Parses the owner's "cm" field: whole or decimal centimetres, a comma works as the decimal point. */
export function parseCm(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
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
