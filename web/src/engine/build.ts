/**
 * The meshes of the 3D home: floors, walls with their openings, ceilings, furniture, lamps and the shadow-only
 * stand-ins (CONTRACT.md §5 HomeLayout; docs/LIGHT-TYPES.md, docs/LIVE-SUN.md, docs/WALK.md).
 */
import type { MovingLook } from '../lib/moving-light';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Fixture, Furniture, HomeLayout, LayoutRoom, Shade, Wall } from '../../../shared/contract';
import { windowStencil } from './window-views';
import { FIXTURE_RANGES, SHADE_COLOR, SHADE_STYLES, chandelierRadius, lampKind, lengthRange, resolveFixture } from '../lib/catalog';
import { pointInPolygon } from '../lib/layout-edit';
import { doorsOf, doorsOut, OUTSIDE_WALL } from '../lib/walk';
import type { Around } from './furniture/context';
import {
  FLOOR_BARE, FLOOR_SHADE_BASE, SPOT_PIVOT, SPOT_REACH, TABLE_BARE, TABLE_SHADE_BASE, TRACK_PIVOT, TRACK_REACH, WALL_ARM, WALL_BARE,
  drawLamp, trackHeadOffsets, type DrawnFixture,
} from './furniture/lamps';
import { drawPiece } from './furniture/pieces';
import { windowFrame } from './furniture/wall-dressing';
import { drawsPlain } from './light/no-card';
import { CUT, M, WALL_COLOR, disposeObject, floorMaterial, isSharedMaterial, shareMaterial } from './materials/palette';
import { use } from './materials/library';
import { Kit, dressing, finite, mesh, paint, seeded } from './materials/shapes';
import { buildThresholds } from './thresholds';

export { M, disposeObject, finite, isSharedMaterial, shareMaterial };
export { knownFurnitureKind } from './furniture/pieces';
export { chandelierArmEnds, shadeProfile, trackHeadOffsets } from './furniture/lamps';

export const WALL_HEIGHT = 2.5;
/**
 * Layer of shadow-only stand-ins: only the sun's shadow camera sees it, so they block sunlight
 * but are never drawn and never picked (the main camera and the raycaster see layer 0 only).
 */
export const SHADOW_LAYER = 1;
const DEG = Math.PI / 180;

/** A shadow-only twin of a geometry: blocks the sun, is never drawn and never picked. */
function shadowCaster(geo: THREE.BufferGeometry, mat: THREE.Material = M.shadowOnly): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = false;
  m.layers.set(SHADOW_LAYER);
  m.raycast = () => {};
  m.userData = { decor: true, shadowOnly: true };
  return m;
}

const finitePoint = (p: unknown): p is [number, number] =>
  Array.isArray(p) && p.length >= 2 && finite(p[0]) && finite(p[1]);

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

/** A bathroom's floor tile, its joint and the rounded edge it has, metres. */
const FLOOR_TILE = 0.2, FLOOR_JOINT = 0.004, FLOOR_BEVEL = 0.003;
/**
 * A bathroom's floor, tile by tile over its slab (docs/MATERIALS.md "Tiles laid one by one"): each cut from another stone and turned
 * its own way, set a hair off level so that the window breaks from one to the next, its edges rounded down to a joint of pale grout.
 */
function laidTiles(pts: [number, number][]): THREE.Mesh | null {
  const X = Math.min(...pts.map((p) => p[0])), Z = Math.min(...pts.map((p) => p[1])), across = Math.ceil((Math.max(...pts.map((p) => p[0])) - X) / FLOOR_TILE - 1e-6), down = Math.ceil((Math.max(...pts.map((p) => p[1])) - Z) / FLOOR_TILE - 1e-6);
  if (across * down > 2500) return null; // a room typed in as big as a square keeps the slab alone
  const pos: number[] = [], nor: number[] = [], col: number[] = [], uv: number[] = [], index: number[] = [], T = FLOOR_TILE, TOP = 0.0032, LOW = 0.001;
  /** The room's outline cut to one square: what of the tile lies in the room. */
  const cut = (x0: number, z0: number, x1: number, z1: number) => {
    let ring: [number, number][] = pts;
    for (const [axis, at, side] of [[0, x0, 1], [0, x1, -1], [1, z0, 1], [1, z1, -1]] as const) {
      const out: [number, number][] = [];
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]!, a = (p[axis] - at) * side, b = (q[axis] - at) * side;
        if (a >= 0) out.push(p);
        if ((a > 0 && b < 0) || (a < 0 && b > 0)) { const k = a / (a - b); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); }
      });
      ring = out;
    }
    return ring;
  };
  const areaOf = (r: [number, number][]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const h = FLOOR_JOINT / 2, e = FLOOR_BEVEL, whole = (T - 2 * h) ** 2;
  for (let b = 0; b < down; b++) for (let a = 0; a < across; a++) {
    const x0 = X + a * T, z0 = Z + b * T, rnd = seeded(((a * 7919 + b * 104729) % 65521) + 3);
    for (let n = 0; n < 3; n++) rnd();
    // Another of the picture's 36 stones, turned; only its inside, as its own joints are drawn hair-thin.
    const stone = Math.floor(rnd() * 36), turn = Math.floor(rnd() * 4), k = 0.9 + 0.17 * rnd(), warm = (rnd() - 0.5) * 0.03, nx = (rnd() - 0.5) * 0.026, nz = (rnd() - 0.5) * 0.026;
    const put = (x: number, z: number, y: number, tx: number, tz: number, lit: number, grout = false) => {
      let u = (x - x0) / T - 0.5, v = (z - z0) / T - 0.5;
      for (let n = 0; n < turn; n++) [u, v] = [v, -u];
      pos.push(x, y, z); nor.push(nx + tx, 1, nz + tz); col.push(lit * (1 + warm), lit, lit * (1 - warm));
      uv.push(((stone % 6) + 0.5 + (grout ? 0 : u * 0.93)) / 6, (Math.floor(stone / 6) + 0.5 + (grout ? 0 : v * 0.93)) / 6);
      return pos.length / 3 - 1;
    };
    const own = cut(x0 + h, z0 + h, x0 + T - h, z0 + T - h);
    if (own.length < 3 || areaOf(own) < 1e-5) continue;
    if (areaOf(own) > whole - 1e-7) {
      const L = x0 + h, R = x0 + T - h, N = z0 + h, S = z0 + T - h, corners = [[L, N, -1, -1], [L, S, -1, 1], [R, S, 1, 1], [R, N, 1, -1]] as const;
      const top = corners.map(([x, z, q, w]) => put(x - q * e, z - w * e, TOP, q * 0.012, w * 0.012, k)), rim = corners.map(([x, z, q, w]) => put(x, z, LOW, q * 0.75, w * 0.75, k * 0.74));
      index.push(top[0]!, top[1]!, top[2]!, top[0]!, top[2]!, top[3]!);
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; index.push(rim[i]!, rim[j]!, top[j]!, rim[i]!, top[j]!, top[i]!); }
    } else {
      // Sawn to fit at a wall: flat, with no rounded edge.
      const at = own.map(([x, z]) => put(x, z, TOP, 0, 0, k));
      for (const f of THREE.ShapeUtils.triangulateShape(own.map(([x, z]) => new THREE.Vector2(x, -z)), [])) {
        const [p, q, r] = f.map((i) => own[i]!) as [[number, number], [number, number], [number, number]], up = (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]) > 0;
        index.push(at[f[0]!]!, at[f[up ? 1 : 2]!]!, at[f[up ? 2 : 1]!]!);
      }
    }
    // The grout round it: a little lower, matt, darker than the stone where less light gets in.
    const bed = cut(x0, z0, x0 + T, z0 + T), g = bed.map(([x, z]) => put(x, z, LOW * 0.6, 0, 0, 0.36, true));
    for (const f of THREE.ShapeUtils.triangulateShape(bed.map(([x, z]) => new THREE.Vector2(x, -z)), [])) {
      const [p, q, r] = f.map((i) => bed[i]!) as [[number, number], [number, number], [number, number]], up = (q[1] - p[1]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[1] - p[1]) > 0;
      index.push(g[f[0]!]!, g[f[up ? 1 : 2]!]!, g[f[up ? 2 : 1]!]!);
    }
  }
  if (!index.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)).normalizeNormals();
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(index);
  use(M.tileBath);
  // From the slab's frame, whose foot is 4 cm under the floor.
  const m = new THREE.Mesh(geo.translate(0, 0.04, 0), M.tileBath);
  m.receiveShadow = true;
  m.name = 'tiles';
  return m;
}

export function buildFloors(rooms: LayoutRoom[]) {
  const group = new THREE.Group();
  group.name = 'floors';
  for (const room of rooms) {
    // A broken room must not break the rest.
    const pts = roomPoints(room);
    if (!pts) continue;
    // Tiles are laid from the room's own corner, so its first joint lies on the threshold; boards run on from room to room.
    const mat = floorMaterial(room), tiled = room.floor === 'tile' || room.floor === 'stone';
    const m = mesh(extrudedRoom(pts, 0.04), mat, false, tiled ? [-Math.min(...pts.map((p) => p[0])), 0, -Math.min(...pts.map((p) => p[1]))] : undefined);
    m.position.y = -0.04;
    m.userData = { kind: 'room', id: room.id };
    m.name = `floor:${room.id}`;
    group.add(m);
    if (mat === M.tileBath && !drawsPlain()) { const laid = laidTiles(pts); if (laid) m.add(dressing(laid)); }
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
  const strips = buildThresholds(rooms.filter((r) => roomPoints(r)));
  if (strips) slab.add(strips.translateX(-center.x).translateY(0.19).translateZ(-center.z)); // with the slab: the tour shows both only in the real room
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
 * full-height shadow-only twins that block the sun instead. A wall and its cut top (`capOf`) are one mesh; an outer wall has the
 * rooms' paint towards the rooms and its own towards the street (`rooms` tell which side is which). What else is on it
 * (skirting, door frames, curtains) hangs in the wall's group: furniture/wall-dressing.ts.
 */
export function buildWalls(walls: Wall[], rooms: LayoutRoom[] = []) {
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
    // The wall's own +z side as seen on the plan, and whether that is the street's side or a room's.
    const zx = -(bz - az) / len, zz = (bx - ax) / len, street = nx * zx + nz * zz > 0 ? 1 : -1;
    const roomAt = (x: number, side: number) => {
      const p: [number, number] = [ax + ((bx - ax) / len) * x + zx * side * (t / 2 + 0.1), az + ((bz - az) / len) * x + zz * side * (t / 2 + 0.1)];
      return rooms.some((r) => r.polygon?.length >= 3 && pointInPolygon(p, r.polygon));
    };
    const pieces: { x0: number; x1: number; y0: number; y1: number }[] = [], frames = new Kit(index);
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
        if (head - sill > 0.15 && o.width > 0.2) windowFrame(frames, o, sill, head, roomAt(o.at, -street) ? (-street as 1 | -1) : (street as 1 | -1));
      }
      cursor = Math.max(cursor, x1);
    }
    if (cursor < len + t / 2) pieces.push({ x0: cursor, x1: len + t / 2, y0: 0, y1: h });
    // Where an outer wall runs through the corner nobody sees it until the wall it meets is cut: that end is the house's stone, all of it, and not a strip of the room's paint beside it.
    // (Not where a room lies past the end: a wall that goes on, or a corner that points into the room.)
    const stone = [[-t * 0.4, t / 2], [len + t * 0.4, len - t / 2]].map(([past, at]) => {
      if (!exterior || !rooms.length || roomAt(past!, 1) || roomAt(past!, -1)) return null;
      const p = pieces.find((q) => q.y0 === 0 && q.y1 === h && q.x0 < at! - 0.001 && q.x1 > at! + 0.001);
      if (p) { pieces.push({ ...p, x0: at! }); p.x1 = at!; }
      return p ? at! : null;
    });

    const solid: THREE.BufferGeometry[] = [];
    for (const p of pieces) {
      const pw = p.x1 - p.x0;
      const ph = p.y1 - p.y0;
      if (pw <= 0.001 || ph <= 0.001) continue;
      const x = (p.x0 + p.x1) / 2, g = new THREE.BoxGeometry(pw, ph, t).translate(x, (p.y0 + p.y1) / 2, 0);
      paint(g, WALL_COLOR.inside);
      if (exterior) for (const side of [1, -1]) {
        // A box's faces come in fours: right, left, top, bottom, front (+z), back.
        const c = paint(new THREE.PlaneGeometry(), WALL_COLOR.outside).getAttribute('color').array, from = side > 0 ? 16 : 20, end = side > 0 ? stone[1] : stone[0], own = end != null && (side > 0 ? x > end : x < end);
        if (own) g.getAttribute('color').array.set(c, side > 0 ? 0 : 12);
        const corner = own || (side > 0 ? stone[0] != null && x < stone[0] : stone[1] != null && x > stone[1]);
        if (!corner && (rooms.length ? roomAt(x, side) : side !== street)) continue;
        g.getAttribute('color').array.set(c, from * 3);
      }
      solid.push(g);
      if (p.y1 >= h - 1e-3) solid.push(capOf(p.x0, p.x1, h, t, exterior, index));
    }
    if (solid.length) {
      const m = mesh(joined(solid), M.wall, false, [index * 1.37, 0, index * 0.71]);
      m.userData = { wallPiece: true };
      wall.add(m);
    }
    // The window frames are in the sun's way too: their bars show in the light on the floor.
    if (!frames.empty) for (const m of dressing(frames.build()).children.slice()) {
      m.castShadow = false;
      m.userData.wallPiece = true;
      wall.add(m);
    }
    group.add(wall);
  }
  return group;
}

/** A brick with its joint, m, along a wall; the joint; and how thick the plaster on both faces is. */
const BRICK = 0.25, JOINT = 0.014, PLASTER = { outside: 0.022, room: 0.014 };
/**
 * The top of a cut wall, from x0 to x1 along it at height `y`: bricks in their mortar between two coats of plaster, as a
 * saw would leave it. Where two walls meet, one lies a hair over the other, so they never fight for a pixel.
 */
export function capOf(x0: number, x1: number, y: number, t: number, exterior: boolean, index: number): THREE.BufferGeometry {
  const top = y + 0.004 + (exterior ? 0.006 : 0) + (index % 7) * 0.0007, s = new Section();
  const rim = exterior ? PLASTER.outside : PLASTER.room, half = t / 2, core = half - rim, rows = core * 2 > 0.13 ? 2 : 1, deep = (core * 2) / rows;
  s.flat(x0, x1, -half, -core, top, CUT.plaster);
  s.flat(x0, x1, core, half, top, CUT.plaster);
  s.flat(x0, x1, -core, core, top, CUT.mortar);
  for (let r = 0; r < rows; r++) for (let i = Math.floor(x0 / BRICK) - 1; i * BRICK < x1; i++) {
    const a = (i + (r % 2) / 2) * BRICK + JOINT / 2, z = -core + r * deep, tone = 0.9 + (((i * 7 + r * 5 + index * 3) % 11 + 11) % 11) * 0.02;
    s.flat(Math.max(x0, a), Math.min(x1, a + BRICK - JOINT), z + (r ? JOINT / 2 : 0), z + deep - (r < rows - 1 ? JOINT / 2 : 0), top + 0.0003, CUT.brick, tone);
  }
  return s.made();
}

/**
 * The same through a window: the posts of its frame and the sashes in them, white, and the pane as one line of glass between.
 * Towards the street (`street`: that side of the wall) the stone of the reveal; towards the room it is open, down to the window board.
 */
export function sashOf(x0: number, x1: number, y: number, t: number, street: 1 | -1 = 1): THREE.BufferGeometry {
  const s = new Section(), top = y + 0.01, half = t / 2, F = 0.05, S = 0.042;
  const across = (a: number, b: number, z0: number, z1: number, up: number, colour: string, by = 1) => s.flat(a, b, Math.min(z0 * street, z1 * street), Math.max(z0 * street, z1 * street), up, colour, by);
  across(x0, x1, 0.03, half, top, CUT.sill, 1.12);
  const lights = Math.max(1, Math.round((x1 - x0 - 0.1) / 0.75)), each = (x1 - x0 - F * 2) / lights;
  // The shadow the frame stands in, so it reads as a thing of its own on the pale stone.
  across(x0, x1, -0.034, 0.034, top + 0.0005, CUT.line);
  for (let i = 0; i < lights; i++) across(x0 + F + each * i, x0 + F + each * (i + 1), -0.014, 0.014, top + 0.001, CUT.pane, 1.15);
  for (let i = 0; i <= lights; i++) {
    const x = i === 0 ? x0 : i === lights ? x1 - F : x0 + F + each * i - F / 2;
    across(x, x + F, -0.05, 0.05, top + 0.003, CUT.frame, 1.15);
    if (i) across(x - S, x, -0.034, 0.034, top + 0.002, CUT.frame, 1);
    if (i < lights) across(x + F, x + F + S, -0.034, 0.034, top + 0.002, CUT.frame, 1);
  }
  return s.made();
}

/** A low wall that is left standing behind the kitchen (home-cut.ts), from x0 to x1 along it and from `foot` up to `y`: the house's stone on both faces and its two ends, under lengths of coping a little wider than the wall. Where two of them meet, one lies a hair over the other. */
export function lowWall(x0: number, x1: number, foot: number, y: number, t: number, index: number): THREE.BufferGeometry {
  const s = new Section(), z = t / 2 + 0.024, thick = 0.05, top = y - (index % 7) * 0.0007, under = top - thick, a = x0 - 0.02, b = x1 + 0.02, n = Math.max(1, Math.round((b - a) / 1.15));
  for (const x of [x0, x1]) s.upright(x, -t / 2, x, t / 2, foot, under, CUT.sill, 0.8);
  for (const side of [-t / 2, t / 2]) {
    s.upright(x0, side, x1, side, foot, under - 0.03, CUT.sill, 0.9);
    s.upright(x0, side, x1, side, under - 0.03, under, CUT.sill, 0.7); // the shade the coping throws
  }
  for (let i = 0; i < n; i++) {
    const p = a + ((b - a) * i) / n + (i ? 0.004 : 0), q = a + ((b - a) * (i + 1)) / n - (i < n - 1 ? 0.004 : 0), tone = 0.98 + ((i * 5) % 3) * 0.03;
    s.flat(p, q, -z, z, top, CUT.sill, tone);
    for (const side of [-z, z]) s.upright(p, side, q, side, under, top, CUT.sill, tone * 0.84);
  }
  s.flat(a, b, -z, z, top - 0.006, CUT.line, 0.8); // the joints between them
  for (const x of [a, b]) s.upright(x, -z, x, z, under, top, CUT.sill, 0.8);
  return s.made();
}

/** The plain back of a kitchen worktop's cupboards, `w` wide and up to `y`, seen once the wall behind it is low: board, in the cut's own even light (no room's light reaches there: it was black). */
export function backOf(w: number, y: number, z: number): THREE.BufferGeometry {
  const s = new Section();
  for (let i = 0, n = Math.max(1, Math.round(w / 0.6)); i < n; i++) s.flat(-w / 2 + (w / n) * i + 0.002, -w / 2 + (w / n) * (i + 1) - 0.002, 0, y, 0, CUT.sill, 0.82 + 0.05 * (i % 2));
  const g = s.made();
  g.getAttribute('position').applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0, z));
  return g;
}

/** A framed back, from the foot to `y`, facing the other way than the doors: rails and posts, and in them two sheets of thin board a little deeper, with the shade of the frame along their top and one side. */
function sheets(s: Section, w: number, y: number, colour: string) {
  const foot = 0.07, top = y - 0.004, rail = 0.075, post = 0.06, joint = 0.014;
  s.flat(-w / 2 + 0.004, w / 2 - 0.004, foot, foot + rail, 0, colour, 1.06);
  s.flat(-w / 2 + 0.004, w / 2 - 0.004, top - rail, top, 0, colour, 1.06);
  for (const x of [-w / 2 + 0.004 + post / 2, 0, w / 2 - 0.004 - post / 2]) s.flat(x - post / 2, x + post / 2, foot + rail, top - rail, 0, colour, 1.06);
  for (const [a, b] of [[-w / 2 + 0.004 + post, -post / 2], [post / 2, w / 2 - 0.004 - post]] as const) {
    s.flat(a, b, top - rail - joint, top - rail, 0, colour, 0.42);
    s.flat(b - joint, b, foot + rail, top - rail - joint, 0, colour, 0.42);
    s.flat(a, b - joint, foot + rail, top - rail - joint, 0, colour, 0.82);
  }
}
/** The back of a bookcase or a wardrobe as you see it once the wall behind it is down. */
export function caseBack(w: number, d: number, y: number, dark: boolean): THREE.BufferGeometry {
  const s = new Section();
  sheets(s, w, y, dark ? '#a5805c' : '#e6c29a');
  const g = s.made();
  // 12 mm before the case: from as far as the flight in, less than that is a row of dots.
  g.getAttribute('position').applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0, -d / 2 - 0.012));
  return g;
}
/** Flat pieces of a cut, side by side. */
class Section {
  private pos: number[] = [];
  private col: number[] = [];
  private c = new THREE.Color();
  flat(a: number, b: number, z0: number, z1: number, up: number, colour: string, by = 1) {
    if (b - a < 1e-4) return;
    this.c.set(colour).multiplyScalar(by);
    this.pos.push(a, up, z0, a, up, z1, b, up, z1, a, up, z0, b, up, z1, b, up, z0);
    // Over 1: this is a cut (materials/palette.ts).
    for (let i = 0; i < 6; i++) this.col.push(this.c.r + 2, this.c.g + 2, this.c.b + 2);
  }
  /** An upright piece from (a, c) to (b, d) on the plan, seen from both sides. */
  upright(a: number, c: number, b: number, d: number, y0: number, y1: number, colour: string, by = 1) {
    this.c.set(colour).multiplyScalar(by);
    const p = [a, y0, c], q = [b, y0, d], r = [b, y1, d], t = [a, y1, c];
    this.pos.push(...p, ...q, ...r, ...p, ...r, ...t, ...p, ...r, ...q, ...p, ...t, ...r);
    for (let i = 0; i < 12; i++) this.col.push(this.c.r + 2, this.c.g + 2, this.c.b + 2);
  }
  made(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), n = this.pos.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(Array.from({ length: n }, (_, i) => i));
    return g;
  }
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

/** Several shapes as one; what they were is let go. */
function joined(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geos.length === 1) return geos[0]!;
  const g = mergeGeometries(geos)!;
  for (const x of geos) x.dispose();
  return g;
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
 * Every door of a plan that may lead out: its middle (x, z), the way its wall runs (x, z, one metre of it) and half its
 * width. A door with a room indoors on both sides of it, to a closet or the next room, leads nowhere outside.
 */
export function doorWays(walls: Wall[], rooms: LayoutRoom[] = []): [number, number, number, number, number][] {
  const indoors = rooms.filter((r) => !OPEN_AIR.has(r.archetype) && r.polygon?.length >= 3);
  const inside = (x: number, z: number) => indoors.some((r) => pointInPolygon([x, z], r.polygon));
  return walls.filter(drawableWall).flatMap((w) => {
    const [dx, dz] = [w.b[0] - w.a[0], w.b[1] - w.a[1]], l = Math.hypot(dx, dz) || 1, [ux, uz] = [dx / l, dz / l];
    return (w.openings ?? []).filter((o) => o.kind === 'door' && finite(o.at) && finite(o.width))
      .map((o): [number, number, number, number, number] => [w.a[0] + ux * o.at, w.a[1] + uz * o.at, ux, uz, o.width / 2])
      .filter(([x, z]) => !(inside(x - uz * 0.3, z + ux * 0.3) && inside(x + uz * 0.3, z - ux * 0.3)));
  });
}

/** How thick the lid over a room is, m: as far as light would have to creep to get in under it. */
const LID = 0.3;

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
    const lid = shadowCaster(extrudedRoom(pts, LID), M.shadowFront);
    lid.position.y = top;
    lid.name = `roof:${room.id}`;
    group.add(lid);
  }
  return group;
}

/** Only this room's mouldings under the ceiling, or (null) every room's: seen from behind an open wall, the ends of the next room's stand in the air. */
export function trimOf(ceiling: THREE.Group, roomId: string | null) {
  for (const m of ceiling.children as THREE.Mesh[]) {
    const runs = m.userData.runs as Record<string, [number, number]> | undefined;
    if (!runs) continue;
    const [from, n] = roomId === null ? [0, Infinity] : (runs[roomId] ?? [0, 0]);
    m.geometry.setDrawRange(from, n);
  }
}

/**
 * The rooms' ceilings, seen from below while walking inside (docs/WALK.md): plaster facing down at
 * the top of the walls, lit by the lamps. Hidden in the dollhouse view; never picked, never casts
 * (the shadow-only roof above does that).
 */
export function buildCeiling(rooms: LayoutRoom[], walls: Wall[], lamps: readonly Fixture[] = []) {
  const group = new THREE.Group();
  group.name = 'ceiling';
  const top = wallTop(walls);
  if (top <= 0) return group;
  for (const room of rooms) {
    const pts = OPEN_AIR.has(room.archetype) ? null : roomPoints(room);
    if (!pts) continue;
    const geo = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z))));
    geo.rotateX(Math.PI / 2); // (x, z, 0) to (x, 0, z), the face turned down
    const m = mesh(geo, M.ceiling, false);
    m.position.y = top - 0.002;
    m.raycast = () => {};
    m.name = `ceiling:${room.id}`;
    group.add(m);
  }
  // The mouldings are one mesh each, room after room, so the walk can draw one room's alone (`trimOf`).
  const each = (make: (room: LayoutRoom) => THREE.BufferGeometry | null) => {
    const parts: THREE.BufferGeometry[] = [], runs: Record<string, [number, number]> = {};
    let from = 0;
    for (const room of rooms) { const g = make(room); if (!g) continue; const n = g.getAttribute('position').count; parts.push(g); runs[room.id] = [from, n]; from += n; }
    const all = parts.length ? mergeGeometries(parts)! : null;
    for (const g of parts) g.dispose();
    return all && { all, runs };
  };
  const edge = each((room) => cornice([room], walls, top));
  if (edge) {
    const m = mesh(edge.all, M.ceiling, false);
    m.userData.runs = edge.runs;
    m.position.y = top - 0.002;
    m.raycast = () => {};
    m.name = 'cornice';
    group.add(m);
  }
  const high = walls.filter((w) => finitePoint(w.a) && finitePoint(w.b) && wallHeight(w) >= top - 0.02);
  const work = drawsPlain() ? null : each((room) => plasterwork([room], high, lamps));
  if (work) {
    const m = mesh(work.all, M.ceiling, false);
    m.userData.runs = work.runs;
    m.position.y = top - 0.002;
    m.raycast = () => {};
    m.name = 'plasterwork';
    group.add(m);
  }
  return group;
}

/** The rooms whose ceilings old houses made something of, and the lamps that hang from the middle of a rose. */
const STUCCO = new Set<LayoutRoom['archetype']>(['living_room', 'dining', 'kitchen', 'bedroom', 'kids_bedroom', 'office']), ROSE = new Set<Fixture['kind']>(['ceiling', 'pendant', 'chandelier']);
/** A frame on the ceiling, seen from its end: how far in from the edge of the room, and how far down, m. */
const FRAME = [[0.36, 0], [0.364, -0.012], [0.378, -0.02], [0.396, -0.02], [0.41, -0.012], [0.418, -0.006], [0.436, -0.006], [0.44, 0]] as const;
/** A rose, from its rim to its middle: how far out, and how far down, m. Low and round, grown out of the ceiling: with a steep rim it is a saucer hung under it. */
const ROSE_AT = [[0.33, 0], [0.318, -0.0025], [0.306, -0.0075], [0.294, -0.011], [0.282, -0.011], [0.27, -0.007], [0.258, -0.004], [0.246, -0.0055], [0.236, -0.008], [0.224, -0.0055], [0.212, -0.0025], [0.05, -0.0025]] as const;
/**
 * Plaster on a flat ceiling, as rooms of 1900 have it (docs/MATERIALS.md "On the walls"): a thin frame a step in from the walls, and a rose
 * round the lamp that hangs in it. Where a room is open to the next one the frame runs on into that. One mesh for the home, in the ceiling's own paint.
 */
function plasterwork(rooms: LayoutRoom[], walls: Wall[], lamps: readonly Fixture[]): THREE.BufferGeometry | null {
  const pos: number[] = [], uv: number[] = [];
  type P = readonly [number, number, number];
  /** Where a rose's corners begin, and the way each faces: it is turned, so it has no edges round it. */
  const round: [number, P][] = [];
  const face = (a: P, b: P, c: P, d: P) => { for (const p of [a, b, c, a, c, d]) { pos.push(...p); uv.push(p[0], p[2]); } };
  for (const room of rooms) {
    const pts = STUCCO.has(room.archetype) ? roomPoints(room) : null;
    if (!pts) continue;
    const area = pts.reduce((n, a, i) => { const b = pts[(i + 1) % pts.length]!; return n + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;
    const line = (area > 0 ? [...pts] : [...pts].reverse()).filter((a, i, all) => { const b = all[(i + 1) % all.length]!; return Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-3; }), n = line.length;
    const way = line.map((a, i) => { const b = line[(i + 1) % n]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, l] as const; });
    const walled = line.map((a, i) => [0.2, 0.5, 0.8].filter((t) => {
      const v = way[i]!, x = a[0] + v[0] * v[2] * t, z = a[1] + v[1] * v[2] * t;
      return walls.some((w) => { const wx = w.b[0] - w.a[0], wz = w.b[1] - w.a[1], l = Math.hypot(wx, wz), d = ((x - w.a[0]) * wx + (z - w.a[1]) * wz) / l; return d > -0.1 && d < l + 0.1 && Math.abs((x - w.a[0]) * wz - (z - w.a[1]) * wx) / l < 0.2; });
    }).length > 1);
    /** Where the side `i`, drawn in by `d`, meets the side `j` at the corner `at`; a side with no wall is not drawn in. */
    const meets = (at: [number, number], i: number, j: number, d: number): [number, number] => {
      const u = way[i]!, v = way[j]!, det = u[0] * v[1] - u[1] * v[0], o = walled[j] ? d : 0;
      return Math.abs(det) < 0.2 ? [at[0] - u[1] * d, at[1] + u[0] * d] : [at[0] + (d * v[0] - o * u[0]) / det, at[1] + (d * v[1] - o * u[1]) / det];
    };
    if (Math.abs(area) > 4) for (let i = 0; i < n; i++) {
      if (!walled[i]) continue;
      const a = line[i]!, b = line[(i + 1) % n]!, ends = FRAME.map(([d, y]) => [meets(a, i, (i + n - 1) % n, d), meets(b, i, (i + 1) % n, d), y] as const), v = way[i]!;
      if (ends.some(([p, q]) => (q[0] - p[0]) * v[0] + (q[1] - p[1]) * v[1] < 0.2)) continue;
      for (let k = 0; k + 1 < ends.length; k++) { const [p, q, y0] = ends[k]!, [s, t, y1] = ends[k + 1]!; face([p[0], y0, p[1]], [q[0], y0, q[1]], [t[0], y1, t[1]], [s[0], y1, s[1]]); }
    }
    for (const f of lamps) if (f.roomId === room.id && ROSE.has(f.kind)) {
      const [x, , z] = f.position, near = line.some((a, i) => { const v = way[i]!; return Math.abs((x - a[0]) * v[1] - (z - a[1]) * v[0]) < 0.95; });
      if (near) continue;
      const at = (r: number, y: number, i: number): P => [x + r * Math.cos((i * Math.PI) / 24), y, z + r * Math.sin((i * Math.PI) / 24)];
      const lean = ROSE_AT.map((_, k) => { const [r0, y0] = ROSE_AT[Math.max(0, k - 1)]!, [r1, y1] = ROSE_AT[Math.min(ROSE_AT.length - 1, k + 1)]!; return (y0 - y1) / (r0 - r1); });
      const faces = (k: number, i: number): P => { const s = lean[k]!, l = Math.hypot(1, s), a = (i * Math.PI) / 24; return [(s * Math.cos(a)) / l, -1 / l, (s * Math.sin(a)) / l]; };
      for (let k = 0; k + 1 < ROSE_AT.length; k++) for (let i = 0; i < 48; i++) {
        const [r0, y0] = ROSE_AT[k]!, [r1, y1] = ROSE_AT[k + 1]!;
        [faces(k, i), faces(k, i + 1), faces(k + 1, i + 1), faces(k, i), faces(k + 1, i + 1), faces(k + 1, i)].forEach((n, q) => round.push([pos.length / 3 + q, n]));
        face(at(r0, y0, i), at(r0, y0, i + 1), at(r1, y1, i + 1), at(r1, y1, i));
      }
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  for (const [i, n] of round) g.getAttribute('normal').setXYZ(i, ...n);
  return g;
}

/** The plaster moulding where a ceiling meets a wall, seen from its end: how far out from the wall and how far down, m. No lower than
 *  what stays of a wall that opens for the camera (`BEAM`, walk-open.ts), so it goes behind that. */
const CORNICE = [[0, -0.066], [0.01, -0.066], [0.013, -0.056], [0.02, -0.039], [0.033, -0.026], [0.052, -0.017], [0.07, -0.012], [0.072, 0]] as const;
/**
 * It runs along each side of a wall that has a room, where the wall goes up to the ceiling: straight into the walls it meets, so in a corner two of them
 * make their own mitre. One mesh for the home, in the ceiling's own paint.
 */
function cornice(rooms: LayoutRoom[], walls: Wall[], top: number): THREE.BufferGeometry | null {
  const inside = rooms.flatMap((r) => { const p = OPEN_AIR.has(r.archetype) ? null : roomPoints(r); return p ? [p] : []; });
  const room = (x: number, z: number) => inside.some((p) => p.reduce((on, a, i) => { const b = p[(i + 1) % p.length]!; return (a[1] > z) !== (b[1] > z) && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !on : on; }, false));
  const pos: number[] = [], normal: number[] = [], uv: number[] = [], STEP = 0.1;
  for (const w of walls) {
    if (!finitePoint(w.a) || !finitePoint(w.b) || wallHeight(w) < top - 0.02) continue;
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), half = (w.thickness && w.thickness > 0 ? w.thickness : 0.12) / 2;
    if (!(L > 0.05)) continue;
    const ux = (w.b[0] - w.a[0]) / L, uz = (w.b[1] - w.a[1]) / L;
    const open = (w.openings ?? []).filter((o) => (o.head ?? 2.1) > top + CORNICE[0][1]);
    for (const s of [1, -1]) {
      const nx = -uz * s, nz = ux * s, n = Math.max(1, Math.round(L / STEP));
      const at = (d: number, out: number): [number, number] => [w.a[0] + ux * d + nx * (half + out), w.a[1] + uz * d + nz * (half + out)];
      const on = (k: number) => { const d = ((k + 0.5) * L) / n; return k < n && room(...at(d, 0.12)) && !open.some((o) => Math.abs(o.at - d) < o.width / 2); };
      for (let k = 0, from = -1; k <= n; k++) {
        if (on(k)) { if (from < 0) from = k; continue; }
        if (from < 0) continue;
        const d0 = (from * L) / n, d1 = (k * L) / n;
        from = -1;
        for (let i = 0; i + 1 < CORNICE.length; i++) {
          const [o0, y0] = CORNICE[i]!, [o1, y1] = CORNICE[i + 1]!, l = Math.hypot(o1 - o0, y1 - y0), a = at(d0, o0), b = at(d1, o0), c = at(d1, o1), e = at(d0, o1);
          const f = [[a[0], y0, a[1], d0, y0], [b[0], y0, b[1], d1, y0], [c[0], y1, c[1], d1, y1], [e[0], y1, e[1], d0, y1]] as const;
          for (const q of s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
            const p = f[q]!;
            pos.push(p[0], p[1], p[2]); uv.push(p[3], p[4]); normal.push((nx * (y1 - y0)) / l, -(o1 - o0) / l, (nz * (y1 - y0)) / l);
          }
        }
      }
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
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
    // Painted white, and flush with its frame: a frame standing out would catch the daylight as a bright line.
    if (solid) add(M.trim, leaves.map((l) => [l.wide, tall, 0.09, l.x, 0]));
    else {
      const rim = 0.09, foot = 0.22;
      for (const l of leaves) {
        for (const s of [-1, 1]) wood.push([rim, tall, 0.05, l.x + (s * (l.wide - rim)) / 2, 0]);
        wood.push([l.wide - 2 * rim, rim, 0.05, l.x, tall - rim], [l.wide - 2 * rim, foot, 0.05, l.x, 0]);
      }
      add(M.showerGlass, leaves.map((l) => [l.wide - 2 * rim, tall - rim - foot, 0.012, l.x, foot]));
    }
    // The sun is kept out by one block as deep as the doorway, not by the thin leaf: no light creeps in round its edge.
    if (solid) door.add(shadowCaster(new THREE.BoxGeometry(o.width, high, 0.19).translate(o.at, high / 2, 0), M.shadowFront));
    add(M.woodLight, wood);
    // The handles, on both faces; all of the door keeps within the wall.
    const face = solid ? 0.045 : 0.025;
    add(M.metal, leaves.flatMap((l) => [-1, 1].flatMap((s): Parameters<typeof add>[1] => {
      const at = (off: number) => l.x + l.lock * (l.wide / 2 - off);
      return [[0.05, 0.16, 0.01, at(0.045), 0.96, s * (face + 0.005)], [0.02, 0.02, 0.04, at(0.045), 1.05, s * (face + 0.02)], [0.13, 0.02, 0.018, at(0.1), 1.05, s * (face + 0.04)]];
    })));
    group.add(door);
  }
  return group;
}

// ---------- furniture ----------

/** One piece of furniture (furniture/pieces.ts), placed and turned, tagged for picking. `around`: what stands round it. */
export function buildFurnitureItem(f: Furniture, around?: Around): THREE.Object3D {
  const { obj, fine } = drawPiece(f, around);
  placeFurniture(obj, f);
  // A piece of many round, overlapping parts adds up to bright blurry spots in the tour's additive fill: it is one box
  // there (engine/blueprint.ts `isComplex`).
  obj.userData = { kind: 'furniture', id: f.id, roomId: f.roomId, ...(fine ? { bpBoxed: true } : {}) };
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
// Every light type (docs/LIGHT-TYPES.md) gets its own model (furniture/lamps.ts) and its own light. A lamp's group sits
// at its mount point and is turned by `rotation` about the vertical axis, so in the lamp's own
// frame +x is the way it faces (wall light), aims (spot, track) or runs (strip, track). Each lamp
// has at most one real light (point or spot), so the budget in LayoutView holds: a track or a
// chandelier shows its other heads and bulbs as emissive meshes only.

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
  return JSON.stringify([drawnFixture(f), f.position[1], withLight, STANDS.has(f.kind) ? null : ceiling]);
}

/** Kinds that stand, or hang on a wall: the others are fixed to the ceiling or hang from it, so its height is in their model. */
const STANDS = new Set<Fixture['kind']>(['wall', 'floor_lamp', 'table_lamp', 'strip']);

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

/** Half-angle of each aimed kind's cone, radians. */
export const CONE: Partial<Record<Fixture['kind'], number>> = { spot: 0.3, recessed: 0.34, track: 0.26 };

export { chandelierRadius };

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
  /** The middle of what glows, its shade or its glass, from the lamp's position, world axes: where its button stands. */
  middleDelta: THREE.Vector3;
  /** Last intensity asked of the lamp (0..1); the engine's tween bookkeeping. */
  userIntensity?: number;
  userColor?: THREE.Color;
  /** It plays a moving light (lib/moving-light.ts): `key` says which. */
  moving?: { key: string; look: MovingLook; speed: number; seed: number };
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

/** The middle of the parts made of these materials, in the lamp's own frame. */
function middleOf(group: THREE.Group, of: readonly THREE.Material[], none: readonly [number, number, number]): [number, number, number] {
  const box = new THREE.Box3(), one = new THREE.Box3();
  for (const m of group.children as THREE.Mesh[]) {
    if (!m.isMesh || !of.includes(m.material as THREE.Material)) continue;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    m.updateMatrix();
    box.union(one.copy(m.geometry.boundingBox!).applyMatrix4(m.matrix));
  }
  return box.isEmpty() ? [...none] : box.getCenter(new THREE.Vector3()).toArray();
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
  const glows: THREE.Mesh[] = [];
  const src = sourceLocal(d);
  const y = finite(f.position[1]) ? f.position[1] : 0;
  const floorY = -y + 0.012;
  const { emitters, shades } = drawLamp(group, d, src, ceiling - y), middle = middleOf(group, shades.length ? shades : emitters, src);

  const poolSize = POOL_SIZE[d.kind] ?? 2;
  /** How far out along the facing (local +z) the round pool sits. */
  const poolZ = d.kind === 'wall' ? src[2] + 0.35 : 0;
  let aimed: { reach: number; length: number; width: number } | null = null;
  if (d.kind === 'wall') {
    // The wash up and down the wall behind it: a plane lying on the wall face, facing the room.
    const wash = glowPlane(0.7, 1.6, getPoolTexture(), 0.75);
    wash.position.set(0, 0, 0.004);
    glows.push(wash);
    group.add(wash);
  }

  // The main glow. Aimed kinds light a patch out along their aim; a strip has a soft halo along
  // itself and no pool; everything else a round pool below.
  let pool: THREE.Mesh;
  if (d.kind === 'strip') {
    pool = glowPlane(d.length + 0.2, 0.32, getLineTexture(), 1.2);
    // It lies on nothing: brought forward, and seen almost from its edge, it would come through a TV as a thin bright line.
    (pool.material as THREE.MeshBasicMaterial).polygonOffset = false;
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
      // What its shade does to its light (engine/light/shaders.ts ltShaded): 1 open above and below, 2 open below only, 3 a dish under the ceiling.
      light.userData.shade = d.kind === 'pendant' && d.shade ? 2 : (d.kind === 'floor_lamp' || d.kind === 'table_lamp') && d.shade ? 1 : d.kind === 'ceiling' ? 3 : 0;
    }
    light.position.set(...src);
    group.add(light);
  }

  const delta = new THREE.Vector3(...turnLocal(src, d.rotation));
  const source = new THREE.Vector3(f.position[0], f.position[1], f.position[2]).add(delta);
  return { fixture: f, group, emitters, shades, light, pool, glows, source, sourceDelta: delta, middleDelta: new THREE.Vector3(...turnLocal(middle, d.rotation)) };
}
