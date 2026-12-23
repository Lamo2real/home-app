/**
 * The arm that reaches for a lamp (docs/WALK.md "Lamps"): how its two bones are turned so that the fingertips get to a
 * place, or point at it when it is further away. All in the frame of the body, where an arm that hangs goes along -y
 * and its elbow bends ahead, towards -z.
 */
import * as THREE from 'three';

/** An arm: from the shoulder to the elbow, from there to the wrist, and on to where the fingers touch, m. */
export type Arm = { upper: number; lower: number; hand: number };

/** The way a right elbow goes: down and a little out. */
const ELBOW = new THREE.Vector3(0.5, -1, 0.2).normalize();
/** Never quite straight. */
const BENT = 0.985;

const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), basis = new THREE.Matrix4();
/** A bone along `way`, its elbow's axis along `across`. */
const along = (way: THREE.Vector3, across: THREE.Vector3) => {
  Y.copy(way).normalize().negate();
  X.copy(across).addScaledVector(Y, -across.dot(Y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(basis.makeBasis(X, Y, Z.crossVectors(X, Y)));
};

/** The upper arm and the forearm of a right arm whose shoulder is here, the fingertips at (or towards) `at`. */
export function reachTo(shoulder: THREE.Vector3, at: THREE.Vector3, { upper, lower, hand }: Arm): [upper: THREE.Quaternion, lower: THREE.Quaternion] {
  const dir = at.clone().sub(shoulder), far = THREE.MathUtils.clamp(dir.length() - hand, Math.abs(upper - lower) + 0.08, (upper + lower) * BENT);
  dir.normalize();
  const out = ELBOW.clone().addScaledVector(dir, -ELBOW.dot(dir)).normalize();
  const a = (upper ** 2 - lower ** 2 + far ** 2) / (2 * far), b = Math.sqrt(Math.max(0, upper ** 2 - a ** 2));
  const elbow = dir.clone().multiplyScalar(a).addScaledVector(out, b), fore = dir.clone().multiplyScalar(far).sub(elbow);
  const across = new THREE.Vector3().crossVectors(out, dir);
  return [along(elbow, across), along(fore, across)];
}
