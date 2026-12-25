/**
 * The shops in a house's ground floor (docs/BUILDING.md "Shops"): which shop is behind which window, its word in raised letters on a
 * painted board, and its awning. Two windows beside each other are one shop, and no two shops beside each other sell the same. The words say what is
 * sold, never a name. What is seen through the glass is drawn in the shader (SHOP_GLSL).
 */
import type { HouseMaterial, HousePoint, HouseSpec } from '../../lib/house-spec';
import { HOUSE_LIMITS } from '../../lib/house-spec';

/** What the shader knows a shop by: its place in this list. `board`: the painted board its word stands on. `cloth`: its awning, one colour or striped with cream. */
export const SHOPS: readonly { word: string; board: string; cloth?: { material: string; striped: boolean } }[] = [
  { word: 'BOOKS', board: '~board' },
  { word: 'CAFE', board: '~wine', cloth: { material: '~red', striped: false } },
  { word: 'FLOWERS', board: '~board', cloth: { material: '~green', striped: true } },
  { word: 'CLOTHES', board: '~board' },
  { word: 'BAKERY', board: '~wine' },
];
/** The materials letters, boards and awnings are made of, after the house's own; the way each shows at night by itself is GLOWS. */
const OWN: Record<string, HouseMaterial> = {
  '~letters': { kind: 'plain', colour: '#e4d3a6', rough: 0.5 },
  '~board': { kind: 'plain', colour: '#1f332c', rough: 0.8 },
  '~wine': { kind: 'plain', colour: '#3a1812', rough: 0.8 },
  '~red': { kind: 'plain', colour: '#47201b', rough: 0.95 },
  '~green': { kind: 'plain', colour: '#263f30', rough: 0.95 },
  '~cream': { kind: 'plain', colour: '#cfc3a6', rough: 0.95 },
};
/** How softly a shop's letters, their board and its cloth are lit at night: small lamps over the board, the window's light through the cloth. */
const GLOWS: Record<string, number> = { '~letters': 0.5, '~board': 0.2, '~wine': 0.2, '~red': 0.12, '~green': 0.12, '~cream': 0.09 };
/** The same for each of a house's materials, in their order: 0 for its own. */
export const shopGlows = (names: string[]): number[] => names.map((n) => GLOWS[n] ?? 0);
/** A house's materials, with those of its shops when it has any and there is room for them. */
export function houseMaterials(spec: HouseSpec): Record<string, HouseMaterial> {
  const own = Object.keys(spec.materials).length + Object.keys(OWN).length <= HOUSE_LIMITS.materials && Object.values(spec.windows).some((w) => w.kind === 'shop');
  return own ? { ...spec.materials, ...OWN } : spec.materials;
}

/** So many shops of a house have raised letters and cloth in folds: the rest of a very big one are simpler. */
export const DRESSED = 10;
/** Windows further apart than this, middle to middle, are not one shop, metres. */
const APART = 4.4;
/** A wall's shop windows as shops: the numbers of one or two of them, from left to right. */
export function shopsOf(middles: { at: number; x: number }[]): number[][] {
  const out: { list: number[]; x: number }[] = [];
  for (const m of [...middles].sort((a, b) => a.x - b.x)) {
    const last = out.at(-1);
    if (last && last.list.length < 2 && m.x - last.x < APART) { last.list.push(m.at); last.x = m.x; } else out.push({ list: [m.at], x: m.x });
  }
  return out.map((s) => s.list);
}
/** The `turn`-th shop of a house: what it sells. */
export const sortOf = (turn: number): number => (turn * 2) % SHOPS.length;

/** Every letter the words need, as lines in a box one high. */
const LETTERS: Record<string, { wide: number; lines: number[][] }> = {
  A: { wide: 0.62, lines: [[0, 0, 0.31, 1, 0.62, 0], [0.12, 0.33, 0.5, 0.33]] },
  B: { wide: 0.55, lines: [[0, 0, 0, 1, 0.38, 1, 0.5, 0.88, 0.5, 0.64, 0.38, 0.52, 0, 0.52], [0.38, 0.52, 0.55, 0.4, 0.55, 0.13, 0.42, 0, 0, 0]] },
  C: { wide: 0.56, lines: [[0.56, 0.84, 0.42, 1, 0.14, 1, 0, 0.84, 0, 0.16, 0.14, 0, 0.42, 0, 0.56, 0.16]] },
  E: { wide: 0.48, lines: [[0.48, 1, 0, 1, 0, 0, 0.48, 0], [0, 0.52, 0.42, 0.52]] },
  F: { wide: 0.48, lines: [[0.48, 1, 0, 1, 0, 0], [0, 0.52, 0.42, 0.52]] },
  H: { wide: 0.56, lines: [[0, 0, 0, 1], [0.56, 0, 0.56, 1], [0, 0.52, 0.56, 0.52]] },
  K: { wide: 0.56, lines: [[0, 0, 0, 1], [0.54, 1, 0, 0.4], [0.17, 0.59, 0.56, 0]] },
  L: { wide: 0.46, lines: [[0, 1, 0, 0, 0.46, 0]] },
  O: { wide: 0.58, lines: [[0.15, 0, 0.43, 0, 0.58, 0.16, 0.58, 0.84, 0.43, 1, 0.15, 1, 0, 0.84, 0, 0.16, 0.15, 0]] },
  R: { wide: 0.55, lines: [[0, 0, 0, 1, 0.4, 1, 0.54, 0.86, 0.54, 0.64, 0.4, 0.5, 0, 0.5], [0.3, 0.5, 0.55, 0]] },
  S: { wide: 0.55, lines: [[0.54, 0.86, 0.42, 1, 0.14, 1, 0, 0.86, 0, 0.66, 0.12, 0.54, 0.43, 0.46, 0.55, 0.34, 0.55, 0.14, 0.42, 0, 0.14, 0, 0, 0.14]] },
  T: { wide: 0.56, lines: [[0, 1, 0.56, 1], [0.28, 1, 0.28, 0]] },
  W: { wide: 0.84, lines: [[0, 1, 0.21, 0, 0.42, 0.85, 0.63, 0, 0.84, 1]] },
  Y: { wide: 0.58, lines: [[0, 1, 0.29, 0.48, 0.58, 1], [0.29, 0.48, 0.29, 0]] },
};
const GAP = 0.24, THICK = 0.145;
/** A word's strokes, each four corners counter-clockwise, in a line `high` metres high round x = 0; and how wide it is. */
export function wordStrokes(word: string, high: number): { strokes: HousePoint[][]; wide: number } {
  const all = [...word].map((c) => LETTERS[c]!), wide = all.reduce((n, l) => n + l.wide + GAP, -GAP), strokes: HousePoint[][] = [], h = THICK / 2;
  let x = -wide / 2;
  for (const l of all) {
    for (const line of l.lines) for (let i = 0; i < line.length - 2; i += 2) {
      const [a, b, c, d] = line.slice(i, i + 4) as [number, number, number, number], n = Math.hypot(c - a, d - b), u = ((c - a) / n) * h, v = ((d - b) / n) * h;
      // Each a little longer than its line, so two meet in a corner.
      strokes.push([[a - u * 0.6 + v, b - v * 0.6 - u], [c + u * 0.6 + v, d + v * 0.6 - u], [c + u * 0.6 - v, d + v * 0.6 + u], [a - u * 0.6 - v, b - v * 0.6 + u]].map(([p, q]): HousePoint => [(x + p!) * high, q! * high]));
    }
    x += l.wide + GAP;
  }
  return { strokes, wide: wide * high };
}

/**
 * What is seen through a shop's window: a ray from `o` on the glass along `d` against the room, the deck behind the glass with its goods, and
 * the counter. `sort` is the place in SHOPS. A shop has its lamps on by day too, or its window is a black hole beside the sunny wall.
 */
export const SHOP_GLSL = /* glsl */ `
// The nearest side of a box the ray meets before t: 1 and the way that side faces.
float hwBox(vec3 ro, vec3 inv, vec3 lo, vec3 hi, inout float t, inout vec3 n) {
  vec3 a = (lo - ro) * inv, b = (hi - ro) * inv, m = min(a, b), M = max(a, b); float in_ = max(m.x, max(m.y, m.z)), out_ = min(M.x, min(M.y, M.z));
  if (in_ > out_ || in_ < 0.0 || in_ > t) return 0.0;
  t = in_; n = -sign(inv) * step(m.yzx, m.xyz) * step(m.zxy, m.xyz); return 1.0;
}
vec3 hwGoods(float h) { return h < 0.22 ? vec3(0.5, 0.16, 0.11) : h < 0.42 ? vec3(0.66, 0.6, 0.47) : h < 0.6 ? vec3(0.13, 0.26, 0.31) : h < 0.78 ? vec3(0.62, 0.42, 0.14) : vec3(0.22, 0.32, 0.2); }
// Goods standing in a row at one depth, as seen from the street: colour, and how much of the point they cover. q: along the window, up from the deck.
vec4 hwRow(vec2 q, float sort, float s, float a) {
  if (sort < 0.5) { // books, standing up and leaning
    float n = floor(q.x / 0.36), h = hsHash(n + s), x = fract(q.x / 0.36) * 0.36 + (h - 0.5) * 0.1 * q.y, up = 0.34 + 0.18 * hsHash(n + s + 5.0);
    float on = hwSpan(x, 0.03, 0.31, a) * hwSpan(q.y, 0.0, up, a) * step(0.2, h), mark = hwSpan(x, 0.08, 0.26, a) * hwSpan(q.y, up * 0.55, up * 0.8, a);
    return vec4(mix(hwGoods(hsHash(n * 3.0 + s)), vec3(0.75, 0.7, 0.58), 0.7 * mark), on);
  }
  if (sort < 1.5) { // plants in pots, here and there
    float n = floor(q.x / 0.78), h = hsHash(n + s), x = (fract(q.x / 0.78) - 0.5) * 0.78, pot = (1.0 - hwIn(abs(x) - 0.09 - 0.12 * q.y, a)) * hwSpan(q.y, 0.0, 0.17, a);
    float r = length(vec2(x, (q.y - 0.4) * 0.8)) - 0.17 - 0.1 * hsNoise(vec2(x * 21.0 + n * 7.0, q.y * 19.0)), leaf = 1.0 - hwIn(r, a);
    return vec4(mix(vec3(0.42, 0.2, 0.12), vec3(0.1, 0.2, 0.07) * (0.6 + hsNoise(q * 34.0)), leaf), max(pot, leaf) * step(0.45, h));
  }
  if (sort < 2.5) { // bunches of flowers in buckets
    float n = floor(q.x / 0.31), h = hsHash(n + s), x = (fract(q.x / 0.31) - 0.5) * 0.31, up = 0.34 + 0.2 * h, can = (1.0 - hwIn(abs(x) - 0.075 - 0.09 * q.y, a)) * hwSpan(q.y, 0.0, 0.2, a);
    float r = length(vec2(x, (q.y - up) * 0.85)) - 0.13 - 0.05 * hsNoise(vec2(x * 30.0 + n * 9.0, q.y * 27.0)), head = 1.0 - hwIn(r, a), stem = (1.0 - hwIn(abs(x) - 0.05, a)) * hwSpan(q.y, 0.18, up, a);
    float k = hsHash(n * 5.0 + s); vec3 bloom = k < 0.25 ? vec3(0.72, 0.16, 0.18) : k < 0.45 ? vec3(0.8, 0.62, 0.16) : k < 0.65 ? vec3(0.78, 0.42, 0.52) : k < 0.85 ? vec3(0.8, 0.77, 0.7) : vec3(0.42, 0.26, 0.52);
    vec3 green = vec3(0.11, 0.21, 0.08); bloom = mix(green, bloom, smoothstep(0.38, 0.55, hsNoise(q * vec2(29.0, 31.0) + n)));
    return vec4(mix(mix(vec3(0.36, 0.38, 0.38), green, stem), bloom, head), max(can, max(stem, head)));
  }
  if (sort < 3.5) { // two or three dressed figures
    float n = floor(q.x / 0.8), h = hsHash(n + s), x = abs(fract(q.x / 0.8) - 0.5) * 0.8, y = q.y;
    float half_ = y < 0.62 ? mix(0.2, 0.12, y / 0.62) : y < 1.05 ? mix(0.11, 0.2, smoothstep(0.62, 1.0, y)) : mix(0.2, 0.04, smoothstep(1.05, 1.16, y));
    float body = (1.0 - hwIn(x - half_, a)) * hwSpan(y, 0.12, 1.17, a), head = 1.0 - hwIn(length(vec2(x, (y - 1.29) * 0.8)) - 0.085, a), pole = (1.0 - hwIn(x - 0.012, a)) * hwSpan(y, 0.0, 0.2, a);
    vec3 top = hwGoods(hsHash(n * 3.0 + s + 2.0)), low = mix(hwGoods(hsHash(n * 7.0 + s)), vec3(0.12, 0.13, 0.16), 0.5), dress = mix(low, top, step(0.62 * step(0.4, h), y)) * (0.75 + 0.35 * smoothstep(half_, 0.0, x));
    return vec4(mix(dress, vec3(0.62, 0.57, 0.5), max(head, pole) * (1.0 - body)), max(body, max(head, pole)));
  }
  // loaves in baskets
  float n = floor(q.x / 0.46), h = hsHash(n + s), x = (fract(q.x / 0.46) - 0.5) * 0.46, basket = (1.0 - hwIn(abs(x) - 0.17 - 0.12 * q.y, a)) * hwSpan(q.y, 0.0, 0.12, a);
  float lump = abs(fract((q.x + 0.03 * h) / mix(0.09, 0.15, h)) - 0.5), loaf = (1.0 - hwIn(abs(x) - 0.17, a)) * hwSpan(q.y, 0.1, 0.27 - 0.16 * lump, a);
  return vec4(mix(vec3(0.3, 0.19, 0.09), mix(vec3(0.62, 0.36, 0.14), vec3(0.74, 0.54, 0.29), h) * (1.1 - 0.9 * lump), loaf), max(basket, loaf));
}
// What stands along a shop's walls. b: along the wall, up from the floor.
vec3 hwShelves(vec2 b, vec3 wall, float sort, float s, float a) {
  if (sort < 0.5 || (sort > 1.5 && sort < 2.5) || sort > 3.5) {
    float each = sort < 0.5 ? 0.33 : 0.46, y = fract(b.y / each) * each, row = floor(b.y / each), part = fract(b.x / 1.25) * 1.25, on = hwSpan(b.y, 0.1, 2.24, a);
    float w = sort < 0.5 ? 0.055 : sort < 3.0 ? 0.24 : 0.2, n = floor(b.x / w), h = hsHash(n + row * 17.0 + s), x = (fract(b.x / w) - 0.5) * w, near = 1.0 - smoothstep(0.25 * w, w, a);
    vec3 back = wall * 0.4, c;
    if (sort < 0.5) c = mix(back, mix(vec3(0.36, 0.28, 0.2), hwGoods(h) * (0.75 + 0.5 * hsHash(n + s)), near), hwSpan(y, 0.0, 0.17 + 0.1 * hsHash(n * 3.0 + row), a) * step(0.07, h));
    else if (sort < 3.0) c = mix(back, mix(vec3(0.44, 0.2, 0.12), vec3(0.1, 0.21, 0.07) * (0.6 + hsNoise(b * 31.0)), smoothstep(0.1, 0.13, y)), (1.0 - hwIn(abs(x) - 0.06 - 0.04 * step(0.12, y), a)) * hwSpan(y, 0.0, 0.2 + 0.16 * h, a) * step(0.2, h));
    else c = mix(back, mix(vec3(0.6, 0.35, 0.14), vec3(0.74, 0.54, 0.3), h), (1.0 - hwIn(length(vec2(x, (y - 0.07) * 1.3)) - 0.085, a)));
    c = mix(c, vec3(0.33, 0.21, 0.12) * (sort < 0.5 ? 0.6 : 1.1), max(1.0 - hwSpan(y, 0.0, each - 0.035, a), 1.0 - hwSpan(part, 0.025, 1.225, a)));
    return mix(wall, c, on);
  }
  if (sort < 1.5) { // a board with what there is to drink, and wood below it
    float board = hwSpan(fract(b.x / 1.9) * 1.9, 0.3, 1.6, a) * hwSpan(b.y, 1.45, 2.15, a), line = hwSpan(fract(b.y / 0.13), 0.35, 0.6, a * 6.0) * step(0.25, hsNoise(vec2(b.x * 9.0, floor(b.y / 0.13) * 7.0)));
    vec3 low = vec3(0.26, 0.15, 0.09) * (0.8 + 0.3 * step(0.06, fract(b.x / 0.24)));
    return mix(mix(wall, low, 1.0 - hwIn(b.y - 1.1, a)), mix(vec3(0.045, 0.05, 0.05), vec3(0.5, 0.48, 0.42), 0.6 * line), board);
  }
  // clothes on a rail, folded ones over it
  float n = floor(b.x / 0.085), h = hsHash(n + s), on = hwSpan(fract(b.x / 1.5) * 1.5, 0.12, 1.38, a), rail = hwSpan(b.y, 1.56, 1.59, a), cloth = hwSpan(b.y, 0.62 + 0.25 * hsHash(floor(n / 5.0) + s), 1.53, a);
  vec3 c = mix(wall, hwGoods(hsHash(floor(n / 3.0) + s)) * (0.7 + 0.5 * h), on * cloth * step(0.06, h));
  float pile = hwSpan(fract(b.x / 0.42) * 0.42, 0.05, 0.36, a) * hwSpan(b.y, 1.86, 1.98 + 0.12 * hsHash(floor(b.x / 0.42) + s), a);
  c = mix(c, hwGoods(hsHash(floor(b.x / 0.42) * 3.0 + floor(b.y / 0.045) + s)), pile);
  return mix(c, vec3(0.2, 0.15, 0.1), max(on * rail, hwSpan(b.y, 1.82, 1.86, a)));
}
vec3 hwShop(vec2 o, vec3 d, vec2 S, vec4 r, float sort, float low, vec3 day, vec3 lamp, vec3 sunTo, vec3 sunE, float px) {
  float deep = 3.3 + 1.2 * r.x, floorY = -low, deck = sort > 2.5 && sort < 3.5 ? -0.3 : sort > 0.5 && sort < 1.5 ? -0.42 : -0.08, s = floor(r.x * 97.0) + sort * 11.0;
  vec3 lo = vec3(-0.6, floorY, 0.0), hi = vec3(S.x + 0.6, S.y + 0.2, deep), ro = vec3(o, 0.0), inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6), t3 = max((lo - ro) * inv, (hi - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z)); vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y)), side = step(t3.x, min(t3.y, t3.z)) * (1.0 - back), level = 1.0 - max(back, side);
  vec3 n = back > 0.5 ? vec3(0.0, 0.0, -1.0) : side > 0.5 ? vec3(-sign(d.x), 0.0, 0.0) : vec3(0.0, -sign(d.y), 0.0);
  vec3 wall = sort < 0.5 ? vec3(0.34, 0.38, 0.31) : sort < 1.5 ? vec3(0.62, 0.45, 0.29) : sort < 2.5 ? vec3(0.62, 0.65, 0.57) : sort < 3.5 ? vec3(0.7, 0.66, 0.6) : vec3(0.72, 0.64, 0.48);
  float a = px * (1.0 + t * 0.35) + 0.003, tile = step(0.0, sin(q.x * 10.5) * sin(q.z * 10.5)), soft = smoothstep(0.03, 0.12, px);
  vec3 ground = sort < 0.5 ? vec3(0.3, 0.19, 0.11) : sort > 2.5 && sort < 3.5 ? vec3(0.46, 0.35, 0.23) : sort > 1.5 && sort < 2.5 ? vec3(0.36, 0.36, 0.34) : mix(vec3(0.16, 0.15, 0.14), vec3(0.55, 0.5, 0.42), mix(tile, 0.5, soft));
  if (sort < 0.5 || (sort > 2.5 && sort < 3.5)) ground *= 0.86 + 0.24 * hsHash(floor(q.x / 0.16) + 3.0);
  vec3 alb = level > 0.5 ? (d.y < 0.0 ? ground : vec3(0.8)) : hwShelves(vec2(back > 0.5 ? q.x + 0.6 : q.z, q.y - floorY), wall, sort, s, a);
  // The deck behind the glass; a table or two; the counter further in.
  vec3 wood = sort > 2.5 ? vec3(0.6, 0.55, 0.46) : vec3(0.36, 0.24, 0.14);
  if (hwBox(ro, inv, vec3(0.1, floorY, 0.1), vec3(S.x - 0.1, deck, 0.85), t, n) > 0.5) { alb = wood * mix(0.8, 1.0, step(0.5, n.y)); }
  float mid = S.x * (0.3 + 0.4 * r.y);
  if (sort < 1.5 || sort > 3.5) {
    float h = floorY + (sort > 3.5 ? 1.02 : 0.76), w = sort > 3.5 ? 2.0 : 0.62;
    if (hwBox(ro, inv, vec3(mid - w, floorY, 1.7), vec3(mid + w, h, 2.35), t, n) > 0.5) {
      q = ro + d * t; vec2 cell = floor(q.xz / 0.19); float g = hsHash2(cell + s);
      vec3 top = sort < 0.5 ? mix(vec3(0.36, 0.24, 0.14), hwGoods(g), step(0.25, g) * hwSpan(fract(q.x / 0.19), 0.1, 0.9, a * 4.0) * hwSpan(fract(q.z / 0.19), 0.06, 0.94, a * 4.0)) : sort < 1.5 ? vec3(0.62, 0.58, 0.5) : mix(vec3(0.62, 0.36, 0.14), vec3(0.78, 0.62, 0.38), g);
      alb = n.y > 0.5 ? top : sort > 0.5 && sort < 1.5 ? vec3(0.1, 0.07, 0.05) : wood * 0.6;
    }
  }
  q = ro + d * t;
  // Two rows of goods, the nearer one last: whatever is behind them is hidden.
  for (int k = 1; k >= 0; k--) {
    float at = k == 0 ? 0.3 : sort > 2.5 && sort < 3.5 ? 9.0 : 0.64, tk = at / max(d.z, 1e-3); if (tk > t + 1e-3) continue;
    vec3 p = ro + d * tk; if (p.y < deck || p.x < 0.12 || p.x > S.x - 0.12) continue;
    vec4 g = hwRow(vec2(p.x + (k == 0 ? 0.0 : 0.17), p.y - deck), sort, s + float(k) * 13.0, a);
    if (g.a > 0.01) { alb = mix(alb, g.rgb, g.a); if (g.a > 0.5) { q = p; n = vec3(0.0, 0.0, -1.0); } }
  }
  vec3 e = min(q - lo, hi - q); float ao = 0.55 + 0.45 * smoothstep(0.0, 0.5, min(min(e.x + 9.0 * abs(n.x), e.y + 9.0 * abs(n.y)), e.z + 9.0 * abs(n.z)));
  vec3 c = day * (0.12 + 0.6 / (1.0 + q.z * q.z)) * ao;
  if (sunTo.z < -0.03) { vec2 w = q.xy - sunTo.xy / sunTo.z * q.z; float in_ = hwSpan(w.x, 0.06, S.x - 0.06, 0.03) * hwSpan(w.y, 0.06, S.y - 0.06, 0.03); c += sunE * 0.62 * in_ * max(0.0, dot(n, sunTo)); }
  // Small lamps in a row under the ceiling, a pool of light under each.
  vec3 v = vec3(S.x * 0.5 + clamp(q.x - S.x * 0.5, -0.8, 0.8), S.y - 0.15, 1.1) - q; float l2 = dot(v, v), way = 0.45 + 0.55 * max(0.0, dot(n, v * inversesqrt(l2)));
  c += (lamp + day * vec3(0.95, 0.8, 0.62)) * (0.1 + 1.25 / (0.55 + l2)) * way * ao;
  // Deep inside it is dimmer than right behind the glass, where small lamps shine on the goods: that is what gives the window its depth.
  c *= alb * RECIPROCAL_PI * mix(1.45, 0.5, smoothstep(0.35, 2.4, q.z));
  // A cafe's hang low over its tables: a round shade, softly lit.
  if (sort > 0.5 && sort < 1.5) for (int k = 0; k < 2; k++) {
    vec3 L = vec3(S.x * (k == 0 ? 0.28 : 0.72), S.y - 0.75, 1.0); float near = dot(L - ro, d) / dot(d, d), off = length(ro + d * near - L);
    if (near > 0.0 && near < t) c += (lamp * 0.32 + day * vec3(0.16, 0.12, 0.07)) * ((1.0 - hwIn(off - 0.13, a)) + 0.02 / (0.05 + off * off));
  }
  return c;
}
`;
