/**
 * What stands round a piece of furniture, as far as its drawing depends on it (docs/MATERIALS.md "What stands round a
 * piece"): a table with chairs of its own or not, which counter has the sink and which the hob, a cupboard never in
 * front of a window. Worked out from the plan alone and pure, so an edit that changes none of it rebuilds nothing.
 */
import type { Furniture, HomeLayout } from '../../../../shared/contract';
import { furnitureSize, hasChairs, TOPS } from '../../lib/catalog';
import { chairsOff, counterFor } from '../../lib/clash';
import { local, round, windowsBehind, type Counter } from '../../lib/counter';

export { without, type Counter, type Span } from '../../lib/counter';

export type Around = {
  /** A table that draws chairs of its own. */
  ownChairs?: boolean;
  /** Which of them have no room (lib/clash.ts `chairsOff`): left out, so no chair is ever inside anything. */
  chairsOff?: number[];
  /** A chair at a desk: it turns and rolls. */
  atDesk?: boolean;
  counter?: Counter;
  /** Where lamps stand on it (its own x and z): nothing else is put there. */
  lamps?: [number, number][];
  /** A window is right behind it: nothing tall is put on it. */
  window?: boolean;
  /** A TV in front of a window cannot hang: it stands on a foot this far under its middle, m. */
  foot?: number;
  /** The room before a TV, from its middle, m: how far to its left and right, and how deep. Only from there is the room seen in its glass. */
  before?: [x0: number, x1: number, deep: number];
};

export function aroundOf(f: Furniture, layout: Pick<HomeLayout, 'furniture' | 'fixtures' | 'walls' | 'rooms'>): Around {
  const out: Around = {};
  if (![f.position?.[0], f.position?.[2]].every(Number.isFinite)) return out;
  const [w, , d] = furnitureSize(f);
  if (f.kind === 'dining_table') {
    out.ownChairs = !hasChairs(f, layout.furniture);
    const off = out.ownChairs ? chairsOff(layout, f) : [];
    if (off.length) out.chairsOff = off;
  }
  if (f.kind === 'counter') out.counter = counterFor(f, layout);
  if (f.kind === 'chair') {
    const desk = layout.furniture.some((o) => {
      if (o.kind !== 'desk' || !o.position) return false;
      const [x, z] = local(o, [f.position[0], f.position[2]]), [ow, , od] = furnitureSize(o);
      return Math.abs(x) < ow / 2 + 0.3 && Math.abs(z) < od / 2 + 0.8;
    });
    if (desk) out.atDesk = true;
  }
  if (f.kind === 'tv' && Number.isFinite(f.position[1]) && windowsBehind(f, layout.walls).length) {
    // Down to the top of what stands under it, else to the floor.
    const under = layout.furniture.filter((o) => {
      if (o === f || !TOPS.has(o.kind) || !o.position) return false;
      const [x, z] = local(o, [f.position[0], f.position[2]]), [ow, , od] = furnitureSize(o);
      return Math.abs(x) < ow / 2 && Math.abs(z) < od / 2 + 0.12;
    }).map((o) => (o.position[1] || 0) + furnitureSize(o)[1]);
    const down = f.position[1] - Math.max(0, ...under.filter((y) => y < f.position[1]));
    if (down > furnitureSize(f)[1] / 2 + 0.02) out.foot = round(down);
  }
  if (f.kind === 'tv') {
    const room = layout.rooms.find((r) => r.id === f.roomId), at = room?.polygon.map((p) => local(f, p));
    if (at && at.length > 2) out.before = [round(Math.min(...at.map((p) => p[0]))), round(Math.max(...at.map((p) => p[0]))), round(Math.max(...at.map((p) => p[1])))];
  }
  if (TOPS.has(f.kind)) {
    const lamps = layout.fixtures.flatMap((l): [number, number][] => {
      if (l.kind !== 'table_lamp' && l.kind !== 'bulb') return [];
      const [x, z] = local(f, [l.position[0], l.position[2]]);
      return Math.abs(x) < w / 2 && Math.abs(z) < d / 2 ? [[round(x), round(z)]] : [];
    });
    if (lamps.length) out.lamps = lamps;
    if (windowsBehind(f, layout.walls).length) out.window = true;
  }
  return out;
}
