/**
 * How finely each tree, car, lamp and bench is drawn (docs/STREET.md "Limits"). Near ones get the full model, far ones
 * a plain one, and whatever the street holds, the sum never goes over the room it is given: when it would, every
 * distance is pulled in a little until it fits, so the picture gets plainer far away first.
 */
export type Level = { /** Triangles of one. */ tris: number; /** Used up to this far, metres. */ upTo: number; /** Never more than so many at once. */ most?: number };
export type Kind = { levels: readonly Level[] };
export const HIDDEN = 255;

/** The level of each thing (its place in `levels`), `HIDDEN` when it is too far or there is no room for it. */
export function pickLevels(kindOf: Uint8Array, dist: Float32Array, kinds: readonly Kind[], room: number, out: Uint8Array): number {
  const n = kindOf.length, order = sorted(dist), used = kinds.map((k) => new Uint16Array(k.levels.length));
  const run = (pull: number, write: boolean): number => {
    let sum = 0;
    for (const u of used) u.fill(0);
    for (let q = 0; q < n; q++) {
      const i = order[q]!, k = kinds[kindOf[i]!]!, d = dist[i]! / pull, u = used[kindOf[i]!]!;
      let l = 0;
      while (l < k.levels.length && (d > k.levels[l]!.upTo || u[l]! >= (k.levels[l]!.most ?? 65535))) l++;
      if (l < k.levels.length) { u[l]!++; sum += k.levels[l]!.tris; }
      if (write) out[i] = l < k.levels.length ? l : HIDDEN;
    }
    return sum;
  };
  let pull = 1, sum = run(1, false);
  if (sum > room) {
    let lo = 0, hi = 1;
    for (let q = 0; q < 12; q++) { const mid = (lo + hi) / 2; if (run(Math.max(mid, 1e-6), false) > room) hi = mid; else lo = mid; }
    pull = Math.max(lo, 1e-6);
  }
  sum = run(pull, true);
  if (sum > room) { out.fill(HIDDEN); return 0; }
  return sum;
}
let index = new Uint32Array(0);
function sorted(d: Float32Array): Uint32Array { if (index.length !== d.length) index = new Uint32Array(d.length); for (let i = 0; i < index.length; i++) index[i] = i; return index.sort((a, b) => d[a]! - d[b]!); }
