/** Live sun lighting in the engine: the sky applied and the sun's shadow box (docs/LIVE-SUN.md). */
import * as THREE from 'three';
import { finite } from './build';

/**
 * The sky the engine lights the home with in Live mode (docs/LIVE-SUN.md). Everything is already
 * worked out by the caller from the real sun position and the weather; the engine only applies it.
 */
export type LiveSky = {
  /**
   * Unit vector toward the sun in layout coordinates (x right, y up, z = plan down), e.g. from
   * lib/sun.ts sunDirectionInModel. y <= 0: below the horizon (sun off, no shadows).
   */
  direction: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  exposure: number;
  /** Multiplier on the lamps (they read brighter against a dark sky). */
  lampGain: number;
  /** 0 = crisp sun patches (clear sky) .. 1 = very soft (thin cloud). */
  shadowSoftness: number;
};

/** A sky ready to apply: validated, direction normalised, shadows on or off decided. */
export type ResolvedSky = {
  sunColor: string;
  sunIntensity: number;
  direction: THREE.Vector3;
  /** False when the sun is below the horizon or too weak to see: no shadow pass at all. */
  castShadow: boolean;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  exposure: number;
  lampGain: number;
  shadowSoftness: number;
};

/** Below this the sun is treated as off (intensity 0, no shadows). */
const SUN_OFF_INTENSITY = 1e-3;
/** Sun this close to the horizon (direction y) gives no light: it would graze along the floor only. */
const HORIZON_EPSILON = 1e-3;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const CSS_FN = /^(?:rgb|rgba|hsl|hsla)\(\s*[-0-9.%\s,]+\)$/i;

/** A CSS colour three.js understands without warnings, else the fallback. */
export function safeColor(c: unknown, fallback: string): string {
  return typeof c === 'string' && (HEX.test(c.trim()) || CSS_FN.test(c.trim())) ? c.trim() : fallback;
}

const nonNegative = (n: unknown, fallback: number) => (finite(n) ? Math.max(0, n) : fallback);

/** Validates a live sky and decides whether the sun is up and casting shadows. */
export function resolveLiveSky(p: LiveSky): ResolvedSky {
  const d = Array.isArray(p.direction) ? p.direction : [];
  const dir = new THREE.Vector3(finite(d[0]) ? d[0] : 0, finite(d[1]) ? d[1] : -1, finite(d[2]) ? d[2] : 0);
  if (dir.lengthSq() < 1e-12) dir.set(0, -1, 0);
  dir.normalize();
  const intensity = nonNegative(p.sunIntensity, 0);
  const up = dir.y > HORIZON_EPSILON && intensity > SUN_OFF_INTENSITY;
  return {
    sunColor: safeColor(p.sunColor, '#fff3e2'),
    sunIntensity: up ? intensity : 0,
    direction: dir,
    castShadow: up,
    hemiSky: safeColor(p.hemiSky, '#9fb0c4'),
    hemiGround: safeColor(p.hemiGround, '#2b221c'),
    hemiIntensity: nonNegative(p.hemiIntensity, 0.5),
    exposure: finite(p.exposure) && p.exposure > 0 ? Math.min(p.exposure, 4) : 1,
    lampGain: nonNegative(p.lampGain, 1),
    shadowSoftness: finite(p.shadowSoftness) ? THREE.MathUtils.clamp(p.shadowSoftness, 0, 1) : 0,
  };
}

/** Where the sun light sits and the box its shadow camera sees. */
export type ShadowFit = {
  position: THREE.Vector3;
  target: THREE.Vector3;
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
};

/** Furthest a shadow is followed across the ground outside the home (low sun), metres. */
const MAX_GROUND_REACH = 40;

/**
 * The tightest orthographic shadow box for a home: the light is placed along `direction` from the
 * centre of `bounds`, and the box is fitted around the home (plus `margin`) as the light sees it.
 * Because the projection runs along the light, a shadow lands at the same spot in the shadow map
 * as the thing casting it, so only the depth has to reach further: down to where the home's
 * shadow meets the ground at `groundY`.
 */
export function fitSunShadow(bounds: THREE.Box3, direction: THREE.Vector3, groundY: number, margin = 0.3): ShadowFit {
  const b = bounds.clone().expandByScalar(margin);
  const center = b.getCenter(new THREE.Vector3());
  const dir = direction.clone();
  if (dir.lengthSq() < 1e-12) dir.set(0, 1, 0);
  dir.normalize();
  const radius = b.getSize(new THREE.Vector3()).length() / 2;
  const position = center.clone().addScaledVector(dir, radius * 2 + 5);

  // The same camera three.js uses for the shadow: at the light, looking at the target, y up.
  const cam = new THREE.OrthographicCamera();
  cam.position.copy(position);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  const inv = cam.matrixWorldInverse;

  const pts: THREE.Vector3[] = [];
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
    const p = new THREE.Vector3(x, y, z);
    pts.push(p);
    if (dir.y > HORIZON_EPSILON && y > groundY) {
      const t = Math.min((y - groundY) / dir.y, MAX_GROUND_REACH);
      pts.push(p.clone().addScaledVector(dir, -t));
    }
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minD = Infinity, maxD = -Infinity;
  const v = new THREE.Vector3();
  for (const p of pts) {
    v.copy(p).applyMatrix4(inv);
    minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    minD = Math.min(minD, -v.z); maxD = Math.max(maxD, -v.z);
  }
  return {
    position,
    target: center,
    left: minX,
    right: maxX,
    bottom: minY,
    top: maxY,
    near: Math.max(0.05, minD - 0.5),
    far: maxD + 0.5,
  };
}

/** Penumbra width on a clear day and under thin cloud, metres. */
const PENUMBRA_CRISP = 0.012;
const PENUMBRA_SOFT = 0.3;
/** PCF radius range (texels): below 1 the 17 taps collapse, above 8 they band. */
export const MIN_SHADOW_RADIUS = 1;
export const MAX_SHADOW_RADIUS = 8;

/**
 * shadow.radius for a softness 0..1, given the world size of one shadow-map texel. Softness is
 * a penumbra width in metres, so a small flat and a big house blur alike.
 */
export function shadowRadiusFor(softness: number, texelMetres: number): number {
  const s = finite(softness) ? THREE.MathUtils.clamp(softness, 0, 1) : 0;
  const width = PENUMBRA_CRISP + (PENUMBRA_SOFT - PENUMBRA_CRISP) * s * s;
  if (!(texelMetres > 0)) return MIN_SHADOW_RADIUS;
  return THREE.MathUtils.clamp(width / texelMetres, MIN_SHADOW_RADIUS, MAX_SHADOW_RADIUS);
}

/** Depth bias for a shadow box: a constant ~1.5 cm in the world, whatever the box depth. */
export function shadowBiasFor(near: number, far: number): number {
  const depth = Math.max(1, far - near);
  return -Math.min(0.002, 0.015 / depth);
}
