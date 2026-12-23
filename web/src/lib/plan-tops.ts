/**
 * The Plan's furniture pictures (docs/LAYOUT-EDITOR.md "The picture look"): the 3D home's own models seen from above,
 * made by scripts/plan-tops.mjs. This picks the picture that is nearest a piece's shape; none near enough: null, and
 * the Plan draws the piece as before.
 */
import tops from './plan-tops.json';

/** How much more than the piece a picture shows on each side, as a part of its size (leaves hang over). */
export const OVER = 0.1;
/** How far a picture may be stretched one way against the other. */
const MOST = 1.35;

/** `x`, `w`: the middle and width of the part it covers, m along the piece. */
export type Top = { url: string; x: number; w: number; d: number; over: number };
type Entry = { key: string; kind: string; w: number; d: number; file: string };
/** Kinds whose picture may be stretched as far as needed: an even surface, with nothing on it that would look wrong. */
const EVEN = new Set(['rug', 'counter']);
const PARTS = new Set(['counter-sink', 'counter-hob', 'chair-desk']);

const url = (key: string) => `${(import.meta.env?.BASE_URL as string | undefined) ?? '/'}assets/plan/${(tops as Entry[]).find((t) => t.key === key)!.file}`;

/** The pictures that make up a piece `w` × `d` m; `around`: a chair at a desk, or where a counter's sink and hob are. */
export function planTops(kind: string, w: number, d: number, around: { atDesk?: boolean; sink?: number | null; hob?: number | null } = {}): Top[] | null {
  if (!(w > 0 && d > 0)) return null;
  let best: Entry | null = null, least = Infinity;
  for (const t of tops as Entry[]) {
    if (t.kind !== kind || (around.atDesk ? t.key !== 'chair-desk' : PARTS.has(t.key))) continue;
    // How far off its shape is, then its size: of two tables of one shape the nearer in size has the right legs and grain.
    const shape = Math.abs(Math.log((w / d) / (t.w / t.d))), size = Math.abs(Math.log((w * d) / (t.w * t.d)));
    if (shape > Math.log(MOST) && !EVEN.has(kind)) continue;
    if (shape + size * 0.2 < least) { best = t; least = shape + size * 0.2; }
  }
  if (!best) return null;
  const out: Top[] = [{ url: url(best.key), x: 0, w, d, over: OVER }];
  if (around.sink != null) out.push({ url: url('counter-sink'), x: around.sink, w: 0.6, d, over: 0 });
  if (around.hob != null) out.push({ url: url('counter-hob'), x: around.hob, w: 0.6, d, over: 0 });
  return out;
}
