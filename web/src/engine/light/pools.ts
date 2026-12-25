/**
 * The walls across a yard at night (docs/LIVE-SUN.md "Night"), seen out of a room: each lit window and yard lamp throws a pool of its own
 * on the wall opposite, and between two pools the wall is nearly dark. One even wash is what no real yard has. Shared by the home's own
 * house (house/material.ts) and the street's (street/light.ts), so a yard with both has one light.
 */
export const POOLS = /* glsl */ `
#ifndef LT_POOLS
#define LT_POOLS
// How much of a pool lies at this spot p of a wall that faces n, 0 .. 1. (Along it by the nearer axis of the plan: a bevel has the pool of its wall.) One in each piece of 7 by 5.6 m, never in its middle, some of them weak.
float ltPools(vec3 p, vec3 n) {
  vec2 size_ = vec2(7.0, 5.6), g = vec2(abs(n.x) > abs(n.z) + 0.02 ? p.z : p.x, p.y) / size_, c0 = floor(g - 0.5); float s = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 c = c0 + vec2(float(i - (i / 2) * 2), float(i / 2)), h = fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))) * 43758.5453);
    vec2 d = (g - c - 0.5 - 0.36 * (h - 0.5)) * size_ / vec2(2.7, 2.3);
    s += (0.25 + 0.75 * fract(h.x * 7.3 + h.y * 3.1)) * exp(-dot(d, d));
  }
  return min(s, 1.0);
}
#endif`;
