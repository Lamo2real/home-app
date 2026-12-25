/**
 * Lamp buttons on the 3D home are 48 px circles centred on their lamps. Lamps close together (a
 * ceiling light over an arc lamp) would put two buttons on top of each other, and one could not be
 * tapped. This nudges buttons apart, as little as needed, until their centres are at least `min` px
 * apart, keeping each inside `box`. Pure and deterministic, so the same view always looks the same.
 */
export type Spot = { id: string; x: number; y: number };
export type Box = { l: number; t: number; r: number; b: number };

export function spreadSpots(spots: readonly Spot[], min = 48, box?: Box, rounds = 40, fixed?: ReadonlySet<string>): Map<string, { x: number; y: number }> {
  const p = spots.map((s) => ({ id: s.id, x: s.x, y: s.y }));
  const clamp = (q: { x: number; y: number }) => {
    if (!box) return;
    q.x = Math.min(box.r, Math.max(box.l, q.x));
    q.y = Math.min(box.b, Math.max(box.t, q.y));
  };
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 0; i < p.length; i++) {
      for (let j = i + 1; j < p.length; j++) {
        const a = p[i]!, b = p[j]!;
        let dx = b.x - a.x, dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= min - 0.01) continue;
        if (d < 0.01 && !(fixed?.has(a.id) && fixed?.has(b.id))) {
          // Exactly on top of each other: part them along a fixed direction per pair.
          const ang = ((i * 7 + j * 13) % 12) * (Math.PI / 6);
          dx = Math.cos(ang); dy = Math.sin(ang); d = 1;
          a.x -= dx * 0.5; a.y -= dy * 0.5; b.x += dx * 0.5; b.y += dy * 0.5;
          moved = true;
          continue;
        }
        const ux = dx / d, uy = dy / d;
        // A pinned button (the one being dragged) stays put; the other one moves the whole way.
        const fa = !!fixed?.has(a.id), fb = !!fixed?.has(b.id);
        if (fa && fb) continue;
        const gap = min - d + 0.1;
        const pa = fa ? 0 : fb ? gap : gap / 2, pb = fb ? 0 : fa ? gap : gap / 2;
        a.x -= ux * pa; a.y -= uy * pa;
        b.x += ux * pb; b.y += uy * pb;
        clamp(a); clamp(b);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return new Map(p.map((q) => [q.id, { x: q.x, y: q.y }]));
}

/**
 * Lamps of one room nearer to each other than `near` px become one: the first of them, one that is lit where there is one
 * (`first`), stands for the others. Gives who stands for whom; a lamp with none close by is not in it.
 */
export function groupNear(spots: readonly (Spot & { room: string; first?: boolean })[], near: number): Map<string, string[]> {
  const out = new Map<string, string[]>(), gone = new Set<string>();
  for (const a of [...spots].sort((p, q) => Number(!!q.first) - Number(!!p.first))) {
    if (gone.has(a.id) || !a.room) continue;
    gone.add(a.id);
    const by = spots.filter((b) => !gone.has(b.id) && b.room === a.room && Math.hypot(b.x - a.x, b.y - a.y) < near).map((b) => b.id);
    for (const id of by) gone.add(id);
    if (by.length) out.set(a.id, by);
  }
  return out;
}

/**
 * Where the home's sign stands over its roof, clear of the chimneys and what else stands there (`over`, px): as little up
 * (never over `top`) or to the side as it takes: aside its pole goes with it, still in the plate's middle, so up on
 * a longer pole comes first (`ASIDE`: a step aside counts as this many up). `x`, `y`: its middle.
 */
export function signOff(sign: { x: number; y: number; w: number; h: number }, over: readonly Box[], top: number): { dx: number; y: number } {
  const side = Math.max(0, sign.w / 2 - 16), AIR = 4, ASIDE = 2.5;
  let best = { dx: 0, y: sign.y }, least = Infinity;
  for (let y = sign.y; y >= Math.min(sign.y, top); y -= 4) for (let step = 0; step <= side; step += 4) for (const dx of step ? [-step, step] : [0]) {
    const x = sign.x + dx;
    const hid = over.reduce((n, b) => n + Math.max(0, Math.min(b.r, x + sign.w / 2 + AIR) - Math.max(b.l, x - sign.w / 2 - AIR)) * Math.max(0, Math.min(b.b, y + sign.h / 2 + AIR) - Math.max(b.t, y - sign.h / 2 - AIR)), 0);
    const cost = hid * 10 + (sign.y - y) + step * ASIDE;
    if (cost < least) { least = cost; best = { dx, y }; }
  }
  return best;
}
