/**
 * What a lit street sends back up at night (docs/STREET.md "Light"): one flat picture of the ground's light, made once with the
 * street (street/maps.ts `glowOf`) and read by the street's own things (street/light.ts) and by the home's house
 * (house/material.ts), so both stand in the same light. rgb: what shop windows throw on the ground, each in its own colour;
 * a: how light the ground is round about, the lamps' pools run into one another. Both are stored as square roots of half.
 * Without a street, or without a graphics card, it stays black and `power` 0: then nothing here counts.
 *
 * The lamps over the doors of the home's house (docs/BUILDING.md "At night") are here too, for the same two readers.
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
  /** The lamps over doors: where each hangs, in the scene, and w how strong; w 0 ends the list. */
  stDoor: { value: Array.from({ length: 16 }, () => new THREE.Vector4(0, -1e4, 0, 0)) },
  /** The box all their light is in: a surface outside it counts none of them. */
  stDoorLo: { value: new THREE.Vector3(1, 1, 1).multiplyScalar(1e5) },
  stDoorHi: { value: new THREE.Vector3(1, 1, 1).multiplyScalar(-1e5) },
};
/** How many lamps over doors are counted. */
export const DOORS = 16;
/** The lamps over the doors of the house that stands now, the most telling first; none: nothing. */
export function setDoorLamps(at: readonly { at: readonly [number, number, number]; power: number }[]) {
  const { stDoor, stDoorLo: lo, stDoorHi: hi } = streetGlow;
  lo.value.setScalar(1e5);
  hi.value.setScalar(-1e5);
  stDoor.value.forEach((v, i) => {
    const d = at[i];
    if (!d) return void v.set(0, -1e4, 0, 0);
    v.set(d.at[0], d.at[1], d.at[2], d.power);
    // As stDoorLight has it: nothing past 8 m, and nothing more than 0.3 of that over the lamp.
    lo.value.set(Math.min(lo.value.x, v.x - 8), Math.min(lo.value.y, v.y - 8), Math.min(lo.value.z, v.z - 8));
    hi.value.set(Math.max(hi.value.x, v.x + 8), Math.max(hi.value.y, v.y + 2.5), Math.max(hi.value.z, v.z + 8));
  });
}
/** Another street's picture, or none again. */
export function setGlowMap(t: THREE.Texture | null) { streetGlow.stGlowMap.value = t ?? none; if (!t) streetGlow.stGlowAt.value.w = 0; }

/**
 * `stGlowOf(g, n, up)`: the light that comes back from the ground onto a surface facing n, `up` metres over it. Most of it
 * goes to what faces down, none to what faces up, and it is gone about four floors up. Light from many places at once: it has no edge.
 */
export const GLOW = /* glsl */ `
uniform sampler2D stGlowMap; uniform vec4 stGlowAt; uniform vec4 stGlowTurn; uniform vec4 stDoor[${DOORS}]; uniform vec3 stDoorLo; uniform vec3 stDoorHi;
// What the lamps over the doors throw on a surface at p (in the scene) facing n, k times over: each shines down and a little back onto its own wall, and is gone some seven metres off.
// By day k is nothing, and no lamp is counted; nor where none of them reaches (the upper floors, the far street).
vec3 stDoorLight(vec3 p, vec3 n, float k) {
  if (k <= 0.0 || any(lessThan(p, stDoorLo)) || any(greaterThan(p, stDoorHi))) return vec3(0.0);
  float e = 0.0;
  for (int i = 0; i < ${DOORS}; i++) {
    vec4 l = stDoor[i];
    if (l.w <= 0.0) break;
    vec3 v = l.xyz - p; float d2 = dot(v, v);
    if (d2 > 64.0) continue;
    float inv = inversesqrt(d2 + 0.05), c = dot(n, v) * inv;
    e += l.w * (0.25 * step(-0.05, c) + 0.75 * max(c, 0.0)) * smoothstep(-0.3, 0.45, v.y * inv) / (1.0 + 0.45 * d2) * (1.0 - smoothstep(30.0, 64.0, d2));
  }
  return vec3(1.0, 0.64, 0.34) * e * k;
}
vec3 stGlowOf(vec4 g, vec3 n, float up) {
  g = 2.0 * g * g;
  return stGlowAt.w * (vec3(1.0, 0.8, 0.6) * 1.65 * g.a + 1.1 * g.rgb) * (0.5 - 0.5 * n.y) * (0.75 * exp(-up / 7.0) + 0.45 * exp(-up / 2.2));
}`;
