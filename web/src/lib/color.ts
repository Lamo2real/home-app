/** Kelvin, mirek and xy to RGB for drawing the lamps (CONTRACT.md §1 units). */
import type { Light, XY } from '../../../shared/contract';
import { clamp } from './math';

export type RGB = [number, number, number]; // linear-ish 0..1, sRGB encoded

/** Colour of a black body at `kelvin`, as sRGB 0..1 (Tanner Helland's fit). */
export function kelvinToRgb(kelvin: number): RGB {
  const t = clamp(kelvin, 1000, 40000) / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  return [clamp(r / 255), clamp(g / 255), clamp(b / 255)];
}

export const mirekToKelvin = (mirek: number) => Math.round(1_000_000 / mirek);
export const kelvinToMirek = (kelvin: number) => Math.round(1_000_000 / kelvin);

export function mirekToRgb(mirek: number): RGB {
  return kelvinToRgb(mirekToKelvin(mirek));
}

/** CIE xy at full brightness to sRGB 0..1 (Wide gamut D65 conversion Hue documents). */
export function xyToRgb({ x, y }: XY): RGB {
  const z = 1 - x - y;
  const Y = 1;
  const X = (Y / Math.max(y, 1e-4)) * x;
  const Z = (Y / Math.max(y, 1e-4)) * z;
  let r = X * 1.656492 - Y * 0.354851 - Z * 0.255038;
  let g = -X * 0.707196 + Y * 1.655397 + Z * 0.036152;
  let b = X * 0.051713 - Y * 0.121364 + Z * 1.01153;
  const max = Math.max(r, g, b, 1e-6);
  [r, g, b] = [r / max, g / max, b / max].map((c) => clamp(c)) as RGB;
  const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
  return [gamma(r), gamma(g), gamma(b)];
}

/** sRGB 0..1 to CIE xy (for the colour picker). */
export function rgbToXy([r, g, b]: RGB): XY {
  const lin = (c: number) => (c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92);
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const X = R * 0.664511 + G * 0.154324 + B * 0.162028;
  const Y = R * 0.283881 + G * 0.668433 + B * 0.047685;
  const Z = R * 0.000088 + G * 0.07231 + B * 0.986039;
  const sum = X + Y + Z;
  if (sum === 0) return { x: 0.3127, y: 0.329 };
  return { x: round4(X / sum), y: round4(Y / sum) };
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** The colour a light is emitting right now, at full intensity. Brightness is applied by the caller. */
export function lightRgb(light: Pick<Light, 'colorMode' | 'mirek' | 'xy'>): RGB {
  if (light.colorMode === 'xy' && light.xy) return xyToRgb(light.xy);
  if (light.mirek) return mirekToRgb(light.mirek);
  return mirekToRgb(370); // plain white bulbs: ~2700 K
}

export function rgbToHex([r, g, b]: RGB): string {
  const h = (c: number) => Math.round(clamp(c) * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return [1, 1, 1];
  return [parseInt(m[1]!, 16) / 255, parseInt(m[2]!, 16) / 255, parseInt(m[3]!, 16) / 255];
}

// ---- Mode editor warmth (docs/MODES.md "Warmth"): Kelvin on screen, mirek in the contract ----------------
export const KELVIN_MIN = 2000;
export const KELVIN_MAX = 6500;

/** A Kelvin the owner typed or slid, kept inside 2000..6500 and whole. */
export const clampKelvin = (kelvin: number) => Math.round(clamp(Number.isFinite(kelvin) ? kelvin : 2700, KELVIN_MIN, KELVIN_MAX));

/** Kelvin to the contract's mirek 153..500 (CONTRACT.md §1). */
export const kelvinToContractMirek = (kelvin: number) => Math.round(clamp(1_000_000 / clampKelvin(kelvin), 153, 500));

/**
 * A stored mirek back to the Kelvin shown: to the nearest 10 K below 4000 K (370 mirek reads 2700 K, not 2703 K)
 * and 50 K above, where one mirek is already 20..40 K, so a typed 5500 K reads 5500 K again.
 */
export function mirekToShownKelvin(mirek: number): number {
  const k = 1_000_000 / clamp(mirek, 153, 500);
  const step = k < 4000 ? 10 : 50;
  return clampKelvin(Math.round(k / step) * step);
}

/** A white in words an 8-year-old knows; the exact kelvin is in the lamp's own panel (docs/LOOK.md "Words"). */
export const whiteWord = (mirek: number) => (mirek > 350 ? 'warm white' : mirek > 220 ? 'soft white' : 'cool white');

// ---- A lamp's own range (CONTRACT.md "v1.29 Lumen's own data": a typed Kelvin is kept inside each lamp's mirek) ----

/** The warmest and coolest Kelvin a lamp reaches, as shown: "This lamp goes down to 2200 K". */
export const kelvinRange = ([low, high]: readonly [number, number]): [number, number] => [mirekToShownKelvin(high), mirekToShownKelvin(low)];

/** A typed Kelvin as the mirek this lamp is told. */
export const kelvinToLampMirek = (kelvin: number, [low, high]: readonly [number, number]) => clamp(kelvinToContractMirek(kelvin), low, high);
