/**
 * The colours this device used last (docs/LOOK.md "The lamp panel"): up to eight, newest first, shown over the named
 * colours so a colour picked on the wheel can be had again. The named ones are left out: they are always there.
 */
import type { XY } from '../../../shared/contract';
import { BEADS, isBead } from '../ui/look/words';
import { readItem, writeItem } from './storage';

export const RECENT_KEY = 'lumen.colours';
export const RECENT_MAX = 8;

const same = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y) < 0.02;
const isXY = (v: unknown): v is XY => !!v && typeof v === 'object' && Number.isFinite((v as XY).x) && Number.isFinite((v as XY).y);

export function recentColours(): XY[] {
  try {
    const all: unknown = JSON.parse(readItem(RECENT_KEY) ?? '[]');
    return Array.isArray(all) ? all.filter(isXY).slice(0, RECENT_MAX) : [];
  } catch { return []; }
}

/** Keeps a colour that was used, and says the list as it now is. */
export function rememberColour(xy: XY): XY[] {
  if (BEADS.some((b) => isBead(xy, b.xy))) return recentColours();
  const next = [{ x: xy.x, y: xy.y }, ...recentColours().filter((c) => !same(c, xy))].slice(0, RECENT_MAX);
  writeItem(RECENT_KEY, JSON.stringify(next));
  return next;
}
