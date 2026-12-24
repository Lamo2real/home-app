/**
 * A TV's backlight on the wall (docs/LIVE-SUN.md "Joining the light"): a light strip behind a TV shines on the wall a hand's
 * breadth from it, all the way round, which one point of light for the whole strip cannot show. The walls' own paint works it out
 * (materials/palette.ts): bright along the TV's edge, gone two hands further out, in the strip's colour. No light, no picture and
 * no draw more.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../../shared/contract';
import { furnitureSize } from '../../lib/catalog';

/** TVs with a backlight that are shown at once. */
export const MOST = 2;
const DEG = Math.PI / 180;
/** A strip this near a TV's back, m, and this far past its edge at most, is its backlight. */
const NEAR = 0.16, PAST = 0.12;

const four = () => Array.from({ length: MOST }, () => new THREE.Vector4());
/** For each: its middle and half its width; the way it faces (x, z) and half its height; the light round it. */
export const backlight = { blAt: { value: four() }, blTo: { value: four() }, blTint: { value: Array.from({ length: MOST }, () => new THREE.Vector3()) } };

const strips = new Map<string, number>();
/** What each strip shines, also one that is behind no TV yet: it may be moved there. */
const shines = new Map<string, THREE.Vector3>();

/** Which strips light which TVs, after the plan changed. */
export function findBacklights(layout: Pick<HomeLayout, 'furniture' | 'fixtures'>) {
  strips.clear();
  for (const t of backlight.blTint.value) t.set(0, 0, 0);
  let n = 0;
  for (const tv of layout.furniture) {
    if (tv.kind !== 'tv' || n >= MOST) continue;
    const [w, h] = furnitureSize(tv), a = (tv.rotation || 0) * DEG, nx = Math.sin(a), nz = Math.cos(a), [x, y, z] = tv.position;
    for (const f of layout.fixtures) {
      if (f.kind !== 'strip' || strips.has(f.id)) continue;
      // The strip's middle, seen from the TV's: along it, up, and out from it.
      const b = (f.rotation || 0) * DEG, half = (f.length ?? 1) / 2, dx = f.position[0] + half * Math.cos(b) - x, dz = f.position[2] - half * Math.sin(b) - z;
      if (Math.abs(dx * nz - dz * nx) > w / 2 + PAST || Math.abs(f.position[1] - y) > h / 2 + PAST || Math.abs(dx * nx + dz * nz) > NEAR) continue;
      strips.set(f.id, n);
    }
    if (![...strips.values()].includes(n)) continue;
    backlight.blAt.value[n]!.set(x, y, z, w / 2);
    backlight.blTo.value[n]!.set(nx, nz, h / 2, 0);
    for (const [id, at] of strips) if (at === n) show(id);
    n++;
  }
}

/** The TV the strip `id` shines round, for a photograph (engine/photo/set.ts): its middle, the way it faces, half its size; null: it is no backlight. */
export function roundTv(id: string): { at: THREE.Vector3; n: THREE.Vector3; half: [number, number] } | null {
  const n = strips.get(id);
  if (n === undefined) return null;
  const at = backlight.blAt.value[n]!, to = backlight.blTo.value[n]!;
  return { at: new THREE.Vector3(at.x, at.y, at.z), n: new THREE.Vector3(to.x, 0, to.y), half: [at.w, to.z] };
}
/** How bright the wall is `d` metres from the TV's edge, 0..1: the same fall-off as the paint's own, below. */
export const backFade = (d: number) => 0.6 * Math.exp((-d * d) / 0.014) + 0.4 * Math.exp(-d / 0.18);

/** How strongly the wall right at the edge is lit, against the strip's own light (which is so many times further from the rest of the room). */
const EDGE = 7;
/** The strip `id` shines so now. */
export function shineBack(id: string, color: THREE.Color, intensity: number) {
  // Deeper than the lamp itself looks: light that has come along the paint, against a wall that a white ceiling lamp lights too.
  const most = Math.max(color.r, color.g, color.b, 1e-4), deep = (c: number) => most * (Math.max(0, c) / most) ** 1.45;
  shines.set(id, (shines.get(id) ?? new THREE.Vector3()).set(deep(color.r), deep(color.g), deep(color.b)).multiplyScalar(intensity * EDGE));
  show(id);
}
function show(id: string) {
  const n = strips.get(id), light = shines.get(id);
  if (n !== undefined && light) backlight.blTint.value[n]!.copy(light);
}

export const BACKLIGHT_PARS = /* glsl */ `
uniform vec4 blAt[${MOST}];
uniform vec4 blTo[${MOST}];
uniform vec3 blTint[${MOST}];
`;
/** After the lights: what the wall gets of it. */
export const BACKLIGHT = /* glsl */ `
#ifdef LT_LIT
for ( int i = 0; i < ${MOST}; i ++ ) {
  vec3 blV = ltW - blAt[ i ].xyz;
  float blOut = dot( blV.xz, blTo[ i ].xy );
  if ( blTint[ i ] == vec3( 0.0 ) || dot( ltWn.xz, blTo[ i ].xy ) < 0.9 || abs( blOut + 0.06 ) > 0.3 ) continue;
  vec2 blQ = max( abs( vec2( blV.x * blTo[ i ].y - blV.z * blTo[ i ].x, blV.y ) ) - vec2( blAt[ i ].w, blTo[ i ].z ) + 0.03, 0.0 );
  float blD = length( blQ );
  reflectedLight.indirectDiffuse += diffuseColor.rgb * RECIPROCAL_PI * blTint[ i ] * ( 0.6 * exp( - blD * blD / 0.014 ) + 0.4 * exp( - blD / 0.18 ) );
}
#endif
`;
