/**
 * Pictures in real size (docs/MATERIALS.md "Real size"): texture coordinates worked out from metres, so a plank is as
 * wide on a small table as on a big one, and wood grain runs along a board.
 */
import * as THREE from 'three';

/** Which way the grain runs in a surface's own picture: up it (`v`), across it (`u`), or nowhere in particular. */
export type Grain = 'u' | 'v' | null;
export type Metres = { /** Metres one repeat of the picture covers. */ metres: number; grain: Grain };

/** What a material says about its picture's size; null for one without a picture. */
export function metresOf(m: THREE.Material | THREE.Material[]): Metres | null {
  if (Array.isArray(m)) return null;
  const metres = m.userData.metres as number | undefined;
  return metres ? { metres, grain: (m.userData.grain as Grain | undefined) ?? null } : null;
}

/** How long round and how long up a round shape is, m, in the order its own texture coordinates run; null for the others. */
function roundSize(geo: THREE.BufferGeometry): [number, number] | null {
  const p = (geo as unknown as { parameters?: Record<string, unknown> }).parameters, n = (k: string) => p![k] as number, turn = 2 * Math.PI;
  switch (p && geo.type) {
    case 'CylinderGeometry': case 'ConeGeometry': return [turn * Math.max(n('radiusTop') || 0, n('radiusBottom') ?? n('radius')), n('height')];
    case 'SphereGeometry': return [turn * n('radius'), Math.PI * n('radius')];
    case 'TubeGeometry': return [(p!.path as THREE.Curve<THREE.Vector3>).getLength(), turn * n('radius')];
    case 'LatheGeometry': {
      const pts = p!.points as THREE.Vector2[];
      return [turn * Math.max(...pts.map((q) => q.x)), pts.reduce((l, q, i) => (i ? l + q.distanceTo(pts[i - 1]!) : 0), 0)];
    }
    default: return null;
  }
}

/** A shape whose texture coordinates are already metres (cloth in folds): they are only brought to the picture's size. */
export function inMetres(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.userData.uv = 'metres';
  return geo;
}

/**
 * Lays a picture straight onto each side of a shape, by the way the side faces. `at` shifts it (metres), so two pieces
 * of one wall carry on into each other. A board's grain follows its long side. Round shapes have it wound round them.
 */
export function metreUv(geo: THREE.BufferGeometry, { metres, grain }: Metres, at: readonly [number, number, number] = [0, 0, 0]): THREE.BufferGeometry {
  const p = geo.getAttribute('position') as THREE.BufferAttribute | undefined, n = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!p || !n) return geo;
  const own = geo.getAttribute('uv') as THREE.BufferAttribute | undefined, round = geo.userData.uv === 'metres' ? [1, 1] as const : roundSize(geo);
  if (own && round) {
    const uv = new Float32Array(own.count * 2);
    for (let i = 0; i < own.count; i++) { uv[i * 2] = (own.getX(i) * round[0] + at[0]) / metres; uv[i * 2 + 1] = (own.getY(i) * round[1] + at[1]) / metres; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return geo;
  }
  if (!geo.boundingBox) geo.computeBoundingBox();
  const s = geo.boundingBox!.getSize(new THREE.Vector3()), len = [s.x, s.y, s.z];
  const uv = new Float32Array(p.count * 2);
  let ax = 0, ay = 0, az = 0;
  for (let i = 0; i < p.count; i++) {
    // Three corners of one triangle must agree on the side, or the picture smears across a rounded edge.
    if (geo.index) { ax = Math.abs(n.getX(i)); ay = Math.abs(n.getY(i)); az = Math.abs(n.getZ(i)); }
    else if (i % 3 === 0) {
      let x = 0, y = 0, z = 0;
      for (let k = i; k < i + 3 && k < p.count; k++) { x += n.getX(k); y += n.getY(k); z += n.getZ(k); }
      ax = Math.abs(x); ay = Math.abs(y); az = Math.abs(z);
    }
    const c = [p.getX(i) + at[0], p.getY(i) + at[1], p.getZ(i) + at[2]] as const;
    const [a, b] = ay >= ax && ay >= az ? [0, 2] : ax >= az ? [2, 1] : [0, 1];
    let u = c[a]!, v = a === 0 && b === 2 ? -c[b]! : c[b]!;
    if (grain && (grain === 'v') === len[a]! > len[b]!) [u, v] = [v, -u];
    uv[i * 2] = u / metres;
    uv[i * 2 + 1] = v / metres;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
