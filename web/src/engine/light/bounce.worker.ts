/** Follows the light that bounces beside the page (bounce-rays.ts), so nothing you do waits for it. */
import { Bounce, pack, type BounceHome, type BounceLight, type BouncePane, type Care, type Packed } from './bounce-rays';

export type BounceAsk = { id: number; home?: { home: BounceHome; panes: BouncePane[]; care: Care }; light: BounceLight };
export type BounceAnswer = { id: number; packed: Packed; y: [number, number, number] };

let bounce: Bounce | null = null;
self.onmessage = ({ data: { id, home, light } }: MessageEvent<BounceAsk>) => {
  if (home) bounce = new Bounce(home.home, home.panes, home.care);
  if (!bounce) return;
  const grids = bounce.light(light), packed = pack(grids), g = grids[0]!;
  (self as unknown as Worker).postMessage({ id, packed, y: [g.lo[1], 1 / g.step[1], g.n[1]] } satisfies BounceAnswer, [packed.data.buffer]);
};
