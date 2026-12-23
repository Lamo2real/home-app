/**
 * How a lamp that is on looks on a screen (docs/LOOK.md "True lamp light"). A lamp is brighter than a screen can show:
 * a camera makes its middle white and keeps the colour round it. So one lamp gives three colours, not one flat square.
 * The lamp's own colour comes from lib/color.ts, the only place that turns Hue values into colours.
 */
import type { CSSProperties } from 'react';
import { mirekToRgb, xyToRgb, type RGB } from '../../lib/color';
import type { UiLight } from './ui-light';

export type Glow = {
  /** The middle of the glass. */
  core: string;
  /** The glass round it, and the slot of its switch. */
  body: string;
  /** What falls on the wall round it. */
  halo: string;
};

const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const srgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const hex = (c: readonly number[]) => `#${c.map((v) => Math.round(255 * srgb(clamp(v))).toString(16).padStart(2, '0')).join('')}`;

/** What the eye takes for white: daylight, a low sun, and lamplight after dark. */
const WHITE = { day: [1, 1, 1], sunset: [0.98, 1, 1.05], night: [0.66, 1, 1.72] } as const;

export function whiteFor(light: Pick<UiLight, 'finish' | 'warm'>): readonly [number, number, number] {
  if (light.finish === 'night') return WHITE.night;
  const w = clamp(light.warm);
  return [0, 1, 2].map((i) => WHITE.day[i]! + (WHITE.sunset[i]! - WHITE.day[i]!) * w) as [number, number, number];
}

/** `rgb`: the lamp's colour as lib/color.ts gives it. `brightness`: 0..100. */
export function lampGlow(rgb: RGB, brightness: number, light: Pick<UiLight, 'finish' | 'warm'>): Glow {
  const white = whiteFor(light);
  const adapted = rgb.map((v, i) => lin(v) * white[i]!);
  const top = Math.max(...adapted, 1e-6);
  const c = adapted.map((v) => v / top);
  const b = clamp(brightness / 100, 0.06, 1);
  // Exposure per channel, as film does it: amber first, then cream, then white.
  const film = (exposure: number, w: number, k: number) => {
    const e = c.map((v) => 1 - Math.exp(-exposure * (v * (1 - w) + w)));
    const m = Math.max(...e);
    return hex(e.map((v) => (v / m) * k));
  };
  return {
    core: film(2 + 3 * b, 0.1 + 0.14 * b, 0.82 + 0.18 * b),
    body: film(0.45 + 0.9 * b, 0.025, 0.55 + 0.45 * Math.sqrt(b)),
    halo: film(0.4, 0, 1),
  };
}

/** The colour of a lamp's settings: a colour, a white, or (plain bulbs) a warm white. */
export function rgbOf(l: { xy?: { x: number; y: number } | null; mirek?: number | null }): RGB {
  if (l.xy) return xyToRgb(l.xy);
  return mirekToRgb(l.mirek ?? 370);
}

export function glowVars(g: Glow): CSSProperties {
  return { ['--g-core' as string]: g.core, ['--g-body' as string]: g.body, ['--g-halo' as string]: g.halo };
}
