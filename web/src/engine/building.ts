/**
 * The building around the home (docs/BUILDING.md "How it is drawn"): a clean massing model, walls with a row of
 * windows on every floor and a roof, the home's own floor as accent glass with the rooms glowing inside, and the
 * navy ground (docs/TOUR.md "How the pages take it on") with its photo from above. A dozen draw calls, no shadows; `setFade` runs the fly-in's fade.
 */
import * as THREE from 'three';
import type { Building, LayoutRoom } from '../../../shared/contract';
import type { GroundPhoto } from '../lib/aerial';
import { buildingHeights, enuToPlan, homeMiddle, windowBays, type P2 } from '../lib/building';
import { buildBuildingGrid, buildPlate } from './blueprint';
import { disposeObject } from './build';

const ACCENT = '#4d9bff';
/** Window texture: one bay by one floor, 32 px. The window sits between these rows and columns. */
const TEX = 32;
const WINDOW_COLS: P2 = [9, 23];
const WINDOW_ROWS: P2 = [8, 25];
/** Paler sky-lit glass by day; the emissive map lights the same windows at night. */
const WALL_RGB = [222, 214, 202];
const GLASS_RGB = [70, 82, 96];

function windowTexture(window: number[], wall: number[]): THREE.DataTexture {
  const data = new Uint8Array(TEX * TEX * 4);
  for (let y = 0; y < TEX; y++) for (let x = 0; x < TEX; x++) {
    const inside = x >= WINDOW_COLS[0] && x < WINDOW_COLS[1] && y >= WINDOW_ROWS[0] && y < WINDOW_ROWS[1];
    data.set([...(inside ? window : wall), 255], (y * TEX + x) * 4);
  }
  const t = new THREE.DataTexture(data, TEX, TEX);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** The walls of every ring between two heights, as one mesh: u counts window bays, v counts floors from the ground. */
function wallGeometry(rings: P2[][], y0: number, y1: number, ground: number, levelHeight: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], index: number[] = [];
  const v0 = (y0 - ground) / levelHeight, v1 = (y1 - ground) / levelHeight;
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const bays = windowBays(Math.hypot(b[0] - a[0], b[1] - a[1]));
    const k = pos.length / 3;
    pos.push(a[0], y0, a[1], b[0], y0, b[1], b[0], y1, b[1], a[0], y1, a[1]);
    uv.push(0, v0, bays, v0, bays, v1, 0, v1);
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** A flat lid over the outline (and its courtyards) at height y. */
function capGeometry(outer: P2[], holes: P2[][], y: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, -z)));
  shape.holes = holes.map((h) => new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

/** A pitched roof's sides: the outline drawn up to a small copy of itself round its middle (returned for the lid). */
function pitchedSides(ring: P2[], eaves: number, top: number): { sides: THREE.BufferGeometry; ridge: P2[] } {
  const c: P2 = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const ridge = ring.map((p): P2 => [c[0] + (p[0] - c[0]) * 0.2, c[1] + (p[1] - c[1]) * 0.2]);
  const pos: number[] = [], index: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length, k = pos.length / 3;
    pos.push(ring[i]![0], eaves, ring[i]![1], ring[j]![0], eaves, ring[j]![1], ridge[j]![0], top, ridge[j]![1], ridge[i]![0], top, ridge[i]![1]);
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  sides.setIndex(index);
  sides.computeVertexNormals();
  return { sides, ridge };
}

function outline(rings: P2[][], y: number): THREE.BufferGeometry {
  const pts: number[] = [];
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    pts.push(a[0], y, a[1], b[0], y, b[1]);
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
}

const smooth = (a: number, b: number, s: number) => {
  const t = Math.min(1, Math.max(0, (s - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const fading = <T extends THREE.Material>(m: T): T => { m.transparent = true; return m; };

/** What the fly-in fades: the floors above go first, then the home's floor, the floors below and the ground. */
type Fades = { above: THREE.Material[]; rest: { m: THREE.Material; full: number }[] };

export class BuildingView {
  readonly root = new THREE.Group();
  /** What a tap goes inside by: the home's glass floor and the glowing rooms. */
  readonly pickables: THREE.Object3D[] = [];
  readonly bounds: THREE.Box3;
  /** How far the ground reaches from the building, metres: the camera's far plane follows it. */
  readonly groundRadius: number;
  private readonly fades: Fades = { above: [], rest: [] };
  private readonly walls: THREE.MeshStandardMaterial[] = [];
  private readonly textures: THREE.Texture[];
  private readonly heights: ReturnType<typeof buildingHeights>;
  private readonly rings: P2[][];
  /** The middle of the rooms on the plan. */
  private readonly home: P2;
  private photo: THREE.Mesh | null = null;

  constructor(private readonly building: Building, rooms: LayoutRoom[], private readonly anisotropy: number) {
    this.root.name = 'building';
    const b = building;
    const h = this.heights = buildingHeights(b);
    const rings = this.rings = [b.footprint, ...(b.holes ?? [])];
    const day = windowTexture(GLASS_RGB, WALL_RGB);
    const night = windowTexture([255, 255, 255], [0, 0, 0]);
    for (const t of [day, night]) t.anisotropy = anisotropy;
    this.textures = [day, night];
    const wallMat = () => {
      const m = fading(new THREE.MeshStandardMaterial({
        map: day, emissiveMap: night, emissive: '#ffcf8a', emissiveIntensity: 0, roughness: 0.92, side: THREE.DoubleSide,
      }));
      this.walls.push(m);
      return m;
    };
    const add = <T extends THREE.Object3D>(o: T, name: string): T => {
      o.name = name;
      this.root.add(o);
      return o;
    };

    if (h.below) {
      const m = wallMat();
      this.fades.rest.push({ m, full: 1 });
      add(new THREE.Mesh(wallGeometry(rings, h.below[0], h.below[1], h.ground, b.levelHeight), m), 'below');
    }
    const glass = fading(new THREE.MeshStandardMaterial({
      color: ACCENT, map: day, roughness: 0.2, side: THREE.DoubleSide, depthWrite: false, opacity: 0.45,
    }));
    this.fades.rest.push({ m: glass, full: 0.45 });
    const band = add(new THREE.Mesh(wallGeometry(rings, h.home[0], h.home[1], h.ground, b.levelHeight), glass), 'home-floor');
    const line = fading(new THREE.LineBasicMaterial({ color: ACCENT }));
    this.fades.rest.push({ m: line, full: 1 });
    add(new THREE.LineSegments(outline(rings, h.home[0] + 0.01), line), 'home-floor-base');
    add(new THREE.LineSegments(outline(rings, h.home[1]), line), 'home-floor-top');

    const glow = fading(new THREE.MeshStandardMaterial({ color: ACCENT, emissive: ACCENT, emissiveIntensity: 0.55, roughness: 0.6 }));
    this.fades.rest.push({ m: glow, full: 1 });
    const blockHeight = b.levelHeight - 0.5;
    for (const r of rooms) {
      const pts = (r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      if (pts.length < 3) continue;
      const geo = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: blockHeight, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      this.pickables.push(add(new THREE.Mesh(geo, glow), `home:${r.id}`));
    }
    this.pickables.push(band);
    for (const o of this.pickables) o.userData = { kind: 'building-home' };

    if (h.above) {
      const m = wallMat();
      this.fades.above.push(m);
      add(new THREE.Mesh(wallGeometry(rings, h.above[0], h.above[1], h.ground, b.levelHeight), m), 'above');
    }
    // The roof is above the home even on the top floor: it goes first.
    const roofMat = fading(new THREE.MeshStandardMaterial({ color: '#6f675e', roughness: 0.95, side: THREE.DoubleSide }));
    this.fades.above.push(roofMat);
    if (b.roof === 'pitched' && !b.holes?.length) {
      const { sides, ridge } = pitchedSides(b.footprint, h.eaves, h.top);
      add(new THREE.Mesh(sides, roofMat), 'roof');
      add(new THREE.Mesh(capGeometry(ridge, [], h.top), roofMat), 'roof-top');
    } else {
      add(new THREE.Mesh(capGeometry(b.footprint, b.holes ?? [], h.eaves), roofMat), 'roof');
    }

    this.bounds = new THREE.Box3();
    for (const [x, z] of b.footprint) this.bounds.expandByPoint(new THREE.Vector3(x, h.ground, z)).expandByPoint(new THREE.Vector3(x, h.top, z));
    const size = this.bounds.getSize(new THREE.Vector3());
    this.groundRadius = Math.max(80, Math.hypot(size.x, size.z) * 1.6);
    // The ground is the app's navy (docs/TOUR.md "How the pages take it on"): a plate whose rim fades into the page,
    // with a faint 5 m grid round the building. Neither writes depth, so the photo from above simply lies on top.
    const mid = this.bounds.getCenter(new THREE.Vector3());
    const ground = add(buildPlate(this.groundRadius, h.ground - 0.03), 'ground');
    ground.position.x = mid.x;
    ground.position.z = mid.z;
    const grid = add(buildBuildingGrid({ minX: this.bounds.min.x, maxX: this.bounds.max.x, minZ: this.bounds.min.z, maxZ: this.bounds.max.z }, h.ground - 0.025), 'building-grid');
    for (const o of [ground, grid]) this.fades.rest.push({ m: (o as THREE.Mesh).material as THREE.Material, full: 1 });
    this.home = homeMiddle(rooms);
  }

  /**
   * Where the home's floor shows on the outside, looking from `from` (the camera): the middle of the glass band on
   * the first wall between the home and that side. Where the Your home button sits, and what a tap there meets.
   */
  facadeToward(from: THREE.Vector3): THREE.Vector3 {
    const [mx, mz] = this.home;
    const y = (this.heights.home[0] + this.heights.home[1]) / 2;
    const len = Math.hypot(from.x - mx, from.z - mz);
    const dx = (from.x - mx) / len, dz = (from.z - mz) / len;
    let best = Infinity;
    if (len > 1e-6) for (const ring of this.rings) for (let i = 0; i < ring.length; i++) {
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

  /** The photo from above, pinned at the building's origin and turned by north; null takes it away. */
  setGround(photo: GroundPhoto | null, northDeg: number) {
    if (this.photo) {
      this.root.remove(this.photo);
      const m = this.photo.material as THREE.MeshStandardMaterial;
      this.fades.rest = this.fades.rest.filter((f) => f.m !== m);
      m.map?.dispose();
      disposeObject(this.photo);
      this.photo = null;
    }
    if (!photo) return;
    const tex = new THREE.CanvasTexture(photo.image);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.anisotropy;
    const mat = fading(new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
    this.fades.rest.push({ m: mat, full: 1 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(photo.east - photo.west, photo.north - photo.south), mat);
    mesh.name = 'ground-photo';
    mesh.rotation.set(-Math.PI / 2, 0, 0, 'YXZ');
    mesh.rotation.y = (-northDeg * Math.PI) / 180;
    const c = enuToPlan([(photo.west + photo.east) / 2, (photo.south + photo.north) / 2], northDeg, this.building.origin);
    mesh.position.set(c[0], this.heights.ground - 0.02, c[1]);
    this.photo = mesh;
    this.root.add(mesh);
    this.setFade(this.fade);
  }

  private fade = 1;
  /** 1: the whole building shows; 0: nothing does. */
  setFade(s: number) {
    this.fade = s;
    const above = smooth(0.4, 1, s), rest = smooth(0, 0.6, s);
    for (const m of this.fades.above) m.opacity = above;
    for (const { m, full } of this.fades.rest) m.opacity = rest * full;
    this.root.visible = s > 0.001;
  }

  /** The windows' glow, 0 by day .. 1 at night. */
  setGlow(g: number) {
    for (const m of this.walls) m.emissiveIntensity = g;
  }

  dispose() {
    this.setGround(null, 0);
    for (const t of this.textures) t.dispose();
    disposeObject(this.root);
  }
}
