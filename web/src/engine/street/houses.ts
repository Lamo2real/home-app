/**
 * The houses along the street (docs/STREET.md "The houses"). A wall is one flat sheet; its windows are worked out for
 * every pixel, with glass set back in the wall, a room behind it, curtains, and the street mirrored in it, so a whole
 * town of windows costs no more than plain walls. Ledges, sills, pipes, balconies, chimneys and roofs are real shapes.
 */
import * as THREE from 'three';
import { groundAt, ownHouses, type P2, type RoofLook, type StreetHouse, type StreetSpec, type WallLook } from '../../lib/street-spec';
import { reliefZ } from '../pictures/squeeze';
import { drawsPlain } from '../light/no-card';
import { CLEAR, type Clearing } from './clear';
import { STREET_FILES, plain, setOf, tile } from './assets';
import { outside, type Quality, type StreetLight } from './light';
import { hasKerb, toLine } from './maps';
import { Solid, chance, linear } from './solid';

/** A piece of this roughness is laid in bricks. */
const BRICKS = 0.95;
/** A dormer's little roof in tiles, and in sheets of metal with a fold between two (its cheeks too). */
const TILED = 0.71, SHEETS = 0.69;
const STYLES = ['cross', 'two', 'one', 'broad'] as const;
/** Wall pictures: metres across, their mean colour (linear). */
const SKIN: Record<WallLook, { size: number; mean: string; file: string }> = { plaster: { size: 2, mean: '#e7e7e7', file: 'plaster' }, brick: { size: 1.8, mean: '#926b5b', file: 'brick' }, stone: { size: 2, mean: '#b3aea6', file: 'stone' } };
const COVER: Record<RoofLook, { size: [number, number]; mean: string; file: string; rough: number }> = { seam: { size: [2.4, 2.4], mean: '#e7e7e7', file: 'seam', rough: 0.55 }, clay: { size: [1.9, 2.8], mean: '#915541', file: 'clay', rough: 0.85 }, felt: { size: [2.2, 2.2], mean: '#aaaaaa', file: 'felt', rough: 0.95 } };

/** The ground a house stands on: what the data says, else the middle of the ground round it. */
export function baseOf(spec: StreetSpec, h: StreetHouse): number {
  if (h.base !== null) return h.base;
  if (!spec.ground.length) return 0;
  const all = h.outline.map((p) => groundAt(spec.ground, p[0], p[1])).sort((a, b) => a - b);
  return all[all.length >> 1]!;
}

const WALL_HEAD = /* glsl */ `
flat varying vec4 vH0; flat varying vec4 vH1; flat varying vec4 vH2; flat varying vec4 vH3; varying vec4 vWall; flat varying vec2 vDoor; varying vec3 vStV; varying vec3 vStT; varying vec3 vStY;
uniform sampler2D stSkin; uniform sampler2D stSkinBump; uniform vec3 stSkinInv; uniform float stSkinSize; uniform float stShare;
float stSpan(float p, float a, float b, float w) { return smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); }
float stH2(vec2 v) { return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
vec3 stBump; float stGlass; float stSunK; float stSkyK; vec3 stGlow; float stRough;
// The room behind a window: one ray against the walls of a box. o on the glass, d into the room, metres.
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

/** A shop behind its window: shelves with goods, lights in rows, and what stands in the window itself, by its trade. */
const SHOP = /* glsl */ `
vec3 stGoods(float n, float s) { vec3 a = mix(vec3(0.5, 0.44, 0.34), vec3(0.24, 0.3, 0.32), s); vec3 b = mix(vec3(0.42, 0.13, 0.09), vec3(0.62, 0.58, 0.5), step(0.35, n)); return mix(a, b, step(0.45, fract(n * 7.3))) * (0.6 + 0.6 * fract(n * 13.7)); }
vec3 stShelves(vec2 p, float s, float px) {
  float row = floor(p.y / 0.44), f = fract(p.y / 0.44), i = floor(p.x / 0.19 + stH2(vec2(row, s)) * 9.0), n = stH2(vec2(i + s * 31.0, row)), g = fract(p.x / 0.19 + stH2(vec2(row, s)) * 9.0);
  vec3 c = mix(vec3(0.34, 0.31, 0.27), stGoods(n, s), step(f, 0.42 + 0.45 * n) * step(0.06, g) * step(0.12, n));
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
    a = step(row, 1.5) * step(0.14, n) * stSpan(x, 0.1, 0.88, px * 4.0) * stSpan(f, 0.0, h, px); float board = step(row, 1.5) * step(f, 0.0); c = mix(c, vec3(0.3, 0.2, 0.12), board); a = max(a, board);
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
  } else { // an office: a frosted band, and a notice
    c = vec3(0.62, 0.65, 0.65); a = 0.62 * step(p.y, 0.95) + 0.3 * stSpan(p.y, 0.95, 0.99, px);
    float k = floor(p.x / 1.9); n = stH2(vec2(k, s)); x = fract(p.x / 1.9) * 1.9; float sheet = step(0.45, n) * stSpan(x, 0.5, 0.92, px) * stSpan(p.y, 1.0, 1.59, px);
    c = mix(c, mix(vec3(0.75, 0.74, 0.7), stGoods(n, tone), stSpan(x, 0.54, 0.88, px) * stSpan(p.y, 1.24, 1.55, px)), sheet); a = max(a, sheet);
  }
  return vec4(c, clamp(a, 0.0, 1.0));
}
vec3 stShop(vec2 o, vec3 d, float hw, float y0, float y1, float s1, float s2, float s3, vec3 lamp, vec3 dayC, float px, float at, float trade, float s) {
  vec3 lo = vec3(-hw - 0.5, 0.0, 0.0), hi = vec3(hw + 0.5, y1 + 0.35, 4.0 + 3.5 * s1), ro = vec3(o, 0.0), inv = 1.0 / (abs(d) + 1e-4) * sign(d + 1e-6), t3 = max((lo - ro) * inv, (hi - ro) * inv);
  float t = min(t3.x, min(t3.y, t3.z)); vec3 q = ro + d * t;
  float back = step(t3.z, min(t3.x, t3.y)), side = step(t3.x, min(t3.y, t3.z)), level = 1.0 - max(back, side), down = level * step(d.y, 0.0), p2 = px * (1.0 + t);
  vec3 c = mix(vec3(0.6, 0.57, 0.52), stShelves(back > 0.5 ? q.xy : q.zy + 3.0, s2, p2), step(q.y, 2.3) * (1.0 - level) * mix(1.0, step(0.35, s3), side));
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

/** Pantiles at their true size: a round back and a dark valley on each, the shade every course throws on the one below, no two burnt alike. */
const CLAY = /* glsl */ `{ vec2 t = r * vec2(8.0 / 1.9, 8.0 / 2.8), f = fract(t), one = floor(t), a = fwidth(t); vec2 seen = 1.0 - smoothstep(0.25, 0.75, a); float own = stHash(one + 3.5), old = stHash(one + 41.0);
        float back2 = 0.5 - 0.5 * cos(f.x * 6.2832), lip = smoothstep(0.72, 0.94, f.y) * (1.0 - smoothstep(1.0 - 0.02, 1.0, f.y) * 0.3);
        slope2 *= mix(0.92, 0.66 + 0.5 * back2, seen.x) * mix(0.9, 1.08 - 0.55 * lip, seen.y) * (1.0 + (0.24 * own - 0.12) * seen.x);
        slope2 = mix(slope2, slope2 * vec3(0.78, 0.76, 0.77), step(0.93, old) * seen.x); slope2 = mix(slope2, slope2 * vec3(1.12, 1.0, 0.86), step(old, 0.12) * seen.x);
        slope2 *= mix(0.72, 1.0, smoothstep(0.0, 0.9, r.y)); slope2 = mix(slope2, vec3(dot(slope2, vec3(0.3, 0.6, 0.1))) * vec3(1.14, 1.0, 0.86), 0.2 + 0.4 * smoothstep(0.4, 0.75, stNoise(r * vec2(0.42, 0.3) + 71.0))); slope2 *= 1.0 - 0.3 * smoothstep(0.5, 0.8, stNoise(vec2(r.x * 0.8, r.y * 0.16) + 53.0)); stBump.x += 0.35 * sin(f.x * 6.2832) * seen.x * (1.0 - flatK); }`;

/** Years on a painted front: fields metres wide where the sun bleached it or the damp stayed, the hand that rubbed the plaster on, grain, thin grey runs from the top, soot under every ledge, the street's dirt at the foot. */
const WEATHER = /* glsl */ `{
    vec2 q = vec2(u + seed * 173.0, v); float field = stNoise(q * vec2(0.085, 0.13)) * 0.65 + stNoise(q * vec2(0.31, 0.24) + 27.0) * 0.35, old = 0.55 + 0.45 * age0;
    float rubbed = stNoise(q * vec2(1.7, 2.1) + 15.0) * 0.5 + stNoise(q * vec2(5.3, 6.1)) * 0.3 + stNoise(q * 17.0) * 0.4 * (1.0 - smoothstep(0.03, 0.09, wide)) + 0.2 * smoothstep(0.03, 0.09, wide);
    // A leaking joint of the gutter here and there: one run under it, as wide and as long as it happens to be, and clean wall between.
    float lane = floor(q.x / 2.7), lot = stH2(vec2(lane, 3.0)), mid_ = (0.25 + 0.5 * stH2(vec2(lane, 11.0))) * 2.7, half_ = 0.09 + 0.3 * stH2(vec2(lane, 17.0)), long_ = 0.8 + 6.0 * pow(stH2(vec2(lane, 23.0)), 2.0), fall = (eaves - v) / long_;
    float drip = step(lot, 0.42) * (0.35 + 0.65 * stH2(vec2(lane, 29.0))) * (1.0 - smoothstep(0.1, 1.0, fall)) * smoothstep(half_, 0.0, abs(q.x - lane * 2.7 - mid_) * (1.0 + 0.8 * fall)) * (0.55 + 0.75 * stNoise(vec2(q.x * 19.0, v * 0.5)));
    float l = dot(wall, vec3(0.2126, 0.7152, 0.0722)); wall = mix(wall, l * vec3(1.13, 1.02, 0.83), 0.16 + 0.34 * smoothstep(0.3, 0.75, field));
    wall *= (0.86 + 0.26 * field) * (1.0 + (0.17 + 0.17 * smoothstep(0.02, 0.07, wide)) * (rubbed - 0.6)) * mix(vec3(1.0), vec3(0.7, 0.68, 0.65), min(1.0, drip * (0.6 + 0.6 * old)));
    wall *= mix(vec3(1.0), vec3(0.66, 0.63, 0.59), 0.75 * smoothstep(3.4, 0.3, v + 2.4 * (field - 0.4)));
    float mend = smoothstep(0.7, 0.72, stNoise(q * vec2(0.37, 0.52) + 31.0) + 0.05 * stNoise(q * 5.0)); wall *= mix(vec3(1.0), vec3(1.12, 1.1, 1.06), mend * step(0.35, age0));
  }`;

/** Under a pitched roof the end wall goes on up to the ridge: a ledge at the eaves, two windows of the loft, and a small round one over them. */
const GABLE = /* glsl */ `if (!blank && dressed && v > eaves - 0.3 && L > 7.0) {
    float x = u - L * 0.5, y = v - eaves, one = abs(abs(x) - 0.95), r = length(vec2(x, y - 2.62));
    wall = mix(wall, trim, stSpan(y, -0.02, 0.2, pw.y)); wall *= 1.0 - 0.35 * close * stSpan(y, -0.14, -0.02, pw.y);
    float band = max(stSpan(one, -1.0, 0.56, pw.x) * stSpan(y, 0.52, 1.94, pw.y), 1.0 - smoothstep(0.4 - pw.x, 0.4 + pw.x, r)); wall = mix(wall, trim, 0.9 * band);
    float hole = max(stSpan(one, -1.0, 0.42, pw.x) * stSpan(y, 0.66, 1.8, pw.y), 1.0 - smoothstep(0.27 - pw.x, 0.27 + pw.x, r)), bar = max(stSpan(one, -1.0, 0.035, pw.x), max(1.0 - stSpan(one, -1.0, 0.36, pw.x), 1.0 - stSpan(y, 0.72, 1.74, pw.y))) * step(y, 2.0);
    wall = mix(wall, mix(vec3(0.05, 0.058, 0.068), frameC, bar), hole); float pane = hole * (1.0 - bar);
    stGlass = pane; stGlow = pane * 0.22 * mix(stHaze, stZenith, 0.5); stRough = mix(stRough, 0.5, pane); stSkyK *= 1.0 - 0.45 * hole; stSunK *= 1.0 - 0.75 * hole * smoothstep(1.2, 1.75, y);
  }`;

/** A wall without windows, seen over a lower neighbour: bricks showing faintly where old plaster wore thin, the breast of the chimneys that run up in it, iron ties, and now and then a small window for a stair. */
const FIREWALL = /* glsl */ `if (blank && L > 5.0 && floors > 1.5) {
    // The patches are few, soft at their rims and pale: hard dark ones on a light wall read as two walls flickering through each other.
    float old2 = stNoise(vec2(u * 0.23 + seed * 71.0, v * 0.2)) * 0.62 + stNoise(vec2(u * 0.9 + seed * 9.0, v * 0.8)) * 0.3 + stNoise(vec2(u, v) * 5.0) * 0.1, bare = smoothstep(0.56, 0.7, old2), edge2 = bare * (1.0 - smoothstep(0.66, 0.76, old2));
    vec2 b = vec2(u, v) / vec2(0.26, 0.085); b.x += 0.5 * mod(floor(b.y), 2.0); vec2 f = abs(fract(b) - 0.5), w2 = fwidth(b); float seen = 1.0 - smoothstep(0.35, 0.9, w2.y);
    vec3 brick = mix(vec3(0.27, 0.135, 0.095), vec3(0.2, 0.115, 0.09), stNoise(vec2(u * 0.4, v * 0.5) + seed * 5.0)) * mix(1.0, 0.76 + 0.48 * stHash(floor(b) + 7.0), seen); brick = mix(brick, vec3(0.36, 0.33, 0.29), 0.75 * seen * max(smoothstep(0.42 - w2.x, 0.46, f.x), smoothstep(0.36 - w2.y * 0.5, 0.44, f.y)));
    wall = mix(wall, mix(brick, wall, 0.45), bare); wall *= 1.0 - 0.08 * edge2 * close;
    // The chimneys' breast stands a hand out of the wall: a lit side, a dark side, soot at its top.
    float mid = L * (0.3 + 0.4 * stH2(vec2(seed * 37.0, 3.0))), on = u - mid, breast = stSpan(on, -0.75, 0.75, pw.x), rimB = stSpan(abs(on), 0.7, 0.86, pw.x);
    wall *= (1.0 + 0.07 * breast) * mix(1.0, sunT.x * on > 0.0 ? 1.12 : 0.62, rimB) * (1.0 - 0.3 * breast * smoothstep(eaves - 3.5, eaves + 1.0, v));
    float tie = step(abs(fract(u / 3.4 + 0.2) - 0.5) * 3.4, 0.045 + pw.x * 0.5) * stSpan(abs(fract((v - groundH) / floorH + 0.5) - 0.5) * floorH, -1.0, 0.24, pw.y); wall = mix(wall, vec3(0.05, 0.045, 0.04), 0.8 * tie * close);
    float at2 = mid + (mid > L * 0.5 ? -2.0 : 2.0), row2 = floor((v - groundH) / floorH), up2 = v - groundH - row2 * floorH, has2 = step(0.35, stH2(vec2(row2, seed * 51.0))) * step(0.0, v - groundH) * step(v, eaves - 0.5), hole2 = has2 * stSpan(u - at2, -0.3, 0.3, pw.x) * stSpan(up2, 1.1, 1.95, pw.y), rim2 = has2 * stSpan(u - at2, -0.4, 0.4, pw.x) * stSpan(up2, 0.98, 2.05, pw.y);
    wall = mix(wall, tint * 0.8 + 0.08, rim2 * 0.8); float pane2 = hole2 * stSpan(abs(u - at2), 0.025, 0.25, pw.x) * stSpan(up2, 1.15, 1.9, pw.y); wall = mix(wall, frameC, hole2); wall = mix(wall, vec3(0.05, 0.058, 0.068), pane2);
    stGlass = pane2; stGlow = pane2 * 0.2 * mix(stHaze, stZenith, 0.5); stRough = mix(0.93, 0.5, pane2); stSunK *= 1.0 - 0.6 * hole2;
  }`;

const WALL_COLOR = () => /* glsl */ `
{
  vec3 tint = vH0.rgb, frameC = vH1.rgb; float eaves = vH0.a, style = vH1.a, bay = vH2.x, winW = vH2.y, winH = vH2.z, floors = vH2.w, groundH = vH3.x, floorH = vH3.y, shops = vH3.z, seed = vH3.w;
  float L = abs(vWall.z), u = vWall.x, v = vWall.y; bool blank = vWall.z < 0.0 || floors < 0.5; bool street = vDoor.y > 0.5;
  vec2 pw = max(fwidth(vWall.xy) * 0.7, vec2(1e-4)); float wide = max(pw.x, pw.y), away = smoothstep(0.22, 0.62, wide), close = 1.0 - away;
  // ---- the wall's own skin
  vec2 suv = vec2(u + seed * 7.3, v) / stSkinSize;
  vec3 skin = texture2D(stSkin, suv).rgb * stSkinInv;
  stBump = texture2D(stSkinBump, suv).xyz * 2.0 - 1.0; ${reliefZ('stBump')} stBump.xy *= 1.0 - smoothstep(0.012, 0.05, wide);
  float n1 = stNoise(vec2(u * 0.35 + seed * 31.0, v * 0.22)), n2 = stNoise(vec2(u * 2.6 + seed * 11.0, v * 0.35));
  // No two houses were painted in the same year: each its own depth, warmer or cooler, and paler where the weather gets at it.
  float year = stH2(vec2(seed * 83.0, 5.0));
  vec3 wall = tint * skin * (0.89 + 0.2 * n1) * mix(vec3(0.95, 0.96, 0.98), vec3(1.1, 1.07, 1.02), year);
  // A darker foot.
  wall *= mix(0.78, 1.0, smoothstep(0.1, 1.5, v + 0.5 * n2));
  float base = 1.0 - smoothstep(0.75 - pw.y, 0.75 + pw.y, v);
  wall = mix(wall, vec3(0.19, 0.185, 0.175) * (0.8 + 0.4 * n2) * mix(1.0, skin.g, 0.5), base * step(0.5, floors));
  bool dressed = style < 1.5 && !blank;
  ${drawsPlain() ? '' : `float age0 = stH2(vec2(seed * 47.0, 2.0));
  ${WEATHER}`}
  // Each house has a face of its own: bands, corner stones, pilasters, a ground floor of another colour, more or less dirt.
  float face = fract(seed * 61.7), plan = fract(seed * 131.3), age = stH2(vec2(seed * 47.0, 2.0)), pale = dot(tint, vec3(0.2126, 0.7152, 0.0722));
  vec3 trim = fract(seed * 17.3) < 0.8 ? mix(vec3(0.74, 0.685, 0.58), vec3(0.56, 0.52, 0.45), smoothstep(0.52, 0.66, pale)) : min(tint * 1.12 + 0.06, vec3(0.84)); // stoneFace() has the same
  trim *= 0.9 + 0.2 * n2;
  wall *= 1.0 - 0.28 * (0.4 + 0.6 * age) * smoothstep(0.42, 0.75, n1); wall = mix(wall, wall * vec3(1.1, 1.08, 1.05) + 0.012, step(0.45, age) * smoothstep(0.63, 0.66, stNoise(vec2(u * 0.23 + seed * 19.0, v * 0.31 + 4.0))));
  if (dressed && v > 0.75) {
    if (v < groundH - 0.05) wall = mix(wall, plan < 0.35 ? wall * vec3(0.7, 0.68, 0.66) : trim * skin * (plan < 0.7 ? 0.78 : 0.95) * (0.9 + 0.2 * n1), street ? 1.0 : 0.35);
    // Each floor was painted from its own scaffold, and the lower ones see more of the street's dirt.
    wall *= (0.93 + 0.12 * stH2(vec2(floor((v - groundH) / floorH), seed * 13.0))) * mix(0.9, 1.03, clamp(v / eaves, 0.0, 1.0));
    float k = (v - groundH) / floorH, line = abs(k - floor(k + 0.5)) * floorH, edge = min(u, L - u);
    if (face > 0.3 && v > groundH - 0.3 && v < eaves - 1.4) { wall = mix(wall, trim, (1.0 - smoothstep(0.09 - pw.y, 0.09 + pw.y, line)) * close); float under = (floor(k + 0.5) - k) * floorH; wall *= 1.0 - 0.4 * close * stSpan(under, 0.09, 0.17, pw.y); }
    if (street && face < 0.62) { float stoneH = 0.42, r = floor(v / stoneH), w = mix(0.32, 0.56, mod(r, 2.0)), j = abs(fract(v / stoneH) - 0.5) * stoneH; float q = (1.0 - smoothstep(w - pw.x, w + pw.x, edge)) * step(v, eaves - 0.7); wall = mix(wall, trim * (0.93 + 0.1 * stH2(vec2(r, seed))) * (1.0 - 0.35 * close * smoothstep(stoneH * 0.5 - 0.025, stoneH * 0.5, j)), q * (1.0 - 0.6 * away)); }
    // A frieze under the roof, with small blocks.
    float fr = stSpan(v, eaves - 1.05, eaves - 0.5, pw.y) * step(0.2, face); wall = mix(wall, trim * (1.0 - 0.3 * close * step(0.55, fract(u / 0.42)) * stSpan(v, eaves - 0.78, eaves - 0.52, pw.y)), fr * 0.85);
  }
  if (dressed && street && v > 0.75 && v < groundH - 0.15) {
    // Cut joints on the ground floor.
    float j = abs(fract((v - 0.75) / 0.48) - 0.5) * 0.48; wall *= 1.0 - 0.3 * close * (1.0 - smoothstep(0.014, 0.018 + pw.y, j)); wall *= 0.95;
  }
  stGlass = 0.0; stSunK = 1.0; stSkyK = 1.0; stGlow = vec3(0.0); stRough = 0.93;
  vec3 N = vStN, T = vec3(N.z, 0.0, -N.x), sunT = vec3(dot(stSunTo, T), stSunTo.y, dot(stSunTo, N)); float sz = max(sunT.z, 0.05);
  // The ledge under the roof throws its shade down the wall.
  float ledge = dressed ? 0.42 : 0.12; stSunK *= 1.0 - smoothstep(eaves - ledge * sunT.y / sz - 0.05, eaves - ledge * sunT.y / sz + 0.05, v);
  stSkyK *= 1.0 - 0.45 * smoothstep(eaves - 1.6, eaves, v) * (dressed ? 1.0 : 0.4);
  ${drawsPlain() ? '' : GABLE + FIREWALL}
  float count = floor((L - 0.7) / bay + 0.25);
  if (!blank && count >= 1.0 && v > -0.2 && v < eaves) {
    float B = L / count, cx = u / B, col = min(floor(cx), count - 1.0), x = (cx - col - 0.5) * B;
    float row = v < groundH ? 0.0 : min(1.0 + floor((v - groundH) / floorH), 60.0), y = v < groundH ? v : v - groundH - (row - 1.0) * floorH, tall = row < 0.5 ? groundH : floorH;
    vec2 cell = vec2(col + seed * 57.0, row); float s1 = stH2(cell + 0.5), s2 = stH2(cell + 17.3), s3 = stH2(cell + 41.9), s4 = stH2(cell + 71.1);
    float hw = winW * 0.5, y0 = 0.88, y1 = y0 + winH, deep = dressed ? ${REVEAL.toFixed(2)} : 0.26; float kind = 0.0; // 0 window, 1 shop, 2 door
    if (style > 2.5) { hw = min(B * 0.42, winW * 0.5); y0 = 0.95; y1 = y0 + winH; deep = 0.3; }
    if (row < 0.5) {
      if (street && shops > 0.5) { kind = 1.0; hw = B * 0.5 - 0.32; y0 = 0.45; y1 = min(groundH - 0.75, 3.1); deep = 0.32; }
      else { y0 = min(1.35, groundH - winH - 0.5); y1 = y0 + winH; }
      if (street && abs(col - vDoor.x) < 0.5) { kind = 2.0; hw = 0.72; y0 = 0.0; y1 = min(2.75, groundH - 0.6); deep = 0.4; }
    }
    if (dressed && kind < 0.5 && row > 0.5) {
      // The best floor has the tallest windows, the one under the roof low ones; some fronts have a wide middle or slim ends.
      if (floors > 3.5 && row < 1.5) y1 = min(y1 + 0.24, floorH - 0.5); else if (floors > 3.5 && row > floors - 1.5) y1 -= 0.36;
      float mid = abs(col - (count - 1.0) * 0.5); if (plan > 0.6 && count > 3.5 && mid < 1.1) hw = min(hw * 1.38, B * 0.43); else if (plan < 0.35 && count > 3.5 && mid > count * 0.5 - 0.8) hw *= 0.76;
      ${drawsPlain() ? '' : `// Town windows are wide for their bay, most in some houses; and the wall is darker where little of the sky gets: under each sill, over each ledge's foot, beside each opening.
      hw = min(hw * mix(1.12, 1.34, stH2(vec2(seed * 29.0, 7.0))), B * 0.4);
      { float dx = max(abs(x) - hw - 0.15, 0.0), under = y0 - 0.07 - y; stSkyK *= 1.0 - 0.34 * exp(-dx * 5.0) * step(0.0, under) * exp(-under * 2.6); wall *= 1.0 - 0.2 * exp(-dx * 6.0) * step(0.0, under) * exp(-under * 3.4) - 0.13 * exp(-dx * 4.5) * step(y0, y) * step(y, y1 + 0.17);
        if (row > 1.5 || !street) wall *= 1.0 - 0.14 * smoothstep(0.75, 0.0, tall - y); }
      // One front in three has panels of stone under its windows.
      if (plan > 0.35 && plan < 0.7) wall = mix(wall, trim * 0.92, 0.7 * stSpan(x, -hw, hw, pw.x) * stSpan(y, 0.2, y0 - 0.16, pw.y) * (1.0 - 0.5 * away));`}
      if (face > 0.72 && street) { float p = B * 0.5 - abs(x); wall = mix(wall, trim * (0.96 - 0.3 * close * stSpan(p, 0.15, 0.19, pw.x)), (1.0 - smoothstep(0.17 - pw.x, 0.19 + pw.x, p)) * step(v, eaves - 1.05) * (1.0 - 0.5 * away)); }
      if (street && face > 0.22 && row < min(2.5, floors - 1.0)) {
        // Over the window: a little gable on the best floor, a straight hood over the next, and the shade they throw.
        float o = y - y1 - 0.2, half2 = hw + 0.24, rise2 = row < 1.5 && plan > 0.25 ? 0.36 * max(0.0, 1.0 - abs(x) / half2) : 0.0, on = stSpan(x, -half2, half2, pw.x) * close;
        wall = mix(wall, trim, on * stSpan(o, 0.0, 0.11 + rise2, pw.y)); wall *= 1.0 - 0.45 * on * stSpan(o, -0.09, 0.0, pw.y); if (rise2 > 0.1) wall *= 1.0 - 0.28 * on * stSpan(o, 0.1, rise2 - 0.02, pw.y);
        stSunK *= 1.0 - 0.8 * on * stSpan(o, -0.14, 0.0, pw.y);
      }
    } else if (!dressed && row > 0.5 && kind < 0.5) {
      // Newer houses: coloured panels beside the panes, and the edge of each floor.
      float slab = 1.0 - smoothstep(0.11, 0.13 + pw.y, min(y, tall - y)); wall = mix(wall, vec3(0.42, 0.41, 0.39), slab * step(0.4, face) * 0.8);
      if (plan > 0.45) wall = mix(wall, tint * mix(vec3(0.5, 0.52, 0.55), vec3(0.7, 0.62, 0.55), step(0.72, plan)) * (0.9 + 0.2 * n2), stSpan(y, 0.95, 0.95 + winH, pw.y) * step(0.5, abs(fract(col * 0.5 + row * 0.5 * step(0.7, face)) * 2.0 - 0.5)) * 0.8);
    }
    bool has = row < floors && y1 < tall - 0.12;
    if (has) {
      float ax = mix(stSpan(x, -hw, hw, pw.x), 2.0 * hw / B, smoothstep(0.35, 0.9, pw.x)), ay = mix(stSpan(y, y0, y1, pw.y), (y1 - y0) / tall, smoothstep(0.35, 0.9, pw.y)), open = ax * ay;
      if (dressed && kind < 0.5) {
        // A smooth band round the window, a sill, and what they do to the light.
        float band = stSpan(x, -hw - 0.15, hw + 0.15, pw.x) * stSpan(y, y0 - 0.02, y1 + 0.17, pw.y) * close;
        vec2 by = -sign(sunT.xy) * 0.05; float cast_ = stSpan(x + by.x * -1.0, -hw - 0.15, hw + 0.15, pw.x) * stSpan(y - by.y, y0 - 0.02, y1 + 0.17, pw.y) * close * (1.0 - band); stSunK *= 1.0 - 0.7 * cast_; stSkyK *= 1.0 - 0.2 * cast_; wall = mix(wall, trim, band * 0.9);
        float sill = stSpan(x, -hw - 0.12, hw + 0.12, pw.x) * stSpan(y, y0 - 0.07, y0, pw.y) * close; wall = mix(wall, vec3(0.3, 0.31, 0.32), sill * 0.75);
        float drop = 0.2 * sunT.y / sz; stSunK *= 1.0 - 0.95 * close * stSpan(x, -hw - 0.12, hw + 0.12, pw.x + 0.02) * stSpan(y, y0 - 0.07 - drop, y0 - 0.07, pw.y + 0.01);
        // Rain off one end of a sill, at two windows in five, never the same length or strength twice.
        float end_ = stH2(cell + vec2(x > 0.0 ? 7.7 : 3.1, 29.0)), much = stH2(cell + vec2(x > 0.0 ? 5.3 : 1.9, 53.0)), down_ = (y0 - 0.07 - y) / (0.3 + 0.55 * much * much);
        float run = step(end_, 0.42) * step(0.0, down_) * (1.0 - smoothstep(0.1, 1.0, down_)) * smoothstep(0.05 + 0.09 * end_ / 0.42, 0.0, abs(abs(x) - hw - 0.04)) * (0.6 + 0.6 * stNoise(vec2(u * 23.0, y * 0.7))); wall *= mix(vec3(1.0), vec3(0.6, 0.57, 0.53), min(1.0, run * (0.45 + 0.6 * much)) * close);
      }
      if (kind > 0.5 && kind < 1.5) { // the shop's name board
        float board = stSpan(x, -hw, hw, pw.x) * stSpan(y, y1 + 0.08, y1 + 0.52, pw.y); vec3 bc = mix(vec3(0.05, 0.07, 0.09), mix(vec3(0.3, 0.06, 0.05), vec3(0.06, 0.2, 0.15), step(0.5, s3)), step(0.45, stH2(vec2(seed * 91.0, 3.0))));
        wall = mix(wall, bc, board * 0.95);
      }
      // ---- into the opening
      vec3 V = normalize(vStV), vt = vec3(dot(V, T), V.y, dot(V, N)); float vz = max(-vt.z, 0.1); vec2 par = vt.xy / vz;
      vec2 g = vec2(x, y) + par * deep * close; float onGlass = mix(1.0, stSpan(g.x, -hw, hw, pw.x) * stSpan(g.y, y0, y1, pw.y), close);
      float inX = max(-hw - g.x, g.x - hw), inY = max(y0 - g.y, g.y - y1), jamb = step(inY, inX);
      float ft = kind > 0.5 ? 0.06 : 0.075, frame = 1.0 - stSpan(g.x, -hw + ft, hw - ft, pw.x) * stSpan(g.y, y0 + ft, y1 - ft, pw.y);
      if (kind < 0.5) {
        if (style < 1.5) frame = max(frame, stSpan(g.x, -0.045, 0.045, pw.x));                                        // two casements
        if (style < 0.5) { float ty = y0 + (y1 - y0) * 0.68; frame = max(frame, stSpan(g.y, ty - 0.04, ty + 0.04, pw.y)); }  // and a cross bar
        if (style > 2.5) frame = max(frame, stSpan(g.x, hw * 0.3 - 0.035, hw * 0.3 + 0.035, pw.x));
      } else if (kind < 1.5) frame = max(frame, max(stSpan(g.x, -0.03, 0.03, pw.x), stSpan(g.y, y1 - 0.62, y1 - 0.57, pw.y)));
      else { frame = max(frame, 1.0 - step(y1 - 0.62, g.y) * 1.0); frame = max(frame, stSpan(g.y, y1 - 0.68, y1 - 0.6, pw.y)); }
      frame = mix(clamp(frame, 0.0, 1.0), 0.28, away);
      float pane = 1.0 - frame, glass = open * onGlass * pane;
      // ---- light in the window at night: about a quarter are lit in the evening
      float lit = step(1.0 - stShare, stH2(cell + 5.7)) * (0.3 + 0.9 * s4 * s4 + 0.2 * s1); if (kind > 0.5) lit = kind > 1.5 ? 0.45 : step(0.25, stH2(vec2(seed * 41.0, floor(col / 3.0)))) * 0.95 + 0.05;
      vec3 warm = mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.78, 0.52), s3 * s3); if (kind > 0.5 && kind < 1.5) warm = vec3(1.0, 0.76, 0.5);
      // From a lit room at night the eye is set wider than in the street: lit windows stand well out of the dark, and stay warm.
      vec3 look_ = vec3(1.0);
      #ifdef LT_LIT
      look_ = mix(look_, vec3(4.4, 3.1, 1.9), ltHome.w);
      #endif
      float trade = floor(stH2(vec2(seed * 23.0, floor(col / 3.0) + 2.0)) * 5.0);
      vec3 lamp = warm * lit * stNight * mix(kind > 0.5 && kind < 1.5 ? 1.7 : 1.15, 2.6, away) * stGlowK * look_, day = (stHaze + stZenith) * 0.75 + stAcross;
      if (kind > 0.5 && kind < 1.5) lamp += warm * lit * (1.0 - stNight) * max(0.12, 0.34 * dot(day, vec3(0.333))); // shops have their lights on by day too
      // Out of a home's window by day (docs/WALK.md): you stand close, so the glass over there is glass, with a room behind it.
      float near_ = 0.0;
      #ifdef LT_LIT
      near_ = ltHome.w * (1.0 - stNight) * step(kind, 0.5) * (1.0 - smoothstep(32.0, 60.0, length(vStV)));
      #endif
      vec3 room = kind > 1.5 ? lamp * 0.35 + day * 0.02 : kind > 0.5 ? stShop(g, vec3(vt.xy, vz), hw, y0, y1, s1, s2, s3, lamp, day, wide, (col + 0.5) * B, trade, seed * 19.0 + floor(col / 3.0)) : stRoom(g, vec3(vt.xy, vz), vec2(-B * 0.48, 0.05), vec2(B * 0.48, tall - 0.35), s1, s2, s3, lamp, day * mix(0.17, 0.34, near_));
      // Curtains, a net or a blind just behind the glass.
      vec2 cp = g + par * 0.12 * close; float drawn = kind > 0.5 ? 0.0 : (s2 < 0.6 ? mix(0.12, 0.22, s3) : (s2 < 0.74 ? mix(0.3, 0.48, s3) : 0.0)) * 2.0 * hw; drawn = max(drawn, near_ * mix(0.2, 0.34, s1) * hw);
      float cloth = max(1.0 - smoothstep(-hw + drawn - pw.x, -hw + drawn + pw.x, cp.x), smoothstep(hw - drawn - pw.x, hw - drawn + pw.x, cp.x)) * step(0.01, drawn);
      float blindY = kind < 0.5 && s2 > 0.74 && s2 < 0.88 ? mix(y0 + 0.35, y1 - 0.2, s3) : 1e3; cloth = max(cloth * 0.95, smoothstep(blindY - pw.y, blindY + pw.y, cp.y));
      // A net in two halves that do not quite meet: thick in its pleats, thin between them, and drawn a little to one side.
      if (kind < 0.5 && s2 > 0.88) { float gap = cp.x - (s3 - 0.5) * hw, pleat = 0.5 + 0.5 * sin(cp.x * 31.0 + 2.2 * sin(cp.x * 7.0 + s1 * 9.0)); cloth = max(cloth, mix(0.55, mix(0.3, 0.86, pleat), close) * smoothstep(0.1, 0.16, abs(gap) - 0.1 * smoothstep(y1, y0, cp.y))); } cloth = mix(cloth, 0.35, away);
      vec3 dye = mix(vec3(0.74, 0.72, 0.67), mix(vec3(0.55, 0.47, 0.37), vec3(0.42, 0.46, 0.49), s1), step(0.62, s4)) * (0.82 + 0.18 * sin(cp.x * 46.0 + s1 * 9.0) * close);
      vec3 behind = mix(room, dye * (lamp * 0.62 + day * 0.24), cloth);
      if (near_ > 0.0) {
        // Somebody lives there: a plant or two on the sill, before the curtains.
        float bx = (g.x + par.x * 0.08) / (2.0 * hw) * 3.0 + 1.5, i_ = floor(bx), h_ = stH2(cell + i_ * 3.7 + 61.0), cx = (bx - i_ - 0.5) * hw * 0.667 + 0.1 * (h_ - 0.5), up = g.y + par.y * 0.08 - y0 - ft, high = 0.2 + 0.26 * fract(h_ * 7.0);
        float pot = stSpan(cx, -0.055 - 0.2 * up, 0.055 + 0.2 * up, pw.x) * stSpan(up, -0.1, 0.12, pw.y), leaf = 1.0 - smoothstep(-0.12, 0.12, length(vec2(cx, up - 0.12 - high * 0.5) / vec2(0.15, high * 0.56)) - 1.0 + 1.5 * (stNoise(vec2(cx, up) * 21.0 + h_ * 50.0) - 0.5));
        vec3 green = mix(vec3(0.035, 0.06, 0.022), vec3(0.055, 0.07, 0.035), fract(h_ * 11.0)) * (0.5 + 1.1 * stNoise(vec2(cx, up) * 47.0 + h_ * 9.0));
        behind = mix(behind, mix(green, mix(vec3(0.34, 0.15, 0.08), vec3(0.42, 0.41, 0.38), step(0.5, fract(h_ * 3.0))), pot) * day * 0.3, max(pot, leaf) * step(0.58, h_) * step(0.0, bx) * step(bx, 3.0) * close * near_);
      }
      // ---- what the glass mirrors; no two panes hang quite true
      float cosv = clamp(vz, 0.0, 1.0), F = clamp(mix(0.17 + 0.83 * pow(1.0 - cosv, 3.6), 0.05 + 1.5 * pow(1.0 - cosv, 5.0), stNight), 0.0, 0.92);
      vec3 pn = normalize(N + (T * (s3 - 0.5) + vec3(0.0, s4 - 0.5, 0.0)) * mix(0.055, 0.025, stNight)), R = reflect(V, pn);
      float seen = mix(0.35, 0.8, clamp(v / 22.0, 0.0, 1.0)); vec3 mirror = stSkyTo(R, seen);
      // Near by and by day the house across is in the pane, a little bent: its lit wall, its dark windows, the line of each floor.
      float rn = max(abs(dot(R, N)), 0.2); vec2 fro = vec2(u + 30.0 * dot(R, T) / rn + 0.9 * step(0.0, g.x), v + 30.0 * R.y / rn) + 0.28 * (vec2(stNoise(g * 2.1 + s3 * 40.0), stNoise(g * 1.6 + s4 * 40.0 + 9.0)) - 0.5);
      vec2 bayAt = abs(fract(fro / vec2(2.5, 3.2)) - vec2(0.5, 0.55)) * vec2(2.5, 3.2); float hole = (1.0 - smoothstep(0.46, 0.6, bayAt.x)) * (1.0 - smoothstep(0.76, 0.9, bayAt.y)) * (0.35 + 0.65 * smoothstep(0.02, 0.1, bayAt.x));
      mirror *= mix(1.0, mix(1.3, 0.55, hole) * (1.0 - 0.3 * smoothstep(1.4, 1.56, bayAt.y)), close * (1.0 - stNight) * (1.0 - smoothstep(14.0, 17.0, fro.y)) * smoothstep(-2.0, 0.5, fro.y));
      // An old pane is never quite flat: some of the sky lies in every one by day, more near its top.
      float sheen = smoothstep(0.1, 1.15, (g.y - y0) / (y1 - y0) + 0.9 * (stH2(cell + step(0.0, g.x) * 3.3 + 23.0) - 0.5) + 0.35 * clamp(v / 18.0, 0.0, 1.0)) * (1.0 - stNight);
      // Over the front it changes: a bright cloud in some panes, deep blue in others, and some look into the room.
      float hang = stH2(cell + step(0.0, g.x) * 5.1 + 3.0) - 0.5, drift = stNoise(vec2(u * 0.13 + seed * 9.0, v * 0.17 + seed * 5.0) + hang * 0.9), cloud = smoothstep(0.38, 0.72, stNoise(vec2(u * 0.4, v * 0.42 + seed * 3.0) + drift * 2.0 + hang * 2.0));
      vec3 up_ = mix(stHaze, stZenith, 0.55 + 0.4 * abs(R.y)); up_ = mix(up_ * vec3(0.54, 0.6, 0.67), up_ * vec3(1.42, 1.34, 1.22), cloud);
      // Seen from above, a pane shows the street and the dark ground floors over there.
      mirror *= mix(vec3(1.0), mix(vec3(0.44, 0.5, 0.58), vec3(1.0), smoothstep(-0.55, 0.05, R.y)), 1.0 - stNight);
      mirror = mix(mirror, up_, clamp(sheen * mix(0.2, 0.95, drift), 0.0, 0.85)); F = mix(F, max(F, mix(0.05, 0.74, smoothstep(0.52, 0.86, drift + 0.55 * hang))), (1.0 - stNight) * step(kind, 1.5));
      if (near_ > 0.0) {
        // Two panes mirror about an eighth straight on, more at a slant; one sash in four hangs so that it catches more. The sky in them ends at a roof with a chimney, bent by the old glass, and under it stands a wall in the shade.
        float sash = step(style > 2.5 ? hw * 0.3 : 0.0, g.x), hs = stH2(cell + sash * 5.1 + 31.0), roof = (g.y - y0) / (y1 - y0) - 0.3 - 0.45 * hs + 0.06 * (stNoise(g * vec2(2.1, 1.3) + hs * 40.0) - 0.5) - 0.13 * stSpan(fract(g.x * 0.55 + hs * 7.0), 0.3, 0.42, 0.01) - 0.05 * step(0.5, fract(g.x * 0.31 + hs * 3.0)), over = smoothstep(-0.012 - pw.y, 0.012 + pw.y, roof);
        vec3 wall_ = mix(stAcross, vec3(dot(stAcross, vec3(0.2126, 0.7152, 0.0722))), 0.4) * mix(vec3(0.52, 0.49, 0.44), vec3(0.08, 0.09, 0.1), hole), sky = mix(stHaze, stZenith, 0.35 + 0.4 * abs(R.y)) * mix(0.85, 1.25, cloud);
        mirror = mix(mirror, mix(wall_, sky, over), near_); F = mix(F, clamp((0.13 + 0.87 * pow(1.0 - cosv, 3.6)) * (hs > 0.75 ? 2.4 : 1.0), 0.0, 0.92), near_);
        // The dark line of rubber round each pane, and the shade of the wall over it.
        float rim = min(hw - ft - abs(g.x), min(g.y - y0 - ft, y1 - ft - g.y)); if (style > 2.5) rim = min(rim, abs(g.x - hw * 0.3) - 0.035); else if (style < 1.5) rim = min(rim, abs(g.x) - 0.045);
        float shade = (1.0 - 0.75 * (1.0 - smoothstep(0.008, 0.014 + pw.x, rim))) * (1.0 - 0.5 * exp(-max(y1 - ft - g.y, 0.0) * 6.0)); behind *= mix(1.0, shade, near_); mirror *= mix(1.0, shade, 0.6 * near_);
      }
      stGlow = glass * ((1.0 - F) * behind + F * mirror); stGlass = glass;
      // ---- frame, reveal
      vec3 fc = kind > 1.5 ? mix(vec3(0.14, 0.075, 0.04), vec3(0.05, 0.09, 0.075), step(0.5, stH2(vec2(seed * 77.0, 1.0)))) : kind > 0.5 ? vec3(0.06, 0.06, 0.065) : frameC;
      if (kind > 1.5) { float pan = stSpan(abs(g.x), 0.1, 0.58, 0.02) * max(stSpan(g.y, 0.25, 0.95, 0.02), stSpan(g.y, 1.1, 1.95, 0.02)); fc *= 1.0 - 0.28 * pan * close; }
      // How far in a side of the hole is seen: it darkens toward the frame, where little of the sky gets.
      float inTo = clamp(mix((par.y < 0.0 ? y - y0 : y1 - y) / max(abs(par.y), 0.02), (hw - sign(par.x) * x) / max(abs(par.x), 0.02), jamb) / deep, 0.0, 1.0);
      vec3 inC = mix(mix(tint, trim, dressed ? 0.45 : 0.2) * mix(g.y < y0 ? 0.8 : 0.36, 0.52, jamb) * mix(1.12, 0.5, inTo * close), fc * frame, onGlass);
      wall = mix(wall, inC, open); stBump = mix(stBump, vec3(0.0, 0.0, 1.0), open);
      vec2 gs = g + sunT.xy / sz * deep; float sunIn = mix(0.75, stSpan(gs.x, -hw, hw, 0.012 + pw.x) * stSpan(gs.y, y0, y1, 0.012 + pw.y), close);
      // The sides of the hole take the sun from the way they face themselves: one bright, the others in the shade.
      float faces = max(0.0, mix((g.y < y0 ? 1.0 : -1.0) * sunT.y, (g.x < 0.0 ? 1.0 : -1.0) * sunT.x, jamb)) / sz;
      stSunK = mix(stSunK, mix(min(faces, 1.3) * 1.5, sunIn, onGlass), open); stSkyK = mix(stSkyK, mix(0.85, 0.72, onGlass), open); stRough = mix(stRough, 0.55, open * onGlass);
    }
  }
  if (stWet > 0.5) wall *= mix(0.8, 0.95, smoothstep(0.0, 2.5, v + n2));
  if (stSnow > 0.5) wall = mix(wall, vec3(0.78, 0.81, 0.86), (1.0 - smoothstep(0.02, 0.3, v + 0.25 * n2 - 0.1)) * 0.8);
  diffuseColor.rgb = wall;
}`;

/** How deep an old house's windows sit in its wall, metres. */
const REVEAL = 0.36;
export type Houses = { group: THREE.Group; triangles: number; load: (anisotropy: number) => Promise<void>; dispose: () => void };
/** How far from the home ledges, pipes, balconies and chimneys are drawn, metres. */
const DETAIL: Record<Quality, number> = { high: 150, low: 75 };
/** And how far off a roof still has its caps, gutters, dormers, panes and chimneys: a roof is what one sees of a house from above. */
const ROOFED: Record<Quality, number> = { high: 220, low: 150 };

/** Room kept for each house still to come, so that every one of them stands at least as a plain block. */
const PLAIN = 40;
/** `room`: triangles for all houses together. Nearest first: when it runs short, details go first, then the outline's corners. */
export function buildHouses(spec: StreetSpec, light: StreetLight, quality: Quality, room: number, clearing: Clearing): Houses {
  const group = new THREE.Group(), count = Math.max(1, spec.houses.length), table = new Float32Array(count * 16);
  const walls: Record<WallLook, Solid> = { plaster: wallSolid(), brick: wallSolid(), stone: wallSolid() };
  const roofs: Record<RoofLook, Solid> = { seam: roofSolid(), clay: roofSolid(), felt: roofSolid() }, bits = new Solid({ tone: 4, who: 1 }), gone$ = { stGone: { value: clearing.texture } };
  const kerbs = spec.streets.filter(hasKerb), boxes = spec.houses.map((h) => boundsOf(h.outline));
  const own = ownHouses(spec).map((o) => ({ ring: o.rings[0]!, box: boundsOf(o.rings[0]!), top: o.top })), tops = spec.houses.map((h) => baseOf(spec, h) + h.eaves);
  /** A house nearly as tall as this wall stands right there. In front of a lower one the wall keeps its windows. */
  const inAnother = (x: number, y: number, self: number, wall: number) => {
    const hides = (top: number) => top > wall * 0.7;
    return own.some((o) => hides(o.top) && within(o.box, x, y) && inRing(o.ring, x, y)) || boxes.some((b, k) => k !== self && within(b, x, y) && hides(tops[k]!) && inRing(spec.houses[k]!.outline, x, y));
  };
  const used = () => bits.triangles + walls.plaster.triangles + walls.brick.triangles + walls.stone.triangles + roofs.seam.triangles + roofs.clay.triangles + roofs.felt.triangles;
  spec.houses.forEach((whole, id) => {
    const left = () => room - used() - (spec.houses.length - id - 1) * PLAIN, need = 12 * whole.holes.reduce((n, r) => n + r.length, whole.outline.length), h = left() < need ? boxed(whole) : whole, free = () => left() > need + 1600;
    const base = baseOf(spec, h), w = h.windows, seed = chance(id, Math.round(h.outline[0]![0] * 10), Math.round(h.outline[0]![1] * 10)), frieze = h.eaves > 7 ? 0.55 : 0.25;
    const floorH = w.floors > 1 ? (h.eaves - frieze - w.ground) / (w.floors - 1) : Math.max(2.6, h.eaves - w.ground), tint = linear(h.wall.color);
    table.set([...tint, h.eaves, ...linear(w.frame), STYLES.indexOf(w.style), w.bay, w.width, Math.min(w.height, floorH - 1.15 > 0.6 ? floorH - 1.15 : w.height), w.floors, w.ground, floorH, h.shops ? 1 : 0, seed], id * 16);
    bits.always = [id];
    const near = Math.hypot(...middle(h.outline)) < DETAIL[quality] && free(), dressed = w.style === 'cross' || w.style === 'two', S = walls[h.wall.look], gutter = [...linear(chance(id, 15) < 0.5 ? '#4a5054' : '#6d7376'), 0.55];
    const top = roofHeights(h);
    roofs[h.roof.look].always = [id];
    const rings = [h.outline, ...h.holes.map((r) => r.slice().reverse())];
    rings.forEach((ring, r) => {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!, b = ring[(i + 1) % ring.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 0.05) continue;
        const dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L, nx = dy, ny = -dx, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        // A wall that touches the next house has no windows.
        const touching = inAnother(mx + nx * 1.4, my + ny * 1.4, id, tops[id]!), road = r === 0 && !touching ? nearestRoad(kerbs, mx, my) : null;
        const street = !!road && road.d < road.width / 2 + 9 && L > 5, bays = Math.floor((L - 0.7) / w.bay + 0.25), door = street && bays >= 3 && !(h.shops && L < 9) ? Math.floor(bays / 2) : street && bays >= 1 ? bays - 1 : -9;
        const foot = Math.min(0, groundAt(spec.ground, a[0], a[1]) - base, groundAt(spec.ground, b[0], b[1]) - base) - 0.6, blank = touching || L < 2.4;
        const at = (p: P2, u: number, v: number) => S.corner(p[0], base + v, -p[1], nx, 0, -ny, [u, v, blank ? -L : L, id], [door, street ? 1 : 0]);
        const ha = top.at(a), hb = top.at(b), ridge = top.between(a, b);
        const v0 = at(a, 0, foot), v1 = at(b, L, foot), v2 = at(b, L, hb), v3 = at(a, 0, ha);
        S.tri(v0, v1, v2); S.tri(v0, v2, v3);
        if (ridge) { const p: P2 = [a[0] + dx * ridge.t * L, a[1] + dy * ridge.t * L]; const v4 = at(p, ridge.t * L, ridge.y); S.tri(v3, v2, v4); }
        if (!near || touching || !free()) continue;
        // ---- what stands out from the wall
        const stone = dressed ? stoneFace(tint, seed) : linear(h.wall.color, 1.06), wallTone = [...stone, 0.9], put = (from: number, to: number, y: number, hy: number, out: number, tone: number[], skip = 'k') => bits.box(mx + dx * ((from + to) / 2 - L / 2) + nx * out / 2, base + y, -(my + dy * ((from + to) / 2 - L / 2) + ny * out / 2), (to - from) / 2, hy, out / 2, dx, -dy, [onWall(tone, [nx, ny])], skip);
        if (dressed && L > 3 && h.roof.kind !== 'pitched') { put(-0.3, L + 0.3, h.eaves - 0.14, 0.14, 0.45, wallTone, ''); put(-0.12, L + 0.12, h.eaves - 0.42, 0.14, 0.2, wallTone, ''); put(-0.36, L + 0.36, h.eaves + 0.03, 0.055, 0.52, gutter, ''); }
        else if (L > 3) put(-0.1, L + 0.1, h.eaves - 0.08, 0.08, 0.16, [...linear('#7d8285'), 0.6], '');
        if (dressed && street && w.floors > 2) put(-0.05, L + 0.05, w.ground - 0.08, 0.1, 0.14, wallTone, '');
        if (street && L > 6) for (const u of [0.35, L - 0.35]) if (u < 1 || L < 16 || chance(id, i, 5) < 0.7) {
          const pipe = [...linear(h.wall.color, chance(id, 14) < 0.6 ? 0.42 : 0.2), 0.55];
          bits.box(a[0] + dx * u + nx * 0.09, base + h.eaves / 2, -(a[1] + dy * u + ny * 0.09), 0.055, h.eaves / 2 - 0.1, 0.055, dx, -dy, [pipe], 'k');
          if (quality === 'high' && Math.hypot(mx, my) < CARVED && !drawsPlain()) { bits.box(a[0] + dx * u + nx * 0.13, base + h.eaves - 0.75, -(a[1] + dy * u + ny * 0.13), 0.14, 0.13, 0.12, dx, -dy, [pipe], 'k'); for (let v = 2; v < h.eaves - 1.2; v += 2.7) bits.box(a[0] + dx * u + nx * 0.09, base + v, -(a[1] + dy * u + ny * 0.09), 0.075, 0.03, 0.075, dx, -dy, [pipe], 'k'); }
        }
        if (quality === 'high' && !drawsPlain() && dressed && L > 3 && Math.hypot(mx, my) < CARVED) carve(put, [L, h.eaves, w.ground, floorH, w.floors], wallTone, (seed * 61.7) % 1, h.roof.kind !== 'pitched', street, free);
        // Balconies: some houses, in columns, more on the yard side.
        const cols = bays, B = L / Math.max(1, cols), keen = chance(id, 77) < (street ? 0.3 : 0.45), hung: [number, number][] = [];
        const oriels = dressed && street && cols >= 4 && w.floors > 3 && chance(id, i, 88) < 0.55 ? (cols >= 6 ? [1, cols - 2] : [Math.floor(cols / 2)]) : [];
        if (keen && cols >= 3 && w.floors > 2 && (dressed || w.style === 'broad')) for (let c = 1; c < cols - 1; c += 2 + Math.floor(chance(id, i, c) * 2)) {
          if ((c === door && street && chance(id, 3) < 0.5) || oriels.includes(c)) continue;
          for (let f = 1 + (street ? 1 : 0); f < w.floors; f++) if (chance(id, i, c, f) >= 0.18) hung.push([c, f]);
        }
        if (Math.hypot(mx, my) < (quality === 'high' ? 95 : 62)) trims(bits, a, [dx, dy], [nx, ny], L, base, w, [floorH, table[id * 16 + 10]!], h, seed, [street, door], stone, quality === 'high' && !drawsPlain() && Math.hypot(mx, my) < CARVED ? id : -1, (c, f) => hung.some((o) => o[0] === c && o[1] === f), free);
        // Cloth over some of the shops: three panes are one shop, as the walls' own pattern has it.
        if (street && h.shops) for (let c = 0; c < cols; c += 3) {
          const to = Math.min(c + 3, cols); if (to - c < 2 || chance(id, i, c, 6) < 0.55 || !free()) continue;
          awning(bits, [a[0] + dx * (c * B + 0.22), a[1] + dy * (c * B + 0.22)], [a[0] + dx * (to * B - 0.22), a[1] + dy * (to * B - 0.22)], [nx, ny], base + Math.min(w.ground - 0.75, 3.1) + 0.06, chance(id, i, c, 7));
        }
        for (const c of oriels) if (free()) oriel(S, bits, id, a, [dx, dy], [nx, ny], [(c + 0.05) * B, (c + 0.95) * B], base, w.ground - 0.02, w.ground + (w.floors - 2) * floorH, [L, door], h, [floorH, table[id * 16 + 10]!]);
        for (const [c, f] of hung) if (free()) balcony(bits, a[0] + dx * (c + 0.5) * B, base + w.ground + (f - 1) * floorH, a[1] + dy * (c + 0.5) * B, dx, dy, nx, ny, Math.min(B * 0.92, 2.5), quality === 'high' && Math.hypot(mx, my) < 85, chance(id, 9) < 0.5 ? '#23262a' : '#3b4a44');
      }
    });
    roofOf(h, base, roofs[h.roof.look], top, id);
    // Without a graphics card a roof further off, and a pitched one, stays as plain as it was: nothing more is built.
    if (drawsPlain() ? near : Math.hypot(...middle(h.outline)) < ROOFED[quality]) { ridges(h, base, bits, top, free); roofKit(h, base, bits, top, id, free, !near); chimneys(h, base, bits, top, id, !near); dormers(h, base, bits, top, id, free, !near); }
  });

  const tex = new THREE.DataTexture(table, 4, count, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  const share = { value: 0.36 }, worn: { value: THREE.Texture }[] = [], meshes: THREE.Mesh[] = [], jobs: ((dir: string, an: number) => Promise<void>)[] = [];
  let gone = false;
  const wear = (u: { value: THREE.Texture }, url: string, colour: boolean, an: number) => tile(url, colour, an).then((t) => { if (gone) { t.dispose(); return; } u.value.dispose(); u.value = t; });
  let triangles = 0;
  const add = (s: Solid, m: THREE.Material, name: string) => { if (!s.triangles) { m.dispose(); return; } const o = new THREE.Mesh(s.geometry(), m); o.name = `street-${name}`; triangles += s.triangles; meshes.push(o); group.add(o); };
  for (const look of ['plaster', 'brick', 'stone'] as const) {
    if (!walls[look].triangles) continue;
    const k = SKIN[look], mean = new THREE.Color(k.mean), u = { stHouses: { value: tex }, stSkin: { value: plain(k.mean) }, stSkinBump: { value: plain(null) }, stSkinInv: { value: new THREE.Vector3(1 / mean.r, 1 / mean.g, 1 / mean.b) }, stSkinSize: { value: k.size }, stShare: share, ...gone$ };
    jobs.push(async (dir, an) => { await Promise.allSettled([wear(u.stSkin, `${dir}${k.file}-c.webp`, true, an), wear(u.stSkinBump, `${dir}${k.file}-n.webp`, false, an)]); });
    worn.push(u.stSkin, u.stSkinBump);
    add(walls[look], outside(new THREE.MeshStandardMaterial(), light, {
      key: 'wall', rise: 'max(wallAt.y, 0.0)', uniforms: u,
      vertexHead: CLEAR.vertexHead + 'attribute vec4 wallAt; attribute vec2 door; uniform highp sampler2D stHouses; flat varying vec4 vH0; flat varying vec4 vH1; flat varying vec4 vH2; flat varying vec4 vH3; varying vec4 vWall; flat varying vec2 vDoor; varying vec3 vStV; varying vec3 vStT; varying vec3 vStY;',
      vertex: CLEAR.vertex('wallAt.w') + 'int stI = int(wallAt.w + 0.5); vH0 = texelFetch(stHouses, ivec2(0, stI), 0); vH1 = texelFetch(stHouses, ivec2(1, stI), 0); vH2 = texelFetch(stHouses, ivec2(2, stI), 0); vH3 = texelFetch(stHouses, ivec2(3, stI), 0); vWall = wallAt; vDoor = door; vStV = transpose(mat3(modelMatrix)) * ((modelMatrix * vec4(vStP, 1.0)).xyz - cameraPosition); vStT = normalMatrix * vec3(normal.z, 0.0, -normal.x); vStY = normalMatrix * vec3(0.0, 1.0, 0.0);',
      fragmentHead: CLEAR.fragmentHead + WALL_HEAD + SHOP, color: CLEAR.color + WALL_COLOR(), normal: 'normal = normalize(normal * max(stBump.z, 0.2) + (vStT * stBump.x + vStY * stBump.y) * 0.8);', rough: 'roughnessFactor = stRough;',
      glow: 'totalEmissiveRadiance += stGlow;', light: 'stLit *= stSunK; stOpen *= stSkyK; stLamps *= stSkyK * (1.0 - stGlass);',
    }), `walls-${look}`);
  }
  for (const look of ['seam', 'clay', 'felt'] as const) {
    if (!roofs[look].triangles) continue;
    const k = COVER[look], mean = new THREE.Color(k.mean), u = { stSkin: { value: plain(k.mean) }, stSkinBump: { value: plain(null) }, stSkinInv: { value: new THREE.Vector3(1 / mean.r, 1 / mean.g, 1 / mean.b) }, stSkinSize: { value: new THREE.Vector2(1 / k.size[0], 1 / k.size[1]) }, ...gone$ };
    jobs.push(async (dir, an) => { await Promise.allSettled([wear(u.stSkin, `${dir}${k.file}-c.webp`, true, an), wear(u.stSkinBump, `${dir}${k.file}-n.webp`, false, an)]); });
    worn.push(u.stSkin, u.stSkinBump);
    add(roofs[look], outside(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), light, {
      key: `roof-${look}`, rise: '20.0', uniforms: u,
      vertexHead: CLEAR.vertexHead + 'attribute float who; attribute vec4 cover; attribute vec4 tone; varying vec4 vCover; varying vec3 vTone; varying float vOwn; varying vec3 vStT; varying vec3 vStY;',
      // `cover`: metres along the eaves and up the slope, and the way along the eaves.
      vertex: CLEAR.vertex('who') + 'vCover = cover; vTone = tone.rgb; vOwn = tone.a; vec3 stAl = vec3(cover.z, 0.0, cover.w); vStT = normalMatrix * stAl; vStY = normalMatrix * cross(normal, stAl);',
      fragmentHead: CLEAR.fragmentHead + 'varying vec4 vCover; varying vec3 vTone; varying float vOwn; varying vec3 vStT; varying vec3 vStY; uniform sampler2D stSkin; uniform sampler2D stSkinBump; uniform vec3 stSkinInv; uniform vec2 stSkinSize; vec3 stBump; float stSoak;',
      color: CLEAR.color + /* glsl */ `
  { vec2 q = vCover.xy * stSkinSize, qx = dFdx(q), qy = dFdy(q);
    ${look === 'clay' ? '// The picture is eight tiles by eight: every tile on the roof takes one of the 64 by lot, so nothing repeats.\n    { vec2 one = floor(q * 8.0); q += floor(8.0 * vec2(stHash(one + 0.5), stHash(one + 19.5))) / 8.0; }' : ''}
    vec3 c = textureGrad(stSkin, q, qx, qy).rgb * stSkinInv * vTone; stBump = textureGrad(stSkinBump, q, qx, qy).xyz * 2.0 - 1.0; ${reliefZ('stBump')} stBump.xy *= 1.0 - smoothstep(0.02, 0.09, fwidth(vCover.x));
    float n = stNoise(vStP.xz * 0.45), m = stNoise(vStP.xz * 0.09 + 7.0), o = stNoise(vStP.xz * 2.1 + 3.0); c *= 0.84 + 0.12 * n + 0.18 * m + 0.08 * o;
    float flatK = smoothstep(0.93, 0.99, vStN.y);
    { // Weather and mending: welded lengths, patches, puddle rims and grit on a flat roof; soot, moss and paler sheets on a slope.
      vec2 r = vCover.xy; float w = max(fwidth(r.x), fwidth(r.y)), near = 1.0 - smoothstep(0.06, 0.4, w), sheet = stHash(vec2(floor(r.x / 1.05), 3.0) + floor(vStP.xz / 40.0)), rim = abs(stNoise(vStP.xz * 0.33 + 21.0) - 0.56);
      float weld = 1.0 - smoothstep(0.02, 0.035 + w, abs(fract(r.x / 1.05) - 0.5) * 1.05), cross2 = 1.0 - smoothstep(0.02, 0.035 + w, abs(fract(r.y / 7.0 + sheet) - 0.5) * 7.0);
      vec2 pq = floor(r / vec2(3.1, 2.3)); float patch2 = step(0.86, stHash(pq + 5.0)) * step(0.12, fract(r.x / 3.1)) * step(0.2, fract(r.y / 2.3));
      vec3 level = c * (0.86 + 0.24 * sheet) * (1.0 - 0.42 * max(weld, cross2) * near); level = mix(level, level * vec3(0.62, 0.63, 0.66), patch2 * 0.8); level *= 1.0 - 0.22 * (1.0 - smoothstep(0.0, 0.035, rim)) - 0.14 * smoothstep(0.56, 0.7, stNoise(vStP.xz * 0.33 + 21.0)); ${drawsPlain() ? 'level = mix(level, level * vec3(0.95, 1.05, 0.82), smoothstep(0.6, 0.8, m) * 0.5);' : `{ // Flat roofs were mended a part at a time: whole fields of newer, darker felt with a straight edge, and grit worn thin where people walk.
        vec2 fieldAt = r / vec2(8.4, 7.0) + 0.37; float field = stHash(floor(fieldAt) + 77.0); vec2 rimAt = (0.5 - abs(fract(fieldAt) - 0.5)) * vec2(8.4, 7.0);
        level *= ${look === 'felt' ? '0.7' : '0.9'} * (0.76 + 0.42 * field) * (1.0 - 0.25 * (1.0 - smoothstep(0.05, 0.08 + w, min(rimAt.x, rimAt.y)))); level = mix(level, vec3(dot(level, vec3(0.3, 0.6, 0.1))) * vec3(1.08, 1.0, 0.92), 0.7); }`}
      vec3 slope2 = c * (1.0 - 0.18 * smoothstep(0.5, 0.8, stNoise(vec2(r.x * 0.9, r.y * 0.12) + 9.0))); slope2 = mix(slope2, slope2 * vec3(0.72, 0.84, 0.6), smoothstep(0.62, 0.8, n * 0.6 + o * 0.4) * 0.6);
      ${look === 'clay' ? CLAY : ''}
      ${look === 'seam' ? `// Sheet metal: a standing seam every 60 cm, light on one side and with its shade on the other; every length its own age.
      { float lane = floor(r.x / 0.6), to = (fract(r.x / 0.6 + 0.5) - 0.5) * 0.6, a = fwidth(r.x) * 0.6, own = stHash(vec2(lane, 5.0)), cell = stHash(vec2(lane, floor(r.y / 1.9 + own * 7.0))), fold = (fract(r.y / 1.9 + own * 7.0) - 0.5) * 1.9, a2 = fwidth(r.y) * 0.6, lap = 1.0 - smoothstep(0.01, 0.014 + a2, abs(fold)), seen = 1.0 - smoothstep(0.1, 0.3, a), rib = 1.0 - smoothstep(0.014, 0.016 + a, abs(to)), under = smoothstep(0.012 - a, 0.012 + a, to) * (1.0 - smoothstep(0.075 - a, 0.075 + a, to));
        // One roof, one paint: a sheet is a shade off its neighbour near by, and nothing at all from far. The weather lies over it in broad patches, and the dirt runs down from the laps.
        float apart = 1.0 - smoothstep(0.03, 0.1, w), broad = stNoise(vStP.xz * 0.13 + 71.0) * 0.6 + stNoise(vStP.xz * 0.37 + 13.0) * 0.4, long_ = 0.25 + 1.5 * stHash(vec2(floor(r.x * 4.5), cell * 91.0));
        slope2 *= (0.92 + apart * (0.07 * (own - 0.5) + 0.09 * (cell - 0.5))) * (1.0 + seen * (0.4 * rib - 0.5 * under * (1.0 - rib) - 0.24 * lap));
        slope2 *= 1.0 - seen * 0.2 * smoothstep(0.5, 0.8, stNoise(vec2(r.x * 9.0, cell * 40.0))) * (1.0 - smoothstep(0.0, long_, mod(-fold, 1.9)));
        ${drawsPlain() ? '' : `// A few lengths were replaced, and are paler or darker still from across the street.
        { float swap = stHash(vec2(lane, floor(r.y / 3.8 + own * 3.0)) + 137.0), far2 = 1.0 - smoothstep(0.2, 0.5, w); slope2 *= 1.0 + far2 * (0.2 * step(0.93, swap) - 0.18 * step(swap, 0.07)); }
        `}slope2 *= 0.8 + 0.4 * broad; slope2 = mix(slope2, vec3(dot(slope2, vec3(0.3, 0.6, 0.1))) * vec3(1.07, 1.0, 0.94), 0.36 * smoothstep(0.42, 0.75, broad)); stBump.x += (1.0 - flatK) * 0.016 * apart * (own - 0.5); }` : ''}
      c = mix(slope2, level, flatK);
    }
    stSoak = stWet * mix(0.35, 0.8, flatK * smoothstep(0.5, 0.62, n)); c *= 1.0 - 0.35 * stWet;
    c = mix(c, vec3(0.8, 0.83, 0.88), stSnow * smoothstep(0.55, 0.85, vStN.y + 0.18 * (n - 0.5)) * 0.95);
    diffuseColor.rgb = c; }`,
      normal: 'normal = normalize(normal * max(stBump.z, 0.2) + (vStT * stBump.x + vStY * stBump.y) * (1.0 - 0.8 * stSnow));',
      rough: `roughnessFactor = mix(${k.rough.toFixed(2)}, 0.3, stSoak);`, light: 'stLit = smoothstep(-stMap.w, stMap.w, stAt.y + vOwn - stDark); stOpen = mix(stOpen, 1.0, 0.7); stLamps += stMoonlit(diffuseColor.rgb);', mirror: look === 'seam' ? 'max(stSoak, 0.35 - 0.35 * stMoon)' : 'stSoak',
    }), `roof-${look}`);
  }
  add(bits, outside(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), light, {
    key: 'bits', rise: '12.0', off: 0.7, uniforms: gone$, vertexHead: CLEAR.vertexHead + 'attribute float who; attribute vec4 tone; varying vec4 vTone;', vertex: CLEAR.vertex('who') + 'vTone = tone;', fragmentHead: CLEAR.fragmentHead + 'varying vec4 vTone; float stRuf; float stFace;',
    // A bar is never thinner than a pixel; where bars and gaps no longer fit on pixels, every third column of pixels stays: still upright bars, and no speckle.
    color: CLEAR.color + `float stLay = 1.0; stRuf = vTone.a; stFace = 1.0;
  if (vTone.a < 0.0) { float k = ceil(-vTone.a * 0.1), way = (k - 1.0) * 0.0981748; stRuf = vTone.a + 10.0 * k; stFace = smoothstep(0.0, 0.08, dot(stSunTo, vec3(cos(way), 0.0, -sin(way)))); }
  if (abs(vTone.a - ${BRICKS}) < 0.004) { vec2 b = vec2(dot(vStP.xz, vec2(-vStN.z, vStN.x)), vStP.y) / vec2(0.26, 0.085); b.x += 0.5 * mod(floor(b.y), 2.0); vec2 f = abs(fract(b) - 0.5), w = fwidth(b); float seen = 1.0 - smoothstep(0.35, 0.8, w.y); stLay = mix(1.0, (0.78 + 0.44 * stHash(floor(b) + 7.0)) * mix(1.0, 1.35, max(smoothstep(0.42 - w.x, 0.46, f.x), smoothstep(0.36 - w.y * 0.5, 0.44, f.y))), seen) * (0.8 + 0.4 * stNoise(vec2(b.x * 0.4, vStP.y))); }
  ${drawsPlain() ? '' : `if (abs(vTone.a - ${TILED}) < 0.004 || abs(vTone.a - ${SHEETS}) < 0.004) {
    vec2 b = vec2(dot(vStP.xz, normalize(vec2(-vStN.z, vStN.x) + 1e-5)), vStP.y / max(0.35, length(vStN.xz)));
    if (vTone.a > 0.7) { vec2 t = b / vec2(0.2375, 0.35), f = fract(t), a = fwidth(t), seen = 1.0 - smoothstep(0.25, 0.75, a); float own = stHash(floor(t) + 3.5), back2 = 0.5 - 0.5 * cos(f.x * 6.2832), lip = smoothstep(0.28, 0.06, f.y);
      stLay = mix(0.92, 0.6 + 0.56 * back2, seen.x) * mix(0.9, 1.08 - 0.55 * lip, seen.y) * (1.0 + (0.3 * own - 0.15) * seen.x) * (0.72 + 0.5 * stNoise(b * 1.3 + 9.0)); }
    else { float to = (fract(b.x / 0.46 + 0.5) - 0.5) * 0.46, a = fwidth(b.x) * 0.6, seen = 1.0 - smoothstep(0.1, 0.3, a), rib = 1.0 - smoothstep(0.012, 0.014 + a, abs(to)), under = smoothstep(0.01 - a, 0.01 + a, to) * (1.0 - smoothstep(0.06 - a, 0.06 + a, to));
      stLay = (1.0 + seen * (0.35 * rib - 0.42 * under * (1.0 - rib))) * (0.8 + 0.36 * stNoise(vec2(b.x * 5.0, b.y * 0.7) + 5.0)) * (0.92 + 0.16 * stHash(vec2(floor(b.x / 0.46 + 0.5), 3.0))); } }`}
  if (vTone.a > 1.5) { float s = dot(vStP.xz, vec2(-vStN.z, vStN.x)) / 0.13, w = fwidth(s); if (w < 0.45 ? abs(fract(s) - 0.5) > clamp(0.55 * w, 0.075, 0.2) : mod(floor(gl_FragCoord.x), 3.0) > 0.5) discard; }
  ` + `diffuseColor.rgb = vTone.rgb * stLay * ${drawsPlain() ? '(0.9 + 0.2 * stNoise(vStP.xz * 1.7 + vStP.y))' : '(0.76 + 0.22 * stNoise(vStP.xz * 1.7 + vStP.y) + 0.16 * stNoise(vec2(vStP.x + vStP.z, vStP.y * 0.4) * 5.0))'};` + ' diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.83, 0.88), stSnow * smoothstep(0.7, 0.9, vStN.y) * 0.9); diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.36, 0.28), stMoon * smoothstep(0.01, 0.08, diffuseColor.b - diffuseColor.r));', rough: `roughnessFactor = stRuf > 1.5 ? stRuf - ${BARS.toFixed(1)} : stRuf;`, light: 'stLit *= stFace; stLamps += 0.35 * stMoonlit(diffuseColor.rgb);',
  }), 'bits');
  return {
    group, triangles,
    async load(an) { const dir = STREET_FILES + setOf(quality === 'low'); await Promise.allSettled(jobs.map((j) => j(dir, an))); },
    dispose() { gone = true; tex.dispose(); for (const u of worn) u.value.dispose(); for (const m of meshes) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } },
  };
}
const wallSolid = () => new Solid({ wallAt: 4, door: 2 });
const roofSolid = () => new Solid({ cover: 4, tone: 4, who: 1 });

// ---------- shapes on the plan ----------

type Box = [number, number, number, number];
export function boundsOf(r: readonly P2[]): Box { const b: Box = [Infinity, Infinity, -Infinity, -Infinity]; for (const p of r) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); } return b; }
const within = (b: Box, x: number, y: number) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
export function inRing(r: readonly P2[], x: number, y: number): boolean { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const p = r[i]!, q = r[j]!; if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) c = !c; } return c; }
export const middle = (r: readonly P2[]): P2 => { const b = boundsOf(r); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
function nearestRoad(roads: StreetSpec['streets'], x: number, y: number): { d: number; width: number } | null {
  let best: { d: number; width: number } | null = null;
  for (const r of roads) { const d = toLine(r.line, x, y).d; if (!best || d - r.width / 2 < best.d - best.width / 2) best = { d, width: r.width + 2 * Math.max(...r.pavement) }; }
  return best;
}
/** The same house as a plain block: four walls, no courtyards. */
function boxed(h: StreetHouse): StreetHouse {
  const { c, u, hl, hw } = longBox(h.outline), at = (s: number, t: number): P2 => [c[0] + u[0] * s * hl - u[1] * t * hw, c[1] + u[1] * s * hl + u[0] * t * hw];
  return { ...h, outline: [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], holes: [], roof: { ...h.roof, ridge: null } };
}
/** The smallest box round a shape, turned with it: its middle, the way of its long side, half its length and depth. */
export function longBox(r: readonly P2[]): { c: P2; u: P2; hl: number; hw: number } {
  let best = Infinity, out = { c: [0, 0] as P2, u: [1, 0] as P2, hl: 1, hw: 1 };
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1) continue;
    const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l; let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const p of r) { const s = p[0] * ux + p[1] * uy, t = -p[0] * uy + p[1] * ux; s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
    const area = (s1 - s0) * (t1 - t0);
    if (area < best - 1e-6) { best = area; const s = (s0 + s1) / 2, t = (t0 + t1) / 2, c: P2 = [s * ux - t * uy, s * uy + t * ux]; out = s1 - s0 >= t1 - t0 ? { c, u: [ux, uy], hl: (s1 - s0) / 2, hw: (t1 - t0) / 2 } : { c, u: [-uy, ux], hl: (t1 - t0) / 2, hw: (s1 - s0) / 2 }; }
  }
  return out;
}

type Heights = { ridge: { a: P2; u: P2; half: number } | null; at: (p: P2) => number; between: (a: P2, b: P2) => { t: number; y: number } | null };
/** How high the wall goes at each place: level, but under a pitched roof it climbs to the ridge at the gables. */
function roofHeights(h: StreetHouse): Heights {
  const flat: Heights = { ridge: null, at: () => h.eaves, between: () => null };
  if (h.roof.kind !== 'pitched' || h.holes.length || h.roof.top - h.eaves < 0.4) return flat;
  const box = longBox(h.outline), full = Math.abs(ringArea(h.outline)) / (4 * box.hl * box.hw);
  if (!h.roof.ridge && full < 0.72) return flat;
  const r = h.roof.ridge, a: P2 = r ? r[0] : box.c, l = r ? Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]) || 1 : 1, u: P2 = r ? [(r[1][0] - r[0][0]) / l, (r[1][1] - r[0][1]) / l] : box.u;
  const off = (p: P2) => (p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0];
  let left = 0.5, right = 0.5;
  for (const p of h.outline) { const d = off(p); left = Math.max(left, d); right = Math.max(right, -d); }
  const rise = h.roof.top - h.eaves, at = (p: P2) => { const d = off(p); return h.roof.top - rise * Math.min(1, d > 0 ? d / left : -d / right); };
  return { ridge: { a, u, half: Math.max(left, right) }, at, between: (p, q) => { const m = off(p), n = off(q); if (m * n >= -1e-6 || Math.min(Math.abs(m), Math.abs(n)) < 0.05) return null; return { t: m / (m - n), y: h.roof.top }; } };
}
const ringArea = (r: readonly P2[]) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

/** The ring moved inward by `d`, corners mitred. For a ring whose inside is on the left. */
export function inset(r: readonly P2[], d: number): P2[] {
  const n = r.length;
  return r.map((p, i) => {
    const a = r[(i + n - 1) % n]!, b = r[(i + 1) % n]!, l0 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, l1 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const n0: P2 = [-(p[1] - a[1]) / l0, (p[0] - a[0]) / l0], n1: P2 = [-(b[1] - p[1]) / l1, (b[0] - p[0]) / l1];
    let mx = n0[0] + n1[0], my = n0[1] + n1[1]; const ml = Math.hypot(mx, my);
    if (ml < 0.2) return [p[0] + n0[0] * d, p[1] + n0[1] * d];
    mx /= ml; my /= ml; const k = Math.min(2.2, 1 / Math.max(0.3, mx * n0[0] + my * n0[1]));
    return [p[0] + mx * d * k, p[1] + my * d * k];
  });
}
/** The part of a ring on the left side of a line. */
function cut(r: readonly P2[], a: P2, u: P2, side: 1 | -1): P2[] {
  const out: P2[] = [], off = (p: P2) => side * ((p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0]);
  for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!, m = off(p), n = off(q); if (m >= 0) out.push(p); if ((m >= 0) !== (n >= 0)) { const t = m / (m - n); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); } }
  return out;
}
export function fill(outer: readonly P2[], holes: readonly (readonly P2[])[]): { points: P2[]; faces: number[][] } {
  const v = (p: P2) => new THREE.Vector2(p[0], p[1]), o = outer.map(v), hs = holes.map((h) => h.slice().reverse().map(v));
  return { points: [...outer, ...holes.flatMap((h) => h.slice().reverse())] as P2[], faces: THREE.ShapeUtils.triangulateShape(o, hs) };
}

function roofOf(h: StreetHouse, base: number, S: Solid, top: Heights, id: number): void {
  // A roof never lies in the shade of its own middle (maps.ts heightMap): its own height goes with it.
  const rise = h.roof.top - h.eaves, own = h.roof.kind === 'flat' ? 0.3 : rise * 0.6, tone = [...linear(h.roof.color), own], over = h.eaves > 5 ? 0.35 : 0.45;
  const cap = (outer: P2[], holes: P2[][], y: (p: P2) => number, n: [number, number, number], u: P2) => {
    const f = fill(outer, holes), at = f.points.map((p) => S.corner(p[0], base + y(p), -p[1], n[0], n[1], n[2], [p[0] * u[0] + p[1] * u[1], (-p[0] * u[1] + p[1] * u[0]) / Math.max(0.3, n[1]), u[0], -u[1]], tone));
    for (const t of f.faces) S.tri(at[t[0]!]!, at[t[1]!]!, at[t[2]!]!);
  };
  if (top.ridge) {
    const { a, u } = top.ridge, wide = inset(h.outline, -over);
    for (const side of [1, -1] as const) {
      const half = cut(wide, a, u, side);
      if (half.length < 3) continue;
      // The slope's facing, from two of its own points.
      let reach = 0.5; for (const p of h.outline) reach = Math.max(reach, side * ((p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0]));
      const slope = rise / reach, l = Math.hypot(slope, 1), ex = (side * -u[1] * slope) / l, ey = (side * u[0] * slope) / l;
      cap(half, [], (p) => h.roof.top - slope * side * ((p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0]) + 0.05, [ex, 1 / l, -ey], u);
    }
    return;
  }
  const u = longBox(h.outline).u;
  if (h.roof.kind === 'flat' || rise < 0.5) {
    // A low wall round a flat roof.
    const lip = Math.max(0.25, Math.min(rise, 1.1)), inner = inset(h.outline, 0.3), holes = h.holes.map((r) => inset(r, -0.3));
    cap(h.outline, h.holes, () => h.eaves, [0, 1, 0], u);
    const edge = [...linear(chance(id, 12) < 0.5 ? '#b9b7b0' : '#7d8285'), 0.3], strip = (o: readonly P2[], q: readonly P2[], flip: boolean) => {
      for (let i = 0; i < o.length; i++) {
        const j = (i + 1) % o.length, a = o[i]!, b = o[j]!, c = q[j]!, d = q[i]!, Y = base + h.eaves, P = (p: P2, y: number) => [p[0], y, -p[1]], more = [[0, 0, 1, 0], edge];
        const f = (k: number[][]) => S.face(flip ? k.slice().reverse() : k, ...more);
        f([P(a, Y - 0.02), P(b, Y - 0.02), P(b, Y + lip), P(a, Y + lip)]); f([P(a, Y + lip), P(b, Y + lip), P(c, Y + lip), P(d, Y + lip)]); f([P(d, Y + lip), P(c, Y + lip), P(c, Y), P(d, Y)]);
      }
    };
    strip(h.outline, inner, false);
    h.holes.forEach((r, k) => strip(r, holes[k]!, true));
    return;
  }
  // Steep or gentle sides that end in a flat top.
  const depth = Math.min(longBox(h.outline).hw * 0.8, h.roof.kind === 'mansard' ? Math.max(1.2, rise * 0.55) : Math.max(2, rise * 1.7)), rim = inset(h.outline, -0.3), inner = inset(h.outline, depth), holes = h.holes.map((r) => inset(r, -Math.min(depth, 2.5))), rimH = h.holes.map((r) => inset(r, 0.2));
  const sides = (o: readonly P2[], q: readonly P2[], flip: boolean) => {
    for (let i = 0; i < o.length; i++) {
      const j = (i + 1) % o.length, a = o[i]!, b = o[j]!, c = q[j]!, d = q[i]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 0.05) continue;
      const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, along = (p: P2) => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy, off = Math.abs((d[0] - a[0]) * -uy + (d[1] - a[1]) * ux), up = Math.hypot(off, rise);
      let nx = uy * rise, ny = -ux * rise; const nl = Math.hypot(nx, ny, off) || 1, y = off / nl; nx /= nl; ny /= nl;
      const s = flip ? -1 : 1, put = (p: P2, h2: number, v: number) => S.corner(p[0], base + h2, -p[1], s * nx, y, -s * ny, [along(p), v, ux, -uy], tone);
      const p0 = put(a, h.eaves, 0), p1 = put(b, h.eaves, 0), p2 = put(c, h.roof.top, up), p3 = put(d, h.roof.top, up);
      if (flip) { S.tri(p0, p2, p1); S.tri(p0, p3, p2); } else { S.tri(p0, p1, p2); S.tri(p0, p2, p3); }
    }
  };
  sides(rim, inner, false);
  rimH.forEach((r, k) => sides(r, holes[k]!, true));
  cap(inner, holes, () => h.roof.top, [0, 1, 0], u);
}

/** Something round standing on a roof (a pot, a vent): its outline as [half its width, height] from the foot up, smooth all round. */
function tube(B: Solid, [x, y, z]: readonly [number, number, number], line: readonly P2[], tone: number[], sides = 8): void {
  for (let j = 1; j < line.length; j++) {
    const [r0, h0] = line[j - 1]!, [r1, h1] = line[j]!, l = Math.hypot(r1 - r0, h1 - h0) || 1, out = (h1 - h0) / l, up = (r0 - r1) / l, at = (r: number, h: number) => Array.from({ length: sides + 1 }, (_, i) => { const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); return B.corner(x + c * r, y + h, z + s * r, c * out, up, s * out, tone); });
    const lo = at(r0, h0), hi = at(r1, h1);
    for (let i = 0; i < sides; i++) { B.tri(lo[i]!, hi[i]!, lo[i + 1]!); B.tri(lo[i + 1]!, hi[i]!, hi[i + 1]!); }
  }
}

function chimneys(h: StreetHouse, base: number, B: Solid, top: Heights, id: number, plain: boolean): void {
  const box = longBox(h.outline);
  if (box.hw < 3 || (h.roof.kind === 'flat' && h.windows.floors < 3)) return;
  const n = h.eaves < 6 ? 1 : Math.min(5, 1 + Math.floor(box.hl / 9)), brick = linear(chance(id, 21) < 0.5 ? '#7c5a4c' : '#a8a194');
  for (let k = 0; k < n; k++) {
    const s = ((k + 0.5) / n - 0.5) * 2 * box.hl * 0.86, t = (chance(id, k, 31) - 0.5) * box.hw * (top.ridge ? 0.35 : 0.8), x = box.c[0] + box.u[0] * s - box.u[1] * t, y = box.c[1] + box.u[1] * s + box.u[0] * t;
    if (!inRing(h.outline, x, y) || h.holes.some((r) => inRing(r, x, y))) continue;
    const at = top.ridge ? top.at([x, y]) : h.roof.kind === 'flat' ? h.eaves : h.roof.top, tall = 0.9 + 0.7 * chance(id, k, 41), len = 0.45 + 0.5 * chance(id, k, 51);
    if (plain) { B.box(x, base + at + tall / 2 - 0.4, -y, len, tall / 2 + 0.4, 0.34, box.u[0], -box.u[1], [[...brick, BRICKS]]); B.box(x, base + at + tall + 0.17, -y, len * 0.75, 0.17, 0.12, box.u[0], -box.u[1], [[...linear('#6b4a3c'), 0.9]]); continue; }
    B.box(x, base + at + tall / 2 - 0.4, -y, len, tall / 2 + 0.4, 0.34, box.u[0], -box.u[1], [[...brick, BRICKS]]); B.box(x, base + at + tall - 0.32, -y, len + 0.04, 0.06, 0.38, box.u[0], -box.u[1], [[...brick, BRICKS]], ''); B.box(x, base + at + tall - 0.1, -y, len + 0.06, 0.09, 0.4, box.u[0], -box.u[1], [[...brick, BRICKS]], '');
    B.box(x, base + at + tall + 0.05, -y, len + 0.07, 0.06, 0.41, box.u[0], -box.u[1], [[...linear('#565a5c'), 0.7]]);
    for (let q = 0; q < 2 + Math.floor(len * 2); q++) { const o = (q - (1 + Math.floor(len * 2)) / 2) * 0.36; const up = 0.34 + 0.16 * chance(id, k, q); tube(B, [x + box.u[0] * o, base + at + tall + 0.1, -(y + box.u[1] * o)], [[0.14, 0], [0.11, up], [0.15, up + 0.02], [0.15, up + 0.1], [0.09, up + 0.1]], [...linear('#6b4a3c'), 0.9]); }
    // A hatch or an air box next to it.
    if (chance(id, k, 61) < 0.6) B.box(x + box.u[0] * 2.3, base + at + 0.25, -(y + box.u[1] * 2.3), 0.5, 0.45, 0.4, box.u[0], -box.u[1], [[...linear('#8b9194'), 0.6]]);
  }
}

/** The colour of a house's cornice, bands, corner stones and window frames in the wall: pale stone on most. The shader's `trim`. */
export function stoneFace(tint: readonly number[], seed: number): [number, number, number] {
  if ((seed * 17.3) % 1 >= 0.8) return tint.map((c) => Math.min(c * 1.12 + 0.06, 0.84)) as [number, number, number];
  const pale = 0.2126 * tint[0]! + 0.7152 * tint[1]! + 0.0722 * tint[2]!, v = Math.min(1, Math.max(0, (pale - 0.52) / 0.14)), k = v * v * (3 - 2 * v);
  return [0.74 - 0.18 * k, 0.685 - 0.165 * k, 0.58 - 0.13 * k];
}
/** A ledge on a wall is in the shade whenever its wall is: the way the wall faces (one of 64) goes along under its roughness, as a number below nought. */
export function onWall(tone: readonly number[], n: P2): number[] {
  const way = ((Math.round((Math.atan2(n[1], n[0]) / (2 * Math.PI)) * 64) % 64) + 64) % 64;
  return [tone[0]!, tone[1]!, tone[2]!, tone[3]! - 10 * (1 + way)];
}
/** What stands out round the windows of a near house: a sill under each, and a hood over the best floors, unless a balcony hangs there (`under`). They sit where the shader draws the windows (WALL_COLOR). */
function trims(B: Solid, a: P2, d: P2, n: P2, L: number, base: number, w: StreetHouse['windows'], [floorH, winH]: [number, number], h: StreetHouse, seed: number, [street, door]: [boolean, number], stone: readonly number[], carved: number, under: (col: number, row: number) => boolean, free: () => boolean): void {
  const dressed = w.style === 'cross' || w.style === 'two', cols = Math.floor((L - 0.7) / w.bay + 0.25), bay = L / Math.max(1, cols), face = (seed * 61.7) % 1, plan = (seed * 131.3) % 1;
  if (cols < 1 || L < 2.4) return;
  const sill = onWall((seed * 7.9) % 1 < 0.55 && dressed ? [...stone, 0.85] : [...linear('#6f7678'), 0.55], n), trim = onWall([...stone, 0.9], n);
  const put = (s: number, hl: number, y: number, hy: number, out: number, tone: number[]) => B.box(a[0] + d[0] * s + n[0] * out / 2, base + y, -(a[1] + d[1] * s + n[1] * out / 2), hl, hy, out / 2, d[0], -d[1], [tone], 'k');
  for (let row = 0; row < w.floors; row++) for (let c = 0; c < cols; c++) {
    if (row === 0 && street && (h.shops || c === door)) continue;
    if (!free()) return;
    const s = (c + 0.5) * bay, from = row === 0 ? 0 : w.ground + (row - 1) * floorH, tall = row === 0 ? w.ground : floorH; let hw = w.width / 2, y0 = row === 0 ? Math.min(1.35, w.ground - winH - 0.5) : 0.88, y1 = y0 + winH;
    if (w.style === 'broad') { hw = Math.min(bay * 0.42, hw); if (row > 0) { y0 = 0.95; y1 = y0 + winH; } }
    if (dressed && row > 0) {
      if (w.floors > 3.5 && row < 2) y1 = Math.min(y1 + 0.24, floorH - 0.5); else if (w.floors > 3.5 && row > w.floors - 1.5) y1 -= 0.36;
      const mid = Math.abs(c - (cols - 1) / 2);
      if (plan > 0.6 && cols > 3.5 && mid < 1.1) hw = Math.min(hw * 1.38, bay * 0.43); else if (plan < 0.35 && cols > 3.5 && mid > cols / 2 - 0.8) hw *= 0.76;
    }
    if (y1 >= tall - 0.12) continue;
    put(s, hw + (dressed ? 0.17 : 0.05), from + y0 - 0.04, 0.045, dressed ? (carved < 0 ? 0.15 : 0.2) : 0.1, sill);
    if (carved >= 0 && dressed) surround(put, [s, hw, from + y0, from + y1], trim, n, carved * 4096 + Math.round(a[0] * 7) * 64 + row * 32 + c, row > 0 && !under(c, row));
    if (!dressed || !street || row === 0 || face <= 0.22 || row >= Math.min(2.5, w.floors - 1) || under(c, row + 1)) continue;
    put(s, hw + 0.24, from + y1 + 0.255, 0.055, 0.2, trim);
    if (row === 1 && plan > 0.25) {
      // A little gable: two slopes and what they stand on.
      const P = (u: number, y: number, o: number) => [a[0] + d[0] * u + n[0] * o, base + from + y1 + y, -(a[1] + d[1] * u + n[1] * o)], e = hw + 0.26, out = 0.21;
      B.face([P(s - e, 0.31, 0.06), P(s + e, 0.31, 0.06), P(s, 0.67, 0.06)], trim);
      for (const k of [-1, 1]) {
        const lo = [P(s + k * e, 0.31, out), P(s, 0.67, out), P(s, 0.76, out), P(s + k * e, 0.39, out)], up = [P(s + k * e, 0.39, out), P(s, 0.76, out), P(s, 0.76, 0), P(s + k * e, 0.39, 0)];
        B.face(k > 0 ? lo : lo.reverse(), trim); B.face(k > 0 ? up : up.reverse(), trim);
      }
    }
  }
}
/** How far off the houses round the home have what stands out of their fronts as real pieces, metres. */
const CARVED = 66;
type Put = (from: number, to: number, y: number, hy: number, out: number, tone: number[], skip?: string) => void;
/** An old front's own relief: a ledge at every floor and blocks in a row under the roof's cornice. */
function carve(put: Put, [L, eaves, ground, floorH, floors]: readonly [number, number, number, number, number], tone: number[], face: number, cornice: boolean, street: boolean, free: () => boolean): void {
  if (face > 0.3) for (let f = 1; f < floors; f++) if (free() && !(f === 1 && street) && ground + (f - 1) * floorH < eaves - 1.6) { put(-0.03, L + 0.03, ground + (f - 1) * floorH, 0.085, 0.11, tone, 'k'); put(-0.02, L + 0.02, ground + (f - 1) * floorH - 0.12, 0.035, 0.06, tone, 'kt'); }
  if (!cornice || eaves < 7) return;
  const n = Math.max(2, Math.round(L / 0.62));
  for (let k = 0; k < n && free(); k++) { const s = ((k + 0.5) * L) / n; put(s - 0.1, s + 0.1, eaves - 0.38, 0.1, 0.36, tone, 'kt'); }
}
/** Round a window: a frame of stone that stands out of the wall; on some an open casement, on a few a box of flowers. */
function surround(put: (s: number, hl: number, y: number, hy: number, out: number, tone: number[]) => void, [s, hw, y0, y1]: readonly [number, number, number, number], tone: number[], n: P2, lot: number, upstairs: boolean): void {
  const mid = (y0 + y1) / 2 + 0.08, tall = (y1 - y0) / 2 + 0.09;
  for (const k of [-1, 1]) put(s + k * (hw + 0.075), 0.075, mid, tall, 0.055, tone);
  put(s, hw, y1 + 0.085, 0.085, 0.055, tone); put(s, hw + 0.2, y1 + 0.2, 0.035, 0.12, tone);
  if (!upstairs || chance(lot, 3) > 0.13) return;
  put(s, hw * 0.92, y0 + 0.1, 0.09, 0.26, onWall([...linear(chance(lot, 4) < 0.5 ? '#7a4a35' : '#4d4a42'), 0.9], n));
  for (let k = 0; k < 7; k++) { const at = s + ((k + 0.5) / 7 - 0.5) * 1.75 * hw, green = k % 3 !== 1; put(at, 0.07 + 0.05 * chance(lot, k, 5), y0 + 0.24 + 0.05 * chance(lot, k, 6), 0.07, 0.2 + 0.12 * chance(lot, k, 7), onWall([...linear(green ? ['#4a5a30', '#5b6b38'][k % 2]! : ['#a8443a', '#d8cfc0', '#b0567a'][Math.floor(chance(lot, 8) * 3)]!), 0.95], n)); }
}
/** A bar from one place to another, as wide as `r` each way: two sloping sides. */
function cap(B: Solid, p: readonly number[], q: readonly number[], r: number, tone: number[]): void {
  const dx = q[0]! - p[0]!, dz = q[2]! - p[2]!, l = Math.hypot(dx, dz) || 1, sx = (-dz / l) * r, sz = (dx / l) * r;
  for (const k of [1, -1]) { const f = [[p[0]! + k * sx, p[1]! - 0.02, p[2]! + k * sz], [q[0]! + k * sx, q[1]! - 0.02, q[2]! + k * sz], [q[0]!, q[1]! + r * 0.8, q[2]!], [p[0]!, p[1]! + r * 0.8, p[2]!]]; B.face(k > 0 ? f : f.reverse(), tone); }
}
/** How deep a roof's sloping sides reach in, as roofOf lays them. */
const slopeDepth = (h: StreetHouse) => { const rise = h.roof.top - h.eaves; return Math.min(longBox(h.outline).hw * 0.8, h.roof.kind === 'mansard' ? Math.max(1.2, rise * 0.55) : Math.max(2, rise * 1.7)); };
/** What closes a roof along a hip or a ridge: the roof's own metal (or tiles) bent over it, a slope to each side and a narrow top between them. */
function crest(B: Solid, p: readonly number[], q: readonly number[], r: number, tone: number[]): void {
  const dx = q[0]! - p[0]!, dz = q[2]! - p[2]!, l = Math.hypot(dx, dz) || 1, sx = -dz / l, sz = dx / l, at = (e: readonly number[], s: number, y: number) => [e[0]! + sx * s, e[1]! + y, e[2]! + sz * s], up = r * 0.55;
  B.face([at(p, r, -0.03), at(q, r, -0.03), at(q, r * 0.45, up), at(p, r * 0.45, up)], tone); B.face([at(p, r * 0.45, up), at(q, r * 0.45, up), at(q, -r * 0.45, up), at(p, -r * 0.45, up)], tone); B.face([at(p, -r * 0.45, up), at(q, -r * 0.45, up), at(q, -r, -0.03), at(p, -r, -0.03)], tone);
}
/** The two slopes of a pitched roof: how far a point lies from the ridge (left of it above 0), how far each slope reaches, and how high the roof is there. */
function pitchOf(h: StreetHouse, { a, u }: NonNullable<Heights['ridge']>) {
  const rise = h.roof.top - h.eaves, off = (p: P2) => (p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0], reach = (s: 1 | -1) => h.outline.reduce((m, p) => Math.max(m, s * off(p)), 0.5), left = reach(1), right = reach(-1);
  return { off, reach: (d: number) => (d >= 0 ? left : right), y: (p: P2) => { const d = off(p); return h.roof.top - (rise * Math.abs(d)) / (d >= 0 ? left : right) + 0.05; } };
}
/** Metal or tiles over the roof's edges, the gutter and the boards under them, and the rail over the eaves that holds the snow. */
function ridges(h: StreetHouse, base: number, B: Solid, top: Heights, free: () => boolean): void {
  const rise = h.roof.top - h.eaves;
  if (h.roof.kind === 'flat' || rise < 0.5 || (h.roof.kind === 'pitched' && drawsPlain())) return;
  const tone = [...linear(h.roof.color, h.roof.look === 'clay' ? 0.92 : 0.95), 0.7], iron = [...linear('#4a4f52'), 0.6], at = (p: P2, y: number) => [p[0], base + y, -p[1]];
  if (top.ridge) {
    const pitch = pitchOf(h, top.ridge), rim = inset(h.outline, h.eaves > 5 ? -0.35 : -0.45), n = rim.length, ends: P2[] = [], board = [...linear('#d9d2c3'), 0.8], lead = [...linear('#6f777b'), 0.5];
    for (let i = 0; i < n && free(); i++) {
      const p = rim[i]!, q = rim[(i + 1) % n]!, m = pitch.off(p), o = pitch.off(q), L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.5) continue;
      const side = (e: P2, f: P2, deep: number, t: number[]) => B.face([at(e, pitch.y(e) - deep), at(f, pitch.y(f) - deep), at(f, pitch.y(f) + 0.03), at(e, pitch.y(e) + 0.03)], t);
      if (m * o < 0) { // a gable: a board under each slope's edge, metal over it
        const t = m / (m - o), r: P2 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; ends.push(r);
        for (const [e, f] of [[p, r], [r, q]] as const) { side(e, f, 0.26, board); crest(B, at(e, pitch.y(e)), at(f, pitch.y(f)), 0.1, tone); }
      } else if (Math.abs(m - o) < 0.25 * L) { // the eaves: a gutter hangs along them, and over it stands the rail
        const nx = (q[1] - p[1]) / L, ny = -(q[0] - p[0]) / L, out = (e: P2, w: number): P2 => [e[0] + nx * w, e[1] + ny * w];
        side(p, q, 0.12, tone);
        B.face([at(out(p, 0.02), pitch.y(p) - 0.2), at(out(q, 0.02), pitch.y(q) - 0.2), at(out(q, 0.15), pitch.y(q) - 0.06), at(out(p, 0.15), pitch.y(p) - 0.06)], lead);
        for (const z of [0.12, 0.27]) { const e = out(p, -1), f = out(q, -1); cap(B, at(e, pitch.y(e) + z), at(f, pitch.y(f) + z), 0.03, iron); }
      } else side(p, q, 0.16, tone);
    }
    if (ends.length === 2) crest(B, at(ends[0]!, h.roof.top + 0.05), at(ends[1]!, h.roof.top + 0.05), 0.2, tone);
    return;
  }
  const depth = slopeDepth(h), rim = inset(h.outline, -0.3), inner = inset(h.outline, depth), n = rim.length;
  for (let i = 0; i < n && free(); i++) {
    const j = (i + 1) % n, k = 0.75 / (depth + 0.3), up = (p: P2, q: P2): P2 => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
    if (Math.hypot(rim[j]![0] - rim[i]![0], rim[j]![1] - rim[i]![1]) < 2) continue;
    crest(B, at(rim[i]!, h.eaves + 0.03), at(inner[i]!, h.roof.top + 0.03), 0.16, tone); crest(B, at(inner[i]!, h.roof.top + 0.03), at(inner[j]!, h.roof.top + 0.03), 0.16, tone);
    const p = up(rim[i]!, inner[i]!), q = up(rim[j]!, inner[j]!); for (const o of [0.12, 0.27]) cap(B, at(p, h.eaves + rise * k + o), at(q, h.eaves + rise * k + o), 0.03, iron);
  }
}

/** Windows that stand out of the roof, each with cheeks, a white frame and a little gable of its own. */
function dormers(h: StreetHouse, base: number, B: Solid, top: Heights, id: number, free: () => boolean, plain: boolean): void {
  const rise = h.roof.top - h.eaves, clay = h.roof.look === 'clay', kept = drawsPlain(), lead = kept ? [...linear(h.roof.color, 0.8), 0.7] : [...linear(clay ? '#6a6660' : h.roof.color, 0.8), SHEETS], roof = [...linear(h.roof.color, 0.95), kept ? 0.7 : clay ? TILED : SHEETS], frame = [...linear('#e9e3d6'), 0.7];
  if (h.roof.kind === 'flat' || (h.roof.kind === 'pitched' && (!top.ridge || drawsPlain())) || rise < 2.9 || h.windows.floors < 2 || chance(id, 71) < 0.08) return;
  const tall = 1.5, gable = 0.5, half = 0.68, pitch = top.ridge && pitchOf(h, top.ridge);
  if (0.75 + tall + gable > rise - 0.1) return;
  for (let i = 0; i < h.outline.length; i++) {
    const a = h.outline[i]!, b = h.outline[(i + 1) % h.outline.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // Under a ridge only the two long sides have a slope, and it goes up all the way from the wall.
    if (L < 8 || (pitch && (pitch.off(a) * pitch.off(b) < 0 || Math.abs(pitch.off(a) - pitch.off(b)) > 0.06 * L || Math.abs(pitch.off(a)) < 0.9 * pitch.reach(pitch.off(a))))) continue;
    const depth = pitch ? Math.abs(pitch.off(a) + pitch.off(b)) / 2 : slopeDepth(h), lift = pitch ? (0.05 * depth) / rise : 0.3, high = (t: number) => (rise * (t + lift)) / (depth + (pitch ? 0 : 0.3)), into = (y: number) => (y / rise) * (depth + (pitch ? 0 : 0.3)) - lift, t0 = into(0.75);
    const dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L, nx = dy, ny = -dx, cols = Math.floor((L - 0.7) / h.windows.bay + 0.25), bay = L / Math.max(1, cols), clear = pitch ? 1.5 : depth * 0.6 + 1.1;
    for (let c = cols % 2 ? 0 : 1; c < cols && free(); c += 2) {
      const s = (c + 0.5) * bay; if (s < clear || s > L - clear) continue;
      const y0 = high(t0), y1 = y0 + tall, y2 = y1 + gable, P = (u: number, t: number, y: number) => [a[0] + dx * (s + u) - nx * t, base + h.eaves + y, -(a[1] + dy * (s + u) - ny * t)];
      const back1 = into(y1), back2 = into(y2), o = 0.14, front = t0 - 0.16, box = (u0: number, u1: number, v0: number, v1: number, t: number, tone: number[]) => B.face([P(u0, t, v0), P(u1, t, v0), P(u1, t, v1), P(u0, t, v1)], tone);
      box(-half, half, y0 - 0.1, y1, t0, lead); B.face([P(-half, t0, y1), P(half, t0, y1), P(0, t0, y2)], lead);
      box(-0.56, 0.56, y0 + 0.06, y1 - 0.02, t0 - 0.05, frame);
      if (plain) box(-0.46, 0.46, y0 + 0.16, y1 - 0.12, t0 - 0.06, [...linear('#3c4a56'), 0.25]);
      else for (const k of [-1, 1]) for (const [v0, v1] of [[y0 + 0.14, y0 + 0.92], [y0 + 1.0, y1 - 0.1]] as const) box(k > 0 ? 0.04 : -0.48, k > 0 ? 0.48 : -0.04, v0, v1, t0 - 0.06, [...linear(['#27313a', '#3c4a56', '#5b6b79', '#8a8f8f'][Math.floor(chance(id, i, c, k + 2, Math.round(v0)) * 4)]!), 0.25]);
      B.face([P(-half, back1, y1), P(-half, t0, y0 - 0.1), P(-half, t0, y1)], lead); B.face([P(half, t0, y0 - 0.1), P(half, back1, y1), P(half, t0, y1)], lead);
      const e = half + o, low = y1 - (gable * o) / half; // the gable's slopes go on over the cheeks
      B.face([P(-e, front, low), P(0, front, y2), P(0, back2, y2), P(-e, back1, low)].reverse(), roof); B.face([P(e, front, low), P(e, back1, low), P(0, back2, y2), P(0, front, y2)].reverse(), roof);
      if (plain) continue;
      // Where the two roofs meet lies a valley of metal, and it is turned up along the cheeks: both darker in the corner.
      const zinc = [...linear(h.roof.look === 'clay' ? '#4a4b4b' : h.roof.color, 0.55), 0.6], over = (u: number, t: number, y: number) => P(u, t - 0.02, y + 0.035);
      for (const k of [-1, 1]) { const v = [over(k * e, back1 + into(low) - into(y1), low), over(0, back2, y2), over(k * 0.15, back2, y2), over(k * (e + 0.13), into(low), low)], f = [over(k * half, t0, y0), over(k * (half + 0.13), t0, y0), over(k * (half + 0.13), into(low), low), over(k * half, into(low), low)]; B.face(k > 0 ? v.reverse() : v, zinc); B.face(k > 0 ? f : f.reverse(), zinc); }
      crest(B, P(0, front, y2), P(0, back2, y2), 0.09, [...linear(h.roof.color, 0.95), 0.7]);
      for (const k of [-1, 1]) { const q = [P(k * e, front, low - 0.09), P(0, front, y2 - 0.09), P(0, front, y2), P(k * e, front, low)]; B.face(k < 0 ? q : q.reverse(), frame); }
    }
  }
}

/** A bay that stands out of the front: the wall's own windows go on over it, so it needs none of its own. */
function oriel(S: Solid, B: Solid, id: number, a: P2, d: P2, n: P2, [u0, u1]: [number, number], base: number, y0: number, y1: number, [L, door]: [number, number], h: StreetHouse, [floorH, winH]: [number, number]): void {
  const deep = 0.8, P = (u: number, o: number): P2 => [a[0] + d[0] * u + n[0] * o, a[1] + d[1] * u + n[1] * o], mid = (u0 + u1) / 2, half = (u1 - u0) / 2;
  const side = (p: P2, q: P2, nx: number, ny: number, up: number, uq: number, len: number) => { const c = (r: P2, u: number, y: number) => S.corner(r[0], base + y, -r[1], nx, 0, -ny, [u, y, len, id], [door, 1]), v = [c(p, up, y0), c(q, uq, y0), c(q, uq, y1), c(p, up, y1)] as const; S.tri(v[0], v[1], v[2]); S.tri(v[0], v[2], v[3]); };
  side(P(u0, deep), P(u1, deep), n[0], n[1], u0, u1, L);
  side(P(u0, 0), P(u0, deep), -d[0], -d[1], 0, deep, -deep); side(P(u1, deep), P(u1, 0), d[0], d[1], 0, deep, -deep);
  // A narrow window in each side, so whoever sits there sees along the street: its frame, two panes and a sill.
  if (!drawsPlain()) for (let y = y0 + 0.9; y + winH < y1; y += floorH) for (const k of [-1, 1] as const) {
    const at = k < 0 ? u0 : u1, way: P2 = [d[0] * k, d[1] * k], frame = [...linear(h.windows.frame), 0.7], stone = onWall([...linear(h.wall.color, 1.12), 0.9], way);
    const lies = (o0: number, o1: number, v0: number, v1: number, off: number, t: number[]) => { const q = [[o0, v0], [o1, v0], [o1, v1], [o0, v1]].map(([o, v]) => { const p = P(at + k * off, o!); return [p[0], base + v!, -p[1]]; }); B.face(k > 0 ? q.reverse() : q, t); };
    lies(0.13, 0.69, y - 0.09, y + winH + 0.12, 0.01, stone); lies(0.2, 0.62, y, y + winH, 0.018, frame);
    for (const [v0, v1] of [[0.06, winH * 0.66], [winH * 0.66 + 0.06, winH - 0.06]] as const) lies(0.255, 0.565, y + v0, y + v1, 0.026, [...linear(['#24292c', '#33383b', '#4a4d4c'][Math.floor(chance(id, k + 2, Math.round(y * 10), Math.round(v0 * 10)) * 3)]!), 0.25]);
  }
  const tone = [...linear(h.wall.color, 1.05), 0.9], lead = [...linear(drawsPlain() ? (chance(id, 90) < 0.5 ? '#7fa392' : h.roof.color) : chance(id, 90) < 0.25 ? '#57584f' : h.roof.look === 'clay' ? '#4d5254' : h.roof.color), 0.6], put = (y: number, hy: number, w: number, o: number, t: number[]) => { const c = P(mid, o / 2); B.box(c[0], base + y, -c[1], w, hy, o / 2, d[0], -d[1], [t], 'k'); };
  put(y1 + 0.06, 0.09, half + 0.12, deep + 0.14, tone);
  if (drawsPlain()) { put(y1 + 0.27, 0.13, half - 0.02, deep - 0.05, lead); put(y1 + 0.48, 0.09, half - 0.3, deep - 0.3, lead); }
  else { // a small roof of three slopes that leans on the wall
    const at = (u: number, o: number, y: number) => { const p = P(u, o); return [p[0], base + y, -p[1]]; }, w = half + 0.1, o = deep + 0.12, lo = y1 + 0.15, hi = y1 + 0.95, A = at(mid - w, o, lo), C = at(mid + w, o, lo), D = at(mid + w - 0.62, 0.02, hi), E = at(mid - w + 0.62, 0.02, hi);
    B.face([A, C, D, E], lead); B.face([at(mid - w, 0, lo), A, E], lead); B.face([C, at(mid + w, 0, lo), D], lead);
  }
  put(y0 - 0.06, 0.09, half + 0.05, deep + 0.05, tone); put(y0 - 0.27, 0.13, half - 0.22, deep - 0.25, tone);
}

/** What stands on roofs: panes that lie in them, hatches, air pipes, boxes, a rail along the edge, a walk along the ridge. */
function roofKit(h: StreetHouse, base: number, B: Solid, top: Heights, id: number, free: () => boolean, plain: boolean): void {
  const box = longBox(h.outline), rise = h.roof.top - h.eaves, zinc = [...linear('#8f979b'), 0.5], dark = [...linear('#3c4144'), 0.6], pane = [...linear('#26313a'), 0.6], [ux, uy] = box.u;
  if (box.hw < 3 || h.eaves < 6) return;
  const spot = (s: number, t: number): P2 => [box.c[0] + ux * s - uy * t, box.c[1] + uy * s + ux * t];
  if (top.ridge) {
    // The sweep's walk beside the ridge on some, panes that lie in the slopes, and pipes through them.
    const pitch = pitchOf(h, top.ridge), way = top.ridge.u, P = (p: P2, y: number) => [p[0], base + pitch.y(p) + y, -p[1]];
    if (chance(id, 107) < 0.3) for (const [o, y, hy, hw] of [[0.75, 0.05, 0.025, 0.15], [0.95, 0.45, 0.018, 0.018]] as const) { const p = spot(0, o); if (free()) B.box(p[0], base + pitch.y(p) + y, -p[1], box.hl * 0.7, hy, hw, ux, -uy, [zinc], ''); }
    if (!drawsPlain()) for (let k = 0; k < Math.min(8, 2 + Math.floor(box.hl / 3)) && free(); k++) {
      const p = spot((((k >> 1) + 0.5) / Math.ceil(Math.min(8, 2 + Math.floor(box.hl / 3)) / 2) - 0.5) * 1.5 * box.hl + 1.3, (k % 2 ? 1 : -1) * box.hw * 0.36);
      if (chance(id, k, 104) < 0.35 || !inRing(h.outline, p[0], p[1])) continue;
      const quad = (hs: number, ht: number, y: number, tone: number[]) => { const q = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([s, t]) => P([p[0] + way[0] * s * hs - way[1] * t * ht, p[1] + way[1] * s * hs + way[0] * t * ht], y)); B.face(q, tone); };
      quad(0.5, 0.62, 0.06, zinc); quad(0.4, 0.52, 0.085, pane);
    }
    for (let k = 0; k < (plain ? 0 : 5) && free(); k++) { const s = (chance(id, k, 101) - 0.5) * 1.7 * box.hl, t = (chance(id, k, 102) - 0.5) * 1.1 * box.hw, p = spot(s, t); if (inRing(h.outline, p[0], p[1])) B.box(p[0], base + top.at(p) + 0.3, -p[1], 0.09, 0.42, 0.09, ux, -uy, [zinc]); }
    return;
  }
  // Panes that lie in the slopes of a hipped roof, over the dormers' row.
  if (h.roof.kind === 'hipped' && rise >= 0.5 && !drawsPlain()) {
    const deep = slopeDepth(h), k = rise / (deep + 0.3), lies = (t: number) => h.eaves + (t + 0.3) * k;
    h.outline.forEach((a, i) => {
      const b = h.outline[(i + 1) % h.outline.length]!, L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L, t = deep * 0.62, long = L - 2 * t - 2.4;
      if (L < 8 || long < 0) return;
      for (let q = 0; q < 1 + Math.floor(long / 3.4) && free(); q++) {
        const s = L / 2 + (q - Math.floor(long / 3.4) / 2) * 3.4; if (chance(id, i, q, 105) < 0.3) continue;
        const quad = (hs: number, ht: number, y: number, tone: number[]) => B.face(([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]) => { const w = t + v * ht; return [a[0] + dx * (s + u * hs) - dy * w, base + lies(w) + y, -(a[1] + dy * (s + u * hs) + dx * w)]; }), tone);
        quad(0.5, 0.58, 0.06, zinc); quad(0.4, 0.48, 0.085, pane);
      }
    });
  }
  const flat = h.roof.kind === 'flat' || rise < 0.5, y0 = base + (flat ? h.eaves : h.roof.top), depth = flat ? 1.3 : 0.5 + Math.min(box.hw * 0.8, h.roof.kind === 'mansard' ? Math.max(1.2, rise * 0.55) : Math.max(2, rise * 1.7)), inner = inset(h.outline, depth), hl = box.hl - depth, hw = box.hw - depth;
  if (hw < 0.8 || plain) return;
  for (let k = 0; k < Math.min(12, 3 + Math.floor(hl / 1.6)) && free(); k++) {
    const p = spot((chance(id, k, 111) - 0.5) * 1.9 * hl, (chance(id, k, 112) - 0.5) * 1.8 * hw), what = chance(id, k, 113), put = (y: number, l: number, hy: number, w: number, t: number[]) => B.box(p[0], y0 + y, -p[1], l, hy, w, ux, -uy, [t]);
    const kit = () => !drawsPlain() && free();
    if (!inRing(inner, p[0], p[1]) || h.holes.some((r) => inRing(inset(r, -1.2), p[0], p[1]))) continue;
    if (what < 0.3) { put(0.14, 0.62, 0.14, 0.95, zinc); put(0.31, 0.54, 0.035, 0.87, pane); }
    else if (what < 0.55) tube(B, [p[0], y0, -p[1]], [[0.17, 0], [0.1, 0.12], [0.1, 0.68], [0.13, 0.7], [0.2, 0.78], [0.2, 0.84], [0.01, 0.98]], zinc);
    else if (what < 0.7) { put(0.35, 0.75, 0.4, 0.5, zinc); put(0.78, 0.55, 0.04, 0.38, dark); if (kit()) { for (const y of [0.2, 0.33, 0.46, 0.59]) put(y, 0.62, 0.035, 0.515, dark); put(0.4, 0.765, 0.24, 0.32, dark); } }
    else if (what < 0.8 && hw > 2.4) { // The lift's house: ribs over the joints of its sheets, a door with a frame, a grille, metal round its foot and its roof.
      const skin = [...linear(h.wall.color, 0.8), 0.9], rib = [...linear(h.wall.color, 0.62), 0.8]; put(1.05, 1.5, 1.1, 1.15, skin); put(2.2, 1.62, 0.06, 1.27, zinc);
      if (kit()) {
        const by = (s: number, t: number, y: number, l: number, hy: number, w: number, q: number[]) => B.box(p[0] + ux * s - uy * t, y0 + y, -(p[1] + uy * s + ux * t), l, hy, w, ux, -uy, [q]);
        put(0.1, 1.53, 0.12, 1.18, zinc); put(2.3, 1.35, 0.05, 1, zinc); by(0.7, 0, 2.5, 0.16, 0.2, 0.16, zinc); by(0.7, 0, 2.72, 0.24, 0.03, 0.24, dark);
        for (const s of [-1.47, -0.75, 0.75, 1.47]) by(s, 0, 1.12, 0.03, 1.02, 1.18, rib);
        for (const t of [-1.12, 0, 1.12]) by(0, t, 1.12, 1.53, 1.02, 0.03, rib);
        by(0, 0, 1.05, 0.5, 0.98, 1.19, zinc); by(0, 0, 1.03, 0.43, 0.92, 1.2, [...linear('#5b6266'), 0.7]); by(0, 0, 1.55, 1.54, 0.34, 0.5, zinc);
        for (const y of [1.33, 1.44, 1.55, 1.66, 1.77]) by(0, 0, y, 1.55, 0.035, 0.44, dark);
      } }
    else if (what < 0.9) { put(1.3, 0.025, 1.3, 0.025, dark); for (const y of [1.9, 2.2, 2.5]) put(y, 0.45, 0.015, 0.015, dark); }
    else put(0.12, 0.4, 0.12, 0.4, dark);
  }
  if (!flat) return;
  // A rail a little inside the edge.
  if (chance(id, 120) < 0.6) for (let i = 0; i < inner.length && free(); i++) { const a = inner[i]!, b = inner[(i + 1) % inner.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l < 3) continue; const dx = (b[0] - a[0]) / l, dy = (b[1] - a[1]) / l; for (const y of [0.6, 1.05]) B.box((a[0] + b[0]) / 2, y0 + y, -(a[1] + b[1]) / 2, l / 2, 0.022, 0.022, dx, -dy, [dark], ''); for (let s = 0; s < l && free(); s += 2.4) B.box(a[0] + dx * s, y0 + 0.5, -(a[1] + dy * s), 0.022, 0.55, 0.022, dx, -dy, [dark], 'bt'); }
}

const CLOTH = ['#5f2520', '#5f2520', '#24413a', '#24413a', '#b9ae95', '#202c3b', '#7d5f38'] as const;
/** An awning from one end to the other, let out by a metre: its slope from above and below, a hem, and its two ends. */
function awning(bits: Solid, from: P2, to: P2, out: P2, top: number, v: number): void {
  const c = CLOTH[Math.floor(v * CLOTH.length)]!, cloth = [...linear(c), 0.9], under = [...linear(c, 0.55), 0.92], reach = 0.85 + 0.3 * ((v * 13) % 1), low = top - 0.42, hem = low - 0.17;
  const P = (p: P2, o: number, y: number) => [p[0] + out[0] * o, y, -(p[1] + out[1] * o)];
  bits.face([P(from, reach, low), P(to, reach, low), P(to, 0, top), P(from, 0, top)], cloth);
  bits.face([P(from, 0, top - 0.02), P(to, 0, top - 0.02), P(to, reach, low - 0.02), P(from, reach, low - 0.02)], under);
  bits.face([P(from, reach, hem), P(to, reach, hem), P(to, reach, low), P(from, reach, low)], cloth);
  bits.face([P(to, reach - 0.01, hem), P(from, reach - 0.01, hem), P(from, reach - 0.01, low), P(to, reach - 0.01, low)], under);
  for (const [p, turn] of [[from, true], [to, false]] as const) { const q = [P(p, 0, top), P(p, 0, top - 0.3), P(p, reach, hem), P(p, reach, low)]; bits.face(turn ? q : q.slice().reverse(), cloth); }
}

/** Added to a piece's roughness: it is a row of upright bars 13 cm apart, with nothing between them. */
export const BARS = 2;
function balcony(B: Solid, x: number, y: number, n: number, dx: number, dy: number, nx: number, ny: number, wide: number, bars: boolean, color: string): void {
  const deep = 1.05, hw = wide / 2, iron = [...linear(color), 0.55], slab = [...linear('#a39f97'), 0.9], at = (s: number, t: number): [number, number] => [x + dx * s + nx * t, n + dy * s + ny * t];
  const c = at(0, deep / 2), H = 1.02;
  B.box(c[0], y - 0.08, -c[1], hw, 0.08, deep / 2, dx, -dy, [slab], 'k');
  const rail = (s: number, t: number, hl: number, ux: number, uy: number, h: number, hy: number, hd: number) => { const p = at(s, t); B.box(p[0], y + h, -p[1], hl, hy, hd, ux, -uy, [iron], ''); };
  for (const h of bars ? [H, 0.1] : [H]) { rail(0, deep - 0.03, hw, dx, dy, h, 0.025, 0.02); for (const s of [-1, 1]) rail(s * (hw - 0.02), deep / 2, deep / 2, nx, ny, h, 0.025, 0.02); }
  if (bars) { const k = Math.round(wide / 0.13); for (let i = 0; i <= k; i++) { const p = at(-hw + (wide * i) / k, deep - 0.03); B.box(p[0], y + 0.55, -p[1], 0.009, 0.46, 0.009, dx, -dy, [iron], 'bt'); } for (const s of [-1, 1]) for (let i = 1; i < 8; i++) { const p = at(s * (hw - 0.02), (deep * i) / 8); B.box(p[0], y + 0.55, -p[1], 0.009, 0.46, 0.009, dx, -dy, [iron], 'bt'); } }
  else {
    // Further off, and on a phone: one flat piece a side, its bars worked out for every pixel (BARS).
    const pane = (p: [number, number], q: [number, number]) => B.face([[p[0], y + 0.09, -p[1]], [q[0], y + 0.09, -q[1]], [q[0], y + 1.0, -q[1]], [p[0], y + 1.0, -p[1]]], [...iron.slice(0, 3), BARS + iron[3]!]);
    pane(at(-hw, deep - 0.03), at(hw, deep - 0.03)); for (const s of [-1, 1]) pane(at(s * (hw - 0.02), 0), at(s * (hw - 0.02), deep));
  }
}
