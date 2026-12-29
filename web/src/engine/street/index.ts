/**
 * The street around the home in 3D (docs/STREET.md): `createStreet` turns checked data (lib/street-spec.ts) into one
 * group to put in the scene. Its own axes are x east, y up and z south, with 0 at the ground by the building's foot;
 * whoever adds it turns and lowers it to the home (in-home.ts). Place the group first, then give it a sky.
 */
import * as THREE from 'three';
import type { GroundPhoto } from '../../lib/aerial';
import type { StreetCar, StreetSpec, StreetThing } from '../../lib/street-spec';
import { Clearing, type RoomPoint } from './clear';
import { buildCrowd } from './crowd';
import { buildFar } from './far';
import { buildGround } from './ground';
import type { KeepOut } from './keep';
import { baseOf, buildHouses } from './houses';
import { StreetLight, type Quality, type StreetSky } from './light';
import { skyDome } from './sky-dome';

export type { StreetSky, Quality } from './light';

/** The most triangles a street may ever draw at once. */
export const STREET_LIMIT: Record<Quality, number> = { high: 600_000, low: 200_000 };
/** How much of it the ground and the houses may take together, and at most the town far away. */
const HOUSE_SHARE = 0.6;
const FAR_SHARE: Record<Quality, number> = { high: 130_000, low: 30_000 };

export type StreetOptions = { spec: StreetSpec; sky: StreetSky; quality: Quality; /** Called when a late picture or model has come. */ wake?: () => void; anisotropy?: number; /** Where nothing of it may show: your home. */ keep?: KeepOut };
export type Street = {
  group: THREE.Group;
  /** The cars and small things as drawn now. */
  readonly walked: { cars: readonly StreetCar[]; things: readonly StreetThing[] };
  setSky: (sky: StreetSky) => void;
  setQuality: (quality: Quality) => void;
  /** Photos of the ground from above that are loaded already (lib/aerial.ts); none: the plain ground again. */
  setPhotos: (photos: readonly GroundPhoto[]) => void;
  /** Loads the pictures and models. The street is whole before, only plainer. */
  load: () => Promise<void>;
  /** In the building view (`on`) houses that hide the home go; else with `rooms`, those that stand before them. `instant`: without a fade. */
  clearView: (on: boolean, instant: boolean, rooms?: readonly RoomPoint[] | null) => void;
  /** A plain sky behind the street, for a scene that has none of its own. */
  dome: THREE.Mesh;
  /** Metres from the home to the street's far rim. */
  reach: number;
  /** Triangles drawn for the last frame's camera. */
  triangles: () => number;
  dispose: () => void;
};

export function createStreet(o: StreetOptions): Street {
  const work = streetInPieces(o);
  for (;;) { const step = work.next(); if (step.done) return step.value; }
}

/** The same with a rest between two pieces, so the page never stands still. Null when `rest` says to stop. */
export async function createStreetSlowly(o: StreetOptions, rest: () => Promise<boolean>): Promise<Street | null> {
  const work = streetInPieces(o);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (!(await rest())) return null;
  }
}

function* streetInPieces({ spec, sky, quality, wake = () => {}, anisotropy = 8, keep }: StreetOptions): Generator<void, Street> {
  const group = new THREE.Group();
  group.name = 'street';
  const dome = skyDome();
  let q = quality, now = sky, photos: readonly GroundPhoto[] = [], loading = false, clear = false, instant = false, rooms: readonly RoomPoint[] | null = null;

  function* build(quality: Quality) {
    const bases = spec.houses.map((h) => baseOf(spec, h)), light = new StreetLight(quality, keep);
    yield* light.bake(spec, (i) => bases[i]!);
    const ground = yield* buildGround(spec, light, quality);
    yield;
    const limit = STREET_LIMIT[quality], clearing = new Clearing(spec, (i) => bases[i]!), houses = buildHouses(spec, light, quality, limit * HOUSE_SHARE - ground.triangles, clearing);
    yield;
    const fixed = ground.triangles + houses.triangles + dome.geometry.index!.count / 3, far = buildFar(spec, light, Math.max(0, Math.min(FAR_SHARE[quality], limit * 0.7 - fixed)));
    const crowd = buildCrowd(spec, light, quality, Math.max(0, limit - fixed - far.triangles), ground.roads, wake, (i) => clearing.away(i)), parts = [ground.group, houses.group, ...(far.mesh ? [far.mesh] : []), crowd];
    // The crowd is asked before every picture where the camera is: so are the houses in its way.
    const look = crowd.update, eye = new THREE.Vector3(), inv = new THREE.Matrix4();
    clearing.set(clear, true, rooms);
    // Only your eye says which house stands in its way. A mirror's camera, and the blind ones that only have the shadows drawn
    // (mirrors.ts, person-shadow.ts), stand somewhere else: judged by them too, the street would be drawn for ever.
    const judge = (camera: THREE.Camera) => { const turns = clearing.turns; eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inv.copy(crowd.matrixWorld).invert()); if (clearing.look(eye, performance.now(), ((camera as THREE.PerspectiveCamera).aspect ?? 1) < 0.8)) void Promise.resolve().then(wake); if (clearing.turns !== turns) crowd.changed(); };
    crowd.update = (camera: THREE.Camera) => { if (!camera.userData.mirror && !camera.userData.blind) judge(camera); look(camera); };
    // Solid parts are drawn after the home's own rooms, so what walls hide costs nothing; see-through ones before the
    // window glass, which they lie behind. Only the meshes: three sorts by a group's order before it looks at a mesh's.
    for (const p of parts) p.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) o.renderOrder += m.transparent ? -20 : 4;
      o.castShadow = o.receiveShadow = false; o.raycast = () => {};
    });
    dome.material.uniforms.stHaze = light.uniforms.stHaze; dome.material.uniforms.stZenith = light.uniforms.stZenith; dome.material.uniforms.stNight = light.uniforms.stNight;
    return {
      light, clearing, fixed: fixed + far.triangles, crowd, houses, ground, parts,
      async load() { await Promise.allSettled([ground.load(anisotropy).then(wake), houses.load(anisotropy).then(wake), crowd.load(anisotropy).then(wake)]); },
      dispose() { for (const p of parts) p.removeFromParent(); crowd.dispose(); ground.dispose(); houses.dispose(); far.dispose(); light.dispose(); clearing.dispose(); },
    };
  }
  let built = yield* build(q);
  yield;
  group.add(dome, ...built.parts);
  const turn = new THREE.Quaternion(), spot = new THREE.Vector3();
  const light = () => { group.updateWorldMatrix(true, false); group.getWorldQuaternion(turn).invert(); built.light.setSky(now, turn, group.getWorldPosition(spot)); if (now.season) built.crowd.setSeason(now.season); built.crowd.changed(); };
  light();
  return {
    group, dome, reach: 1700,
    get walked() { return built.crowd.walked; },
    clearView(on, now2, open = null) { clear = on; instant = now2; rooms = open; built.clearing.set(clear, instant, rooms); },
    setSky(s) { now = { ...now, ...s }; light(); },
    setQuality(next) {
      if (next === q) return;
      q = next;
      built.dispose();
      const work = build(q);
      for (;;) { const step = work.next(); if (step.done) { built = step.value; break; } }
      group.add(...built.parts);
      light();
      if (photos.length) built.ground.setPhotos(photos, anisotropy);
      if (loading) void built.load();
    },
    setPhotos(list) { photos = list; built.ground.setPhotos(list, anisotropy); },
    async load() { loading = true; await built.load(); },
    triangles: () => built.fixed + built.crowd.stats(),
    dispose() { built.dispose(); dome.geometry.dispose(); dome.material.dispose(); group.removeFromParent(); },
  };
}
