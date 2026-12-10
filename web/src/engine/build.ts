import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Fixture, Furniture, HomeLayout, LayoutRoom, Wall } from '../../../shared/contract';

export const WALL_HEIGHT = 2.5;
/**
 * Layer of shadow-only stand-ins: only the sun's shadow camera sees it, so they block sunlight
 * but are never drawn and never picked (the main camera and the raycaster see layer 0 only).
 */
export const SHADOW_LAYER = 1;
const DEG = Math.PI / 180;

// ---------- materials (one palette, shared) ----------

const std = (color: string, roughness = 0.8, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, ...extra });

export const M = {
  plaster: std('#ebe4da', 0.92),
  plasterOuter: std('#d9d0c4', 0.95),
  wallCap: std('#3a322c', 0.9),
  slab: std('#2a2420', 0.95),
  wood: std('#9a6a45', 0.62),
  woodDark: std('#5e4030', 0.6),
  woodLight: std('#c9a27e', 0.6),
  tile: std('#d6d0c6', 0.4),
  carpet: std('#b7a993', 1),
  stone: std('#a89d8f', 0.75),
  fabric: std('#8e8578', 1),
  fabricWarm: std('#b27e5c', 1),
  fabricLight: std('#e6dfd3', 1),
  linen: std('#f1ece3', 1),
  rug: std('#7d6b5a', 1),
  metal: std('#2b2b2b', 0.35, { metalness: 0.6 }),
  brass: std('#b08a52', 0.35, { metalness: 0.8 }),
  ceramic: std('#f4f2ee', 0.2),
  counterTop: std('#e8e4dc', 0.3),
  cabinet: std('#cfc3b1', 0.7),
  screen: std('#0c0c0e', 0.25, { metalness: 0.2 }),
  leaf: std('#4f6b3a', 0.85),
  leafDark: std('#3c5530', 0.85),
  pot: std('#a46e4f', 0.9),
  glass: new THREE.MeshStandardMaterial({ color: '#a8c3cf', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false }),
  water: std('#dfe9ec', 0.1),
  shade: std('#e9dfcf', 0.7, { side: THREE.DoubleSide }),
  neutral: std('#c4b9aa', 0.85),
  neutralBase: std('#5a4d42', 0.9),
  /** Shadow-only stand-ins (SHADOW_LAYER): never drawn, only their depth matters. */
  shadowOnly: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
};

const FLOOR: Record<NonNullable<LayoutRoom['floor']>, THREE.Material> = {
  wood: M.wood, tile: M.tile, carpet: M.carpet, stone: M.stone,
};

/** Materials that live for the whole app and are reused by every build: never disposed per edit. */
const SHARED = new Set<THREE.Material>(Object.values(M));

const bookMaterials = new Map<string, THREE.MeshStandardMaterial>();
function bookMaterial(color: string) {
  let m = bookMaterials.get(color);
  if (!m) { m = std(color, 0.9); bookMaterials.set(color, m); SHARED.add(m); }
  return m;
}

export function isSharedMaterial(m: THREE.Material) {
  return SHARED.has(m);
}

/**
 * Frees what a built object owns on the GPU: every geometry and every material made for it alone.
 * The shared palette stays (the next build uses it again); textures are shared and stay too.
 */
export function disposeObject(o: THREE.Object3D) {
  // Shadow stand-ins share their geometry with the drawn piece: free each thing once.
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry) geos.add(m.geometry);
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    for (const x of Array.isArray(mat) ? mat : [mat]) if (!SHARED.has(x)) mats.add(x);
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
}

/** A shadow-only twin of a geometry: blocks the sun, is never drawn and never picked. */
export function shadowCaster(geo: THREE.BufferGeometry): THREE.Mesh {
  const m = new THREE.Mesh(geo, M.shadowOnly);
  m.castShadow = true;
  m.receiveShadow = false;
  m.layers.set(SHADOW_LAYER);
  m.raycast = () => {};
  m.userData = { decor: true, shadowOnly: true };
  return m;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const finitePoint = (p: unknown): p is [number, number] =>
  Array.isArray(p) && p.length >= 2 && finite(p[0]) && finite(p[1]);

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, cast = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

/** Builders subtract fixed amounts from the item's size, so very small items must not go negative. */
const rbox = (w: number, h: number, d: number, r = 0.03) => {
  const W = Math.max(w, 0.004), H = Math.max(h, 0.004), D = Math.max(d, 0.004);
  return new RoundedBoxGeometry(W, H, D, 3, Math.max(0, Math.min(r, W / 2 - 1e-3, H / 2 - 1e-3, D / 2 - 1e-3)));
};

/** A rounded box whose bottom sits at y. */
function block(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, r = 0.03) {
  const m = mesh(rbox(w, h, d, r), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}

// ---------- floors ----------

export function buildFloors(layout: HomeLayout) {
  const group = new THREE.Group();
  group.name = 'floors';
  for (const room of layout.rooms) {
    // A room still being drawn (or a broken one) has no floor yet; it must not break the rest.
    const pts = (room.polygon ?? []).filter(finitePoint);
    if (pts.length < 3) continue;
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const m = mesh(geo, FLOOR[room.floor ?? 'wood'], false);
    m.position.y = -0.04;
    m.userData = { kind: 'room', id: room.id };
    m.name = `floor:${room.id}`;
    group.add(m);
  }
  // The slab the apartment sits on (none for an empty plan).
  const box = new THREE.Box3().setFromObject(group);
  if (box.isEmpty()) return group;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const slab = mesh(new THREE.BoxGeometry(size.x + 0.5, 0.3, size.z + 0.5), M.slab, false);
  slab.position.set(center.x, -0.19, center.z);
  slab.name = 'slab';
  group.add(slab);
  return group;
}

/** Size of the area an empty plan shows, in metres (centred on the origin). */
export const EMPTY_AREA = 10;

/** A faint 10 x 10 m grid with 1 m squares: what the 3D view shows before anything is drawn. */
export function buildGridHint() {
  const grid = new THREE.GridHelper(EMPTY_AREA, EMPTY_AREA, '#8a7560', '#4a3f36');
  const mats = Array.isArray(grid.material) ? grid.material : [grid.material];
  for (const m of mats) { m.transparent = true; m.opacity = 0.55; m.depthWrite = false; }
  grid.position.y = 0.002;
  grid.name = 'grid-hint';
  grid.raycast = () => {};
  return grid;
}

// ---------- walls ----------

/**
 * Walls with their openings. The drawn pieces cast no shadow: the dollhouse cut lowers the walls
 * that face the camera, and sunlight must not pour in over them. buildWallShadows makes the
 * full-height shadow-only twins that block the sun instead.
 */
export function buildWalls(walls: Wall[]) {
  const group = new THREE.Group();
  group.name = 'walls';
  let cx = 0, cz = 0;
  // A wall being drawn can have both ends on one point: it has no direction and nothing to draw.
  const valid = walls.filter((w) => finitePoint(w.a) && finitePoint(w.b) && Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) > 1e-3);
  for (const w of valid) { cx += (w.a[0] + w.b[0]) / 2; cz += (w.a[1] + w.b[1]) / 2; }
  cx /= Math.max(1, valid.length); cz /= Math.max(1, valid.length);
  for (const w of valid) {
    const [ax, az] = w.a;
    const [bx, bz] = w.b;
    const len = Math.hypot(bx - ax, bz - az);
    const t = finite(w.thickness) && w.thickness > 0 ? w.thickness : 0.12;
    const h = finite(w.height) && w.height > 0 ? w.height : WALL_HEIGHT;
    const exterior = t >= 0.18;
    const angle = Math.atan2(-(bz - az), bx - ax);
    const wall = new THREE.Group();
    wall.position.set(ax, 0, az);
    wall.rotation.y = angle;
    // Outward normal, so the engine can cut away walls that face the camera.
    let nx = (bz - az) / len, nz = -(bx - ax) / len;
    const mx = (ax + bx) / 2 - cx, mz = (az + bz) / 2 - cz;
    if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
    wall.userData = { wall: true, exterior, nx, nz };

    const openings = (w.openings ?? [])
      .filter((o) => finite(o.at) && finite(o.width) && o.width > 0)
      .sort((p, q) => p.at - q.at);
    const pieces: { x0: number; x1: number; y0: number; y1: number }[] = [];
    let cursor = -t / 2;
    for (const o of openings) {
      const x0 = o.at - o.width / 2;
      const x1 = o.at + o.width / 2;
      if (x0 > cursor) pieces.push({ x0: cursor, x1: x0, y0: 0, y1: h });
      const head = o.head ?? (o.kind === 'door' ? 2.1 : 2.15);
      pieces.push({ x0, x1, y0: head, y1: h });
      if (o.kind === 'window') {
        const sill = o.sill ?? 0.45;
        pieces.push({ x0, x1, y0: 0, y1: sill });
        if (head - sill > 0.01) {
          const glass = mesh(new THREE.BoxGeometry(o.width, head - sill, 0.02), M.glass, false);
          glass.position.set(o.at, (head + sill) / 2, 0);
          glass.castShadow = false;
          wall.add(glass);
        }
        const frame = mesh(new THREE.BoxGeometry(o.width, 0.04, t + 0.04), M.woodLight, false);
        frame.position.set(o.at, sill + 0.02, 0);
        wall.add(frame);
      }
      cursor = Math.max(cursor, x1);
    }
    if (cursor < len + t / 2) pieces.push({ x0: cursor, x1: len + t / 2, y0: 0, y1: h });

    for (const p of pieces) {
      const pw = p.x1 - p.x0;
      const ph = p.y1 - p.y0;
      if (pw <= 0.001 || ph <= 0.001) continue;
      const m = mesh(new THREE.BoxGeometry(pw, ph, t), exterior ? M.plasterOuter : M.plaster, false);
      m.position.set((p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2, 0);
      m.userData = { wallPiece: true };
      wall.add(m);
      if (p.y1 >= h - 1e-3) {
        const cap = mesh(new THREE.BoxGeometry(pw, 0.012, t + 0.002), M.wallCap, false);
        cap.position.set((p.x0 + p.x1) / 2, h + 0.006, 0);
        wall.add(cap);
      }
    }
    group.add(wall);
  }
  return group;
}

/**
 * Full-height shadow-only twins of every solid wall piece built by buildWalls, so the sun enters
 * only through the openings whatever the dollhouse cut does to the drawn walls. Window glass has
 * no twin: it lets the sun through. The twins share the walls' geometry: the walls own it, so
 * dropping this group must not free it (see releaseWallShadows).
 */
export function buildWallShadows(walls: THREE.Group) {
  const group = new THREE.Group();
  group.name = 'wall-shadows';
  group.userData = { shadowOnly: true };
  for (const wall of walls.children) {
    if (!wall.userData.wall) continue;
    const twin = new THREE.Group();
    twin.position.copy(wall.position);
    twin.rotation.copy(wall.rotation);
    for (const piece of wall.children) {
      if (!piece.userData.wallPiece) continue;
      const c = shadowCaster((piece as THREE.Mesh).geometry);
      c.position.copy(piece.position);
      twin.add(c);
    }
    if (twin.children.length) group.add(twin);
  }
  return group;
}

/** The tallest wall of a plan (the default height when it has none), metres. */
export function wallTop(walls: Wall[]): number {
  let top = 0;
  for (const w of walls) {
    if (!finitePoint(w.a) || !finitePoint(w.b) || Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) <= 1e-3) continue;
    top = Math.max(top, finite(w.height) && w.height > 0 ? w.height : WALL_HEIGHT);
  }
  return top;
}

/** Rooms open to the sky: no roof over them. */
const OPEN_AIR = new Set<LayoutRoom['archetype']>(['balcony']);

/**
 * A shadow-only lid over every indoor room at the top of the walls. The model has no ceiling
 * (it is a dollhouse seen from above), but a real sun must not shine in from above: with the lid
 * it comes in through the window openings only. Empty without walls (nothing to hold it up).
 */
export function buildShadowRoof(rooms: LayoutRoom[], walls: Wall[]) {
  const group = new THREE.Group();
  group.name = 'shadow-roof';
  group.userData = { shadowOnly: true };
  const top = wallTop(walls);
  if (top <= 0) return group;
  for (const room of rooms) {
    if (OPEN_AIR.has(room.archetype)) continue;
    const pts = (room.polygon ?? []).filter(finitePoint);
    if (pts.length < 3) continue;
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const lid = shadowCaster(geo);
    lid.position.y = top;
    lid.name = `roof:${room.id}`;
    group.add(lid);
  }
  return group;
}

// ---------- furniture ----------

type Builder = (w: number, h: number, d: number) => THREE.Object3D;

const legs = (g: THREE.Group, w: number, d: number, h: number, mat = M.woodDark, inset = 0.06, r = 0.022) => {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const leg = mesh(new THREE.CylinderGeometry(r, r * 0.8, h, 10), mat);
    leg.position.set(sx * (w / 2 - inset), h / 2, sz * (d / 2 - inset));
    g.add(leg);
  }
};

const FURNITURE: Record<string, Builder> = {
  rug: (w, _h, d) => {
    const m = mesh(new THREE.BoxGeometry(w, 0.012, d), M.rug, false);
    m.position.y = 0.006;
    return m;
  },
  sofa: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, 0.42, d, M.fabric, 0, 0.06, 0, 0.06));
    g.add(block(w, h - 0.06, 0.2, M.fabric, 0, 0.06, -d / 2 + 0.1, 0.08));
    for (const s of [-1, 1]) g.add(block(0.18, 0.62, d, M.fabric, s * (w / 2 - 0.09), 0.06, 0, 0.07));
    const n = w > 1.9 ? 3 : 2;
    const cw = (w - 0.36) / n;
    for (let i = 0; i < n; i++) g.add(block(cw - 0.03, 0.14, d - 0.28, M.fabricLight, -w / 2 + 0.18 + cw * (i + 0.5), 0.48, 0.07, 0.06));
    legs(g, w, d, 0.06, M.woodDark, 0.08, 0.02);
    return g;
  },
  armchair: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, 0.4, d, M.fabricWarm, 0, 0.08, 0, 0.08));
    g.add(block(w, h - 0.08, 0.18, M.fabricWarm, 0, 0.08, -d / 2 + 0.09, 0.08));
    for (const s of [-1, 1]) g.add(block(0.14, 0.58, d, M.fabricWarm, s * (w / 2 - 0.07), 0.08, 0, 0.06));
    legs(g, w, d, 0.08, M.woodDark, 0.08, 0.02);
    return g;
  },
  coffee_table: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, 0.04, d, M.woodLight, 0, h - 0.04, 0, 0.015));
    g.add(block(w - 0.1, 0.02, d - 0.1, M.woodLight, 0, 0.12, 0, 0.01));
    legs(g, w, d, h - 0.04, M.woodLight, 0.05, 0.018);
    return g;
  },
  dining_table: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, 0.045, d, M.woodDark, 0, h - 0.045, 0, 0.015));
    legs(g, w, d, h - 0.045, M.woodDark, 0.08, 0.025);
    const chairs = Math.max(2, Math.round(w / 0.6));
    for (let i = 0; i < chairs; i++) {
      for (const s of [-1, 1]) {
        const c = FURNITURE.chair!(0.44, 0.82, 0.46);
        c.position.set(-w / 2 + (w / chairs) * (i + 0.5), 0, s * (d / 2 + 0.22));
        c.rotation.y = s > 0 ? Math.PI : 0;
        g.add(c);
      }
    }
    return g;
  },
  chair: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, 0.04, d, M.woodDark, 0, 0.44, 0, 0.012));
    g.add(block(w, h - 0.48, 0.03, M.woodDark, 0, 0.48, -d / 2 + 0.015, 0.012));
    legs(g, w, d, 0.44, M.woodDark, 0.03, 0.014);
    return g;
  },
  tv_console: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, h - 0.08, d, M.woodLight, 0, 0.08, 0, 0.02));
    for (let i = 1; i < 3; i++) {
      const line = mesh(new THREE.BoxGeometry(0.004, h - 0.14, 0.004), M.woodDark, false);
      line.position.set(-w / 2 + (w / 3) * i, 0.08 + (h - 0.08) / 2, d / 2 + 0.001);
      g.add(line);
    }
    legs(g, w, d, 0.08, M.metal, 0.06, 0.012);
    return g;
  },
  tv: (w, h, d) => {
    const g = new THREE.Group();
    const m = mesh(new THREE.BoxGeometry(w, h, d), M.screen);
    m.position.y = 0;
    g.add(m);
    return g;
  },
  bookshelf: (w, h, d) => {
    const g = new THREE.Group();
    for (const s of [-1, 1]) g.add(block(0.03, h, d, M.woodDark, s * (w / 2 - 0.015), 0, 0, 0.005));
    const shelves = Math.round(h / 0.38);
    const colors = ['#8b4a36', '#3f5a6b', '#c2a477', '#5b6b4a', '#d9cfbf', '#6e3b3b'];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i <= shelves; i++) {
      const y = (h / shelves) * i;
      g.add(block(w - 0.06, 0.025, d, M.woodDark, 0, Math.min(y, h - 0.025), 0, 0.005));
      if (i === shelves) continue;
      let x = -w / 2 + 0.06;
      while (x < w / 2 - 0.12) {
        const bw = 0.03 + rnd() * 0.04;
        const bh = 0.2 + rnd() * 0.1;
        if (rnd() > 0.82) { x += 0.12; continue; }
        const mat = bookMaterial(colors[Math.floor(rnd() * colors.length)]!);
        g.add(block(bw, bh, d * 0.75, mat, x + bw / 2, y + 0.025, 0, 0.004));
        x += bw + 0.004;
      }
    }
    return g;
  },
  plant: (w, h) => {
    const g = new THREE.Group();
    const pot = mesh(new THREE.CylinderGeometry(w * 0.32, w * 0.25, h * 0.28, 20), M.pot);
    pot.position.y = h * 0.14;
    g.add(pot);
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 9; i++) {
      const r = w * (0.18 + rnd() * 0.16);
      const leaf = mesh(new THREE.IcosahedronGeometry(r, 1), rnd() > 0.5 ? M.leaf : M.leafDark);
      const a = rnd() * Math.PI * 2;
      leaf.position.set(Math.cos(a) * w * 0.18, h * (0.45 + rnd() * 0.5), Math.sin(a) * w * 0.18);
      leaf.scale.y = 1.25;
      g.add(leaf);
    }
    return g;
  },
  counter: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, h - 0.04, d - 0.02, M.cabinet, 0, 0, 0.01, 0.01));
    g.add(block(w + 0.02, 0.04, d, M.counterTop, 0, h - 0.04, 0, 0.008));
    const upper = block(w, 0.7, 0.34, M.cabinet, 0, 1.5, -d / 2 + 0.17, 0.01);
    g.add(upper);
    const sink = mesh(new THREE.BoxGeometry(0.5, 0.02, 0.36), M.metal, false);
    sink.position.set(w * 0.18, h + 0.001, 0.04);
    g.add(sink);
    return g;
  },
  island: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w - 0.06, h - 0.04, d - 0.1, M.woodDark, 0, 0, 0, 0.01));
    g.add(block(w, 0.04, d, M.counterTop, 0, h - 0.04, 0, 0.008));
    return g;
  },
  fridge: (w, h, d) => block(w, h, d, M.ceramic, 0, 0, 0, 0.03),
  bench: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, 0.05, d, M.woodLight, 0, h - 0.05, 0, 0.012));
    legs(g, w, d, h - 0.05, M.metal, 0.04, 0.012);
    return g;
  },
  bed: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w + 0.08, 0.28, d + 0.04, M.woodLight, 0, 0, 0, 0.02));
    g.add(block(w, 0.2, d - 0.04, M.linen, 0, 0.28, 0.02, 0.06));
    g.add(block(w + 0.08, 0.95, 0.08, M.fabric, 0, 0, d / 2 + 0.02, 0.03));
    for (const s of [-1, 1]) g.add(block(w / 2 - 0.12, 0.12, 0.36, M.fabricLight, s * (w / 4), h - 0.08, d / 2 - 0.26, 0.05));
    g.add(block(w + 0.02, 0.06, d * 0.62, M.fabricWarm, 0, h - 0.07, -d * 0.18, 0.03));
    return g;
  },
  nightstand: (w, h, d) => block(w, h, d, M.woodLight, 0, 0, 0, 0.02),
  wardrobe: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, h, d, M.cabinet, 0, 0, 0, 0.015));
    const line = mesh(new THREE.BoxGeometry(0.004, h - 0.1, 0.004), M.woodDark, false);
    line.position.set(0, h / 2, d / 2 + 0.002);
    g.add(line);
    return g;
  },
  desk: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, 0.035, d, M.woodLight, 0, h - 0.035, 0, 0.01));
    legs(g, w, d, h - 0.035, M.metal, 0.04, 0.014);
    const screen = mesh(new THREE.BoxGeometry(0.62, 0.36, 0.02), M.screen);
    screen.position.set(-0.15, h + 0.3, d / 2 - 0.15);
    g.add(screen);
    return g;
  },
  bathtub: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, h, d, M.ceramic, 0, 0, 0, 0.08));
    const water = mesh(new THREE.BoxGeometry(w - 0.16, 0.01, d - 0.16), M.water, false);
    water.position.y = h - 0.06;
    g.add(water);
    return g;
  },
  sink: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, h - 0.12, d, M.woodLight, 0, 0, 0, 0.015));
    g.add(block(w, 0.12, d, M.ceramic, 0, h - 0.12, 0, 0.03));
    return g;
  },
  toilet: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w * 0.8, h, d * 0.7, M.ceramic, 0, 0, 0.05, 0.08));
    g.add(block(w, 0.3, 0.16, M.ceramic, 0, h - 0.05, -d / 2 + 0.08, 0.04));
    return g;
  },
};

const sizeOr = (v: unknown, d: number) => (finite(v) && v > 0 ? Math.min(v, 50) : d);

/** Anything the catalogue does not know: a plain box on a slim recessed plinth, so it still reads as an object. */
function neutralBox(w: number, h: number, d: number) {
  const g = new THREE.Group();
  const base = Math.min(0.05, h * 0.15);
  g.add(block(Math.max(w - 0.04, w * 0.85), base, Math.max(d - 0.04, d * 0.85), M.neutralBase, 0, 0, 0, 0.005));
  g.add(block(w, h - base, d, M.neutral, 0, base, 0, 0.025));
  return g;
}

/** Whether the catalogue has a drawing for this kind (unknown kinds draw as a neutral box). */
export function knownFurnitureKind(kind: string) {
  return Object.prototype.hasOwnProperty.call(FURNITURE, kind);
}

/** One piece of furniture, placed and turned, tagged for picking. */
export function buildFurnitureItem(f: Furniture): THREE.Object3D {
  const w = sizeOr(f.size?.[0], 0.6), h = sizeOr(f.size?.[1], 0.6), d = sizeOr(f.size?.[2], 0.6);
  // Own keys only: a kind like "constructor" must not reach Object.prototype.
  const obj = knownFurnitureKind(f.kind) ? FURNITURE[f.kind]!(w, h, d) : neutralBox(w, h, d);
  placeFurniture(obj, f);
  obj.userData = { kind: 'furniture', id: f.id, roomId: f.roomId };
  obj.name = `furniture:${f.id}`;
  return obj;
}

/** Moves and turns an already built piece to where the layout says it is. */
export function placeFurniture(obj: THREE.Object3D, f: Furniture) {
  const [x, y, z] = f.position;
  obj.position.set(finite(x) ? x : 0, finite(y) ? y : 0, finite(z) ? z : 0);
  obj.rotation.y = (finite(f.rotation) ? f.rotation : 0) * DEG;
}

export function buildFurniture(items: Furniture[]) {
  const group = new THREE.Group();
  group.name = 'furniture';
  for (const f of items) group.add(buildFurnitureItem(f));
  return group;
}

// ---------- fixtures ----------

export type FixtureView = {
  fixture: Fixture;
  group: THREE.Group;
  emitters: THREE.MeshStandardMaterial[];
  light: THREE.PointLight | null;
  pool: THREE.Mesh;
  /** World position the light comes from (for anchors and the point light). */
  source: THREE.Vector3;
  /** Last intensity asked of the lamp (0..1); the engine's tween bookkeeping. */
  userIntensity?: number;
  userColor?: THREE.Color;
};

/** Where the light leaves the lamp, relative to the fixture's position. */
export function sourceOffset(kind: Fixture['kind']): number {
  switch (kind) {
    case 'ceiling': return -0.08;
    case 'spot': return -0.06;
    case 'pendant': return -0.12;
    case 'floor_lamp': return 1.5;
    case 'table_lamp': return 0.34;
    case 'strip': return 0;
    default: return 0;
  }
}

let poolTexture: THREE.Texture | null = null;
function getPoolTexture() {
  if (poolTexture) return poolTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  poolTexture = new THREE.CanvasTexture(c);
  poolTexture.colorSpace = THREE.SRGBColorSpace;
  return poolTexture;
}

const emissive = () => new THREE.MeshStandardMaterial({
  color: '#f3ede3', emissive: new THREE.Color('#000000'), emissiveIntensity: 1, roughness: 0.6,
});

export function buildFixture(f: Fixture, withLight: boolean): FixtureView {
  const group = new THREE.Group();
  group.position.set(...f.position);
  group.userData = { kind: 'fixture', id: f.id };
  const emitters: THREE.MeshStandardMaterial[] = [];
  const glow = emissive();
  emitters.push(glow);
  const y0 = sourceOffset(f.kind);

  switch (f.kind) {
    case 'ceiling': {
      const disc = mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.05, 32), glow, false);
      group.add(disc);
      break;
    }
    case 'spot': {
      const can = mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 20), glow, false);
      group.add(can);
      break;
    }
    case 'pendant': {
      const drop = Math.max(0.02, WALL_HEIGHT - f.position[1]);
      const cord = mesh(new THREE.CylinderGeometry(0.004, 0.004, drop, 6), M.metal, false);
      cord.position.y = drop / 2;
      group.add(cord);
      const shade = mesh(new THREE.SphereGeometry(0.26, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), M.shade);
      shade.scale.y = 0.6;
      group.add(shade);
      const bulb = mesh(new THREE.SphereGeometry(0.06, 16, 12), glow, false);
      bulb.position.y = -0.06;
      group.add(bulb);
      break;
    }
    case 'floor_lamp': {
      group.add(block(0.3, 0.025, 0.3, M.metal, 0, 0, 0, 0.012));
      const pole = mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.45, 8), M.brass);
      pole.position.y = 0.73;
      group.add(pole);
      const shade = mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.32, 32, 1, true), glow);
      shade.position.y = 1.5;
      group.add(shade);
      break;
    }
    case 'table_lamp': {
      const body = mesh(new THREE.SphereGeometry(0.09, 20, 14), M.ceramic);
      body.position.y = 0.1;
      group.add(body);
      const shade = mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.18, 28, 1, true), glow);
      shade.position.y = 0.32;
      group.add(shade);
      break;
    }
    case 'strip': {
      const bar = mesh(new THREE.BoxGeometry(1.4, 0.015, 0.02), glow, false);
      group.add(bar);
      break;
    }
    default: {
      const bulb = mesh(new THREE.SphereGeometry(0.07, 16, 12), glow, false);
      group.add(bulb);
    }
  }

  // A soft pool of light on the floor: cheap, readable from far, and the colour of the bulb.
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: getPoolTexture(), color: '#000000', transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    }),
  );
  pool.rotation.x = -Math.PI / 2;
  const size = f.kind === 'ceiling' ? 3.2 : f.kind === 'strip' ? 2.2 : f.kind === 'spot' ? 1.6 : 2.4;
  pool.scale.set(size, size, 1);
  pool.position.y = -f.position[1] + 0.012;
  pool.renderOrder = 2;
  // Decoration only. It lies just above the floor and reaches through walls, so if it were
  // pickable a floor tap near any lamp would select the lamp instead of the room.
  pool.raycast = () => {};
  pool.userData = { decor: true };
  group.add(pool);

  let light: THREE.PointLight | null = null;
  if (withLight) {
    light = new THREE.PointLight('#ffffff', 0, f.kind === 'ceiling' ? 7 : 5, 2);
    light.position.y = y0;
    light.castShadow = false;
    group.add(light);
  }

  const source = new THREE.Vector3(f.position[0], f.position[1] + y0, f.position[2]);
  return { fixture: f, group, emitters, light, pool, source };
}

export function pointInPolygon([x, z]: [number, number], poly: [number, number][]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!;
    const [xj, zj] = poly[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
