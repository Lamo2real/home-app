/**
 * The building and the ground in the real light (docs/LIVE-SUN.md "The building and the ground"). engine/building.ts makes
 * the shapes; here its walls get windows with depth, the photo from above and the roofs are lit by the same sun, shadow and
 * sky as everything else, and the ground goes on past the photo until the haze takes it. For the fly-in the roof
 * rides down with the cut and turns into what a cut through a house shows: raw concrete, with the outer wall round it. What
 * was drawn for the old look (blue outlines, glowing blocks, the painted shadow of the sun, the navy plate) rests.
 */
import * as THREE from 'three';
import { facing, offsetRing } from '../../lib/facade';
import type { GroundPhoto } from '../../lib/aerial';
import type { BuildingView } from '../building';
import { cutHeight } from './cut';
import { clamp01, smoothstep } from './ease';
import { registerMaterial } from './materials';
import { CELLS } from './plan-map';
import { cutPlane, MAX_STREET_LAMPS, put, type StreetLamps } from './shared';
import { windowWall } from './windows';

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

/** How far the roof has turned into the bare cut (0 the roof .. 1 concrete), and how far that has opened over the home (0 shut .. 1). */
const cutLook = { suSlab: { value: 0 }, suOpen: { value: 0 } };
/** The cut opens over the home within this much below its ceiling, metres. */
const OPENS_M = 0.5;

/** The flat roof, and the cut it turns into. */
function roofShader(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms) {
  const nv = (this.userData as { nv?: { rfShade?: { value: THREE.Texture } } }).nv;
  const shade = nv?.rfShade;
  Object.assign(shader.uniforms, cutLook, shade ? { rfShade: shade } : {});
  shader.vertexShader = inWorld(shader.vertexShader);
  if (shade) {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 shadeUv;\nvarying vec2 vShadeUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShadeUv = shadeUv;');
  }
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vSuP;\nuniform float suSlab; uniform float suOpen;\n${shade ? 'uniform sampler2D rfShade;\nvarying vec2 vShadeUv;' : ''}\n${NOISE}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 p = vSuP.xz;
  float px = length(fwidth(p));
  // Below the home's ceiling the cut is open over its rooms: you look down into them, never onto a lid.
  if (suOpen > 0.0) {
    vec2 h = (p - ltMapBox.xy) * ltMapBox.zw;
    if (all(greaterThan(h, vec2(0.0))) && all(lessThan(h, vec2(1.0))) && texelFetch(ltPlanMap, ivec2(h * ${CELLS}.0), 0).r < 0.99
      && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < suOpen) discard;
  }
  #ifndef USE_MAP
    // Roofing felt: strips a metre wide, grit, and what years of rain leave.
    float strip = abs(fract(p.x) - 0.5);
    diffuseColor.rgb *= 1.0 + 0.16 * (suNoise(p * 0.35) - 0.5) + 0.2 * suFine(p, 0.05, px) - 0.22 * smoothstep(0.47, 0.49, strip) * (1.0 - smoothstep(0.02, 0.08, px));
  #endif
  ${shade ? 'diffuseColor.rgb *= texture2D(rfShade, vShadeUv).r;' : ''}
  if (suSlab > 0.0) {
    // Concrete as it is cast: clouds, grit, and a joint where one pour met the next.
    float cloud = suNoise(p * 0.22) * 0.6 + suNoise(p * 0.9 + 7.0) * 0.4;
    vec3 c = vec3(0.262, 0.258, 0.250) * (0.86 + 0.28 * cloud + 0.22 * suFine(p, 0.35, px) + 0.2 * suFine(p, 0.035, px));
    vec2 j = abs(fract(p / vec2(4.8, 3.6)) - 0.5) * vec2(4.8, 3.6);
    float joint = max(smoothstep(2.4 - 0.012 - px, 2.4 - 0.006, j.x), smoothstep(1.8 - 0.012 - px, 1.8 - 0.006, j.y));
    c *= 1.0 - 0.3 * joint * clamp(0.02 / max(px, 0.02), 0.25, 1.0);
    // Less light gets down to the foot of the home's walls (the still view works this out for real).
    if (ltShade.x < 0.5) {
      float d = 1e3;
      for (int i = 0; i < 12; i++) {
        vec4 b = ltRoomBox[i];
        if (b.z < b.x) continue;
        vec2 e = max(max(b.xy - 0.2 - p, p - b.zw - 0.2), 0.0);
        d = min(d, dot(e, e));
      }
      c *= 1.0 - 0.38 * exp(-sqrt(d) / 0.45);
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, c, suSlab);
  }
}`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = 0.96;');
}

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
 * A photo's colours, small and soft, for the ground past it; and their middle. Null without a canvas (tests). The browser
 * makes it small by itself, so the page never waits for a large picture to come back from the graphics card.
 */
async function rimOf(photo: GroundPhoto): Promise<{ map: THREE.DataTexture; mean: THREE.Color } | null> {
  const n = 32;
  let d: Uint8ClampedArray;
  try {
    const small = await createImageBitmap(photo.image as ImageBitmapSource, { resizeWidth: n, resizeHeight: n, resizeQuality: 'high' });
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(small, 0, 0, n, n);
    small.close();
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

/** What the old look drew, by name (engine/building.ts): none of it belongs in a real picture. */
const RESTS = /^(home-floor-(base|top)|roof-edge|home:.*|sun-shadow|ground|building-grid)$/;

export class Surfaces {
  /** The ground past everything. */
  readonly far: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  /** The ground's own colour (its share of the light it sends back). */
  readonly albedo = LAWN.clone();
  /** How high the building stands now, metres; far over everything without a building or before a cut. */
  cutAt = 1e6;
  private readonly fa: FarUniforms = { faMap: { value: null }, faBox: { value: new THREE.Vector4() }, faTurn: { value: new THREE.Vector2(1, 0) }, faMean: { value: this.albedo }, faLawn: { value: 1 } };
  private building: BuildingView | null = null;
  private roof: THREE.Mesh | null = null;
  private ring: THREE.Mesh | null = null;
  private eaves = 0;
  private homeTop = 0;
  private lamps: StreetLamps = null;

  /** `changed`: the ground's own colour is known now (it lights what stands on it). */
  constructor(scene: THREE.Scene, private readonly changed: () => void = () => {}) {
    const m = registerMaterial(new THREE.MeshStandardMaterial({ roughness: 1, depthWrite: false }));
    m.userData = { fa: this.fa };
    m.onBeforeCompile = farShader;
    m.customProgramCacheKey = () => 'lumen-far-ground';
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
    if (building !== this.building) this.undress();
    this.building = building;
    const mid = building?.bounds.getCenter(new THREE.Vector3());
    this.far.position.set(mid?.x ?? 0, building ? building.bounds.min.y - 0.04 : groundY, mid?.z ?? 0);
    this.photo(photos, northDeg);
    this.placeLamps();
    if (!building) { this.cutAt = 1e6; cutPlane.constant = 1e6; return; }
    for (const o of building.root.children) this.part(o as THREE.Mesh, building);
    if (!this.ring) this.addRing(building);
    building.setFade(1);
    this.slice(this.standing);
  }

  /** One part of the building: walls get windows with depth, what lies flat gets the light, the rest just joins in. */
  private part(o: THREE.Mesh, building: BuildingView) {
    if (RESTS.test(o.name)) { o.visible = false; return; }
    if (!o.isMesh || o === this.ring) return;
    if (o.name === 'contact-shadow') { o.userData.painted = true; return; }
    const m = o.material as THREE.MeshStandardMaterial;
    const photo = o.name.startsWith('ground-photo');
    o.receiveShadow = true;
    o.castShadow = !photo;
    if (photo) m.color.setScalar(PHOTO);
    if (o.name === 'roof') this.findRoof(o);
    if (o.name === 'home-floor') { o.geometry.computeBoundingBox(); this.homeTop = o.geometry.boundingBox!.max.y; }
    if (m.userData.lit) return;
    m.userData.lit = true;
    if (m.userData.fc) windowWall(m, building.bounds.min.y);
    else if (m.userData.nv) {
      const flat = o.name === 'roof';
      m.onBeforeCompile = flat ? roofShader : () => {};
      m.customProgramCacheKey = () => (flat ? 'lumen-lit-roof' : 'lumen-lit');
    }
    if (!photo) m.transparent = false;
    registerMaterial(m, { cut: !photo && o !== this.roof });
  }

  /** The flat roof rides down with the cut (a pitched one is cut away like the walls, and has no lid of its own). */
  private findRoof(o: THREE.Mesh) {
    o.geometry.computeBoundingBox();
    const b = o.geometry.boundingBox!;
    if (b.max.y - b.min.y < 0.01) { this.roof = o; this.eaves = b.max.y; }
  }

  /** The outer wall as the cut shows it, all the way round. */
  private addRing(building: BuildingView) {
    const { outline, holes } = building.rings;
    const pos: number[] = [], index: number[] = [];
    for (const out of [facing(outline, false), ...holes.map((h) => facing(h, true))]) {
      const inner = offsetRing(out, -0.42);
      out.forEach((p, i) => {
        const j = (i + 1) % out.length, k = pos.length / 3;
        for (const q of [p, out[j]!, inner[j]!, inner[i]!]) pos.push(q[0], 0, q[1]);
        index.push(k, k + 1, k + 2, k, k + 2, k + 3);
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setIndex(index);
    const m = registerMaterial(new THREE.MeshStandardMaterial({ color: '#8d8579', roughness: 0.95, side: THREE.DoubleSide }));
    const r = this.ring = new THREE.Mesh(g, m);
    r.name = 'cut-walls';
    r.receiveShadow = true;
    r.raycast = () => {};
    building.root.add(r);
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
    const y = cutHeight(s, b.bounds.max.y);
    // The whole building is not cut at all: its parapet's top never flickers in the plane.
    this.cutAt = y;
    cutPlane.constant = s >= 0.999 ? 1e6 : y;
    const open = cutLook.suOpen.value = clamp01((this.ceiling - 0.04 - y) / OPENS_M);
    if (this.roof) {
      this.roof.position.y = Math.min(this.eaves, y) - this.eaves;
      // Open, it keeps no sun out of the rooms either.
      this.roof.castShadow = open <= 0;
    }
    // The roof rides down as it is and turns into the bare cut over the last floors: never a change of its look at the start.
    cutLook.suSlab.value = clamp01(1 - smoothstep(this.homeTop + 0.6, this.homeTop + 5, y));
    if (this.ring) {
      this.ring.visible = y < this.eaves;
      this.ring.position.y = y + 0.004;
    }
  }

  /** Street lamps: where their heads are, metres, plan axes. None given: eight round the block, as most streets have. */
  setLamps(at: StreetLamps) {
    this.lamps = at;
    this.placeLamps();
  }
  private strength = 0;
  /** How bright the street lamps are, 0..1. */
  light(k: number) { this.strength = k; this.placeLamps(); }

  private placeLamps() {
    const b = this.building?.bounds;
    let at = this.lamps;
    if (!at && b) {
      const y = b.min.y + 7.2, out = 7.5, x = (b.min.x + b.max.x) / 2;
      at = [
        [b.min.x + 5, y, b.max.z + out], [x + 2, y, b.max.z + out], [b.max.x - 4, y, b.max.z + out + 4], [b.min.x - out, y, b.max.z - 8],
        [b.min.x - out, y, b.min.z + 6], [b.max.x + out, y, b.max.z - 8], [b.max.x + out, y, b.min.z + 6], [x, y, b.min.z - out],
      ];
    }
    // The nearest ones to the building when there are more than the light can count.
    const c = b?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
    const near = [...(at ?? [])].sort((p, q) => Math.hypot(p[0] - c.x, p[2] - c.z) - Math.hypot(q[0] - c.x, q[2] - c.z)).slice(0, MAX_STREET_LAMPS);
    for (let i = 0; i < MAX_STREET_LAMPS; i++) {
      const p = near[i];
      put('ltStreet', p?.[0] ?? 0, p?.[1] ?? 0, p?.[2] ?? 0, p ? this.strength * 13 : 0, i);
    }
    put('ltStreetTint', 1, 0.72, 0.44, near.length && this.strength > 0 ? 1 : 0);
  }

  /** The building is about to go (engine/building.ts throws its own things away): forget it. */
  private undress() {
    if (this.ring) { this.ring.geometry.dispose(); (this.ring.material as THREE.Material).dispose(); this.ring.removeFromParent(); }
    this.ring = this.roof = null;
    this.building = null;
  }

  dispose() {
    this.undress();
    this.shown = null;
    this.fa.faMap.value?.dispose();
    this.far.geometry.dispose();
    this.far.material.dispose();
    this.far.removeFromParent();
    cutPlane.constant = 1e6;
  }
}
