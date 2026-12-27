/**
 * The colours of a photo, for "New from a photo" (docs/MODES.md, CONTRACT.md v1.29 D11). The photo is read on the
 * device and never leaves it: only these colours are kept. Pure: it works on the pixels alone.
 */
import type { LightTarget, XY } from '../../../shared/contract';
import { rgbToHex, rgbToXy, type RGB } from './color';

export type PhotoColour = { xy: XY; hex: string };

/** How bright a lamp is in a scene made from a photo. */
export const PHOTO_BRIGHTNESS = 60;

const HUES = 12;
/** Two colours nearer than this in xy look the same on a lamp. */
const APART = 0.05;

/**
 * Up to `n` colours of a picture, the ones that cover most of it first, colourful ones before grey. `rgba` as a canvas
 * gives it. Near black is left out: a lamp can't show it.
 */
export function photoColours(rgba: ArrayLike<number>, n = 5): PhotoColour[] {
  const bins = new Map<number, { weight: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue;
    const r = rgba[i]! / 255, g = rgba[i + 1]! / 255, b = rgba[i + 2]! / 255;
    const high = Math.max(r, g, b), low = Math.min(r, g, b);
    if (high < 0.16) continue;
    const sat = (high - low) / high;
    let key: number;
    if (sat < 0.18) key = r >= b ? HUES : HUES + 1; // whites and greys: a warm one and a cool one
    else {
      const d = high - low;
      const hue = high === r ? ((g - b) / d + 6) % 6 : high === g ? (b - r) / d + 2 : (r - g) / d + 4;
      key = Math.floor(((hue + 0.25) % 6) / (6 / HUES));
    }
    const weight = (0.15 + sat * sat) * high;
    const bin = bins.get(key) ?? { weight: 0, r: 0, g: 0, b: 0 };
    bins.set(key, { weight: bin.weight + weight, r: bin.r + r * weight, g: bin.g + g * weight, b: bin.b + b * weight });
  }
  const out: PhotoColour[] = [];
  for (const bin of [...bins.values()].sort((a, b) => b.weight - a.weight)) {
    const mean: RGB = [bin.r / bin.weight, bin.g / bin.weight, bin.b / bin.weight];
    // A lamp has no dim colour, only a colour and a brightness: the colour at its fullest.
    const top = Math.max(...mean);
    const full = mean.map((c) => c / top) as RGB;
    const xy = rgbToXy(full);
    if (out.some((c) => Math.hypot(c.xy.x - xy.x, c.xy.y - xy.y) < APART)) continue;
    out.push({ xy, hex: rgbToHex(full) });
    if (out.length === n) break;
  }
  return out;
}

/** The colours handed round the lamps in turn. A lamp with no colour gets the warm white of lib/scenes.ts `fitTarget`. */
export function photoLights(colours: PhotoColour[], lampIds: string[]): Record<string, LightTarget> {
  return Object.fromEntries(colours.length ? lampIds.map((id, i) => [id, { on: true, brightness: PHOTO_BRIGHTNESS, xy: colours[i % colours.length]!.xy }]) : []);
}
