/**
 * The shadows' own shaders, ahead of time (docs/LIVE-SUN.md "A first visit"). three.js draws what throws a shadow with looks of its
 * own, which its compile() knows nothing of: each was built in the middle of the first picture that needed it, with the page standing
 * still, up to a second and a half for them together. three.js finds a shader again by what it is made of. So the same looks are made here,
 * exactly as three.js makes its own (WebGLShadowMap getDepthMaterial), and compile-wait.ts has them built beside all the others.
 */
import * as THREE from 'three';

type Look = THREE.MeshDepthMaterial | THREE.MeshDistanceMaterial;
/** One thing that throws a shadow, and the look it does it in. */
export type Thrown = { o: THREE.Mesh; look: THREE.Material; planes: THREE.Plane[] };

const SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide } as const;
/** Kept as long as the renderer is, there are only a few: three.js throws a shader away with the last look that uses it. */
const kept = new WeakMap<object, Map<string, Look>>();

/** One of each kind of thing in `things` that throws a shadow in the light of `lit`. */
export function shadowLooks(renderer: object, things: THREE.Object3D, lit: THREE.Object3D): Thrown[] {
  let far = false, flat = false;
  lit.traverseVisible((o) => { const l = o as THREE.Light; if (l.isLight && l.castShadow) { if ((l as THREE.PointLight).isPointLight) far = true; else flat = true; } });
  if (!far && !flat) return [];
  const out = new Map<string, Thrown>(), looks = kept.get(renderer) ?? new Map<string, Look>();
  kept.set(renderer, looks);
  things.traverse((o) => {
    const mesh = o as THREE.Mesh & Partial<THREE.InstancedMesh & THREE.SkinnedMesh & THREE.Points>, { material, geometry } = mesh;
    if (!o.castShadow || !material || !geometry || !o.layers.mask) return;
    const shape = [mesh.isInstancedMesh, !!mesh.instanceColor, !!(mesh as { morphTexture?: unknown }).morphTexture, mesh.isSkinnedMesh, mesh.isPoints, !!geometry.attributes.uv, Object.keys(geometry.morphAttributes).join()].join();
    for (const m of (Array.isArray(material) ? material : [material]) as THREE.MeshStandardMaterial[]) for (const point of [false, true]) {
      if (!(point ? far : flat) || !m.visible) continue;
      const own = point ? mesh.customDistanceMaterial : mesh.customDepthMaterial, side = m.shadowSide ?? SIDE[m.side], planes = m.clipShadows ? m.clippingPlanes ?? [] : [];
      const kind = [point, side, m.map?.channel, m.alphaMap?.channel, m.displacementMap?.channel, m.alphaTest > 0, m.wireframe, planes.length, m.clipIntersection].join(), key = `${own?.uuid ?? ''}|${kind}|${shape}`;
      if (out.has(key)) continue;
      let look = own as Look | undefined ?? looks.get(kind);
      if (!look) { look = point ? new THREE.MeshDistanceMaterial() : new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); looks.set(kind, look); }
      Object.assign(look, {
        side, wireframe: m.wireframe, alphaMap: m.alphaMap ?? null, alphaTest: m.alphaTest, map: m.map ?? null, displacementMap: m.displacementMap ?? null,
        clipShadows: m.clipShadows, clippingPlanes: m.clippingPlanes, clipIntersection: m.clipIntersection,
      });
      out.set(key, { o: mesh, look, planes });
    }
  });
  return [...out.values()];
}
