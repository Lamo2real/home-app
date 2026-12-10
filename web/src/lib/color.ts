import type { Light, XY } from '../../../shared/contract';

export type RGB = [number, number, number]; // linear-ish 0..1, sRGB encoded

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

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

/** CSS colour for a light's swatch, dimmed toward the ground when off. */
export function lightCss(light: Light): string {
  return rgbToHex(lightRgb(light));
}

export function describeColor(light: Light): string {
  if (!light.on) return 'Off';
  if (light.colorMode === 'xy') return 'Colour';
  if (light.mirek) return `${Math.round(mirekToKelvin(light.mirek) / 100) * 100} K`;
  return 'White';
}
