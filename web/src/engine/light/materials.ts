/**
 * How a material joins the light (docs/LIVE-SUN.md "Joining the light"). three.js's own materials are lit by the sky, the
 * sun and the rooms with nothing to do (light/shaders.ts); this only says what is outside, and what the fly-in cuts.
 */
import * as THREE from 'three';
import { cutPlane, lt } from './shared';

export type JoinOptions = {
  /** Part of the building or the street: no lamps of the home on it, and always the outside's own exposure. Default true. */
  outside?: boolean;
  /** Part of the building: the fly-in takes it off from the top down. */
  cut?: boolean;
  /** A finished picture (`toneMapped: false`, such as a photo out of the window): the still view shows it in its own colours too. */
  finished?: boolean;
};

/**
 * Joins a material to the light. Give it back as it is; call it once, before its first picture.
 * A `ShaderMaterial` must end with three's `tonemapping_fragment` and `colorspace_fragment` to be seen with the right
 * exposure, and lights itself: from `skyState()`.
 */
export function registerMaterial<T extends THREE.Material>(m: T, { outside = true, cut = false, finished = false }: JoinOptions = {}): T {
  const own = m as unknown as THREE.ShaderMaterial;
  if (outside && m.defines?.LT_OUTSIDE === undefined) {
    m.defines = { ...m.defines, LT_OUTSIDE: '' };
    if (own.isShaderMaterial) {
      Object.assign(own.uniforms, { ltOut: lt.ltOut, ltWb: lt.ltWb });
      if (!own.fragmentShader.includes('<fog_pars_fragment>')) own.fragmentShader = `uniform vec4 ltOut;\n${own.fragmentShader}`;
    }
  }
  if (finished) {
    m.defines = { ...m.defines, LT_FINISHED: '' };
    if (own.isShaderMaterial) own.uniforms.ltBack = lt.ltBack;
  }
  if (cut) {
    m.clippingPlanes = [cutPlane];
    m.clipShadows = true;
  }
  m.needsUpdate = true;
  return m;
}

/** Whether a material was joined as a finished picture. Its define is an empty string, which counts as false: ask this. (So is `LT_OUTSIDE`, above.) */
export const isFinished = (m: THREE.Material | undefined) => m?.defines?.LT_FINISHED !== undefined;

/** A material that only the blueprint tour draws: it keeps three's own shader, and is built as quickly as ever. */
export function onlyOnTour<T extends THREE.Material>(m: T): T {
  m.defines = { ...m.defines, LT_ASIDE: '' };
  return m;
}
