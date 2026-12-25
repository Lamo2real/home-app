/**
 * What a lit street sends back up at night (docs/STREET.md "Light"): one flat picture of the ground's light, made once with the
 * street (street/maps.ts `glowOf`) and read by the street's own things (street/light.ts) and by the home's house
 * (house/material.ts), so both stand in the same light. rgb: what shop windows throw on the ground, each in its own colour;
 * a: how light the ground is round about, the lamps' pools run into one another. Both are stored as square roots of half.
 * Without a street, or without a graphics card, it stays black and `power` 0: then nothing here counts.
 */
import * as THREE from 'three';

const none = new THREE.DataTexture(new Uint8Array(4), 1, 1);
none.needsUpdate = true;
export const streetGlow = {
  stGlowMap: { value: none as THREE.Texture },
  /** West and south edge and 1 / width, in the street's own axes; w: how bright, 0 by day. */
  stGlowAt: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** From the scene to the street: cosine and sine of its turn, and where its own zero lies (x, z). */
  stGlowTurn: { value: new THREE.Vector4(1, 0, 0, 0) },
};
/** Another street's picture, or none again. */
export function setGlowMap(t: THREE.Texture | null) { streetGlow.stGlowMap.value = t ?? none; if (!t) streetGlow.stGlowAt.value.w = 0; }

/**
 * `stGlowOf(g, n, up)`: the light that comes back from the ground onto a surface facing n, `up` metres over it. Most of it
 * goes to what faces down, none to what faces up, and it is gone about four floors up. Light from many places at once: it has no edge.
 */
export const GLOW = /* glsl */ `
uniform sampler2D stGlowMap; uniform vec4 stGlowAt; uniform vec4 stGlowTurn;
vec3 stGlowOf(vec4 g, vec3 n, float up) {
  g = 2.0 * g * g;
  return stGlowAt.w * (vec3(1.0, 0.8, 0.6) * 1.15 * g.a + 0.8 * g.rgb) * (0.5 - 0.5 * n.y) * (0.75 * exp(-up / 7.0) + 0.45 * exp(-up / 2.2));
}`;
