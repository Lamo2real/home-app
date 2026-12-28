/**
 * The building around the home (docs/BUILDING.md "How it is drawn"): a house as you would see it from the street or
 * from the air. Its own HouseSpec when the home has one (lib/house-spec.ts), else a believable house worked out from
 * the OpenStreetMap outline (house/auto.ts); either way seven draw calls (house/index.ts). Round it lies the ground,
 * with the photo from above when there is one, and a soft contact shadow at the walls' foot.
 *
 * `setFade` runs the fly-in: all from the home's floor up lifts off as one piece and fades, until the home stands open on
 * the roof the rest of the house is closed with (house/section.ts); then what is left goes, unless it stays. `setGlow` turns on the lamps in the rooms and in the street.
 */
import * as THREE from 'three';
import type { Building, LayoutRoom } from '../../../shared/contract';
import { edgeFade, type GroundPhoto } from '../lib/aerial';
import { enuToPlan, homeMiddle, planToEnu, type P2 } from '../lib/building';
import { contactStrip, facing, insideBy, offsetRing, outsideBy } from '../lib/facade';
import { fadeParts } from '../lib/flight';
import { housePlace, seatHouse, type HouseSpec } from '../lib/house-spec';
import { plateAlpha } from './blueprint';
import { disposeObject } from './build';
import { boxCorners } from './camera-fit';
import type { HouseWay } from './house/build';
import { HouseModel, lampsRound } from './house';
import { autoHouse, ROOF_LID } from './house/auto';
import { groundMaterial } from './house/material';
import { CUT_FLOOR } from './light/cut';

/** How far the contact shadow reaches from the walls, metres, and how dark it is at the wall's foot. */
const SHADOW_REACH = 5.5;
const SHADOW_STRENGTH = 0.48;
/** The ground where there is no photo: a town's worn paving. */
const GROUND = '#85817a';
/**
 * Draw order of what lies on the ground (none writes depth): the ground, the photo's layers, the shadow. All after the
 * house (house/index.ts), so nothing on the ground shows through it while the fly-in fades it.
 */
const ORDER = { plate: -0.9, photo: -0.8, yard: -0.5, shadow: -0.4 } as const;
/** How bright a lit room and the street lamps are, in the units of the sun's and the sky's light. */
const ROOM_LIGHT = 1.5;
/** The same two in a photograph of a night: rooms across the yard with a lamp on, and the street lamps. */
const PHOTO_ROOMS = 0.2, PHOTO_LAMPS = 8;
const STREET_LIGHT = 30;
/** Where the cut ends: flush with the home's floor, metres. */
const CUT_END = CUT_FLOOR;
/** Between which shares of the building standing its upper piece lifts off: when the open house stays, and when it goes too. */
const OPENS = { stays: [0.8, 0.42], goes: [0.62, 0.17] } as const;
/** How far it goes up while it fades, metres. */
const LIFT_M = 5;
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

/** What a yard is laid with: slabs along the walls, fine gravel inside them, a round lawn in its widest part, and that lawn's kerb. */
const YARD = { slabs: '#8f897d', gravel: '#a3977f', lawn: '#646b48', kerb: '#aaa396' } as const;
/** The yards' ground as one mesh, lying in layers from the walls inwards. Null for a house without a yard. */
function yardGeometry(yards: P2[][]): THREE.BufferGeometry | null {
  const pos: number[] = [], col: number[] = [], kinds: number[] = [], index: number[] = [], c = new THREE.Color();
  // `kind`: 0 slabs, 1 gravel, 2 grass (house/material.ts).
  const lay = (ring: P2[], colour: string, kind: number) => {
    const k = pos.length / 3;
    c.set(colour);
    for (const [x, z] of ring) { pos.push(x, 0, z); col.push(c.r, c.g, c.b); kinds.push(kind); }
    // Counter-clockwise seen from above, whichever way the ring goes round.
    for (const [p, q, r] of THREE.ShapeUtils.triangulateShape(ring.map(([x, z]) => new THREE.Vector2(x, z)), [])) {
      const [a, b, d] = [ring[p!]!, ring[q!]!, ring[r!]!], up = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) < 0;
      index.push(k + p!, k + (up ? q! : r!), k + (up ? r! : q!));
    }
  };
  for (const yard of yards) {
    if (yard.length < 3) continue;
    const ring = facing(yard, true), xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]), x0 = Math.min(...xs), z0 = Math.min(...zs), w = Math.max(...xs) - x0, d = Math.max(...zs) - z0;
    let most = 0, mid: P2 = [0, 0];
    for (let i = 1; i < 40; i++) for (let j = 1; j < 40; j++) { const p: P2 = [x0 + (w * i) / 40, z0 + (d * j) / 40], far = insideBy(p, ring); if (far > most + 1e-6) { most = far; mid = p; } }
    lay(ring, YARD.slabs, 0);
    // The slabs' inner edge, unless the yard is too narrow somewhere and it would cross itself.
    const inner = offsetRing(ring, 1.25, 1.5);
    if (inner.every((p, i) => { const q = inner[(i + 1) % inner.length]!, a = ring[i]!, b = ring[(i + 1) % ring.length]!; return (q[0] - p[0]) * (b[0] - a[0]) + (q[1] - p[1]) * (b[1] - a[1]) > 0 && insideBy(p, ring) > 1; })) lay(inner, YARD.gravel, 1);
    const round = (r: number): P2[] => Array.from({ length: 48 }, (_, i) => [mid[0] + r * Math.cos((i / 24) * Math.PI), mid[1] + r * Math.sin((i / 24) * Math.PI)]);
    const r = Math.min(3.2, most - 2.6);
    if (r > 1) { lay(round(r + 0.14), YARD.kerb, 1); lay(round(r), YARD.lawn, 2); }
  }
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('hsKind', new THREE.Float32BufferAttribute(kinds, 1));
  g.setIndex(index);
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
  /** How high the home's own walls are, metres: once the house is open its front stands before them. Without it there is none. */
  wall?: number;
  /** The home's doors on the plan: a balcony of its own is drawn only with a door out to it. */
  ways?: readonly HouseWay[];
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
  /** The way on the plan (x, z) to look at the house from at first, when the house itself says so (HouseSpec home.seen). */
  readonly seenFrom: P2 | null = null;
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
  /** The upper piece is on its way, or away: the home shows. */
  opening = false;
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
  /** The yards' ground, until a real photo from above shows them. */
  private readonly yard: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
  private readonly fadeMap = edgeFadeTexture();
  private readonly lid: number;
  private photos: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>[] = [];
  /** The one of them that lies on the roof too. */
  private roofPhoto: THREE.Texture | null = null;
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
    const place = seat ?? housePlace(spec, northDeg, building.origin), seen = spec.home.seen;
    if (seen && Math.hypot(...seen) > 1e-6) this.seenFrom = [place.x[0] * seen[0] + place.y[0] * seen[1], place.x[1] * seen[0] + place.y[1] * seen[1]];
    const house = this.house = new HouseModel(spec, place, { anisotropy, small: o.small || onPhone(), mine, was: o.was?.house, rooms: shapes, wall: o.wall, ways: o.ways });
    if (o.onChange) house.load(o.onChange);
    this.root.add(house.root);
    for (const m of house.homeFloor) { m.userData = { kind: 'building-home' }; this.pickables.push(m); }

    const h = house.heights;
    for (const r of house.rings) for (const [x, z] of r.outline) this.bounds.expandByPoint(new THREE.Vector3(x, h.ground, z));
    this.bounds.max.y = h.top;
    const highest = Math.max(...house.rings.map((r) => r.top));
    for (const r of house.rings) for (const [x, z] of r.outline) this.corners.push(new THREE.Vector3(x, h.ground, z), new THREE.Vector3(x, h.top + r.top - highest, z));
    for (const [a, b] of house.onTop) this.onTop.push(boxCorners(new THREE.Box3(new THREE.Vector3(...a), new THREE.Vector3(...b))));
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
    this.plate = new THREE.Mesh(groundGeometry(this.groundRadius), groundMaterial(house.uniforms, { color: GROUND, vertexColors: true }, 'ground'));
    this.plate.name = 'ground';
    this.plate.position.set(mid.x, h.ground - 0.03, mid.z);
    this.plate.renderOrder = ORDER.plate;
    this.plate.receiveShadow = true;
    this.root.add(this.plate);
    const yard = yardGeometry((building.holes ?? []) as P2[][]);
    if (yard) {
      this.yard = new THREE.Mesh(yard, groundMaterial(house.uniforms, { vertexColors: true }, 'yard'));
      this.yard.name = 'ground-yard';
      this.yard.position.y = h.ground - 0.012;
      this.yard.renderOrder = ORDER.yard;
      this.yard.receiveShadow = true;
      this.root.add(this.yard);
    }
  }

  /** The window of the home that the mark points at now. */
  private marked: HouseModel['ownWindows'][number] | null = null;
  private markedFrom = new THREE.Vector3(Infinity, 0, 0);

  /** Whether a window shows from there: it faces that way, and no wall or roof of the house stands between (the roofs as steep slopes up from the walls' tops). */
  private shows(w: HouseModel['ownWindows'][number], from: THREE.Vector3): boolean {
    const d = from.clone().sub(w.at), far = d.length(), step = d.clone().divideScalar(far);
    if (w.n[0] * step.x + w.n[1] * step.z < 0.12) return false;
    const p = new THREE.Vector3(), { rings } = this.house;
    for (let s = 0.6; s < far; s += 0.6) {
      p.copy(w.at).addScaledVector(step, s);
      if (p.y > this.tallest) break;
      for (const r of rings) {
        const deep = p.y < r.top + 4 ? insideBy([p.x, p.z], r.outline, r.holes) : 0;
        if (deep > 0.05 && p.y < r.top + Math.min(deep * 1.8, 3)) return false;
      }
    }
    return true;
  }

  /**
   * Where the Your home mark ends: on one of the home's own windows that the camera at `from` sees, and it stays on that one as
   * long as it shows and no other is plainly better: the one it sees most of. `ahead`: where the camera flies to next, half way first.
   * `keep` (a flight is under way): no other window then. A house whose spec has none of the home's: the wall between the home and the camera.
   */
  markToward(from: THREE.Vector3, keep = false, ahead: () => readonly THREE.Vector3[] = () => []): THREE.Vector3 {
    const all = this.house.ownWindows;
    if (!all.length) return this.facadeToward(from);
    if (this.marked && (keep || (this.markedFrom.distanceToSquared(from) < 4 && this.shows(this.marked, from)))) return this.marked.at;
    this.markedFrom.copy(from);
    // How much of a window one sees from there: a window seen from the side is only a line.
    const [mid] = ahead(), glass = (w: (typeof all)[number], p: THREE.Vector3) => (this.shows(w, p) ? (Math.min(w.wide, 1.6) * (w.n[0] * (p.x - w.at.x) + w.n[1] * (p.z - w.at.z))) / p.distanceTo(w.at) : 0);
    let best = -Infinity, pick: typeof this.marked = null;
    for (const w of all) {
      const now = glass(w, from);
      if (!now) continue;
      // What you see now decides; the way in only between windows that are about as good. The one it is on now stays unless another is plainly better.
      const score = now + (mid ? 0.15 * glass(w, mid) : 0) - 0.02 * Math.hypot(w.at.x - this.home[0], w.at.z - this.home[1]) + (w === this.marked ? 0.12 : 0);
      if (score > best) { best = score; pick = w; }
    }
    // None of them shows (another wing stands before them): the one that faces the camera most.
    pick ??= this.marked ?? all.reduce((a, b) => (a.n[0] * (from.x - a.at.x) + a.n[1] * (from.z - a.at.z) >= b.n[0] * (from.x - b.at.x) + b.n[1] * (from.z - b.at.z) ? a : b));
    this.marked = pick;
    return pick.at;
  }

  /** How far the house is open, 0 .. 1: the mark goes with it. */
  private get open(): number { return this.cutAt === Infinity ? 0 : 1 - clamp01((this.cutAt - CUT_END) / (this.tallest + 0.06 - CUT_END)); }

  /** Where the mark ends now: on its window, and as the house opens it moves in to the middle of the rooms, so it never hangs on a wall's edge when the camera turns. */
  markAt(from: THREE.Vector3, keep = false, ahead?: () => readonly THREE.Vector3[]): THREE.Vector3 {
    return this.markToward(from, keep, ahead).clone().lerp(new THREE.Vector3(this.home[0], 0.6, this.home[1]), this.open);
  }

  /**
   * Where the home's floor shows on the outside, looking from `from` (the camera): the middle of the band on the first
   * wall between the home and that side.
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

  /** Over the roof above the rooms: how high the Your home button stands. It comes down as the house opens, to just over the rooms. */
  overHome(): THREE.Vector3 { return new THREE.Vector3(this.home[0], THREE.MathUtils.lerp(this.house.tallest + 2, 9.5, this.open), this.home[1]); }

  /** The middle of the rooms, for the camera to look from the home's own side. */
  /** The corners of its walls on the ground, and of its roofs: what has to be on screen for the whole of it to be. */
  readonly corners: THREE.Vector3[] = [];
  /** What stands on the roofs, by its eight corners: from the air that has to be on screen too, and the home's sign hides none of it. */
  readonly onTop: THREE.Vector3[][] = [];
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

  /** The street stands where the photos lay, and nobody sees them: they leave the graphics card, and come back by themselves when they are drawn. */
  restPhotos() { for (const { material: { map } } of this.photos) if (map !== this.roofPhoto) map?.dispose(); }
  /** Changes with every new set of photos. */
  get photosNow(): object { return this.photos; }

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
    this.roofPhoto = null;
    this.photoReach = 0;
    this.plate.scale.set(1, 1, 1);
    if (this.lid >= 0) this.house.setPhoto(null, this.lid);
    const list = (photo === null ? [] : Array.isArray(photo) ? [...photo] : [photo as GroundPhoto])
      .sort((a, b) => (b.east - b.west) * (b.north - b.south) - (a.east - a.west) * (a.north - a.south));
    if (this.yard) this.yard.visible = list.every((p) => p.roof === false);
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
      this.roofPhoto = this.photos[i]!.material.map;
      this.house.setPhoto(this.roofPhoto, this.lid, [x[0] - o[0], z[0] - o[0], o[0]], [x[1] - o[1], z[1] - o[1], o[1]]);
      break;
    }
    // The plain ground reaches past the widest photo, so its faded rim lies on ground, not on nothing.
    const k = Math.max(1, (this.photoReach * 1.15) / this.groundRadius);
    this.plate.scale.set(k, 1, k);
    this.setFade(this.fade);
  }

  /** The home is inside a solid house, so nothing of it is drawn. Not when it lies open, nor while you walk in it (`lookOut`). */
  get hidesHome(): boolean { return this.fade > 0.001 && !this.opening; }

  /** Whether the flat roof shows the photo from above now (tests). */
  get roofShowsPhoto(): boolean { return this.house.uniforms.hsPhotoU.value.w > 0; }

  /**
   * 1: the whole building; 0: the home stands free (or, with `stays`, on the open house). On the way
   * the roof stays on at first; then all from the home's floor up goes up and away as one piece, so nothing is ever cut through.
   */
  setFade(s: number) {
    this.fade = s;
    const out = this.stays && this.lookOut, whole = out || s >= 0.999, p = fadeParts(s);
    // The roof stays on until the camera is near; then all over the home's floor goes up and away as one piece.
    const [from, to] = this.stays ? OPENS.stays : OPENS.goes, gone = clamp01((from - s) / (from - to));
    this.cutAt = whole ? Infinity
      : CUT_END + (this.tallest + 0.06 - CUT_END) * (1 - smooth(0.15, 1, gone));
    const lift = whole ? 0 : LIFT_M * gone * gone * (3 - 2 * gone), k = whole ? 1 : 1 - smooth(0.12, 1, gone);
    this.opening = !whole && gone > 0;
    this.house.setOpen(k, lift, CUT_END);
    this.house.setLookOut(out);
    const rest = this.stays ? 1 : p.rest;
    this.house.setOpacity(rest);
    this.shadow.material.opacity = rest;
    for (const m of this.photos) m.material.opacity = this.stays ? 1 : p.photo;
    this.plate.material.opacity = this.stays ? 1 : p.plate;
    if (this.yard) this.yard.material.opacity = rest;
    this.root.visible = this.stays || s > 0.001;
    this.shadowCut = !this.root.visible ? null : this.opening ? CUT_END : Infinity;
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

  /**
   * As it stands round the rooms seen from inside them, for a photograph (engine/photo): whole, but for the wall right
   * before the windows; at night with lit rooms, whatever the view on screen shows. `street`: the street brings the ground.
   * As it was, right after.
   */
  lend<T>(night: boolean, street: boolean, go: (root: THREE.Object3D) => T): T {
    const was = { out: this.lookOut, night: this.night, ...this.bright, seen: this.root.visible };
    const ground = this.root.children.filter((o) => /^(ground|building-grid|sun-shadow|contact-shadow)/.test(o.name)).map((o) => [o, o.layers.mask] as const);
    try {
      this.lookOut = true;
      this.setFade(this.fade);
      this.root.visible = true;
      for (const [o] of ground) o.layers.mask = street ? 0 : 1;
      if (night) this.setGlow(0.9, PHOTO_ROOMS, PHOTO_LAMPS);
      return go(this.root);
    } finally {
      this.lookOut = was.out;
      this.setFade(this.fade);
      this.root.visible = was.seen;
      for (const [o, mask] of ground) o.layers.mask = mask;
      if (night) this.setGlow(was.night, was.room, was.street);
    }
  }

  /** Pictures for its walls and roofs are still on their way: what is drawn now is paler than it will be. */
  get picturesComing(): boolean { return this.house.coming; }
  /** The night's strength now, for tests. */
  get glow(): number { return this.night; }

  dispose() {
    this.setGround(null, 0);
    this.fadeMap.dispose();
    this.house.dispose();
    disposeObject(this.root);
  }
}
