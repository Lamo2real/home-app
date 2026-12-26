/**
 * The camera's controls, at rest at the ends of their zoom too (docs/BUILDING.md "Cheap"). OrbitControls reads the
 * distance back from the camera's place on every update, and at a limit that number can come out a last decimal outside
 * it: three.js pulls it back in, counts that as a zoom and says the camera changed. Then a picture was drawn again and
 * again, for as long as the camera stood there (from the street, where it is held at the nearest it may come).
 */
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/** Closer to a limit than this share of the distance is at the limit: far above what rounding does, far below what shows. */
const HAIR = 1e-9;

export class SteadyOrbit extends OrbitControls {
  /** three.js's own name (OrbitControls.js): the distance within minDistance and maxDistance. */
  _clampDistance(dist: number): number {
    const held = Math.max(this.minDistance, Math.min(this.maxDistance, dist));
    return Math.abs(held - dist) <= dist * HAIR ? dist : held;
  }
}
