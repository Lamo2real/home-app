/** What a lamp's light is called, in words an 8-year-old knows (docs/LOOK.md "Words"). Numbers stay in the lamp's own panel. */
import type { XY } from '../../../../shared/contract';

/** The glass beads to pick a colour from, in the order of a rainbow, with the name each one is read out as. */
export const BEADS: readonly { name: string; xy: XY }[] = [
  { name: 'Red', xy: { x: 0.68, y: 0.31 } },
  { name: 'Orange', xy: { x: 0.56, y: 0.4 } },
  { name: 'Yellow', xy: { x: 0.45, y: 0.47 } },
  { name: 'Green', xy: { x: 0.21, y: 0.65 } },
  { name: 'Light blue', xy: { x: 0.17, y: 0.32 } },
  { name: 'Blue', xy: { x: 0.155, y: 0.1 } },
  { name: 'Purple', xy: { x: 0.27, y: 0.11 } },
  { name: 'Pink', xy: { x: 0.42, y: 0.19 } },
];

export function nearestBead(xy: XY): (typeof BEADS)[number] {
  return BEADS.reduce((a, b) => (Math.hypot(b.xy.x - xy.x, b.xy.y - xy.y) < Math.hypot(a.xy.x - xy.x, a.xy.y - xy.y) ? b : a));
}

/** Whether this is the bead's own colour (a lamp may answer a hair away from what it was asked). */
export const isBead = (xy: XY | null | undefined, bead: XY) => !!xy && Math.hypot(xy.x - bead.x, xy.y - bead.y) < 0.02;

/** "warm white", "soft white", "cool white", or the colour's name. */
export function lightWord(l: { xy?: XY | null; mirek?: number | null }): string | null {
  if (l.xy) return nearestBead(l.xy).name.toLowerCase();
  if (!l.mirek) return null;
  return l.mirek > 350 ? 'warm white' : l.mirek > 220 ? 'soft white' : 'cool white';
}

/** The warmth of a white in one word; the number stands small beside it. */
export const warmthWord = (kelvin: number): 'Warm' | 'Soft' | 'Cool' => {
  const m = 1e6 / kelvin;
  return m > 350 ? 'Warm' : m > 220 ? 'Soft' : 'Cool';
};

/** Where a lamp is, from its height in cm. */
export const placeWord = (cm: number): string => (cm <= 2 ? 'Stands on the floor' : `${cm} cm above the floor`);
