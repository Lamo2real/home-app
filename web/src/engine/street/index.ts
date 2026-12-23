/**
 * The street around the home in 3D (docs/STREET.md): `createStreet` turns checked data (lib/street-spec.ts) into one
 * group to put in the scene. Its own axes are x east, y up and z south, with 0 at the ground by the building's foot;
 * whoever adds it turns and lowers it to the home (engine/index.ts `setStreet`).
 */
import * as THREE from 'three';
import type { StreetSpec } from '../../lib/street-spec';
import { buildCrowd } from './crowd';
import { buildFar } from './far';
import { buildGround } from './ground';
import { baseOf, buildHouses } from './houses';
import { StreetLight, type Quality, type StreetSky } from './light';
import { skyDome } from './sky-dome';

export type { StreetSky, Quality } from './light';

/** The most triangles a street may ever draw at once. */
export const STREET_LIMIT: Record<Quality, number> = { high: 600_000, low: 200_000 };
/** How much of it the town far away may take at most. */
const FAR_SHARE: Record<Quality, number> = { high: 130_000, low: 30_000 };

export type Street = {
  group: THREE.Group;
  setSky: (sky: StreetSky) => void;
  setQuality: (quality: Quality) => void;
  /** Loads the pictures and models. The street is whole before, only plainer. `wake` is called when one has come. */
  load: () => Promise<void>;
  /** A plain sky behind the street, for a scene that has none of its own. */
  dome: THREE.Mesh;
  /** Metres from the home to the street's far rim. */
  reach: number;
  /** Triangles drawn for the last frame's camera. */
  triangles: () => number;
  dispose: () => void;
};

export function createStreet({ spec, sky, quality, wake = () => {}, anisotropy = 8 }: { spec: StreetSpec; sky: StreetSky; quality: Quality; wake?: () => void; anisotropy?: number }): Street {
  const group = new THREE.Group();
  group.name = 'street';
  const dome = skyDome();
  let q = quality, now = sky, built = build(q), loading = false;

  function build(quality: Quality) {
    const bases = spec.houses.map((h) => baseOf(spec, h)), light = new StreetLight(spec, quality, (i) => bases[i]!), ground = buildGround(spec, light, quality), houses = buildHouses(spec, light, quality);
    const limit = STREET_LIMIT[quality], fixed = ground.triangles + houses.triangles, far = buildFar(spec, light, Math.max(0, Math.min(FAR_SHARE[quality], limit * 0.7 - fixed)));
    const crowd = buildCrowd(spec, light, quality, Math.max(0, limit - fixed - far.triangles), ground.roads, wake), parts = [ground.group, houses.group, ...(far.mesh ? [far.mesh] : []), crowd];
    // Drawn after the home's own rooms, so what walls hide costs nothing.
    for (const p of parts) p.traverse((o) => { o.renderOrder += 4; o.castShadow = o.receiveShadow = false; o.raycast = () => {}; });
    group.add(...parts);
    dome.material.uniforms.stHaze = light.uniforms.stHaze; dome.material.uniforms.stZenith = light.uniforms.stZenith; dome.material.uniforms.stNight = light.uniforms.stNight;
    return {
      light, fixed: fixed + far.triangles, crowd, houses,
      async load() { await Promise.allSettled([ground.load(anisotropy).then(wake), houses.load(anisotropy).then(wake), crowd.load(anisotropy).then(wake)]); wake(); },
      dispose() { for (const p of parts) p.removeFromParent(); crowd.dispose(); ground.dispose(); houses.dispose(); far.dispose(); light.dispose(); },
    };
  }
  const turn = new THREE.Quaternion();
  const light = () => { group.updateWorldMatrix(true, false); group.getWorldQuaternion(turn).invert(); built.light.setSky(now, turn); if (now.season) built.crowd.setSeason(now.season); built.crowd.changed(); };
  group.add(dome);
  light();
  return {
    group, dome, reach: 1700,
    setSky(s) { now = { ...now, ...s }; light(); },
    setQuality(next) { if (next === q) return; q = next; built.dispose(); built = build(q); light(); if (loading) void built.load(); },
    async load() { loading = true; await built.load(); },
    triangles: () => built.fixed + built.crowd.stats(),
    dispose() { built.dispose(); dome.geometry.dispose(); dome.material.dispose(); group.removeFromParent(); },
  };
}
