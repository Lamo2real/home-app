/**
 * The house and the ground in the real light (docs/LIVE-SUN.md "The building and the ground"). engine/building.ts draws the
 * house and cuts it for the fly-in; here it is told how high it stands and which lamps are lit, the photo from above takes the
 * light of the ground it shows, and the ground goes on past it until the haze takes it.
 */
import * as THREE from 'three';
import type { GroundPhoto } from '../../lib/aerial';
import type { BuildingView } from '../building';
import { lampPower, lampsRound } from '../house';
import { DOORS, setDoorLamps } from './street-glow';
import { plainGround } from '../house/material';
import { clamp01 } from './ease';
import { capNight } from '../materials/palette';
import { registerMaterial } from './materials';
import { drawsPlain } from './no-card';
import { cutPlane, homeOpen, MAX_STREET_LAMPS, put, type StreetLamps } from './shared';

const NOISE = /* glsl */ `
float suHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float suNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(suHash(i), suHash(i + vec2(1.0, 0.0)), f.x), mix(suHash(i + vec2(0.0, 1.0)), suHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Fine detail fades out where it is finer than the picture's own points.
float suFine(vec2 p, float size, float px) { return (suNoise(p / size) - 0.5) * (1.0 - smoothstep(0.35, 1.0, px / size)); }
`;

/** World position and normal for a surface that works its look out from where it is. */
const inWorld = (vertex: string) => vertex
  .replace('#include <common>', '#include <common>\nvarying vec3 vSuP;')
  .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSuP = (modelMatrix * vec4(position, 1.0)).xyz;');

/** The cut opens over the home within this much below its ceiling, metres. */
const OPENS_M = 0.5;
/** A lit room behind the glass, and a street lamp, as the picture shows them whatever its exposure is. */
const ROOM_LIGHT = 1.9;
const STREET_LAMP = 8;

/** The ground past the photo: what the photo shows at its rim goes on, evens out, and gets a grain of its own. */
type FarUniforms = { faMap: { value: THREE.Texture | null }; faBox: { value: THREE.Vector4 }; faTurn: { value: THREE.Vector2 }; faMean: { value: THREE.Color }; faLawn: { value: number } };
function farShader(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(shader.uniforms, (this.userData as { fa: FarUniforms }).fa);
  shader.vertexShader = inWorld(shader.vertexShader);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vSuP;\nuniform sampler2D faMap; uniform vec4 faBox; uniform vec2 faTurn; uniform vec3 faMean; uniform float faLawn;\n${NOISE}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 p = vSuP.xz;
  float px = length(fwidth(p));
  vec3 c = faMean;
  if (faBox.z > 0.0) {
    // In the photo's own square, -1..1 from side to side.
    vec2 q = p - faBox.xy; q = vec2(faTurn.x * q.x - faTurn.y * q.y, faTurn.y * q.x + faTurn.x * q.y) / faBox.zw;
    float past = max(max(abs(q.x), abs(q.y)) - 1.0, 0.0);
    c = mix(texture2D(faMap, clamp(q, -0.97, 0.97) * 0.5 + 0.5).rgb, faMean, smoothstep(0.0, 1.1, past));
  }
  float n = 0.34 * (suNoise(p * 0.021) - 0.5) + 0.22 * (suNoise(p * 0.11 + 3.0) - 0.5) + 0.16 * suFine(p, 1.4, px) + 0.2 * suFine(p, 0.16, px) + 0.18 * suFine(p, 0.025, px);
  if (faLawn > 0.5) {
    // A lawn: drier here, greener there, and blades where you are close enough to see them.
    c *= 1.0 + (0.6 * suNoise(p * 0.07) + 0.4 * suNoise(p * 0.29 + 7.0) - 0.5) * vec3(0.5, 0.28, 0.2);
    n = 0.14 * suFine(p, 0.6, px) + 0.34 * suFine(p, 0.08, px) + 0.34 * suFine(p, 0.018, px);
  }
  diffuseColor.rgb = c * (1.0 + n);
}`);
}

/** The ground's own colour where there is no photo: a town's grey, a little warm. A home with no building round it stands on a lawn. */
const PLAIN = new THREE.Color('#77756d'), LAWN = new THREE.Color('#5d6b45');
/** A photo from above is a little brighter than what it shows: it was taken in full sun. */
const PHOTO = 0.85;

/**
 * A photo's colours, small and soft, for the ground past it; and their middle. Null without a canvas (tests). They are read from
 * the photo's own small copy, which never left memory: asked back from the graphics card, even a small picture waits for all that
 * the card still has to do, and the page stood still for almost two seconds before its first picture.
 */
async function rimOf(photo: GroundPhoto): Promise<{ map: THREE.DataTexture; mean: THREE.Color } | null> {
  const n = 32;
  let d: Uint8ClampedArray;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    if (photo.little) g.drawImage(photo.little, 0, 0, n, n);
    else {
      const small = await createImageBitmap(photo.image as ImageBitmapSource, { resizeWidth: n, resizeHeight: n, resizeQuality: 'high' });
      g.drawImage(small, 0, 0, n, n);
      small.close();
    }
    d = g.getImageData(0, 0, n, n).data;
  } catch { return null; }
  const data = new Uint16Array(n * n * 4), mean = new THREE.Color(0, 0, 0), at = new THREE.Color();
  const read = (x: number, y: number) => {
    const o = (Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))) * 4;
    return at.setRGB(d[o]! / 255, d[o + 1]! / 255, d[o + 2]! / 255, THREE.SRGBColorSpace);
  };
  let count = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    // Softened over its neighbours: only the tone goes on past the edge, no street or roof drawn out into a streak.
    const sum = new THREE.Color(0, 0, 0);
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) sum.add(read(x + i, y + j));
    sum.multiplyScalar(PHOTO / 49);
    // Row 0 of the texture is the photo's bottom, its south side.
    const o = ((n - 1 - y) * n + x) * 4;
    data[o] = THREE.DataUtils.toHalfFloat(sum.r); data[o + 1] = THREE.DataUtils.toHalfFloat(sum.g); data[o + 2] = THREE.DataUtils.toHalfFloat(sum.b); data[o + 3] = THREE.DataUtils.toHalfFloat(1);
    if (Math.min(x, y, n - 1 - x, n - 1 - y) < 4) { mean.add(sum); count++; }
  }
  const map = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return { map, mean: mean.multiplyScalar(1 / Math.max(1, count)) };
}

/** The ground the house brings along: the ground of this light lies there instead. */
const RESTS = 'ground';

export class Surfaces {
  /** The ground past everything. */
  readonly far: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  /** The ground's own colour (its share of the light it sends back). */
  readonly albedo = LAWN.clone();
  /** How high the building stands now, metres; far over everything without a building or before a cut. */
  cutAt = 1e6;
  private readonly fa: FarUniforms = { faMap: { value: null }, faBox: { value: new THREE.Vector4() }, faTurn: { value: new THREE.Vector2(1, 0) }, faMean: { value: this.albedo }, faLawn: { value: 1 } };
  private building: BuildingView | null = null;
  private lamps: StreetLamps = null;

  /** `changed`: the ground's own colour is known now (it lights what stands on it). */
  constructor(scene: THREE.Scene, private readonly changed: () => void = () => {}) {
    const m = drawsPlain() ? plainGround({ depthWrite: false }) : registerMaterial(new THREE.MeshStandardMaterial({ roughness: 1, depthWrite: false }));
    if (drawsPlain()) m.color = this.albedo; // one colour, always the ground's own
    else {
      m.userData = { fa: this.fa };
      m.onBeforeCompile = farShader;
      m.customProgramCacheKey = () => 'lumen-far-ground';
    }
    this.far = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), m);
    this.far.name = 'far-ground';
    this.far.scale.setScalar(4000);
    this.far.receiveShadow = true;
    this.far.renderOrder = -4;
    this.far.raycast = () => {};
    scene.add(this.far);
  }

  /** A building came, went, or got another photo under it. `groundY`: where a home without one stands. */
  dress(building: BuildingView | null, photos: GroundPhoto | readonly GroundPhoto[] | null, northDeg: number, groundY: number) {
    this.building = building;
    const mid = building?.bounds.getCenter(new THREE.Vector3());
    this.far.position.set(mid?.x ?? 0, building ? building.bounds.min.y - 0.04 : groundY, mid?.z ?? 0);
    this.photo(photos, northDeg);
    this.placeLamps();
    setDoorLamps(building?.house.doors.slice(0, DOORS) ?? []);
    if (!building) { homeOpen.value = 0; this.cutAt = 1e6; cutPlane.constant = 1e6; return; }
    for (const o of building.root.children) this.part(o as THREE.Mesh);
    this.slice(this.standing);
  }

  /** What lies round the house: the photo is a little darker than it was taken, the painted dark at the walls' foot rests in the still view. */
  private part(o: THREE.Mesh) {
    if (o.name === RESTS) o.visible = false;
    else if (o.name === 'contact-shadow') o.userData.painted = true;
    else if (o.name.startsWith('ground-photo')) (o.material as THREE.MeshStandardMaterial).color.setScalar(PHOTO);
  }

  private shown: GroundPhoto | null = null;
  private photo(photos: GroundPhoto | readonly GroundPhoto[] | null, northDeg: number) {
    this.shown = null;
    this.fa.faMap.value?.dispose();
    this.fa.faMap.value = null;
    this.fa.faBox.value.set(0, 0, 0, 0);
    this.albedo.copy(this.building ? PLAIN : LAWN);
    this.fa.faLawn.value = this.building ? 0 : 1;
    const list = photos === null ? [] : Array.isArray(photos) ? photos : [photos as GroundPhoto];
    const wide = [...list].sort((a, b) => (b.east - b.west) * (b.north - b.south) - (a.east - a.west) * (a.north - a.south))[0];
    const mesh = this.building?.root.getObjectByName('ground-photo');
    if (!wide || !mesh || typeof createImageBitmap !== 'function') return;
    this.shown = wide;
    void rimOf(wide).then((rim) => {
      if (this.shown !== wide || !rim) { rim?.map.dispose(); return; }
      this.fa.faMap.value = rim.map;
      this.fa.faBox.value.set(mesh.position.x, mesh.position.z, (wide.east - wide.west) / 2, (wide.south - wide.north) / 2);
      const a = (northDeg * Math.PI) / 180;
      this.fa.faTurn.value.set(Math.cos(a), -Math.sin(a));
      this.albedo.copy(rim.mean);
      this.changed();
    });
  }

  private standing = 1;
  /** The home's ceiling, metres. */
  ceiling = 2.6;
  /** `s` of the building stands, 1 .. 0: the rest is cut away. */
  slice(s: number) {
    this.standing = s;
    const b = this.building;
    if (!b) return;
    b.setFade(s);
    const y = this.cutAt = Math.min(1e6, b.cutAt);
    // A part of something else outside may go with it (`registerMaterial` with `cut`).
    cutPlane.constant = y;
    // Below the home's ceiling the cut is open over its rooms: you look down into them, never onto a lid.
    b.house.uniforms.hsCutOpen.value = homeOpen.value = clamp01((this.ceiling - 0.04 - y) / OPENS_M);
  }

  /** Street lamps: where their heads are, metres, plan axes. None given: eight round the block, as most streets have. */
  setLamps(at: StreetLamps) {
    this.lamps = at;
    this.placeLamps();
  }
  private night = { street: 0, lit: 0, exposure: 1 };
  /** How bright the street lamps are and how many rooms are lit, 0..1, and the exposure the outside is seen with. */
  light(street: number, lit: number, exposure: number) { this.night = { street, lit, exposure }; this.placeLamps(); }

  private placeLamps() {
    const b = this.building?.bounds, { street, lit, exposure } = this.night;
    const at = this.lamps ?? (this.building ? lampsRound(this.building.rings.outline, this.building.house.heights.ground) : null);
    // The nearest ones to the building when there are more than the light can count.
    const c = b?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
    const near = [...(at ?? [])].sort((p, q) => Math.hypot(p[0] - c.x, p[2] - c.z) - Math.hypot(q[0] - c.x, q[2] - c.z)).slice(0, MAX_STREET_LAMPS);
    for (let i = 0; i < MAX_STREET_LAMPS; i++) {
      const p = near[i];
      put('ltStreet', p?.[0] ?? 0, p?.[1] ?? 0, p?.[2] ?? 0, p ? street * STREET_LAMP * lampPower(p[1] - (b?.min.y ?? 0)) : 0, i);
    }
    put('ltStreetTint', 1, 0.63, 0.34, near.length && street > 0 ? 1 : 0);
    // The house adds its lamps up itself: with what the lit street sends back up its walls.
    this.building?.setLamps(near);
    this.building?.setGlow(0.9 * lit, ROOM_LIGHT / Math.max(0.2, exposure), street * STREET_LAMP);
    capNight.value = (lit * 0.24 * ROOM_LIGHT) / Math.max(0.2, exposure);
  }

  dispose() {
    setDoorLamps([]);
    this.building = null; homeOpen.value = 0;
    this.shown = null;
    this.fa.faMap.value?.dispose();
    this.far.geometry.dispose();
    this.far.material.dispose();
    this.far.removeFromParent();
    cutPlane.constant = 1e6;
  }
}
