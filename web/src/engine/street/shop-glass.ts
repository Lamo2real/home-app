/**
 * What stands behind glass on the street (docs/STREET.md "The houses", "Shop fronts and signs"): the room behind a window
 * and the shop behind its window, each worked out for every pixel. The walls (houses.ts) and the shop fronts (fronts.ts)
 * share them. Both need stSpan and stH2 before them, stNoise from light.ts.
 */

export const ROOM = /* glsl */ `// The room behind a window: one ray against the walls of a box. o on the glass, d into the room, metres.
vec3 stRoom(vec2 o, vec3 d, vec2 lo2, vec2 hi2, float s1, float s2, float s3, vec3 lamp, vec3 dayC) {
  vec3 lo = vec3(lo2.x - 1.6 * step(0.4, s2), lo2.y, 0.0), hi = vec3(hi2.x + 1.6 * step(0.4, 1.0 - s2), hi2.y, 3.2 + 2.4 * s1);
  vec3 ro = vec3(o, 0.0), inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6), t3 = max((lo - ro) * inv, (hi - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z)); vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y)), side = step(t3.x, min(t3.y, t3.z)), level = 1.0 - max(back, side), down = level * step(d.y, 0.0);
  vec3 alb = mix(mix(vec3(0.72, 0.69, 0.62), mix(vec3(0.42, 0.5, 0.5), vec3(0.62, 0.46, 0.36), s3), 0.5 * step(0.5, s2)), vec3(0.8, 0.79, 0.77), level);
  alb = mix(alb, vec3(0.2, 0.155, 0.115), down);
  vec2 b = (q.xy - lo.xy) / (hi.xy - lo.xy);
  alb = mix(alb, mix(vec3(0.12, 0.15, 0.2), vec3(0.45, 0.28, 0.13), s3), back * 0.6 * stSpan(b.x, 0.12 + 0.4 * s1, 0.26 + 0.4 * s1, 0.012) * stSpan(b.y, 0.5, 0.68, 0.012));
  alb = mix(alb, vec3(0.18, 0.12, 0.08), back * 0.75 * stSpan(b.x, 0.6 - 0.5 * s2, 0.95 - 0.5 * s2, 0.03) * smoothstep(0.24 + 0.35 * s3, 0.16 + 0.35 * s3, b.y));
  vec3 e = min(q - lo, hi - q); float corner = min(min(e.x + 1e3 * side, e.y + 1e3 * level), e.z + 1e3 * back), ao = 0.5 + 0.5 * smoothstep(0.0, 0.6, corner);
  vec3 at = vec3(mix(lo.x, hi.x, 0.35 + 0.3 * s2), hi.y - 0.55, hi.z * (0.35 + 0.2 * s3)), v = at - q;
  vec3 c = alb * ao * (dayC * (0.03 + 0.55 / (1.6 + 1.3 * q.z * q.z)) + lamp * (0.22 + 1.3 / (0.8 + dot(v, v))));
  float along = clamp(dot(at - ro, d) / dot(d, d), 0.0, t);
  // Its shade is a soft light with a glow round it, never a white disc.
  float off = length(ro + d * along - at);
  return c + lamp * (1.2 * exp(-off * off * 42.0) + 0.03 / (0.05 + off * off));
}
`;

/** A shop behind its window: shelves with goods, lights in rows, and what stands in the window itself, by its trade. `more`: branches for further trades (below). */
export const shopGlass = (more = ''): string => /* glsl */ `
vec3 stGoods(float n, float s) { vec3 a = mix(vec3(0.5, 0.44, 0.34), vec3(0.24, 0.3, 0.32), s); vec3 b = mix(vec3(0.42, 0.13, 0.09), vec3(0.62, 0.58, 0.5), step(0.35, n)); return mix(a, b, step(0.45, fract(n * 7.3))) * (0.6 + 0.6 * fract(n * 13.7)); }
// boxed: low wide boxes and jars, not a row of spines.
vec3 stShelves(vec2 p, float s, float px, float boxed) {
  float wide = mix(0.19, 0.36, boxed), row = floor(p.y / 0.44), f = fract(p.y / 0.44), i = floor(p.x / wide + stH2(vec2(row, s)) * 9.0), n = stH2(vec2(i + s * 31.0, row)), g = fract(p.x / wide + stH2(vec2(row, s)) * 9.0);
  vec3 c = mix(vec3(0.34, 0.31, 0.27), stGoods(n, s), step(f, mix(0.42 + 0.45 * n, 0.22 + 0.3 * n, boxed)) * step(mix(0.06, 0.16, boxed), g) * step(0.12, n));
  c = mix(c, vec3(0.5, 0.46, 0.4), step(0.93, f));
  return mix(c, vec3(0.36, 0.31, 0.26), smoothstep(0.05, 0.2, px));
}
// What stands in the window. p: metres from the shop's own corner and above the window's floor; the colour, and how much of it.
vec4 stShow(vec2 p, float trade, float s, float px) {
  px = max(px, 0.004); float n = 0.0, x = 0.0, f = 0.0, h = 0.0, a = 0.0, tone = fract(s * 7.13); vec3 c = vec3(0.3);
  if (trade < 1.0) { // clothes on forms: long coats and short jackets
    float k = floor(p.x / 0.86); n = stH2(vec2(k, s)); x = abs(fract(p.x / 0.86) - 0.5) * 0.86; f = p.y / (0.93 + 0.12 * n);
    float coat = step(0.5, fract(n * 5.3)), low = mix(0.76, 0.36, coat);
    h = mix(mix(mix(0.17, 0.24, coat), 0.125, smoothstep(low, 1.0, f)), 0.205, smoothstep(1.0, 1.26, f)); h = mix(h, 0.05, smoothstep(1.3, 1.41, f));
    float body = stSpan(f, low, 1.41, px) * (1.0 - smoothstep(h - px, h + px, x)), pole = (1.0 - smoothstep(0.013, 0.013 + px, x)) * step(f, 1.5) + (1.0 - smoothstep(0.15 - px, 0.15 + px, x)) * step(f, 0.03);
    c = mix(vec3(0.22, 0.17, 0.12), mix(stGoods(fract(n * 9.1), tone), vec3(0.05, 0.06, 0.09), step(0.62, fract(n * 3.3))), body); c *= 1.0 - 0.35 * body * (1.0 - smoothstep(0.004, 0.006 + px, x)) - 0.4 * body * smoothstep(h * 0.55, h, x);
    a = step(0.22, n) * min(1.0, body + pole);
  } else if (trade < 2.0) { // books on two steps, their fronts to the street
    float row = floor(p.y / 0.4), at = p.x / 0.23 + stH2(vec2(row, s)) * 7.0; f = p.y - row * 0.4 - 0.05; n = stH2(vec2(floor(at), row + s * 13.0)); h = 0.2 + 0.09 * n; x = fract(at);
    c = mix(vec3(0.5, 0.12, 0.08), mix(vec3(0.62, 0.57, 0.46), mix(vec3(0.07, 0.17, 0.28), vec3(0.12, 0.27, 0.19), step(0.75, n)), step(0.5, n)), step(0.25, n));
    c = mix(c, vec3(0.7, 0.66, 0.56) - 0.5 * step(0.25, n) * (1.0 - step(0.5, n)), stSpan(x, 0.26, 0.74, px * 4.0) * stSpan(f, h * 0.62, h * 0.8, px));
    a = step(row, 1.5) * step(0.14, n) * stSpan(x, 0.1, 0.88, px * 4.0) * stSpan(f, 0.0, h, px); // A book is a block: a shadow down its spine, the pale edge of its pages at the other side, lines of its name, and less light low down.
    c *= (0.72 + 0.4 * clamp(f / h, 0.0, 1.0)) * (1.0 - 0.45 * stSpan(x, 0.1, 0.17, px * 4.0));
    c = mix(c, vec3(0.72, 0.68, 0.56), stSpan(x, 0.83, 0.88, px * 4.0)); c = mix(c, vec3(0.78, 0.72, 0.55), stSpan(x, 0.3, 0.66, px * 4.0) * (stSpan(f, h * 0.45, h * 0.49, px) + stSpan(f, h * 0.22, h * 0.25, px)));
    float board = step(row, 1.5) * step(f, 0.0); c = mix(c, vec3(0.3, 0.2, 0.12), board); a = max(a, board);
  } else if (trade < 3.0) { // flowers in pots and tins
    float k = floor(p.x / 0.44); n = stH2(vec2(k, s)); vec2 q = vec2((fract(p.x / 0.44) - 0.5) * 0.44, p.y); h = 0.15 + 0.16 * n; f = 0.12 + 0.13 * fract(n * 7.7);
    float rag = stNoise(p * 17.0 + n * 40.0), crown = 1.0 - smoothstep(0.86, 0.96 + px * 3.0, length((q - vec2(0.0, h + f * 0.75)) / vec2(f * 0.9, f * (1.0 + 0.9 * step(0.7, n)))) * (1.25 - 0.55 * rag)), pot = stSpan(q.x, -0.07 - 0.2 * q.y * 0.6, 0.07 + 0.2 * q.y * 0.6, px) * step(q.y, h);
    vec3 bloom = mix(vec3(0.62, 0.1, 0.13), mix(vec3(0.75, 0.6, 0.62), vec3(0.72, 0.45, 0.08), step(0.66, fract(n * 3.9))), step(0.33, fract(n * 3.9)));
    c = mix(mix(vec3(0.34, 0.17, 0.1), vec3(0.3, 0.32, 0.33), step(0.5, fract(n * 11.0))), mix(vec3(0.035, 0.085, 0.025), vec3(0.1, 0.19, 0.05), rag), crown); c = mix(c, bloom, crown * step(0.3, n) * smoothstep(0.6, 0.7, stNoise(p * 31.0 + n * 9.0)));
    a = max(crown, pot);
  } else if (trade < 4.0) { // bread and cakes on glass shelves
    float row = floor(p.y / 0.3), at = p.x / 0.17 + stH2(vec2(row, s)) * 5.0; f = p.y - row * 0.3; n = stH2(vec2(floor(at / 3.0), row + s * 7.0)); x = (fract(at) - 0.5) * 0.17;
    float loaf = 1.0 - smoothstep(0.85, 1.0 + px * 10.0, length(vec2(x / 0.078, (f - 0.045) / mix(0.04, 0.062, step(0.6, n)))));
    c = mix(vec3(0.42, 0.21, 0.07), mix(vec3(0.52, 0.32, 0.13), vec3(0.6, 0.47, 0.3), step(0.8, n)), step(0.4, n)) * (0.5 + 5.0 * clamp(f, 0.0, 0.1)); c = mix(vec3(0.45, 0.47, 0.46), c, loaf);
    a = step(row, 3.5) * max(loaf * step(0.12, n), 0.6 * step(f, 0.014));
  }${more} else { // an office: desks with their screens and chairs, a plant, and frosted film up to the desks with thin clear lines in it
    float k = floor(p.x / 1.7); n = stH2(vec2(k, s)); x = (fract(p.x / 1.7) - 0.5) * 1.7;
    float screen = stSpan(x, -0.32, 0.2, px) * stSpan(p.y, 1.04, 1.37, px), stem = stSpan(x, -0.09, -0.03, px) * stSpan(p.y, 0.8, 1.04, px), desk = stSpan(x, -0.72, 0.42, px) * stSpan(p.y, 0.74, 0.8, px);
    float chair = stSpan(x, 0.36, 0.72, px) * stSpan(p.y, 0.62, 1.18, px) * (1.0 - smoothstep(0.17 - px, 0.19 + px, length(vec2(x - 0.54, max(p.y - 1.0, 0.0))))), pot = stSpan(x, -0.66, -0.52, px) * stSpan(p.y, 0.8, 0.95, px);
    float leaf = step(0.4, n) * (1.0 - smoothstep(0.13, 0.15 + px, length(vec2(x + 0.59, (p.y - 1.1) * 0.8)) * (1.45 - 0.9 * stNoise(p * 23.0 + s))));
    c = vec3(0.4, 0.29, 0.18); c = mix(c, vec3(0.04), max(screen, stem)); c = mix(c, mix(vec3(0.11, 0.17, 0.24), vec3(0.26, 0.34, 0.42), smoothstep(1.06, 1.35, p.y + x * 0.3)), stSpan(x, -0.3, 0.18, px) * stSpan(p.y, 1.06, 1.35, px));
    c = mix(c, stGoods(n, tone) * 0.45, chair); c = mix(c, vec3(0.34, 0.17, 0.1), pot); c = mix(c, vec3(0.05, 0.11, 0.035) * (0.6 + stNoise(p * 41.0)), leaf);
    a = max(max(screen, stem), max(desk, max(chair, max(pot * step(0.4, n), leaf))));
    float film = step(p.y, 0.95) * 0.66 * (1.0 - 0.6 * stSpan(abs(fract(p.y / 0.09) - 0.5), -1.0, 0.11, px / 0.09) * step(0.55, p.y));
    film = max(film, 0.85 * stSpan(p.y, 0.95, 0.975, px));
    c = mix(c, vec3(0.6, 0.64, 0.65) * (0.82 + 0.3 * stNoise(p * vec2(1.3, 2.1) + s)), film); a = film + clamp(a, 0.0, 1.0) * (1.0 - film);
  }
  return vec4(c, clamp(a, 0.0, 1.0));
}
vec3 stShop(vec2 o, vec3 d, float hw, float y0, float y1, float s1, float s2, float s3, vec3 lamp, vec3 dayC, float px, float at, float trade, float s) {
  vec3 lo = vec3(-hw - 0.5, 0.0, 0.0), hi = vec3(hw + 0.5, y1 + 0.35, 4.0 + 3.5 * s1), ro = vec3(o, 0.0), inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6), t3 = max((lo - ro) * inv, (hi - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z)); vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y)), side = step(t3.x, min(t3.y, t3.z)), level = 1.0 - max(back, side), down = level * step(d.y, 0.0), p2 = px * (1.0 + t);
  // A florist and a grocer (trades 2 and 5) keep no books at the back.
  float boxed = max(step(1.5, trade) * step(trade, 2.5), step(4.5, trade) * step(trade, 5.5));
  vec3 c = mix(vec3(0.6, 0.57, 0.52), stShelves(back > 0.5 ? q.xy : q.zy + 3.0, s2, p2, boxed), step(q.y, 2.3) * (1.0 - level) * mix(1.0, step(0.35, s3), side));
  c = mix(c, vec3(0.3, 0.27, 0.23), down); c = mix(c, vec3(0.72, 0.71, 0.68), level - down);
  float fall = 0.62 + 0.38 * smoothstep(0.0, 1.0, min(min(q.x - lo.x, hi.x - q.x) + 1e3 * side, q.z + 1e3 * back));
  c *= fall * (dayC * 0.5 / (1.2 + 0.8 * q.z * q.z) + lamp * (0.75 - 0.25 * step(0.5, s1)));
  float strip = (level - down) * stSpan(abs(fract(q.x / 1.5 + 0.5) - 0.5), -1.0, 0.045, 0.012 + p2 * 0.5) * stSpan(q.z, 0.7, hi.z - 0.5, 0.05); c += lamp * 3.2 * strip;
  // What stands in the window, nearly half a metre in: the same row runs on behind the next pane.
  float r = 0.42 / max(d.z, 0.1); vec2 w = o + d.xy * r; vec4 show = stShow(vec2(w.x + at, w.y - y0 - 0.05), trade, s, px);
  c = mix(c, show.rgb * (dayC * 0.44 + lamp * 0.62), show.a * step(r, t) * step(0.0, w.y - y0 - 0.05));
  return mix(c, vec3(0.35, 0.33, 0.3) * (dayC * 0.3 + lamp * 0.4), step(w.y, y0 + 0.05) * step(r, t));
}
`;

/**
 * The trades a wall's own pattern has none of (a front names its trade): 5 grocery, 6 cafe, 7 salon, as their place in
 * `TRADES` (fronts.ts). The gym and the empty shop have rooms of their own there.
 */
export const MORE_TRADES = /* glsl */ ` else if (trade > 4.5 && trade < 5.5) { // grocery: crates of fruit and greens in two steps
    float row = floor(p.y / 0.34), k = floor(p.x / 0.5); n = stH2(vec2(k, row + s * 5.0)); x = (fract(p.x / 0.5) - 0.5) * 0.5; f = p.y - row * 0.34;
    float crate = step(row, 1.5) * stSpan(x, -0.23, 0.23, px) * stSpan(f, 0.02, 0.17, px);
    vec2 q = vec2(p.x, f) / 0.075; q.x += 0.5 * mod(floor(q.y), 2.0);
    float fruit = step(row, 1.5) * stSpan(x, -0.22, 0.22, px) * stSpan(f, 0.14, 0.28, px) * (1.0 - smoothstep(0.38, 0.5 + px * 6.0, length(fract(q) - 0.5)));
    vec3 crop = mix(mix(vec3(0.7, 0.24, 0.02), vec3(0.45, 0.03, 0.02), step(0.3, n)), mix(vec3(0.16, 0.3, 0.03), vec3(0.75, 0.55, 0.03), step(0.82, n)), step(0.55, n));
    c = mix(vec3(0.3, 0.18, 0.08) * (0.75 + 0.35 * step(0.3, fract(f / 0.05))), crop * (0.7 + 0.5 * stH2(floor(q) + s)), fruit);
    a = max(crate, fruit);
  } else if (trade > 5.5 && trade < 6.5) { // cafe: small round tables with two chairs, cups, and a lamp over each
    x = (fract(p.x / 1.5) - 0.5) * 1.5; n = stH2(vec2(floor(p.x / 1.5), s));
    float table = max(stSpan(x, -0.3, 0.3, px) * stSpan(p.y, 0.71, 0.75, px), max(stSpan(x, -0.022, 0.022, px) * stSpan(p.y, 0.0, 0.72, px), stSpan(x, -0.18, 0.18, px) * stSpan(p.y, 0.0, 0.03, px)));
    float chair = max(stSpan(abs(x), 0.38, 0.62, px) * stSpan(p.y, 0.43, 0.47, px), max(stSpan(abs(x), 0.585, 0.62, px) * stSpan(p.y, 0.0, 0.9, px), stSpan(abs(x), 0.38, 0.41, px) * stSpan(p.y, 0.0, 0.45, px)));
    float cup = stSpan(abs(x), 0.09, 0.17, px) * stSpan(p.y, 0.75, 0.83, px);
    float shade = stSpan(p.y, 1.72, 1.9, px) * (1.0 - smoothstep(-px, px, abs(x) - 0.16 * (1.0 - 0.55 * clamp((p.y - 1.72) / 0.18, 0.0, 1.0)))), cord = stSpan(x, -0.006, 0.006, px) * stSpan(p.y, 1.9, 2.6, px);
    c = vec3(0.1, 0.062, 0.038); c = mix(c, vec3(0.78, 0.74, 0.68), cup); c = mix(c, vec3(1.5, 1.0, 0.45), shade); c = mix(c, vec3(0.04), cord);
    a = max(max(table, chair), max(cup, max(shade, cord)));
  } else if (trade > 6.5 && trade < 7.5) { // salon: a chair before a round mirror, bottles on a shelf under it
    x = (fract(p.x / 1.35) - 0.5) * 1.35; n = stH2(vec2(floor(p.x / 1.35), s));
    float r = length(vec2(x, p.y - 1.45)), glass = 1.0 - smoothstep(0.31 - px, 0.31 + px, r), ring = stSpan(r, 0.31, 0.35, px);
    float seat = stSpan(x, -0.25, 0.25, px) * stSpan(p.y, 0.48, 0.6, px), back = stSpan(x, -0.2, 0.2, px) * stSpan(p.y, 0.6, 1.02, px), foot = max(stSpan(x, -0.035, 0.035, px) * stSpan(p.y, 0.04, 0.48, px), stSpan(x, -0.24, 0.24, px) * stSpan(p.y, 0.0, 0.05, px));
    float shelf = stSpan(abs(x), 0.36, 0.64, px) * stSpan(p.y, 0.96, 0.99, px), bottle = stSpan(abs(x), 0.38, 0.62, px) * stSpan(p.y, 0.99, 1.1 + 0.08 * stH2(vec2(floor(p.x / 0.07), s)), px) * stSpan(abs(fract(p.x / 0.07) - 0.5), -1.0, 0.28, px / 0.07);
    c = vec3(0.05, 0.045, 0.05); c = mix(c, vec3(0.62, 0.68, 0.72) + 0.2 * stSpan(x + p.y * 0.5, 0.6, 0.72, px), glass); c = mix(c, vec3(0.68, 0.55, 0.3), ring); c = mix(c, vec3(0.6, 0.56, 0.5), shelf); c = mix(c, stGoods(stH2(vec2(floor(p.x / 0.07), 3.0)), 0.4), bottle);
    float black = max(seat, max(back, foot)); c = mix(c, vec3(0.035, 0.03, 0.035), black);
    a = max(max(glass, ring), max(black, max(shelf, bottle)));
  }`;

