/**
 * A kitchen counter from the plan (docs/MATERIALS.md "What stands round a piece"): where its sink and hob are and where
 * cupboards hang over it. The 3D drawing, the Plan and the overlap rule (lib/clash.ts) read the same.
 */
import type { Furniture, HomeLayout, Wall } from '../../../shared/contract';
import { furnitureSize } from './catalog';

export type Span = [from: number, to: number];

export type Counter = {
  /** Middle of the sink and of the hob along the counter (its own x); null when another counter has it. */
  sink: number | null;
  hob: number | null;
  /** A hood hangs over the hob. */
  hood: boolean;
  /** Where cupboards hang over it, and where a window is: nothing hangs there. */
  cupboards: Span[];
  panes: Span[];
  /** How far the wall's face stands in front of the counter's back, m: what stands along the wall starts there. */
  inset: number;
};

const DEG = Math.PI / 180;
export const round = (n: number) => Math.round(n * 100) / 100;

/** A place of the plan in a piece's own frame: x along it, z towards its front. */
export function local(f: Furniture, [px, pz]: readonly [number, number]): [number, number] {
  const t = (f.rotation || 0) * DEG, dx = px - f.position[0], dz = pz - f.position[2];
  return [dx * Math.cos(t) - dz * Math.sin(t), dx * Math.sin(t) + dz * Math.cos(t)];
}

/** Windows in a wall right behind a piece, along its own x. `lowest`: only those that start under this height. */
export function windowsBehind(f: Furniture, walls: readonly Wall[], reach = 0.4): { span: Span; sill: number }[] {
  const [w, , d] = furnitureSize(f), out: { span: Span; sill: number }[] = [];
  for (const wall of walls) {
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    if (!(len > 0.05)) continue;
    const ux = (wall.b[0] - wall.a[0]) / len, uz = (wall.b[1] - wall.a[1]) / len;
    for (const o of wall.openings ?? []) {
      if (o.kind !== 'window') continue;
      const [x, z] = local(f, [wall.a[0] + ux * o.at, wall.a[1] + uz * o.at]), [x2, z2] = local(f, [wall.a[0] + ux * (o.at + 1), wall.a[1] + uz * (o.at + 1)]);
      if (Math.abs(z2 - z) > 0.1 || Math.abs(x2 - x) < 0.9 || Math.abs(z + d / 2) > reach) continue;
      const span: Span = [x - o.width / 2, x + o.width / 2];
      if (span[1] > -w / 2 && span[0] < w / 2) out.push({ span, sill: o.sill ?? 0.45 });
    }
  }
  return out;
}

/** How far the face of the wall behind a piece stands in front of its back, m (0: it stands clear of it). */
function setIn(f: Furniture, walls: readonly Wall[], most = 0.12): number {
  const [w, , d] = furnitureSize(f);
  let deep = 0;
  for (const wall of walls) {
    const [ax, az] = local(f, wall.a), [bx, bz] = local(f, wall.b), t = wall.thickness && wall.thickness > 0 ? wall.thickness : 0.12;
    if (!(Math.abs(bz - az) < 0.05) || Math.max(ax, bx) < -w / 4 || Math.min(ax, bx) > w / 4 || Math.abs((az + bz) / 2 + d / 2) > t) continue;
    deep = Math.max(deep, (az + bz) / 2 + t / 2 + d / 2);
  }
  return round(Math.min(most, deep));
}

/** What is left of `whole` once `cuts` are taken out, pieces shorter than `least` dropped. */
export function without(whole: Span, cuts: readonly Span[], least = 0.3): Span[] {
  let left: Span[] = [whole];
  for (const [a, b] of cuts) left = left.flatMap(([p, q]): Span[] => (b <= p || a >= q ? [[p, q]] : [[p, Math.min(q, a)], [Math.max(p, b), q]]));
  return left.filter(([p, q]) => q - p >= least);
}

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
const HOB = 0.6, SINK = 0.56;

/** The sink goes under a window, the hob where a hood can hang; one long counter has both. */
export function counterOf(f: Furniture, layout: Pick<HomeLayout, 'furniture' | 'walls'>): Counter {
  const all = layout.furniture.filter((c) => c.kind === 'counter' && c.roomId === f.roomId);
  if (!all.some((c) => c.id === f.id)) all.push(f);
  const info = all.map((c) => {
    const w = furnitureSize(c)[0], windows = windowsBehind(c, layout.walls), free = without([-w / 2, w / 2], windows.map((x) => x.span), 0.05);
    const widest = free.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a), [0, 0] as Span);
    return { c, w, windows, widest };
  });
  const withSink = info.find((i) => i.windows.length) ?? info[0]!;
  const others = info.filter((i) => i !== withSink && i.w >= 0.8);
  const withHob = others.length ? others.reduce((a, b) => (b.widest[1] - b.widest[0] > a.widest[1] - a.widest[0] ? b : a)) : withSink.w >= 1.7 ? withSink : null;
  const me = info.find((i) => i.c.id === f.id)!, w = me.w, edge = w / 2;
  let sink: number | null = null, hob: number | null = null;
  if (me === withHob) hob = clamp((me.widest[0] + me.widest[1]) / 2, -edge + HOB / 2 + 0.05, edge - HOB / 2 - 0.05);
  if (me === withSink) {
    const win = me.windows[0]?.span, at = win ? (win[0] + win[1]) / 2 : w * 0.18;
    sink = clamp(at, -edge + SINK / 2 + 0.04, edge - SINK / 2 - 0.04);
    if (hob !== null && Math.abs(hob - sink) < (HOB + SINK) / 2 + 0.1) hob = sink > 0 ? -edge + HOB / 2 + 0.05 : edge - HOB / 2 - 0.05;
    if (w < 0.7) sink = null;
  }
  const panes = me.windows.map((x): Span => [x.span[0] - 0.06, x.span[1] + 0.06]), hood: Span[] = hob === null ? [] : [[hob - HOB / 2, hob + HOB / 2]];
  return {
    sink: sink === null ? null : round(sink), hob: hob === null ? null : round(hob), hood: hob !== null,
    cupboards: without([-edge, edge], [...panes, ...hood]).map(([a, b]): Span => [round(a), round(b)]),
    panes: me.windows.map((x): Span => [round(Math.max(-edge, x.span[0] - 0.06)), round(Math.min(edge, x.span[1] + 0.06))]).filter(([a, b]) => b - a >= 0.3),
    inset: setIn(f, layout.walls),
  };
}
