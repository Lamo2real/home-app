/**
 * The building around the home (docs/BUILDING.md "How it is drawn"): a house as you would see it from the street or
 * from the air. Its own HouseSpec when the home has one (lib/house-spec.ts), else a believable house worked out from
 * the OpenStreetMap outline (house/auto.ts); either way seven draw calls (house/index.ts). Round it lies the ground,
 * with the photo from above when there is one, and a soft contact shadow at the walls' foot.
 *
 * `setFade` runs the fly-in: the house is cut from the top down, the roof riding down as its lid, until the home stands
 * open; then what is left goes. `setGlow` turns on the lamps in the rooms and in the street.
 */
import * as THREE from 'three';
import type { Building, LayoutRoom } from '../../../shared/contract';
import { edgeFade, type GroundPhoto } from '../lib/aerial';
import { enuToPlan, homeMiddle, planToEnu, type P2 } from '../lib/building';
import { contactStrip, outsideBy } from '../lib/facade';
import { fadeParts } from '../lib/flight';
import { housePlace, seatHouse, type HouseSpec } from '../lib/house-spec';
import { plateAlpha } from './blueprint';
import { disposeObject } from './build';
import { HouseModel, lampsRound } from './house';
import { autoHouse, ROOF_LID } from './house/auto';
import { groundMaterial } from './house/material';
import { CUT_FLOOR, cutHeight } from './light/cut';

/** How far the contact shadow reaches from the walls, metres, and how dark it is at the wall's foot. */
const SHADOW_REACH = 5.5;
const SHADOW_STRENGTH = 0.48;
/** The ground where there is no photo: a town's worn paving. */
const GROUND = '#85817a';
/**
 * Draw order of what lies on the ground (none writes depth): the ground, the photo's layers, the shadow. All after the
 * house (house/index.ts), so nothing on the ground shows through it while the fly-in fades it.
 */
const ORDER = { plate: -0.9, photo: -0.8, shadow: -0.4 } as const;
/** How bright a lit room and the street lamps are, in the units of the sun's and the sky's light. */
const ROOM_LIGHT = 1.5;
const STREET_LIGHT = 30;
/** Where the cut ends: flush with the home's floor, metres. */
const CUT_END = CUT_FLOOR;
/** A window is the home's own when one of its rooms comes this near to it (an outside wall and a little). */
const OWN_M = 1.05;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, s: number) => { const t = clamp01((s - a) / (b - a)); return t * t * (3 - 2 * t); };

/** The contact shadow as a mesh: lib/facade.ts contactStrip's bands, black with their alpha per corner. */
function contactShadowGeometry(houses: P2[][][], y: number): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], index: number[] = [];
  for (const rings of houses) {
    const s = contactStrip(rings, SHADOW_REACH, SHADOW_STRENGTH), k = pos.length / 3;
    s.points.forEach(([x, z], i) => { pos.push(x, y, z); col.push(0, 0, 0, s.alpha[i]!); });
    for (const i of s.index) index.push(k + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(index);
  return g;
}

/** A flat disc whose rim fades away, so the ground has no edge. */
function groundGeometry(radius: number): THREE.BufferGeometry {
  const g = new THREE.RingGeometry(0, radius, 64, 8).rotateX(-Math.PI / 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute, col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) col.set([1, 1, 1, plateAlpha(Math.hypot(pos.getX(i), pos.getZ(i)), radius)], i * 4);
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return g;
}

/** The soft fade at a photo's edge (lib/aerial.ts edgeFade), one small texture shared by every layer. */
function edgeFadeTexture(): THREE.DataTexture {
  const n = 64, data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data.fill(Math.round(255 * edgeFade((i + 0.5) / n, (j + 0.5) / n)), (j * n + i) * 4, (j * n + i) * 4 + 4);
  const t = new THREE.DataTexture(data, n, n);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** The way the building view's camera first looks from (engine/index.ts buildingCamera), on the plan. */
function cameraSide(ring: P2[], home: P2): P2 {
  const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
  const dx = home[0] - (Math.min(...xs) + Math.max(...xs)) / 2, dz = home[1] - (Math.min(...zs) + Math.max(...zs)) / 2;
  // From the home's own side; a home in the middle is seen from the home view's angle (azimuth -0.62).
  return Math.hypot(dx, dz) > 1 ? [dx, dz] : [Math.sin(-0.62), Math.cos(-0.62)];
}

/** Phones get the smaller pictures: their screens show no more of them, and they have less memory. */
const onPhone = (): boolean => typeof window !== 'undefined' && Math.min(window.screen?.width || Infinity, window.screen?.height || Infinity) < 600;

export type BuildingOptions = {
  /** What the house really looks like. Left out, or made for another building: worked out from the outline. */
  house?: HouseSpec | null;
  /** The smaller pictures, whatever the screen. */
  small?: boolean;
  /** Called when a picture has arrived and the view should be drawn again. Without it no pictures are fetched. */
  onChange?: () => void;
  /** The building this one takes the place of, not yet disposed of: what still fits of it is used again. */
  was?: BuildingView | null;
};

export class BuildingView {
  readonly root = new THREE.Group();
  /** What a tap goes inside by: the home's floor, its walls and windows. */
  readonly pickables: THREE.Object3D[] = [];
  readonly bounds = new THREE.Box3();
  /** How far the ground reaches from the building without a photo, metres. */
  readonly groundRadius: number;
  readonly house: HouseModel;
  /** Whether the house is the home's own HouseSpec (not one worked out from the outline). */
  readonly ownHouse: boolean;
  /** Tells the fly-in to leave the open house and the ground standing under the home, instead of taking them away. */
  stays = false;
  /**
   * With `stays`, while you are inside at eye height: the building stands whole round the home, but for the piece of wall
   * right before its rooms and the walls you are behind. So its windows look at the wing or the house across the yard, and
   * the sun comes in by them alone. For the view from above it has to be off: the building would hide the home. After a
   * change call `setFade` and draw the sun's shadow anew.
   */
  lookOut = false;
  /** The house stands up to here now, metres; far above everything while it is whole. */
  cutAt = Infinity;
  /**
   * Where the house's shadow is cut; null while the building is away. The sun's shadow must be drawn again when it
   * changes. Once the cut is down at the home its shadow is already that of the open house, so the home stands in the sun
   * and the shadow is drawn once more, not for every picture of the flight.
   */
  shadowCut: number | null = Infinity;
  /** The middle of the rooms on the plan. */
  private readonly home: P2;
  /** Everything that stands on the roof is under this. */
  private readonly tallest: number;
  private readonly plate: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  private readonly shadow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly fadeMap = edgeFadeTexture();
  private readonly lid: number;
  private photos: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
  private photoReach = 0;
  private fade = 1;
  private night = 0;
  private bright = { room: ROOM_LIGHT, street: STREET_LIGHT };

  constructor(private readonly building: Building, rooms: LayoutRoom[], private readonly anisotropy: number, northDeg = 0, o: BuildingOptions = {}) {
    this.root.name = 'building';
    this.home = homeMiddle(rooms);
    const seat = o.house ? seatHouse(o.house, building, northDeg) : null, own = seat ? o.house! : null;
    this.ownHouse = !!own;
    const base = own ?? autoHouse(building, cameraSide(building.footprint, this.home));
    // The floor the home is on is the owner's own answer (Settings), whatever the spec was made with.
    const floors = base.bodies[base.home.body]!.floors.length, spec: HouseSpec = { ...base, home: { ...base.home, floor: Math.min(building.floor, floors - 1) } };
    this.lid = own ? -1 : Object.keys(spec.materials).indexOf(ROOF_LID);
    const shapes = rooms.map((r) => (r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) as P2[]).filter((r) => r.length > 2);
    const mine = (x: number, z: number) => shapes.some((r) => outsideBy([x, z], r) < OWN_M);
    const house = this.house = new HouseModel(spec, seat ?? housePlace(spec, northDeg, building.origin), { anisotropy, small: o.small || onPhone(), mine, was: o.was?.house });
    if (o.onChange) house.load(o.onChange);
    this.root.add(house.root);
    for (const m of house.homeFloor) { m.userData = { kind: 'building-home' }; this.pickables.push(m); }

    const h = house.heights;
    for (const r of house.rings) for (const [x, z] of r.outline) this.bounds.expandByPoint(new THREE.Vector3(x, h.ground, z));
    this.bounds.max.y = h.top;
    this.tallest = Math.max(h.top, house.tallest);
    const size = this.bounds.getSize(new THREE.Vector3()), mid = this.bounds.getCenter(new THREE.Vector3());
    this.groundRadius = Math.max(80, Math.hypot(size.x, size.z) * 1.6);
    house.setLamps(lampsRound(house.rings[0]!.outline, h.ground));

    // The house's soft shadow on the ground at its foot: a strip of bands, not a picture, so it is as sharp at 300 m as
    // up close.
    this.shadow = new THREE.Mesh(contactShadowGeometry(house.rings.map((r) => [r.outline, ...r.holes]), h.ground - 0.01), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false }));
    this.shadow.name = 'contact-shadow';
    this.shadow.renderOrder = ORDER.shadow;
    this.root.add(this.shadow);
    this.plate = new THREE.Mesh(groundGeometry(this.groundRadius), groundMaterial(house.uniforms, { color: GROUND, vertexColors: true }, true));
    this.plate.name = 'ground';
    this.plate.position.set(mid.x, h.ground - 0.03, mid.z);
    this.plate.renderOrder = ORDER.plate;
    this.plate.receiveShadow = true;
    this.root.add(this.plate);
  }

  /**
   * Where the home's floor shows on the outside, looking from `from` (the camera): the middle of the band on the first
   * wall between the home and that side. Where the Your home button sits, and what a tap there meets.
   */
  facadeToward(from: THREE.Vector3): THREE.Vector3 {
    const [mx, mz] = this.home, h = this.house.heights, y = (h.home[0] + h.home[1]) / 2;
    const len = Math.hypot(from.x - mx, from.z - mz);
    const dx = (from.x - mx) / len, dz = (from.z - mz) / len;
    let best = Infinity;
    const { outline, holes } = this.rings;
    if (len > 1e-6) for (const ring of [outline, ...holes]) for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const ex = b[0] - a[0], ez = b[1] - a[1];
      const den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const ax = a[0] - mx, az = a[1] - mz;
      const t = (ax * ez - az * ex) / den, s = (ax * dz - az * dx) / den;
      if (t > 0 && s >= 0 && s <= 1 && t < best) best = t;
    }
    return best === Infinity ? new THREE.Vector3(mx, y, mz) : new THREE.Vector3(mx + dx * best, y, mz + dz * best);
  }

  /** The middle of the rooms, for the camera to look from the home's own side. */
  get homeMiddle(): P2 { return this.home; }

  /** The outline and courtyards on the plan of the house the home is in, for the camera's flight over the roof. */
  get rings(): { outline: P2[]; holes: P2[][] } { return this.house.rings[0]!; }

  /** How far the ground reaches from the building's middle now, metres: the photo's edge, or the ground's own. */
  get reach(): number { return Math.max(this.groundRadius, this.photoReach); }

  /** How high the walls that still show stand, for the flight: as high as the cut, and down to the ground once they go. */
  solidTop(): number {
    const h = this.house.heights, rest = this.stays ? 1 : fadeParts(this.fade).rest;
    return h.ground + (Math.min(this.cutAt, h.top) - h.ground) * rest;
  }

  /**
   * The photo from above, pinned at the building's origin and turned by north: a wide layer and a sharp one over it
   * (any order), each fading into the sky at its edge. A real photo is also laid on the flat roof of a house worked out
   * from its outline (the sharpest layer that covers it, 10 % darker), so the roof is the real roof seen from above.
   * Null or none takes it away.
   */
  setGround(photo: GroundPhoto | readonly GroundPhoto[] | null, northDeg: number) {
    for (const mesh of this.photos) {
      mesh.material.map?.dispose();
      disposeObject(mesh);
      this.root.remove(mesh);
    }
    this.photos = [];
    this.photoReach = 0;
    this.plate.scale.set(1, 1, 1);
    if (this.lid >= 0) this.house.setPhoto(null, this.lid);
    const list = (photo === null ? [] : Array.isArray(photo) ? [...photo] : [photo as GroundPhoto])
      .sort((a, b) => (b.east - b.west) * (b.north - b.south) - (a.east - a.west) * (a.north - a.south));
    if (!list.length) { this.setFade(this.fade); return; }
    const mid = this.bounds.getCenter(new THREE.Vector3());
    list.forEach((p, i) => {
      const map = new THREE.CanvasTexture(p.image);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = this.anisotropy;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(p.east - p.west, p.north - p.south), groundMaterial(this.house.uniforms, { map, alphaMap: this.fadeMap }));
      mesh.name = i === 0 ? 'ground-photo' : `ground-photo-${i}`;
      mesh.rotation.set(-Math.PI / 2, 0, 0, 'YXZ');
      mesh.rotation.y = (-northDeg * Math.PI) / 180;
      const c = enuToPlan([(p.west + p.east) / 2, (p.south + p.north) / 2], northDeg, this.building.origin);
      mesh.position.set(c[0], this.house.heights.ground - 0.02, c[1]);
      // The wide layer first, the sharp one over it; the shadow over both.
      mesh.renderOrder = ORDER.photo + i * 0.05;
      mesh.receiveShadow = true;
      this.photos.push(mesh);
      this.root.add(mesh);
      this.photoReach = Math.max(this.photoReach, Math.hypot(c[0] - mid.x, c[1] - mid.z) + Math.max(p.east - p.west, p.north - p.south) / 2);
    });
    // The roof takes the sharpest real photo that covers all of it (layers run from the widest to the sharpest).
    const enu = this.building.footprint.map((p) => planToEnu(p, northDeg, this.building.origin));
    for (let i = list.length - 1; i >= 0 && this.lid >= 0; i--) {
      const p = list[i]!;
      if (p.roof === false || !enu.every(([e, n]) => edgeFade((e - p.west) / (p.east - p.west), (n - p.south) / (p.north - p.south)) > 0.99)) continue;
      // Where a point of the plan lies on the picture is a plain slope along x and along z: three points give it.
      const at = (x: number, z: number): P2 => { const [e, n] = planToEnu([x, z], northDeg, this.building.origin); return [(e - p.west) / (p.east - p.west), (n - p.south) / (p.north - p.south)]; };
      const o = at(0, 0), x = at(1, 0), z = at(0, 1);
      this.house.setPhoto(this.photos[i]!.material.map, this.lid, [x[0] - o[0], z[0] - o[0], o[0]], [x[1] - o[1], z[1] - o[1], o[1]]);
      break;
    }
    // The plain ground reaches past the widest photo, so its faded rim lies on ground, not on nothing.
    const k = Math.max(1, (this.photoReach * 1.15) / this.groundRadius);
    this.plate.scale.set(k, 1, k);
    this.setFade(this.fade);
  }

  /** Whether the flat roof shows the photo from above now (tests). */
  get roofShowsPhoto(): boolean { return this.house.uniforms.hsPhotoU.value.w > 0; }

  /**
   * 1: the whole building; 0: the home stands free (or, with `stays`, on the open house). On the way the house is cut off
   * from the top down (lib/flight.ts fadeParts): its roof rides down as a lid that turns into the bare cut as it nears
   * the home.
   */
  setFade(s: number) {
    this.fade = s;
    const h = this.house.heights, ceiling = h.home[1], out = this.stays && this.lookOut, whole = out || s >= 0.999, p = fadeParts(s);
    this.cutAt = whole ? Infinity
      : this.stays ? cutHeight(s, this.tallest)
      : CUT_END + (ceiling - CUT_END) * p.home + (this.tallest + 0.06 - ceiling) * p.above;
    const cast = this.cutAt > ceiling + 0.25 ? this.cutAt : CUT_END;
    this.house.setCut(Math.min(1e6, this.cutAt), whole ? 0 : 1 - smooth(ceiling + 0.4, ceiling + 4, this.cutAt), Math.min(1e6, cast));
    this.house.setLookOut(out);
    const rest = this.stays ? 1 : p.rest;
    this.house.setOpacity(rest);
    this.shadow.material.opacity = rest;
    for (const m of this.photos) m.material.opacity = this.stays ? 1 : p.photo;
    this.plate.material.opacity = this.stays ? 1 : p.plate;
    this.root.visible = this.stays || s > 0.001;
    this.shadowCut = this.root.visible ? cast : null;
  }

  /**
   * Night falls: `g` 0 by day .. 0.9 at night (engine/index.ts). Rooms light up one after another, then the street lamps.
   * `room` and `street`: how bright they are next to the sun's and the sky's light; once given, they stay.
   */
  setGlow(g: number, room = this.bright.room, street = this.bright.street) {
    this.night = g;
    this.bright = { room, street };
    const k = clamp01(g / 0.9);
    this.house.setNight(k, room, street * smooth(0.5, 0.85, k));
  }

  /** Where the street lamps' heads are (plan x, height, plan z); none: eight along the pavement round the house. */
  setLamps(at: readonly (readonly [number, number, number])[] | null) {
    this.house.setLamps(at ?? lampsRound(this.rings.outline, this.house.heights.ground));
    this.setGlow(this.night);
  }

  /** The night's strength now, for tests. */
  get glow(): number { return this.night; }

  dispose() {
    this.setGround(null, 0);
    this.fadeMap.dispose();
    this.house.dispose();
    disposeObject(this.root);
  }
}
