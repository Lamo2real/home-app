/**
 * The meshes of the 3D home: floors, walls with their openings, ceilings, furniture, lamps and the shadow-only
 * stand-ins (CONTRACT.md §5 HomeLayout; docs/LIGHT-TYPES.md, docs/LIVE-SUN.md, docs/WALK.md).
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Fixture, Furniture, HomeLayout, LayoutRoom, Shade, ShadeStyle, Wall } from '../../../shared/contract';
import { windowStencil } from './window-views';
import {
  FIXTURE_RANGES, SHADE_COLOR, SHADE_STYLES, chandelierRadius, lampKind, lengthRange, resolveFixture, type ResolvedFixture,
} from '../lib/catalog';
import { doorsOf, doorsOut, OUTSIDE_WALL } from '../lib/walk';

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
  ceiling: std('#f1ece5', 0.95),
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
  // Matte: a glossy screen caught each lamp as a hot spot (the owner wants no glints).
  screen: std('#0c0c0e', 0.92),
  leaf: std('#4f6b3a', 0.85),
  leafDark: std('#3c5530', 0.85),
  pot: std('#a46e4f', 0.9),
  // Window glass marks the stencil with its window's number where it is seen: that window's view draws only there
  // (window-views.ts). Each pane sets the number just before it is drawn (buildWalls).
  glass: new THREE.MeshStandardMaterial({
    color: '#a8c3cf', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false,
    stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  }),
  water: std('#dfe9ec', 0.1),
  mirror: std('#c9d3db', 0.08, { metalness: 0.9 }),
  /** Shower screens: clear, seen from both sides, and never in the way of light. */
  showerGlass: new THREE.MeshStandardMaterial({
    color: '#c4d8e0', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide,
    // One pass: three draws a see-through two-sided material twice and looks its program up again both times.
    forceSinglePass: true,
  }),
  appliance: std('#f2f1ee', 0.35),
  /** A sink's basin, a washer's round door: dark grey and rough, so with no reflections to show they read as a
   *  surface, never as a black hole in the model, and catch no glint (docs/TOUR.md "The real room"). */
  basin: std('#59616c', 0.85),
  shade: std('#e9dfcf', 0.7, { side: THREE.DoubleSide }),
  neutral: std('#c4b9aa', 0.85),
  neutralBase: std('#5a4d42', 0.9),
  /** Shadow-only stand-ins (SHADOW_LAYER): never drawn, only their depth matters. */
  shadowOnly: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
};

/**
 * A tile floor's pattern: 30 cm squares with a thin grey grout line and a faint step in tone from tile to tile, so a
 * tiled floor (a bathroom, a kitchen) reads as tiles and not as one flat colour. Made from numbers: no image file.
 * Floor UVs are plan metres (ExtrudeGeometry's caps), so `repeat` is tiles per metre.
 */
export const TILE_M = 0.3;
function tileTexture(): THREE.DataTexture {
  const N = 64, tiles = 2, grout = 2;
  const data = new Uint8Array(N * N * 4);
  const cell = N / tiles;
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const gx = x % cell, gy = y % cell;
      const line = gx < grout || gy < grout;
      // Each of the 2 × 2 tiles a little lighter or darker (a checker of ±4 %).
      const tone = ((Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0 ? 1 : 0.96);
      const v = Math.round(255 * (line ? 0.7 : tone));
      const i = (y * N + x) * 4;
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / (tiles * TILE_M), 1 / (tiles * TILE_M));
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
M.tile.map = tileTexture();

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

/** Marks a material that lives for the whole app (the tour's blueprint look, engine/blueprint.ts): never freed per edit. */
export function shareMaterial<T extends THREE.Material>(m: T): T {
  SHARED.add(m);
  return m;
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
function shadowCaster(geo: THREE.BufferGeometry): THREE.Mesh {
  const m = new THREE.Mesh(geo, M.shadowOnly);
  m.castShadow = true;
  m.receiveShadow = false;
  m.layers.set(SHADOW_LAYER);
  m.raycast = () => {};
  m.userData = { decor: true, shadowOnly: true };
  return m;
}

export const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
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

/** A seeded random number generator (Lehmer): the same furniture looks the same on every build. */
function seeded(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

/** A rounded box whose bottom sits at y. */
function block(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, r = 0.03) {
  const m = mesh(rbox(w, h, d, r), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}

// ---------- floors ----------

/** A room's corners; null for a room still being drawn (or a broken one): it has no floor yet. */
function roomPoints(room: LayoutRoom): [number, number][] | null {
  const pts = (room.polygon ?? []).filter(finitePoint);
  return pts.length < 3 ? null : pts;
}

/** A room's shape as a slab `depth` thick, from y = 0 up. */
function extrudedRoom(pts: [number, number][], depth: number) {
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export function buildFloors(rooms: LayoutRoom[]) {
  const group = new THREE.Group();
  group.name = 'floors';
  for (const room of rooms) {
    // A broken room must not break the rest.
    const pts = roomPoints(room);
    if (!pts) continue;
    const m = mesh(extrudedRoom(pts, 0.04), FLOOR[room.floor ?? 'wood'], false);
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
  const valid = walls.map((w, index) => ({ w, index })).filter(({ w }) => drawableWall(w));
  for (const { w } of valid) { cx += (w.a[0] + w.b[0]) / 2; cz += (w.a[1] + w.b[1]) / 2; }
  cx /= Math.max(1, valid.length); cz /= Math.max(1, valid.length);
  for (const { w, index } of valid) {
    const [ax, az] = w.a;
    const [bx, bz] = w.b;
    const len = Math.hypot(bx - ax, bz - az);
    const t = finite(w.thickness) && w.thickness > 0 ? w.thickness : 0.12;
    const h = wallHeight(w);
    const exterior = t >= OUTSIDE_WALL;
    const angle = Math.atan2(-(bz - az), bx - ax);
    const wall = new THREE.Group();
    wall.position.set(ax, 0, az);
    wall.rotation.y = angle;
    // Outward normal, so the engine can cut away walls that face the camera; `index` in the layout's walls, so a
    // click while walking can name the wall.
    let nx = (bz - az) / len, nz = -(bx - ax) / len;
    const mx = (ax + bx) / 2 - cx, mz = (az + bz) / 2 - cz;
    if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
    wall.userData = { wall: true, index, exterior, nx, nz };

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
          // Walking, a tap on the glass opens the window's views (docs/WINDOW-VIEWS.md "Where to find it").
          if (o.id) glass.userData = { kind: 'window', id: o.id };
          const stencil = o.id ? windowStencil(o.id) : 0;
          glass.onBeforeRender = () => { M.glass.stencilRef = stencil; };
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

/** A wall being drawn can have both ends on one point: it has no direction and nothing to draw. */
function drawableWall(w: Wall) {
  return finitePoint(w.a) && finitePoint(w.b) && Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) > 1e-3;
}

/** A wall's height, metres (the default when it has none). */
function wallHeight(w: Wall) {
  return finite(w.height) && w.height > 0 ? w.height : WALL_HEIGHT;
}

/** The tallest wall of a plan (the default height when it has none), metres. */
export function wallTop(walls: Wall[]): number {
  let top = 0;
  for (const w of walls) if (drawableWall(w)) top = Math.max(top, wallHeight(w));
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
    const pts = OPEN_AIR.has(room.archetype) ? null : roomPoints(room);
    if (!pts) continue;
    const lid = shadowCaster(extrudedRoom(pts, 0.06));
    lid.position.y = top;
    lid.name = `roof:${room.id}`;
    group.add(lid);
  }
  return group;
}

/**
 * The rooms' ceilings, seen from below while walking inside (docs/WALK.md): plaster facing down at
 * the top of the walls, lit by the lamps. Hidden in the dollhouse view; never picked, never casts
 * (the shadow-only roof above does that).
 */
export function buildCeiling(rooms: LayoutRoom[], walls: Wall[]) {
  const group = new THREE.Group();
  group.name = 'ceiling';
  const top = wallTop(walls);
  if (top <= 0) return group;
  for (const room of rooms) {
    const pts = OPEN_AIR.has(room.archetype) ? null : roomPoints(room);
    if (!pts) continue;
    const geo = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z))));
    geo.rotateX(Math.PI / 2); // (x, z, 0) to (x, 0, z), the face turned down
    const m = new THREE.Mesh(geo, M.ceiling);
    m.position.y = top - 0.002;
    m.receiveShadow = true;
    m.castShadow = false;
    m.raycast = () => {};
    m.name = `ceiling:${room.id}`;
    group.add(m);
  }
  return group;
}

/**
 * The doors that lead out of the home, shut (docs/WALK.md "Moving"): there is no floor behind them. Shown only while you
 * walk, as the ceilings are. A solid one keeps the sun out, one of glass lets it in as a window does. Never picked.
 */
export function buildShutDoors(layout: HomeLayout) {
  const group = new THREE.Group(), shut = doorsOut(layout);
  group.name = 'shut-doors';
  for (const w of layout.walls) for (const o of doorsOf(w)) {
    const kind = shut.get(o);
    if (!kind) continue;
    const door = new THREE.Group(), solid = kind === 'solid';
    door.position.set(w.a[0], 0, w.a[1]);
    door.rotation.y = Math.atan2(-(w.b[1] - w.a[1]), w.b[0] - w.a[0]);
    /** Boxes of one material, one draw: each its size, and its place from the middle of the doorway's floor to its own foot. */
    const add = (mat: THREE.Material, boxes: [wide: number, tall: number, deep: number, x: number, y: number, z?: number][]) => {
      const m = mesh(mergeGeometries(boxes.map(([wide, tall, deep, x, y, z = 0]) => new THREE.BoxGeometry(wide, tall, deep).translate(o.at + x, y + tall / 2, z)))!, mat, solid);
      m.raycast = () => {};
      door.add(m);
    };
    const edge = 0.05, high = Math.min(o.head ?? 2.1, wallHeight(w)), wide = o.width - 2 * edge, tall = high - edge;
    // A wide one has two leaves, that open from the middle.
    const leaves = o.width > 1.3 ? [-1, 1].map((s) => ({ wide: wide / 2 - 0.002, x: (s * wide) / 4, lock: -s })) : [{ wide, x: 0, lock: 1 }];
    const wood: Parameters<typeof add>[1] = [[edge, high, 0.1, (edge - o.width) / 2, 0], [edge, high, 0.1, (o.width - edge) / 2, 0], [wide, edge, 0.1, 0, tall]];
    if (solid) add(M.ceiling, leaves.map((l) => [l.wide, tall, 0.045, l.x, 0])); // painted white
    else {
      const rim = 0.09, foot = 0.22;
      for (const l of leaves) {
        for (const s of [-1, 1]) wood.push([rim, tall, 0.05, l.x + (s * (l.wide - rim)) / 2, 0]);
        wood.push([l.wide - 2 * rim, rim, 0.05, l.x, tall - rim], [l.wide - 2 * rim, foot, 0.05, l.x, 0]);
      }
      add(M.showerGlass, leaves.map((l) => [l.wide - 2 * rim, tall - rim - foot, 0.012, l.x, foot]));
    }
    add(M.woodLight, wood);
    // The handles, on both faces.
    add(M.metal, leaves.flatMap((l) => [-1, 1].flatMap((s): Parameters<typeof add>[1] => {
      const at = (off: number) => l.x + l.lock * (l.wide / 2 - off);
      return [[0.05, 0.16, 0.01, at(0.045), 0.96, s * 0.03], [0.02, 0.02, 0.05, at(0.045), 1.05, s * 0.05], [0.13, 0.02, 0.018, at(0.1), 1.05, s * 0.075]];
    })));
    group.add(door);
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
    g.add(mesh(new THREE.BoxGeometry(w, h, d), M.screen));
    return g;
  },
  bookshelf: (w, h, d) => {
    const g = new THREE.Group();
    for (const s of [-1, 1]) g.add(block(0.03, h, d, M.woodDark, s * (w / 2 - 0.015), 0, 0, 0.005));
    const shelves = Math.round(h / 0.38);
    const colors = ['#8b4a36', '#3f5a6b', '#c2a477', '#5b6b4a', '#d9cfbf', '#6e3b3b'];
    const rnd = seeded(7);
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
    const rnd = seeded(3);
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
    const sink = mesh(new THREE.BoxGeometry(0.5, 0.02, 0.36), M.basin, false);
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
  // Wall-hung: the back (-z) is against the wall, the glass faces +z.
  mirror: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, h, d, M.metal, 0, 0, 0, 0.004));
    const pane = mesh(new THREE.BoxGeometry(Math.max(w - 0.04, 0.004), Math.max(h - 0.04, 0.004), 0.004), M.mirror, false);
    pane.position.set(0, h / 2, d / 2 + 0.002);
    g.add(pane);
    return g;
  },
  // A low tray, then glass on the front and both sides; the riser and head stand at the back (-z).
  shower: (w, h, d) => {
    const g = new THREE.Group();
    const tray = Math.min(0.06, h * 0.2);
    g.add(block(w, tray, d, M.ceramic, 0, 0, 0, 0.015));
    const gh = Math.max(h - tray, 0.004), t = 0.008;
    const pane = (pw: number, pd: number, x: number, z: number) => {
      const m = mesh(new THREE.BoxGeometry(pw, gh, pd), M.showerGlass, false);
      m.position.set(x, tray + gh / 2, z);
      g.add(m);
    };
    pane(w, t, 0, d / 2 - t / 2);
    for (const s of [-1, 1]) pane(t, Math.max(d - t, 0.004), s * (w / 2 - t / 2), -t / 2);
    // Where the two doors meet.
    const split = mesh(new THREE.BoxGeometry(0.012, gh, 0.012), M.metal, false);
    split.position.set(0, tray + gh / 2, d / 2);
    g.add(split);
    const riserH = Math.max(h * 0.9 - tray, 0.004);
    const riser = mesh(new THREE.CylinderGeometry(0.012, 0.012, riserH, 8), M.metal, false);
    riser.position.set(0, tray + riserH / 2, -d / 2 + 0.05);
    g.add(riser);
    const head = mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.015, 16), M.metal, false);
    head.position.set(0, tray + riserH, -d / 2 + 0.15);
    g.add(head);
    return g;
  },
  // Like a wardrobe, but low: doors meet in the middle under a top that overhangs a little.
  cabinet: (w, h, d) => {
    const g = new THREE.Group();
    const top = Math.min(0.03, h * 0.1);
    g.add(block(w, h - top, Math.max(d - 0.02, 0.004), M.cabinet, 0, 0, -0.01, 0.01));
    g.add(block(w + 0.02, top, d, M.woodLight, 0, h - top, 0, 0.006));
    const line = mesh(new THREE.BoxGeometry(0.004, Math.max(h - top - 0.06, 0.004), 0.004), M.woodDark, false);
    line.position.set(0, (h - top) / 2, d / 2 - 0.02 + 0.002);
    g.add(line);
    return g;
  },
  // One stone slab: a wall shelf, or a stone top on a low cabinet.
  shelf: (w, h, d) => block(w, h, d, M.stone, 0, 0, 0, 0.006),
  // The round door faces +z, the control strip runs along the top front.
  washing_machine: (w, h, d) => {
    const g = new THREE.Group();
    g.add(block(w, h, d, M.appliance, 0, 0, 0, 0.02));
    const r = Math.max(Math.min(w, h) * 0.3, 0.01);
    const door = mesh(new THREE.CylinderGeometry(r, r, 0.02, 24), M.basin, false);
    door.rotation.x = Math.PI / 2;
    door.position.set(0, h * 0.45, d / 2 + 0.005);
    g.add(door);
    const strip = mesh(new THREE.BoxGeometry(Math.max(w - 0.06, 0.004), Math.min(0.08, h * 0.1), 0.006), M.cabinet, false);
    strip.position.set(0, h - Math.min(0.08, h * 0.1) / 2 - 0.02, d / 2 + 0.003);
    g.add(strip);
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
/**
 * Kinds drawn as one box in the tour's blueprint look (engine/blueprint.ts `isComplex`): their many round, overlapping
 * pieces add up to bright blurry spots in an additive fill.
 */
const BOXED_IN_BLUEPRINT = new Set(['plant']);

export function buildFurnitureItem(f: Furniture): THREE.Object3D {
  const w = sizeOr(f.size?.[0], 0.6), h = sizeOr(f.size?.[1], 0.6), d = sizeOr(f.size?.[2], 0.6);
  // Own keys only: a kind like "constructor" must not reach Object.prototype.
  const made = knownFurnitureKind(f.kind) ? FURNITURE[f.kind]!(w, h, d) : neutralBox(w, h, d);
  // A piece that is a single block (a fridge, a nightstand) has its middle half its height up: moved itself, it would sink into the floor.
  const obj = made instanceof THREE.Mesh ? new THREE.Group().add(made) : made;
  placeFurniture(obj, f);
  obj.userData = { kind: 'furniture', id: f.id, roomId: f.roomId, ...(BOXED_IN_BLUEPRINT.has(f.kind) ? { bpBoxed: true } : {}) };
  obj.name = `furniture:${f.id}`;
  return obj;
}

/** Moves and turns an already built piece to where the layout says it is. */
export function placeFurniture(obj: THREE.Object3D, f: Furniture) {
  const [x, y, z] = f.position;
  obj.position.set(finite(x) ? x : 0, finite(y) ? y : 0, finite(z) ? z : 0);
  obj.rotation.y = (finite(f.rotation) ? f.rotation : 0) * DEG;
}

// ---------- fixtures ----------
//
// Every light type (docs/LIGHT-TYPES.md) gets its own model and its own light. A lamp's group sits
// at its mount point and is turned by `rotation` about the vertical axis, so in the lamp's own
// frame +x is the way it faces (wall light), aims (spot, track) or runs (strip, track). Each lamp
// has at most one real light (point or spot), so the budget in LayoutView holds: a track or a
// chandelier shows its other heads and bulbs as emissive meshes only.

/** A lamp's fields as drawn: defaults filled in, broken or out-of-range values held to their range. */
type DrawnFixture = ResolvedFixture & { kind: Fixture['kind'] };

const clampTo = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const SHADE_STYLE_IDS = new Set<string>(SHADE_STYLES.map((s) => s.id));
const FALLBACK_SHADE: Shade = { style: 'drum', color: SHADE_COLOR, diameter: 0.3, height: 0.22 };

/**
 * The lamp as the engine draws it. The layout is checked by the editor and the API; this only keeps
 * a broken value (from an old cache, say) from breaking the drawing.
 */
export function drawnFixture(f: Fixture): DrawnFixture {
  const k = lampKind(f.kind);
  const r = resolveFixture(f);
  const num = (v: unknown, def: number) => (finite(v) ? v : def);
  const lr = lengthRange(f.kind);
  let shade: Shade | null = null;
  if (r.shade && typeof r.shade === 'object') {
    const def = k.shade ?? FALLBACK_SHADE;
    const s = r.shade;
    shade = {
      style: SHADE_STYLE_IDS.has(s.style) ? s.style : def.style,
      color: typeof s.color === 'string' && HEX_COLOR.test(s.color) ? s.color.toLowerCase() : def.color,
      diameter: clampTo(num(s.diameter, def.diameter), FIXTURE_RANGES.shadeDiameter),
      height: clampTo(num(s.height, def.height), FIXTURE_RANGES.shadeHeight),
    };
  }
  return {
    kind: f.kind,
    rotation: clampTo(num(r.rotation, 0), FIXTURE_RANGES.rotation),
    tilt: clampTo(num(r.tilt, 90), FIXTURE_RANGES.tilt),
    length: lr ? clampTo(num(r.length, k.defaults.length ?? lr[0]), lr) : 0,
    arms: f.kind === 'chandelier' ? clampTo(Math.round(num(r.arms, k.defaults.arms ?? 6)), FIXTURE_RANGES.arms) : 0,
    heads: f.kind === 'track' ? clampTo(Math.round(num(r.heads, k.defaults.heads ?? 3)), FIXTURE_RANGES.heads) : 0,
    shade,
  };
}

/**
 * A key that changes whenever the lamp must be rebuilt: its type, height, every field that shapes
 * it, and whether it has a real light. Moving it across the floor leaves the key alone.
 */
export function fixtureShapeKey(f: Fixture, withLight: boolean, ceiling = WALL_HEIGHT): string {
  return JSON.stringify([drawnFixture(f), f.position[1], withLight, ceilingHung(f.kind) ? ceiling : null]);
}

/** Kinds whose model reaches up to the ceiling (a pendant's cord, a chandelier's canopy). */
const ceilingHung = (k: Fixture['kind']) => k === 'pendant' || k === 'chandelier';

/*
 * `rotation` turns a lamp about the vertical axis like furniture (three.js `rotation.y`). Its local
 * +x is the way a strip or a track rail runs (`directionOf`); its local +z, like a piece of
 * furniture's front, is the way a wall light faces and a spot or a track's heads aim (`facingOf`).
 * The Plan uses the same two directions (ui/plan/lamps.tsx `along` and `facing`).
 */

/**
 * Plan direction of `rotation` degrees as world [x, z]: counter-clockwise on the plan, plan y down
 * (world z), the convention of furniture rotation and wallAngle (lib/layout-edit.ts). 0 points
 * along +x, 90 along -z. A strip and a track rail run this way.
 */
export function directionOf(rotation: number): [number, number] {
  const t = rotation * DEG;
  return [Math.cos(t), -Math.sin(t)];
}

/** World [x, z] a wall light faces and a spot or track aims at `rotation` (local +z): 0 faces +z, 90 faces +x. */
export function facingOf(rotation: number): [number, number] {
  const t = rotation * DEG;
  return [Math.sin(t), Math.cos(t)];
}

/** Unit vector a spot or a track's heads point along: `rotation` on the plan, `tilt` down from horizontal. */
export function aimVector(rotation: number, tilt: number): [number, number, number] {
  const [dx, dz] = facingOf(rotation);
  const t = tilt * DEG;
  return [dx * Math.cos(t), -Math.sin(t), dz * Math.cos(t)];
}

/** A point in the lamp's own frame turned into world axes (still relative to its position). */
function turnLocal([x, y, z]: readonly [number, number, number], rotation: number): [number, number, number] {
  const t = rotation * DEG;
  const c = Math.cos(t), s = Math.sin(t);
  return [x * c + z * s, y, -x * s + z * c];
}

// Model dimensions, metres.
const SPOT_PIVOT = 0.07;      // swivel below the ceiling mount
const SPOT_REACH = 0.1;       // swivel to the lens
const TRACK_PIVOT = 0.06;     // head swivel below the rail
const TRACK_REACH = 0.08;
const WALL_ARM = 0.05;        // back plate to the shade's edge
const WALL_BARE = 0.09;       // back plate to a bare bulb
const FLOOR_SHADE_BASE = 1.3; // floor lamp: underside of the shade
const FLOOR_BARE = 1.52;      // floor lamp without a shade: the bulb
const TABLE_SHADE_BASE = 0.24;
const TABLE_BARE = 0.3;
/** Half-angle of each aimed kind's cone, radians. */
export const CONE: Partial<Record<Fixture['kind'], number>> = { spot: 0.3, recessed: 0.34, track: 0.26 };

/** Where along the rail each track head sits (local x, centre 0), evenly spread with half a gap at each end. */
export function trackHeadOffsets(length: number, heads: number): number[] {
  const n = Math.max(1, Math.round(heads));
  return Array.from({ length: n }, (_, i) => -length / 2 + (length * (i + 0.5)) / n);
}

export { chandelierRadius };

/** Where each chandelier arm ends (local [x, z]), the first along +x. */
export function chandelierArmEnds(arms: number): [number, number][] {
  const r = chandelierRadius(arms);
  return Array.from({ length: arms }, (_, i) => {
    const a = (i / arms) * Math.PI * 2;
    return [r * Math.cos(a), r * Math.sin(a)] as [number, number];
  });
}

/** The two ends of an LED strip on the plan, world [x, z]: from its position along `rotation` for `length`. */
export function stripEnds(f: Fixture): [[number, number], [number, number]] {
  const d = drawnFixture(f);
  const [dx, dz] = directionOf(d.rotation);
  const [x, , z] = f.position;
  return [[x, z], [x + dx * d.length, z + dz * d.length]];
}

/** The light source in the lamp's own frame (x along a rail, z the way it faces), relative to its position. */
function sourceLocal(d: DrawnFixture): [number, number, number] {
  const s = d.shade;
  switch (d.kind) {
    case 'ceiling': return [0, -0.08, 0];
    case 'recessed': return [0, -0.02, 0];
    case 'spot': {
      const t = d.tilt * DEG;
      return [0, -SPOT_PIVOT - Math.sin(t) * SPOT_REACH, Math.cos(t) * SPOT_REACH];
    }
    case 'track': {
      const t = d.tilt * DEG;
      return [0, -TRACK_PIVOT - Math.sin(t) * TRACK_REACH, Math.cos(t) * TRACK_REACH];
    }
    case 'wall': return [0, 0, s ? WALL_ARM + s.diameter / 2 : WALL_BARE];
    case 'floor_lamp': return [0, s ? FLOOR_SHADE_BASE + s.height * 0.4 : FLOOR_BARE, 0];
    case 'table_lamp': return [0, s ? TABLE_SHADE_BASE + s.height * 0.4 : TABLE_BARE, 0];
    case 'strip': return [d.length / 2, 0, 0];
    default: return [0, 0, 0]; // pendant and chandelier: the position is the bulb; bulb
  }
}

/** Offset from the lamp's position to where its light comes from, in world axes. */
export function sourceOffset(f: Fixture): [number, number, number] {
  const d = drawnFixture(f);
  return turnLocal(sourceLocal(d), d.rotation);
}

/**
 * The patch of floor an aimed cone lights: `reach` metres out along the aim from below the source,
 * `length` along the aim and `width` across. Null when the cone meets the floor too far away to
 * read (aimed near the horizon) or the source is not above the floor.
 */
export function aimedPool(sourceHeight: number, tilt: number, halfAngle: number): { reach: number; length: number; width: number } | null {
  if (!(sourceHeight > 0.05)) return null;
  const t = tilt * DEG;
  const sin = Math.sin(t);
  if (sin < 0.2) return null;
  const reach = sourceHeight / Math.tan(t);
  if (reach > 5) return null;
  const width = Math.max(0.5, (2 * sourceHeight * Math.tan(halfAngle)) / sin);
  return { reach: Math.abs(reach) < 1e-9 ? 0 : reach, length: Math.min(width / sin, width * 3), width };
}

/** Floor pool size for the kinds that light all round, metres across (aimed kinds and strips use their own). */
const POOL_SIZE: Partial<Record<Fixture['kind'], number>> = {
  ceiling: 3.2, pendant: 2.4, chandelier: 3.6, wall: 1.3, floor_lamp: 2.4, table_lamp: 1.6, bulb: 1.8,
};

/** Range of each kind's real light, metres. */
const LIGHT_DISTANCE: Partial<Record<Fixture['kind'], number>> = {
  ceiling: 7, chandelier: 7, recessed: 6, spot: 6, track: 6, wall: 4, strip: 2.5, bulb: 4,
};

/**
 * A shade's outline, bottom to top, as [radius, height] pairs for a lathe: `diameter` across the
 * bottom (its widest), `height` tall.
 */
export function shadeProfile(style: ShadeStyle, diameter: number, height: number): [number, number][] {
  const R = diameter / 2, H = height;
  const curve = (n: number, f: (s: number) => [number, number]) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
  switch (style) {
    case 'cylinder': return [[R, 0], [R, H]];
    case 'drum': return [[R, 0], [R * 0.94, H]];
    case 'cone': return [[R, 0], [R * 0.3, H]];
    case 'empire': return [[R, 0], [R * 0.55, H]];
    case 'dome': return curve(10, (s) => { const a = s * Math.PI * 0.45; return [R * Math.cos(a), H * Math.sin(a) / Math.sin(Math.PI * 0.45)]; });
    case 'bell': return curve(10, (s) => [R * (0.42 + 0.58 * Math.pow(1 - s, 2.4)), H * s]);
    case 'globe': return curve(12, (s) => {
      const a0 = -Math.PI * 0.39, a1 = Math.PI * 0.42;
      const a = a0 + (a1 - a0) * s;
      const lo = Math.sin(a0), hi = Math.sin(a1);
      return [R * Math.cos(a), (H * (Math.sin(a) - lo)) / (hi - lo)];
    });
  }
}

let poolTexture: THREE.Texture | null = null;
/**
 * A lamp's soft round glow. Worked out as numbers, not painted on a canvas: Safari varies a canvas gradient by a level
 * or two per colour, and where it fades to clear that turns into red, green and blue specks once the transparency is
 * taken out again.
 */
function getPoolTexture() {
  if (poolTexture) return poolTexture;
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const r = Math.min(1, Math.hypot(i + 0.5 - N / 2, j + 0.5 - N / 2) / (N / 2));
      const a = r < 0.35 ? 0.9 - 0.55 * (r / 0.35) : 0.35 * (1 - (r - 0.35) / 0.65);
      const k = (j * N + i) * 4;
      data[k] = data[k + 1] = data[k + 2] = 255;
      data[k + 3] = Math.round(255 * a);
    }
  }
  poolTexture = new THREE.DataTexture(data, N, N);
  poolTexture.magFilter = THREE.LinearFilter;
  poolTexture.minFilter = THREE.LinearMipmapLinearFilter;
  poolTexture.generateMipmaps = true;
  poolTexture.colorSpace = THREE.SRGBColorSpace;
  poolTexture.needsUpdate = true;
  return poolTexture;
}

let lineTexture: THREE.Texture | null = null;
/** A soft band: bright along the middle, fading across and at the two ends (an LED strip's glow). */
function getLineTexture() {
  if (lineTexture) return lineTexture;
  const W = 32, H = 32;
  const data = new Uint8Array(W * H * 4);
  for (let j = 0; j < H; j++) {
    const v = (j + 0.5) / H - 0.5;
    const across = Math.exp(-(v * v) / 0.018);
    for (let i = 0; i < W; i++) {
      const u = (i + 0.5) / W;
      const ends = Math.min(1, u / 0.12, (1 - u) / 0.12);
      const k = (j * W + i) * 4;
      data[k] = data[k + 1] = data[k + 2] = 255;
      data[k + 3] = Math.round(255 * 0.85 * across * ends);
    }
  }
  lineTexture = new THREE.DataTexture(data, W, H);
  lineTexture.magFilter = THREE.LinearFilter;
  lineTexture.minFilter = THREE.LinearFilter;
  lineTexture.colorSpace = THREE.SRGBColorSpace;
  lineTexture.needsUpdate = true;
  return lineTexture;
}

const emissive = (offColor?: string) => {
  const m = new THREE.MeshStandardMaterial({
    color: offColor ?? '#f3ede3', emissive: new THREE.Color('#000000'), emissiveIntensity: 1, roughness: 0.6,
  });
  if (offColor) m.userData.off = offColor;
  return m;
};

/** A shade's own material: its colour, translucent, lit from inside by the lamp (see the engine's applyLamp). */
function shadeMaterial(s: Shade) {
  return new THREE.MeshStandardMaterial({
    color: s.color, roughness: 0.85, metalness: 0, side: THREE.DoubleSide,
    transparent: true, opacity: 0.88, emissive: new THREE.Color('#000000'), emissiveIntensity: 0,
  });
}

function shadeGeometry(s: Shade) {
  return new THREE.LatheGeometry(shadeProfile(s.style, s.diameter, s.height).map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-3), y)), 36);
}

/** A soft additive glow plane (pool on the floor, wash on a wall, halo of a strip). Decoration only. */
function glowPlane(w: number, h: number, map: THREE.Texture, weight = 1) {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({
      map, color: '#000000', transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4, // on a rug it lies exactly on top of it: always in front, so it never flickers
    }),
  );
  m.renderOrder = 2;
  // It reaches through walls and lies just above the floor: if it were pickable a floor tap near
  // any lamp would select the lamp instead of the room.
  m.raycast = () => {};
  m.userData = { decor: true, glow: weight };
  return m;
}

/** A cylinder whose axis runs along +x from x0 to x1 (arms, cans). */
function rod(r0: number, r1: number, x0: number, x1: number, mat: THREE.Material, segments = 12) {
  const len = Math.max(1e-3, x1 - x0);
  const g = new THREE.CylinderGeometry(r1, r0, len, segments);
  g.rotateZ(-Math.PI / 2); // +y (top, r1) now points along +x
  const m = mesh(g, mat, false);
  m.position.x = x0 + len / 2;
  return m;
}

function vertical(r: number, y0: number, y1: number, mat: THREE.Material, x = 0, z = 0, segments = 8) {
  const len = Math.max(0.005, y1 - y0);
  const m = mesh(new THREE.CylinderGeometry(r, r, len, segments), mat, false);
  m.position.set(x, y0 + len / 2, z);
  return m;
}

export type FixtureView = {
  fixture: Fixture;
  group: THREE.Group;
  /** Bulbs, lenses and light lines: glow in the lamp's colour when it is on. */
  emitters: THREE.MeshStandardMaterial[];
  /** Shade materials: keep their colour and glow through, tinted by the lamp, when it is on. */
  shades: THREE.MeshStandardMaterial[];
  light: THREE.PointLight | THREE.SpotLight | null;
  /** The main glow: the pool on the floor, or the halo along an LED strip. */
  pool: THREE.Mesh;
  /** Further glows (a wall light's wash, the other pools of a track); `userData.glow` weights each. */
  glows: THREE.Mesh[];
  /** World position the light comes from (for anchors and the light). */
  source: THREE.Vector3;
  /** `source` minus the lamp's position, world axes; the same wherever the lamp is moved. */
  sourceDelta: THREE.Vector3;
  /** Last intensity asked of the lamp (0..1); the engine's tween bookkeeping. */
  userIntensity?: number;
  userColor?: THREE.Color;
};

/** A round glow lying on the floor at (x, y, z) of the lamp's frame, 1 x 1 m before scaling. */
function floorGlow(x: number, y: number, z: number) {
  const p = glowPlane(1, 1, getPoolTexture());
  p.rotation.x = -Math.PI / 2;
  p.position.set(x, y, z);
  return p;
}

/** How far down an aimed lamp points, degrees: a recessed one always straight down. */
const aimTilt = (d: DrawnFixture) => (d.kind === 'recessed' ? 90 : d.tilt);

/**
 * A group whose local +x is the lamp's local +z (its facing): the aimed parts (a spot's can, a track
 * head, a sconce) are built along +x inside it.
 */
function facingFrame(): THREE.Group {
  const g = new THREE.Group();
  g.rotation.y = -Math.PI / 2;
  return g;
}

/**
 * The lamp's model and light. `ceiling` is the ceiling height above the floor, which a pendant's
 * cord and a chandelier's canopy reach up to.
 */
export function buildFixture(f: Fixture, withLight: boolean, ceiling = WALL_HEIGHT): FixtureView {
  const d = drawnFixture(f);
  const group = new THREE.Group();
  group.position.set(...f.position);
  group.rotation.y = d.rotation * DEG;
  group.userData = { kind: 'fixture', id: f.id };
  const emitters: THREE.MeshStandardMaterial[] = [];
  const shades: THREE.MeshStandardMaterial[] = [];
  const glows: THREE.Mesh[] = [];
  const glow = emissive(d.kind === 'recessed' ? '#2a2521' : undefined);
  emitters.push(glow);
  const src = sourceLocal(d);
  const y = finite(f.position[1]) ? f.position[1] : 0;
  const floorY = -y + 0.012;
  const ceilingY = ceiling - y;
  const shade = d.shade;
  /** Adds the shade with its underside at (x, y, z); returns its top. */
  const addShade = (s: Shade, x: number, y: number, z = 0, geo?: THREE.BufferGeometry, mat?: THREE.MeshStandardMaterial) => {
    const material = mat ?? shadeMaterial(s);
    if (!mat) shades.push(material);
    const m = mesh(geo ?? shadeGeometry(s), material);
    m.position.set(x, y, z);
    group.add(m);
    return y + s.height;
  };
  const bulb = (r: number, x: number, y: number, z = 0) => {
    const b = mesh(new THREE.SphereGeometry(r, 16, 12), glow, false);
    b.position.set(x, y, z);
    group.add(b);
  };

  const poolSize = POOL_SIZE[d.kind] ?? 2;
  /** How far out along the facing (local +z) the round pool sits. */
  let poolZ = 0;
  let aimed: { reach: number; length: number; width: number } | null = null;

  switch (d.kind) {
    case 'ceiling': {
      group.add(mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.05, 32), glow, false));
      break;
    }
    case 'recessed': {
      // Flush in the ceiling: a thin white trim ring round a lens that is dark when off.
      const trim = mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.006, 28), M.ceramic, false);
      trim.position.y = -0.003;
      group.add(trim);
      const lens = mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.008, 24), glow, false);
      lens.position.y = -0.0035;
      group.add(lens);
      break;
    }
    case 'spot': {
      group.add(vertical(0.04, -0.015, 0, M.metal, 0, 0, 20)); // ceiling mount
      group.add(vertical(0.008, -SPOT_PIVOT, -0.015, M.metal)); // swivel
      const swivel = facingFrame();
      swivel.position.y = -SPOT_PIVOT;
      const head = new THREE.Group();
      head.rotation.z = -d.tilt * DEG;
      head.add(rod(0.03, 0.04, -0.015, SPOT_REACH - 0.004, M.metal, 20));
      head.add(rod(0.033, 0.033, SPOT_REACH - 0.004, SPOT_REACH, glow, 20));
      swivel.add(head);
      group.add(swivel);
      break;
    }
    case 'track': {
      const rail = mesh(new THREE.BoxGeometry(d.length, 0.022, 0.035), M.metal, false);
      rail.position.y = -0.011;
      group.add(rail);
      // All heads share their geometry; only one real light (at the centre) for the whole track.
      const can = new THREE.CylinderGeometry(0.032, 0.026, TRACK_REACH - 0.004, 16);
      can.rotateZ(-Math.PI / 2);
      can.translate((TRACK_REACH - 0.004) / 2 - 0.01, 0, 0);
      const lens = new THREE.CylinderGeometry(0.029, 0.029, 0.004, 16);
      lens.rotateZ(-Math.PI / 2);
      lens.translate(TRACK_REACH - 0.012, 0, 0);
      const stem = new THREE.CylinderGeometry(0.006, 0.006, TRACK_PIVOT - 0.022, 6);
      for (const x of trackHeadOffsets(d.length, d.heads)) {
        const s = mesh(stem, M.metal, false);
        s.position.set(x, -0.022 - (TRACK_PIVOT - 0.022) / 2, 0);
        group.add(s);
        // The rail runs along local x; each head turns to aim across it, along the facing.
        const swivel = facingFrame();
        swivel.position.set(x, -TRACK_PIVOT, 0);
        const head = new THREE.Group();
        head.rotation.z = -d.tilt * DEG;
        head.add(mesh(can, M.metal, false), mesh(lens, glow, false));
        swivel.add(head);
        group.add(swivel);
      }
      break;
    }
    case 'pendant': {
      if (shade) {
        const top = addShade(shade, 0, -shade.height * 0.6);
        group.add(vertical(0.004, top, Math.max(top + 0.02, ceilingY), M.metal, 0, 0, 6));
        group.add(vertical(0.016, top - 0.04, top, M.brass, 0, 0, 12));
      } else {
        group.add(vertical(0.018, 0.045, 0.1, M.brass, 0, 0, 12));
        group.add(vertical(0.004, 0.1, Math.max(0.12, ceilingY), M.metal, 0, 0, 6));
      }
      bulb(0.05, 0, 0);
      break;
    }
    case 'chandelier': {
      const R = chandelierRadius(d.arms);
      // Canopy at the ceiling, stem down to the hub, a finial below.
      group.add(vertical(0.06, Math.max(0.1, ceilingY) - 0.02, Math.max(0.1, ceilingY), M.brass, 0, 0, 20));
      group.add(vertical(0.008, 0.02, Math.max(0.1, ceilingY), M.brass));
      const hub = mesh(new THREE.SphereGeometry(0.05, 16, 12), M.brass, false);
      hub.position.y = -0.03;
      group.add(hub);
      const finial = mesh(new THREE.ConeGeometry(0.025, 0.08, 12), M.brass, false);
      finial.rotation.x = Math.PI;
      finial.position.y = -0.1;
      group.add(finial);
      const arm = new THREE.CylinderGeometry(0.008, 0.008, R, 8);
      arm.rotateZ(-Math.PI / 2);
      arm.translate(R / 2, -0.03, 0);
      const cup = new THREE.CylinderGeometry(0.022, 0.014, 0.03, 12);
      const bulbGeo = new THREE.SphereGeometry(0.028, 12, 10);
      const sGeo = shade ? shadeGeometry(shade) : null;
      const sMat = shade ? shadeMaterial(shade) : null;
      if (sMat) shades.push(sMat);
      chandelierArmEnds(d.arms).forEach(([x, z], i) => {
        const a = mesh(arm, M.brass, false);
        a.rotation.y = -(i / d.arms) * Math.PI * 2;
        group.add(a);
        const c = mesh(cup, M.brass, false);
        c.position.set(x, -0.015, z);
        group.add(c);
        const b = mesh(bulbGeo, glow, false);
        b.position.set(x, 0.025, z);
        group.add(b);
        if (shade && sGeo && sMat) addShade(shade, x, 0.025 - shade.height * 0.35, z, sGeo, sMat);
      });
      break;
    }
    case 'wall': {
      // A back plate on the wall face (the lamp's local z = 0 plane); the sconce reaches into the
      // room along its facing, local +z.
      const sz = src[2];
      const plate = mesh(rbox(0.09, 0.16, 0.016, 0.006), M.brass);
      plate.position.set(0, 0, 0.008);
      group.add(plate);
      const armY = shade ? -shade.height * 0.45 - 0.012 : -0.05;
      const out = facingFrame();
      const arm = rod(0.008, 0.008, 0.016, sz, M.brass, 8);
      arm.position.y = armY;
      out.add(arm);
      group.add(out);
      group.add(vertical(0.016, armY, -0.03, M.brass, 0, sz, 12));
      if (shade) addShade(shade, 0, -shade.height * 0.45, sz);
      bulb(0.04, 0, 0, sz);
      // The wash up and down the wall behind it: a plane lying on the wall face, facing the room.
      const wash = glowPlane(0.7, 1.6, getPoolTexture(), 0.75);
      wash.position.set(0, 0, 0.004);
      glows.push(wash);
      group.add(wash);
      poolZ = sz + 0.35;
      break;
    }
    case 'floor_lamp': {
      group.add(block(0.3, 0.025, 0.3, M.metal, 0, 0, 0, 0.012));
      const by = src[1];
      group.add(vertical(0.012, 0.025, by - 0.04, M.brass));
      group.add(vertical(0.018, by - 0.05, by - 0.02, M.brass, 0, 0, 12));
      if (shade) addShade(shade, 0, FLOOR_SHADE_BASE);
      bulb(0.045, 0, by);
      break;
    }
    case 'table_lamp': {
      const body = mesh(new THREE.SphereGeometry(0.09, 20, 14), M.ceramic);
      body.position.y = 0.1;
      group.add(body);
      const by = src[1];
      group.add(vertical(0.008, 0.18, by - 0.03, M.brass));
      group.add(vertical(0.015, by - 0.045, by - 0.015, M.brass, 0, 0, 12));
      if (shade) addShade(shade, 0, TABLE_SHADE_BASE);
      bulb(0.04, 0, by);
      break;
    }
    case 'strip': {
      const bar = mesh(new THREE.BoxGeometry(d.length, 0.01, 0.016), glow, false);
      bar.position.x = d.length / 2;
      group.add(bar);
      break;
    }
    default: {
      bulb(0.07, 0, 0);
    }
  }

  // The main glow. Aimed kinds light a patch out along their aim; a strip has a soft halo along
  // itself and no pool; everything else a round pool below.
  let pool: THREE.Mesh;
  if (d.kind === 'strip') {
    pool = glowPlane(d.length + 0.2, 0.32, getLineTexture(), 1.2);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(d.length / 2, -0.006, 0);
  } else {
    pool = floorGlow(0, floorY, poolZ);
    const cone = CONE[d.kind];
    if (cone !== undefined) {
      aimed = aimedPool(src[1] - floorY + 0.012, aimTilt(d), cone);
      if (aimed) {
        // Out along the aim (local +z): the plane's x is across the aim, its y (world -z) along it.
        pool.position.set(src[0], floorY, src[2] + aimed.reach);
        pool.scale.set(aimed.width, aimed.length, 1);
      } else {
        pool.scale.set(1e-3, 1e-3, 1);
        pool.userData.glow = 0;
      }
    } else {
      pool.scale.set(poolSize, poolSize, 1);
    }
  }
  group.add(pool);
  // A track: one pool per head, all the same shape (its heads all point the same way).
  if (d.kind === 'track' && aimed) {
    const offsets = trackHeadOffsets(d.length, d.heads);
    pool.position.x = offsets[0]! + src[0];
    for (const x of offsets.slice(1)) {
      const p = floorGlow(x + src[0], floorY, src[2] + aimed.reach);
      p.scale.set(aimed.width, aimed.length, 1);
      glows.push(p);
      group.add(p);
    }
  }

  let light: THREE.PointLight | THREE.SpotLight | null = null;
  if (withLight) {
    const distance = LIGHT_DISTANCE[d.kind] ?? 5;
    const cone = CONE[d.kind];
    if (cone !== undefined) {
      const spot = new THREE.SpotLight('#ffffff', 0, distance, Math.min(Math.PI / 2, cone * 1.3), 0.55, 2);
      const t = aimTilt(d) * DEG;
      spot.target.position.set(src[0], src[1] - Math.sin(t) * 3, src[2] + Math.cos(t) * 3);
      group.add(spot.target);
      light = spot;
    } else {
      light = new THREE.PointLight('#ffffff', 0, distance, 2);
    }
    light.position.set(...src);
    group.add(light);
  }

  const delta = new THREE.Vector3(...turnLocal(src, d.rotation));
  const source = new THREE.Vector3(f.position[0], f.position[1], f.position[2]).add(delta);
  return { fixture: f, group, emitters, shades, light, pool, glows, source, sourceDelta: delta };
}
