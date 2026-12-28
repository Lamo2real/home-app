/**
 * The layout drawn in 3D and kept in step with edits by diffing (CONTRACT.md §5 HomeLayout, §6 Engine API;
 * docs/LAYOUT-EDITOR.md). Only what an edit touched is rebuilt.
 */
import * as THREE from 'three';
import type { Fixture, Furniture, HomeLayout } from '../../../shared/contract';
import {
  EMPTY_AREA, WALL_HEIGHT, buildFixture, buildFloors, buildFurnitureItem, buildGridHint, buildShadowRoof, buildWallShadows, buildWalls, disposeObject,
  fixtureShapeKey, placeFurniture, wallTop, type FixtureView,
} from './build';
import { aroundOf } from './furniture/context';
import { modelsHere } from './furniture/pieces';
import { drawDressing } from './furniture/wall-dressing';
import { dressingPlan } from './furniture/wall-plan';
import { pointInPolygon, spotUnderRay, translate, type Point } from '../lib/layout-edit';
import { bodies, clashes, thingKey } from '../lib/clash';
import { strays } from '../lib/fit';
import { registerMaterial } from './light/materials';

/** Something in the model the owner can pick, drag and highlight. */
export type EngineRef = { kind: 'fixture' | 'furniture'; id: string };

export type SyncResult = {
  /** Floors, walls or furniture changed: shadows and framing bounds need refreshing. */
  structure: boolean;
  /** Fixtures that are new or changed; their lamp state must be applied again. */
  fixtures: Set<string>;
  /** Anything at all changed (a frame is needed). */
  changed: boolean;
};

/** One drawn part of the home, as the tour sees it (engine/blueprint.ts). Walls carry their index as `id`. */
export type TourPart = { kind: 'floor' | 'slab' | 'wall' | 'furniture' | 'fixture'; id: string; roomId: string | null; obj: THREE.Object3D };

/** Where a dragged item ended up, ready for the 'move' event. */
export type Committed = { position: [number, number, number]; roomId: string | null };

/** The accent of the app (`--accent` in app.css): selection outline. */
const HIGHLIGHT_COLOR = '#4d9bff';

type FurnitureEntry = { item: Furniture; shape: string; obj: THREE.Object3D };
type FixtureEntry = { key: string; withLight: boolean; ceiling: number; shape: string; view: FixtureView };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** What a drawn lamp depends on: a change to any of it is a change to the lamp. */
const fixtureKey = (f: Fixture, withLight: boolean, ceiling: number) => `${withLight ? 1 : 0}${ceiling}${JSON.stringify(f)}`;

/** Puts a lamp at a position; its light source follows. */
function placeFixture(view: FixtureView, x: number, y: number, z: number) {
  view.group.position.set(x, y, z);
  view.source.copy(view.group.position).add(view.sourceDelta);
}

/** The area framed when there is nothing to frame yet: 10 x 10 m around the origin. */
export function defaultBounds() {
  const h = EMPTY_AREA / 2;
  return new THREE.Box3(new THREE.Vector3(-h, 0, -h), new THREE.Vector3(h, WALL_HEIGHT, h));
}

/**
 * Everything the layout draws, kept in step with the layout by diffing: an edit rebuilds only what
 * it touched (floors, walls, one piece of furniture, one lamp) and frees what it replaced. Syncing the same layout again
 * puts in the furniture models that have come in since (docs/MATERIALS.md "Loading").
 * No renderer here, so it is unit-testable.
 */
export class LayoutView {
  readonly root = new THREE.Group();
  /** Lamps by fixture id (the engine tweens their light). */
  readonly fixtures = new Map<string, FixtureView>();
  layout: HomeLayout;
  bounds = defaultBounds();
  walls: THREE.Group | null = null;
  /** Shadow-only lid over the rooms (see buildShadowRoof); casts only while `shadowRoof` is on. */
  roof: THREE.Group | null = null;
  /** Shadow-only full-height twins of the walls (geometry owned by `walls`). */
  wallShadows: THREE.Group | null = null;

  private readonly maxLights: number;
  private floors: THREE.Group | null = null;
  private floorsKey: string | null = null;
  private wallsKey: string | null = null;
  private grid: THREE.Object3D | null = null;
  private readonly furnitureGroup = new THREE.Group();
  private readonly furniture = new Map<string, FurnitureEntry>();
  private readonly fixtureEntries = new Map<string, FixtureEntry>();
  private readonly bad = new THREE.Group();
  private readonly badPaint = new THREE.MeshBasicMaterial({ color: 0xd0291c, transparent: true, opacity: 0.55, depthWrite: false });
  private roofOn = false;
  private selected: EngineRef | null = null;
  private outline: THREE.Object3D | null = null;

  constructor(layout: HomeLayout, maxLights: number) {
    this.maxLights = maxLights;
    this.layout = layout;
    this.root.name = 'layout';
    this.furnitureGroup.name = 'furniture';
    this.root.add(this.furnitureGroup);
    this.root.add(this.bad);
    this.sync(layout);
  }

  sync(next: HomeLayout): SyncResult {
    this.layout = next;
    let structure = false;
    const { rooms, walls } = next;

    const floorsKey = JSON.stringify(rooms);
    if (floorsKey !== this.floorsKey) {
      this.drop(this.floors);
      this.floors = buildFloors(rooms);
      this.root.add(this.floors);
      this.floorsKey = floorsKey;
      structure = true;
    }

    // The walls' two sides are painted by which of them is a room.
    const wallsKey = JSON.stringify([walls, rooms.map((r) => r.polygon)]);
    if (wallsKey !== this.wallsKey) {
      // The twins share the walls' geometry: unhook them first, the walls free it.
      this.wallShadows?.removeFromParent();
      this.drop(this.walls);
      this.walls = buildWalls(walls, rooms);
      this.root.add(this.walls);
      this.wallShadows = buildWallShadows(this.walls);
      this.root.add(this.wallShadows);
      this.wallsKey = wallsKey;
      structure = true;
    }

    if (structure || !this.roof) {
      this.drop(this.roof);
      this.roof = buildShadowRoof(rooms, walls);
      this.roof.visible = this.roofOn;
      this.root.add(this.roof);
    }

    const empty = rooms.length === 0 && walls.length === 0;
    if (empty && !this.grid) {
      this.grid = buildGridHint();
      this.root.add(this.grid);
      structure = true;
    } else if (!empty && this.grid) {
      this.drop(this.grid);
      this.grid = null;
      structure = true;
    }

    // Furniture: a piece whose kind, size and surroundings (furniture/context.ts) are unchanged is only moved, never
    // rebuilt; one whose model has come in meanwhile is.
    const seen = new Set<string>();
    for (const f of next.furniture) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      const around = aroundOf(f, next), shape = JSON.stringify([f.kind, f.size ?? null, around, modelsHere(f, around)]);
      const e = this.furniture.get(f.id);
      if (e && e.shape === shape) {
        if (JSON.stringify(e.item) !== JSON.stringify(f)) {
          placeFurniture(e.obj, f);
          e.obj.userData.roomId = f.roomId;
          e.item = f;
          structure = true;
        }
        continue;
      }
      if (e) this.drop(e.obj);
      const obj = buildFurnitureItem(f, around);
      this.furnitureGroup.add(obj);
      this.furniture.set(f.id, { item: f, shape, obj });
      structure = true;
    }
    for (const [id, e] of this.furniture) {
      if (seen.has(id)) continue;
      this.drop(e.obj);
      this.furniture.delete(id);
      structure = true;
    }

    if (structure) this.dressWalls(next);

    // Lamps: same idea. The first `maxLights` cast real light; the rest glow only. A pendant's cord
    // and a chandelier's canopy reach the ceiling, the top of the walls.
    const ceiling = wallTop(walls) || WALL_HEIGHT;
    const changedFixtures = new Set<string>();
    const seenF = new Set<string>();
    let removedFixture = false;
    next.fixtures.forEach((f) => {
      if (seenF.has(f.id)) return;
      const withLight = seenF.size < this.maxLights;
      seenF.add(f.id);
      const key = fixtureKey(f, withLight, ceiling);
      const e = this.fixtureEntries.get(f.id);
      if (e && e.key === key) {
        // A drop that was refused may have left it where a dragged piece carried it.
        placeFixture(e.view, f.position[0], f.position[1], f.position[2]);
        return;
      }
      changedFixtures.add(f.id);
      // Everything that shapes the lamp (type, height, rotation, tilt, length, arms, heads, shade)
      // is in the key: a change to any of them rebuilds it; a move or a relink does not.
      const shape = fixtureShapeKey(f, withLight, ceiling);
      if (e && e.shape === shape) {
        e.view.fixture = f;
        placeFixture(e.view, f.position[0], f.position[1], f.position[2]);
        e.key = key;
        return;
      }
      if (e) this.drop(e.view.group);
      const view = buildFixture(f, withLight, ceiling);
      this.root.add(view.group);
      this.fixtureEntries.set(f.id, { key, withLight, ceiling, shape, view });
      this.fixtures.set(f.id, view);
    });
    for (const [id, e] of this.fixtureEntries) {
      if (seenF.has(id)) continue;
      this.drop(e.view.group);
      this.fixtureEntries.delete(id);
      this.fixtures.delete(id);
      removedFixture = true;
    }

    const changed = structure || changedFixtures.size > 0 || removedFixture;
    if (changed) {
      this.clearOutline();
      if (structure) this.bounds = this.computeBounds(empty);
      this.applyHighlight();
    }
    return { structure, fixtures: changedFixtures, changed };
  }

  /** The drawn object for an item, or null if the layout has no such item. */
  objectFor(ref: EngineRef): THREE.Object3D | null {
    if (ref.kind === 'furniture') return this.furniture.get(ref.id)?.obj ?? null;
    return this.fixtureEntries.get(ref.id)?.view.group ?? null;
  }

  /** Height of the level plane a drag runs on: the lamp's light source, or the furniture's base. */
  dragHeight(ref: EngineRef): number | null {
    if (ref.kind === 'furniture') return this.furniture.get(ref.id)?.obj.position.y ?? null;
    return this.fixtureEntries.get(ref.id)?.view.source.y ?? null;
  }

  /** A table lamp, held at the pointer, goes on tops and floor rather than level (docs/LAYOUT-EDITOR.md "On the table"). */
  isTableLamp(ref: EngineRef): boolean {
    return ref.kind === 'fixture' && this.fixtureEntries.get(ref.id)?.view.fixture.kind === 'table_lamp';
  }

  /** Where a held table lamp is: `at(y)` is the spot the pointer's ray meets at height y. */
  tableSpot(at: (y: number) => Point | null) { return spotUnderRay(this.layout, at); }

  /** The lamps standing on a piece, drawn `dx`, `dz` from their places in the layout. */
  private rideAlong(piece: string, dx: number, dz: number) {
    for (const e of this.fixtureEntries.values()) {
      const f = e.view.fixture;
      if (f.standsOn === piece) placeFixture(e.view, f.position[0] + dx, f.position[1], f.position[2] + dz);
    }
  }

  /** Moves an item across the floor (height kept, or `y`), held inside the home's bounds. Its lamps go with a piece. */
  moveTo(ref: EngineRef, x: number, z: number, y?: number): boolean {
    const obj = this.objectFor(ref);
    if (!obj || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    const m = ref.kind === 'fixture' ? 0.15 : 0;
    const b = this.bounds;
    const px = THREE.MathUtils.clamp(x, b.min.x + m, b.max.x - m);
    const pz = THREE.MathUtils.clamp(z, b.min.z + m, b.max.z - m);
    if (ref.kind === 'fixture') placeFixture(this.fixtureEntries.get(ref.id)!.view, px, y ?? obj.position.y, pz);
    else {
      obj.position.x = px;
      obj.position.z = pz;
      const at = this.furniture.get(ref.id)!.item.position;
      this.rideAlong(ref.id, px - at[0], pz - at[2]);
    }
    return true;
  }

  /**
   * Takes the item's drawn position as its new place. Returns null when it did not really move
   * (a tap, or a wobble under half a centimetre): there is nothing to save.
   */
  commit(ref: EngineRef): Committed | null {
    const obj = this.objectFor(ref);
    if (!obj) return null;
    const stored = ref.kind === 'furniture'
      ? this.furniture.get(ref.id)!.item.position
      : this.fixtureEntries.get(ref.id)!.view.fixture.position;
    const p = obj.position;
    if (Math.abs(p.x - stored[0]) < 0.005 && Math.abs(p.z - stored[2]) < 0.005) {
      this.revert(ref);
      return null;
    }
    // Plan fields are whole centimetres: keep x/z on that grid, the height exactly as it was.
    const position: [number, number, number] = [round2(p.x), stored[1], round2(p.z)];
    const room = this.layout.rooms.find((r) => r.polygon.length >= 3 && pointInPolygon([position[0], position[2]], r.polygon));
    const roomId = room?.id ?? null;
    if (ref.kind === 'furniture') {
      const e = this.furniture.get(ref.id)!;
      this.rideAlong(ref.id, position[0] - e.item.position[0], position[2] - e.item.position[2]);
      e.item = { ...e.item, position, roomId: roomId ?? e.item.roomId };
      e.obj.userData.roomId = e.item.roomId;
      placeFurniture(e.obj, e.item);
    } else {
      const e = this.fixtureEntries.get(ref.id)!;
      const f: Fixture = { ...e.view.fixture, position, roomId: roomId ?? e.view.fixture.roomId };
      e.view.fixture = f;
      e.key = fixtureKey(f, e.withLight, e.ceiling);
      placeFixture(e.view, ...position);
    }
    return { position, roomId };
  }

  /** Puts a dragged item back where the layout has it. */
  revert(ref: EngineRef) {
    if (ref.kind === 'furniture') {
      const e = this.furniture.get(ref.id);
      if (e) placeFurniture(e.obj, e.item);
      this.rideAlong(ref.id, 0, 0);
      return;
    }
    const e = this.fixtureEntries.get(ref.id);
    if (!e) return;
    placeFixture(e.view, ...e.view.fixture.position);
  }

  /**
   * Paints red what is inside a wall or another thing, or outside the home (lib/clash.ts), while things are moved.
   * `held` is the item under the pointer, judged where it is drawn now; null clears the paint.
   */
  markBad(on: boolean, held?: EngineRef | null) {
    for (const m of this.bad.children.splice(0)) (m as THREE.Mesh).geometry.dispose();
    if (!on) return;
    let l = this.layout;
    const obj = held ? this.objectFor(held) : null;
    if (held && obj) {
      const at = (held.kind === 'furniture' ? l.furniture : l.fixtures).find((x) => x.id === held.id)?.position;
      if (at) l = translate(l, { type: held.kind, id: held.id }, obj.position.x - at[0], obj.position.z - at[2]);
    }
    const found = [...clashes(l), ...strays(l)];
    if (!found.length) return;
    const red = new Set(found.flatMap((c) => (c.b ? [thingKey(c.a), thingKey(c.b)] : [thingKey(c.a)])));
    for (const b of bodies(l)) {
      if (!red.has(thingKey(b.ref))) continue;
      for (const s of b.solids) {
        // A lamp's foot and a thin back are widened so the red is seen from above.
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.12, 2 * s.hw) + 0.03, s.y1 - s.y0 + 0.03, Math.max(0.12, 2 * s.hd) + 0.03), this.badPaint);
        mesh.position.set(s.x, (s.y0 + s.y1) / 2, s.z);
        mesh.rotation.y = Math.atan2(s.s, s.c);
        mesh.renderOrder = 10;
        // Never picked, never a shadow.
        mesh.raycast = () => {};
        this.bad.add(mesh);
      }
    }
  }

  /** Outlines one item in the accent colour (null clears). Survives edits and rebuilds. */
  highlight(ref: EngineRef | null) {
    this.selected = ref ? { kind: ref.kind, id: ref.id } : null;
    this.clearOutline();
    this.applyHighlight();
  }

  /** On: the roof blocks the sun (Live mode). Off: the open dollhouse the fixed moods light from above. */
  set shadowRoof(on: boolean) {
    this.roofOn = on;
    if (this.roof) this.roof.visible = on;
  }

  get highlighted(): EngineRef | null {
    return this.selected;
  }

  /** Every piece furniture sits in: the tour scales it with the walls as they rise (docs/TOUR.md "The walls rise"). */
  get furnitureRoot(): THREE.Group {
    return this.furnitureGroup;
  }

  /**
   * The parts the tour turns from blueprint to real one room at a time (docs/TOUR.md "01 … R, one room"): each floor
   * (and the slab under them all), each wall by its index in `layout.walls`, each piece of furniture and each lamp,
   * with the room it belongs to.
   */
  tourParts(): TourPart[] {
    const out: TourPart[] = [];
    for (const o of this.floors?.children ?? []) {
      if (o.userData.kind === 'room') out.push({ kind: 'floor', id: o.userData.id as string, roomId: o.userData.id as string, obj: o });
      else if (o.name === 'slab') out.push({ kind: 'slab', id: 'slab', roomId: null, obj: o });
    }
    for (const o of this.walls?.children ?? []) {
      if (o.userData.wall) out.push({ kind: 'wall', id: String(o.userData.index), roomId: null, obj: o });
    }
    for (const [id, e] of this.furniture) out.push({ kind: 'furniture', id, roomId: e.item.roomId ?? null, obj: e.obj });
    for (const [id, e] of this.fixtureEntries) out.push({ kind: 'fixture', id, roomId: e.view.fixture.roomId ?? null, obj: e.view.group });
    return out;
  }

  /** The outline currently drawn. Tests only. */
  get outlineObject(): THREE.Object3D | null {
    return this.outline;
  }

  dispose() {
    this.clearOutline();
    disposeObject(this.root);
    this.root.removeFromParent();
    this.furniture.clear();
    this.fixtureEntries.clear();
    this.fixtures.clear();
  }

  // ---------- internals ----------

  /** What hangs on each wall (furniture/wall-plan.ts): drawn again only where it changed. */
  private dressWalls(layout: HomeLayout) {
    if (!this.walls) return;
    const plan = dressingPlan(layout);
    for (const wall of this.walls.children) {
      const index = wall.userData.index as number, items = plan.get(index) ?? [], key = JSON.stringify(items);
      if (wall.userData.dressed === key) continue;
      wall.userData.dressed = key;
      this.drop(wall.children.find((c) => c.name === 'dressing') ?? null);
      const w = layout.walls[index]!, made = drawDressing(items, w.thickness && w.thickness > 0 ? w.thickness : 0.12, index);
      if (made) wall.add(made);
    }
  }

  private drop(o: THREE.Object3D | null) {
    if (!o) return;
    if (this.outline && isAncestor(o, this.outline)) this.clearOutline();
    o.removeFromParent();
    disposeObject(o);
  }

  private computeBounds(empty: boolean) {
    this.root.updateMatrixWorld(true);
    const b = new THREE.Box3();
    if (this.floors) b.expandByObject(this.floors);
    if (this.walls) b.expandByObject(this.walls);
    b.expandByObject(this.furnitureGroup);
    if (empty) b.union(defaultBounds());
    return b.isEmpty() ? defaultBounds() : b;
  }

  private clearOutline() {
    if (!this.outline) return;
    this.outline.removeFromParent();
    disposeObject(this.outline);
    this.outline = null;
  }

  private applyHighlight() {
    if (!this.selected || this.outline) return;
    const obj = this.objectFor(this.selected);
    if (!obj) return;
    const outline = buildOutline(obj, this.selected.kind === 'furniture');
    if (!outline) return;
    obj.add(outline);
    this.outline = outline;
  }
}

function isAncestor(parent: THREE.Object3D, child: THREE.Object3D) {
  for (let o: THREE.Object3D | null = child; o; o = o.parent) if (o === parent) return true;
  return false;
}

/** Bounding box of an object's own meshes, in the object's local frame (so it turns with it). */
export function localBounds(obj: THREE.Object3D): THREE.Box3 {
  obj.updateWorldMatrix(true, true);
  const inv = obj.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const part = new THREE.Box3();
  const rel = new THREE.Matrix4();
  obj.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh || c.userData.decor || c.userData.outline || !c.visible) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    part.copy(m.geometry.boundingBox!).applyMatrix4(rel.multiplyMatrices(inv, m.matrixWorld));
    box.union(part);
  });
  return box;
}

/**
 * A crisp box outline drawn over everything (so a selection behind a wall still shows), plus a
 * soft footprint on the floor for furniture. Never pickable.
 */
export function buildOutline(obj: THREE.Object3D, footprint: boolean): THREE.Group | null {
  const box = localBounds(obj);
  if (box.isEmpty()) return null;
  const pad = 0.03;
  const size = box.getSize(new THREE.Vector3()).addScalar(pad * 2);
  const center = box.getCenter(new THREE.Vector3());
  const g = new THREE.Group();
  g.name = 'highlight';
  g.userData = { outline: true };

  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)),
    registerMaterial(new THREE.LineBasicMaterial({ color: HIGHLIGHT_COLOR, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, toneMapped: false }), { outside: false, finished: true }),
  );
  edges.position.copy(center);
  edges.renderOrder = 10;
  g.add(edges);

  if (footprint) {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(size.x, size.z),
      registerMaterial(new THREE.MeshBasicMaterial({ color: HIGHLIGHT_COLOR, transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }), { outside: false, finished: true }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(center.x, box.min.y + 0.006, center.z);
    floor.renderOrder = 9;
    g.add(floor);
  }
  g.traverse((c) => { c.raycast = () => {}; c.userData.outline = true; });
  return g;
}
