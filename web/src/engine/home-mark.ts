/**
 * The soft light round the home, seen from outside (docs/BUILDING.md "Your home"): on the walls of the home's floor, along
 * the home's own stretch of them, brightest at its edge and gone 55 cm in. It is in the scene, so what stands in
 * front of the house covers it. One draw call.
 */
import * as THREE from 'three';
import { registerMaterial } from './light/materials';

type P = readonly [number, number];
const OUT = 0.16, SOFT = 0.55, EDGE = 0.62;

/** Its colour in the picture's own balance: after dark the picture is cooled, so a warm light is painted warmer. */
const DAY = new THREE.Color('#fff6e8'), NIGHT = new THREE.Color(0.75, 0.3, 0.06);
export const markNight = (m: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>, night: number) => { m.material.color.lerpColors(DAY, NIGHT, night); m.material.opacity = 0.42 + 0.1 * night; };

/** `rooms`: the home on the plan; only the walls beside it are marked. */
export function homeMark(rings: readonly (readonly P[])[], rooms: readonly (readonly P[])[], foot: number, head: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const at: number[] = [], tint: number[] = [];
  const all = rooms.flat(), near = 1.2;
  const lo = [Math.min(...all.map((p) => p[0])) - near, Math.min(...all.map((p) => p[1])) - near], hi = [Math.max(...all.map((p) => p[0])) + near, Math.max(...all.map((p) => p[1])) + near];
  for (const ring of all.length ? rings : []) for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!, d = [b[0] - a[0], b[1] - a[1]], len = Math.hypot(d[0]!, d[1]!);
    // The part of this wall that stands beside the home.
    let from = 0, to = 1;
    for (const k of [0, 1] as const) {
      if (Math.abs(d[k]!) < 1e-6) { if (a[k] < lo[k]! || a[k] > hi[k]!) to = -1; continue; }
      const u = (lo[k]! - a[k]) / d[k]!, v = (hi[k]! - a[k]) / d[k]!;
      from = Math.max(from, Math.min(u, v)); to = Math.min(to, Math.max(u, v));
    }
    const l = (to - from) * len;
    if (!(l > 0.6)) continue;
    const ux = d[0]! / len, uz = d[1]! / len, soft = Math.min(SOFT, l / 2), tall = Math.min(SOFT, (head - foot) / 2);
    // On both sides of the wall's line: the one inside is hidden by the wall itself.
    for (const s of [OUT, -OUT]) {
      const o = from * len, put = (g: number, y: number, on: boolean) => { at.push(a[0] + ux * (o + g) + uz * s, y, a[1] + uz * (o + g) - ux * s); tint.push(1, 1, 1, on ? EDGE : 0); };
      const rim: [number, number][] = [[0, foot], [l, foot], [l, head], [0, head]], core: [number, number][] = [[soft, foot + tall], [l - soft, foot + tall], [l - soft, head - tall], [soft, head - tall]];
      for (let k = 0; k < 4; k++) {
        const n = (k + 1) % 4;
        // Round a corner of the house the light goes on: no upright edge there.
        const bare = (k === 1 && to === 1) || (k === 3 && from === 0);
        if (bare) continue;
        const open = (q: [number, number], c: [number, number]): [number, number] => [(q[0] === 0 && from === 0) || (q[0] === l && to === 1) ? q[0] : c[0], c[1]];
        const [p, q, r, t] = [rim[k]!, rim[n]!, open(rim[n]!, core[n]!), open(rim[k]!, core[k]!)];
        put(...p, true); put(...q, true); put(...r, false); put(...p, true); put(...r, false); put(...t, false);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(tint, 4));
  // `finished`: the still view shows it as this view does, not as a white band.
  const m = new THREE.Mesh(g, registerMaterial(new THREE.MeshBasicMaterial({ color: DAY, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), { outside: false, finished: true }));
  m.name = 'home-mark';
  m.visible = false;
  m.raycast = () => {};
  return m;
}
