/** Small number helpers shared by the pure lib modules (docs/LAYOUT-EDITOR.md, docs/LIVE-SUN.md, docs/LIGHT-TYPES.md). */

/** `v` kept inside `lo..hi` (0..1 by default). */
export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
