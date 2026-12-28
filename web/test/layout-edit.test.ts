import { describe, expect, it } from 'vitest';
import type { FixtureKind, HomeLayout } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import {
  ARCHETYPES, carriesShade, catalogItem, defaultShade, fieldApplies, fixtureKindForArchetype, FLOORS, FURNITURE_CATALOG, FURNITURE_CATEGORIES,
  furnitureLabel, LAMP_GROUPS, LAMP_KINDS, lampKind, resolveFixture, SHADE_STYLES,
} from '../src/lib/catalog';
import {
  addFixture, addFurniture, addOpening, addRoomPolygon, addRoomRect, addWall, deleteElement, deleteFixture,
  deleteFurniture, deleteOpening, deleteRoom, deleteWall, duplicateElement, duplicateFixture, duplicateFurniture,
  elementCenter, elementExists, emptyLayout, History, HISTORY_LIMIT, insertVertex, isSelfIntersecting, LIMITS,
  linkFixture, moveFixture, moveFurniture, moveOpening, moveRoom, moveVertex, moveWall, moveWallEnd, nearestWallDistances,
  newId, normalizeDegrees, nudge, pointInPolygon, polygonArea, removeVertex, renameLayout, resizeFurniture, roomArea,
  roomAt, rotateFurniture, sameRef, setFixtureHeight, setFixtureKind, setFurnitureElevation, setFurnitureKind,
  setRoomPolygon, setWallAngle, setWallLength, signedArea, snap, snapPoint, snapToWallEnds, translate, updateOpening,
  updateRoom, updateWall, validate, wallAngle, wallEndsAt, wallJoints, wallLength, elementBounds, type Point,
  normalizeNorth, setNorth, setSite, validLatitude, validLongitude,
  addShade, changeFixtureKind, cleanFixture, fixtureProblems, removeShade, setFixtureArms, setFixtureHeads, setFixtureLength,
  setFixtureRotation, setFixtureTilt, updateFixture, updateShade, insideHold, insideRun, setInsideLength,
} from '../src/lib/layout-edit';

const demo = () => structuredClone(demoLayout) as HomeLayout;
const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};

/** A 4 x 3 m box: four joined walls, one room, a sofa and a lamp. */
function box(): HomeLayout {
  let l = emptyLayout('Box');
  l = addWall(l, [0, 0], [4, 0]);
  l = addWall(l, [4, 0], [4, 3]);
  l = addWall(l, [4, 3], [0, 3]);
  l = addWall(l, [0, 3], [0, 0]);
  l = addRoomRect(l, [0, 0], [4, 3], { id: 'r1', name: 'Living', archetype: 'living_room' });
  l = addFurniture(l, 'sofa', [2, 1.5], { id: 's1' });
  l = addFixture(l, 'ceiling', [2, 1.5], { id: 'f1' });
  return l;
}

describe('catalogue', () => {
  it('covers every furniture kind the demo uses and the engine builds', () => {
    const kinds = new Set(FURNITURE_CATALOG.map((c) => c.kind));
    for (const f of demo().furniture) expect(kinds.has(f.kind)).toBe(true);
    for (const k of ['rug', 'sofa', 'armchair', 'coffee_table', 'dining_table', 'chair', 'tv_console', 'tv', 'bookshelf',
      'plant', 'counter', 'island', 'fridge', 'bench', 'bed', 'nightstand', 'wardrobe', 'desk', 'bathtub', 'sink', 'toilet',
      'mirror', 'shower', 'cabinet', 'shelf', 'washing_machine']) {
      expect(kinds.has(k)).toBe(true);
    }
    // New kinds sit after the toilet and before the rug (the API's list keeps the same order).
    const order = FURNITURE_CATALOG.map((c) => c.kind);
    expect(order.slice(order.indexOf('toilet'), order.indexOf('rug') + 1)).toEqual(
      ['toilet', 'mirror', 'shower', 'cabinet', 'shelf', 'washing_machine', 'rug']);
    expect(catalogItem('mirror')).toMatchObject({ category: 'bathroom', size: [0.6, 0.8, 0.03], elevation: 1.1 });
    expect(catalogItem('shelf')).toMatchObject({ category: 'storage', elevation: 1.0 });
    expect(catalogItem('cabinet')?.category).toBe('storage');
    // Every category the catalogue uses has a label in the picker.
    const cats = new Set(FURNITURE_CATEGORIES.map((c) => c.id));
    for (const c of FURNITURE_CATALOG) expect(cats.has(c.category)).toBe(true);
    expect(kinds.size).toBe(FURNITURE_CATALOG.length);
    for (const c of FURNITURE_CATALOG) {
      expect(c.size.every((v) => v > 0 && v <= 50)).toBe(true);
      expect(c.kind).toMatch(/^[a-z_]{1,32}$/);
    }
  });

  it('has a label and height for every lamp kind, archetype and floor', () => {
    expect(LAMP_KINDS.map((l) => l.kind).sort()).toEqual([
      'bulb', 'ceiling', 'chandelier', 'floor_lamp', 'pendant', 'recessed', 'spot', 'strip', 'table_lamp', 'track', 'wall',
    ]);
    expect(lampKind('floor_lamp').height).toBe(0);
    expect(ARCHETYPES).toHaveLength(13);
    expect(FLOORS.map((f) => f.id)).toEqual(['wood', 'tile', 'carpet', 'stone']);
    expect(catalogItem('tv')?.elevation).toBe(1.25);
    expect(furnitureLabel('shoe_rack')).toBe('Shoe rack');
  });
});

describe('numbers and geometry', () => {
  it('snaps to a step without float noise; a step of 0 is off', () => {
    expect(snap(3.4712, 0.01)).toBe(3.47);
    expect(snap(3.33, 0.05)).toBe(3.35);
    expect(snap(1.26, 0.1)).toBe(1.3);
    expect(snap(1.2345, 0)).toBe(1.2345);
    expect(snapPoint([0.026, -0.024], 0.05)).toEqual([0.05, 0]);
  });

  it('normalises angles to (-180, 180]', () => {
    expect(normalizeDegrees(270)).toBe(-90);
    expect(normalizeDegrees(-180)).toBe(180);
    expect(normalizeDegrees(540)).toBe(180);
    expect(normalizeDegrees(12.5)).toBe(12.5);
  });

  it('measures walls: length and angle (counter-clockwise on the plan)', () => {
    expect(wallLength({ a: [0, 0], b: [3, 4] })).toBe(5);
    expect(wallAngle({ a: [0, 0], b: [1, 0] })).toBe(0);
    expect(wallAngle({ a: [0, 0], b: [0, -1] })).toBe(90); // up on the plan
    expect(wallAngle({ a: [0, 0], b: [-1, 0] })).toBe(180);
  });

  it('tests points in polygons and finds the room at a point (smallest wins)', () => {
    const sq: Point[] = [[0, 0], [2, 0], [2, 2], [0, 2]];
    expect(pointInPolygon([1, 1], sq)).toBe(true);
    expect(pointInPolygon([3, 1], sq)).toBe(false);
    let l = addRoomRect(emptyLayout(), [0, 0], [10, 10], { id: 'big' });
    l = addRoomRect(l, [1, 1], [3, 3], { id: 'small' });
    expect(roomAt(l, [2, 2])?.id).toBe('small');
    expect(roomAt(l, [5, 5])?.id).toBe('big');
    expect(roomAt(l, [20, 20])).toBeNull();
  });

  it('spots outlines that cross themselves', () => {
    expect(isSelfIntersecting([[0, 0], [2, 0], [2, 2], [0, 2]])).toBe(false);
    expect(isSelfIntersecting([[0, 0], [2, 2], [2, 0], [0, 2]])).toBe(true);
    expect(isSelfIntersecting([[0, 0], [1, 1], [2, 2]])).toBe(true); // flat
    expect(polygonArea([[0, 0], [2, 0], [2, 2], [0, 2]])).toBe(4);
  });

  it('newId is unique and API-safe', () => {
    const ids = new Set(Array.from({ length: 500 }, () => newId('fu')));
    expect(ids.size).toBe(500);
    for (const id of ids) { expect(id).toMatch(/^fu-[a-z0-9]+$/); expect(id.length).toBeLessThanOrEqual(64); }
  });
});

describe('immutability and placeholder', () => {
  it('never mutates its input and every change clears placeholder', () => {
    const l = deepFreeze(demo());
    expect(l.placeholder).toBe(true);
    const ops: ((x: HomeLayout) => HomeLayout)[] = [
      (x) => moveWallEnd(x, 0, 'a', [-5.3, -3.9]),
      (x) => moveWall(x, 1, 0.1, 0),
      (x) => updateWall(x, 0, { thickness: 0.25, height: 2.7 }),
      (x) => setWallLength(x, 2, 5),
      (x) => setWallAngle(x, 2, 10),
      (x) => deleteWall(x, 0),
      (x) => addOpening(x, 0, 'door', 5),
      (x) => moveOpening(x, 0, 0, 2),
      (x) => deleteOpening(x, 0, 0),
      (x) => moveRoom(x, 'living', 0.1, 0.1),
      (x) => moveVertex(x, 'living', 0, [-5, -3.5]),
      (x) => insertVertex(x, 'living', 0),
      (x) => removeVertex(x, 'living', 0),
      (x) => updateRoom(x, 'living', { name: 'Lounge' }),
      (x) => deleteRoom(x, 'living'),
      (x) => moveFurniture(x, 'living-sofa', [0, 0]),
      (x) => rotateFurniture(x, 'living-sofa', 45),
      (x) => resizeFurniture(x, 'living-sofa', [2, 1, 1]),
      (x) => duplicateFurniture(x, 'living-sofa', 'copy'),
      (x) => deleteFurniture(x, 'living-sofa'),
      (x) => moveFixture(x, 'f-living-arc', [0, 0]),
      (x) => setFixtureHeight(x, 'f-living-arc', 1),
      (x) => setFixtureKind(x, 'f-living-arc', 'bulb'),
      (x) => linkFixture(x, 'f-living-arc', 'light-x'),
      (x) => deleteFixture(x, 'f-living-arc'),
      (x) => addFurniture(x, 'plant', [0, 0]),
      (x) => addFixture(x, 'spot', [0, 0]),
      (x) => addWall(x, [0, 0], [1, 0]),
      (x) => addRoomRect(x, [10, 10], [12, 12]),
      (x) => renameLayout(x, 'Flat'),
    ];
    for (const op of ops) {
      const out = op(l);
      expect(out).not.toBe(l);
      expect(out.placeholder).toBe(false);
    }
    expect(l).toEqual(demo());
  });

  it('returns the same object when nothing applies', () => {
    const l = box();
    expect(moveWallEnd(l, 99, 'a', [0, 0])).toBe(l);
    expect(moveFurniture(l, 'nope', [0, 0])).toBe(l);
    expect(moveFurniture(l, 's1', [2, 1.5])).toBe(l); // already there
    expect(deleteRoom(l, 'nope')).toBe(l);
    expect(setFixtureHeight(l, 'f1', 2.45)).toBe(l);
    expect(addRoomRect(l, [0, 0], [1, 1], { id: 'r1' })).toBe(l); // id taken
  });
});

describe('walls', () => {
  it('adds walls with default thickness and height, skipping zero length and the limit', () => {
    const l = addWall(emptyLayout(), [0, 0], [3.47, 0]);
    expect(l.walls[0]).toEqual({ a: [0, 0], b: [3.47, 0], thickness: 0.12, height: 2.5 });
    expect(addWall(l, [1, 1], [1, 1.005])).toBe(l);
    const full = { ...l, walls: Array.from({ length: LIMITS.walls }, () => l.walls[0]!) };
    expect(addWall(full, [0, 0], [1, 0])).toBe(full);
  });

  it('moving an end moves the joined ends with it (within 1 mm), not others', () => {
    let l = box();
    l = { ...l, walls: [...l.walls, { a: [0.002, 0], b: [0.002, -2] }] }; // 2 mm away: not joined
    const out = moveWallEnd(l, 0, 'b', [4.5, -0.5]);
    expect(out.walls[0]!.b).toEqual([4.5, -0.5]);
    expect(out.walls[1]!.a).toEqual([4.5, -0.5]);
    expect(out.walls[4]!.a).toEqual([0.002, 0]);
    const lone = moveWallEnd(l, 0, 'b', [4.5, -0.5], false);
    expect(lone.walls[1]!.a).toEqual([4, 0]);
  });

  it('does not collapse a wall to nothing', () => {
    const l = box();
    expect(moveWallEnd(l, 0, 'b', [0, 0])).toBe(l);
  });

  it('moving a whole wall stretches the walls joined to it', () => {
    const out = moveWall(box(), 0, 0, -1);
    expect(out.walls[0]).toMatchObject({ a: [0, -1], b: [4, -1] });
    expect(out.walls[1]!.a).toEqual([4, -1]);
    expect(out.walls[3]!.b).toEqual([0, -1]);
    expect(out.walls[2]).toEqual(box().walls[2]);
  });

  it('exact fields: ends, length (end b moves), angle, thickness and height', () => {
    const l = box();
    const a = updateWall(l, 0, { a: [-1, 0] });
    expect(a.walls[0]!.a).toEqual([-1, 0]);
    expect(a.walls[3]!.b).toEqual([-1, 0]); // joined
    const len = setWallLength(l, 0, 3.47);
    expect(len.walls[0]!.b).toEqual([3.47, 0]);
    expect(wallLength(len.walls[0]!)).toBeCloseTo(3.47, 9);
    expect(len.walls[1]!.a).toEqual([3.47, 0]);
    const ang = setWallAngle(l, 0, 90);
    expect(ang.walls[0]!.b).toEqual([0, -4]);
    expect(wallAngle(ang.walls[0]!)).toBe(90);
    const th = updateWall(l, 0, { thickness: 0.2, height: 2.8 });
    expect(th.walls[0]).toMatchObject({ thickness: 0.2, height: 2.8 });
    expect(updateWall(l, 0, { thickness: 0.12 })).toBe(l);
    expect(updateWall(l, 0, { thickness: 0 }).walls[0]!.thickness).toBe(0.01);
    expect(updateWall(l, 0, { height: 99 }).walls[0]!.height).toBe(50);
  });

  it('deleting a wall takes its openings with it', () => {
    const l = addOpening(box(), 0, 'door', 1);
    const out = deleteWall(l, 0);
    expect(out.walls).toHaveLength(3);
    expect(out.walls.some((w) => w.openings?.length)).toBe(false);
  });

  it('snaps a point to a wall end within 15 cm, ignoring the dragged end', () => {
    const l = box();
    expect(snapToWallEnds(l, [4.1, 0.1])).toEqual([4, 0]);
    expect(snapToWallEnds(l, [4.2, 0.2])).toEqual([4.2, 0.2]);
    expect(snapToWallEnds(l, [4.05, 0], 0.15, [{ wall: 0, end: 'b' }, { wall: 1, end: 'a' }])).toEqual([4.05, 0]);
  });
});

describe('openings', () => {
  it('adds a door or window inside its wall with defaults', () => {
    const l = addOpening(box(), 0, 'door', 1);
    expect(l.walls[0]!.openings).toEqual([{ at: 1, width: 0.9, kind: 'door', head: 2.1 }]);
    const w = addOpening(box(), 0, 'window', 2);
    expect(w.walls[0]!.openings![0]).toEqual({ at: 2, width: 1.2, kind: 'window', sill: 0.9, head: 2.15 });
  });

  it('keeps openings inside the wall', () => {
    let l = addOpening(box(), 0, 'door', 0);
    expect(l.walls[0]!.openings![0]!.at).toBe(0.45);
    l = moveOpening(l, 0, 0, 99);
    expect(l.walls[0]!.openings![0]!.at).toBe(3.55);
    l = updateOpening(l, 0, 0, { width: 10 });
    expect(l.walls[0]!.openings![0]).toMatchObject({ width: 4, at: 2 });
  });

  it('updates exact fields; a door has no sill; head stays under the wall top', () => {
    let l = addOpening(box(), 0, 'window', 2);
    l = updateOpening(l, 0, 0, { sill: 1.1, head: 2.2, width: 0.8, at: 1.5 });
    expect(l.walls[0]!.openings![0]).toEqual({ at: 1.5, width: 0.8, kind: 'window', sill: 1.1, head: 2.2 });
    l = updateOpening(l, 0, 0, { head: 9 });
    expect(l.walls[0]!.openings![0]!.head).toBe(2.5);
    l = updateOpening(l, 0, 0, { kind: 'door' });
    expect(l.walls[0]!.openings![0]!.sill).toBeUndefined();
    l = updateOpening(l, 0, 0, { kind: 'window' });
    expect(l.walls[0]!.openings![0]!.sill).toBe(0.9);
  });

  it('slides along its wall when translated, and deletes', () => {
    let l = addOpening(box(), 1, 'door', 1); // wall 1 runs +z
    l = translate(l, { type: 'opening', wall: 1, index: 0 }, 5, 0.5); // only the along-wall part counts
    expect(l.walls[1]!.openings![0]!.at).toBe(1.5);
    l = deleteOpening(l, 1, 0);
    expect(l.walls[1]!.openings).toBeUndefined();
  });
});

describe('rooms', () => {
  it('adds a rectangle or polygon wound like the contract, with defaults', () => {
    const l = addRoomRect(emptyLayout(), [3, 2], [0, 0], { id: 'k', archetype: 'kitchen' });
    const r = l.rooms[0]!;
    expect(r).toMatchObject({ id: 'k', name: 'Kitchen', archetype: 'kitchen', floor: 'tile' });
    expect(signedArea(r.polygon)).toBeGreaterThan(0);
    expect(roomArea(r)).toBe(6);
    const cw = addRoomPolygon(emptyLayout(), [[0, 0], [0, 2], [2, 2], [2, 0]], { id: 'p' });
    expect(signedArea(cw.rooms[0]!.polygon)).toBeGreaterThan(0);
    // The demo's own winding is the same.
    for (const room of demo().rooms) expect(signedArea(room.polygon)).toBeGreaterThan(0);
  });

  it('refuses outlines that cannot be drawn', () => {
    const l = emptyLayout();
    expect(addRoomPolygon(l, [[0, 0], [1, 0]])).toBe(l);
    expect(addRoomPolygon(l, [[0, 0], [1, 0], [2, 0]])).toBe(l);
    expect(addRoomRect(l, [0, 0], [0.005, 2])).toBe(l);
    expect(addRoomPolygon(l, [[0, 0], [1, 0], [1, 1], [0, 0.0001]])).not.toBe(l);
  });

  it('a new room takes in furniture and lamps left without a room', () => {
    let l = box();
    l = deleteRoom(l, 'r1'); // no rooms left: they keep their old room id
    expect(l.furniture[0]!.roomId).toBe('r1');
    l = addRoomRect(l, [0, 0], [4, 3], { id: 'r2' });
    expect(l.furniture[0]!.roomId).toBe('r2');
    expect(l.fixtures[0]!.roomId).toBe('r2');
  });

  it('updates name, type, floor and Hue link (one model room per Hue room)', () => {
    let l = addRoomRect(box(), [5, 0], [7, 2], { id: 'r2', hueRoomId: 'hue-1' });
    l = updateRoom(l, 'r1', { name: '  Lounge ', archetype: 'office', floor: 'stone', hueRoomId: 'hue-1' });
    expect(l.rooms[0]).toMatchObject({ name: 'Lounge', archetype: 'office', floor: 'stone', hueRoomId: 'hue-1' });
    expect(l.rooms[1]!.hueRoomId).toBeUndefined();
    l = updateRoom(l, 'r1', { floor: null, hueRoomId: null, name: '' });
    expect(l.rooms[0]!.floor).toBeUndefined();
    expect(l.rooms[0]!.hueRoomId).toBeUndefined();
    expect(l.rooms[0]!.name).toBe('Lounge');
    expect(updateRoom(l, 'r1', { name: 'Lounge' })).toBe(l);
  });

  it('moves the outline, corners; inserts and removes corners (at least 3)', () => {
    let l = box();
    l = moveRoom(l, 'r1', 1, 0.5);
    expect(l.rooms[0]!.polygon).toEqual([[1, 0.5], [5, 0.5], [5, 3.5], [1, 3.5]]);
    expect(l.furniture[0]!.position).toEqual([2, 0, 1.5]); // contents stay put
    l = moveVertex(l, 'r1', 2, [5.5, 4]);
    expect(l.rooms[0]!.polygon[2]).toEqual([5.5, 4]);
    l = insertVertex(l, 'r1', 0);
    expect(l.rooms[0]!.polygon).toHaveLength(5);
    expect(l.rooms[0]!.polygon[1]).toEqual([3, 0.5]);
    l = insertVertex(l, 'r1', 4, [0.8, 2]);
    expect(l.rooms[0]!.polygon[5]).toEqual([0.8, 2]);
    l = removeVertex(l, 'r1', 1);
    l = removeVertex(l, 'r1', 1);
    l = removeVertex(l, 'r1', 1);
    expect(l.rooms[0]!.polygon).toHaveLength(3);
    expect(removeVertex(l, 'r1', 0)).toBe(l);
    const exact = setRoomPolygon(l, 'r1', [[0, 0], [3.47, 0], [3.47, 2.05]]);
    expect(exact.rooms[0]!.polygon).toEqual([[0, 0], [3.47, 0], [3.47, 2.05]]);
  });

  it('deleting a room reassigns its furniture and lamps: where they stand, else the nearest room', () => {
    let l = box();
    l = addRoomRect(l, [0, 0], [2, 3], { id: 'left' });   // overlaps the left half
    l = addRoomRect(l, [10, 10], [12, 12], { id: 'far' });
    l = addFurniture(l, 'chair', [3.5, 1], { id: 'c-right', roomId: 'r1' });
    l = addFurniture(l, 'chair', [1, 1], { id: 'c-left', roomId: 'r1' });
    l = addFurniture(l, 'chair', [9, 9], { id: 'c-out', roomId: 'r1' });
    const out = deleteRoom(l, 'r1');
    expect(out.rooms.map((r) => r.id)).toEqual(['left', 'far']);
    const room = (id: string) => out.furniture.find((f) => f.id === id)!.roomId;
    expect(room('c-left')).toBe('left');
    expect(room('c-right')).toBe('left'); // nearest centre (1, 1.5) beats (11, 11)
    expect(room('c-out')).toBe('far');
    expect(out.furniture).toHaveLength(l.furniture.length);
    expect(out.fixtures).toHaveLength(l.fixtures.length);
  });

  it('deleting the demo living room keeps all its furniture and lamps in other rooms', () => {
    const l = demo();
    const out = deleteRoom(l, 'living');
    expect(out.furniture).toHaveLength(l.furniture.length);
    const ids = new Set(out.rooms.map((r) => r.id));
    for (const f of [...out.furniture, ...out.fixtures]) expect(ids.has(f.roomId)).toBe(true);
  });
});

describe('furniture', () => {
  it('adds from the catalogue at the default size in the room it stands in', () => {
    const l = addFurniture(box(), 'tv', [1, 1], { id: 't' });
    expect(l.furniture.at(-1)).toEqual({ id: 't', kind: 'tv', roomId: 'r1', position: [1, 1.25, 1], rotation: 0, size: [1.4, 0.8, 0.05] });
    expect(addFurniture(box(), 'Bad Kind!', [1, 1])).toEqual(box()); // refused
  });

  it('moves (room follows), keeps elevation, rotates, resizes, changes kind', () => {
    let l = addRoomRect(box(), [4, 0], [8, 3], { id: 'r2' });
    l = setFurnitureElevation(l, 's1', 0.3);
    l = moveFurniture(l, 's1', [6, 1]);
    expect(l.furniture[0]).toMatchObject({ position: [6, 0.3, 1], roomId: 'r2' });
    l = moveFurniture(l, 's1', [50, 50]); // outside every room keeps its room
    expect(l.furniture[0]!.roomId).toBe('r2');
    l = rotateFurniture(l, 's1', 450);
    expect(l.furniture[0]!.rotation).toBe(90);
    l = resizeFurniture(l, 's1', [2.05, 0.8, 0]);
    expect(l.furniture[0]!.size).toEqual([2.05, 0.8, 0.01]);
    l = setFurnitureKind(l, 's1', 'bench');
    expect(l.furniture[0]!.kind).toBe('bench');
  });

  it('duplicates 20 cm away with a new id, and deletes', () => {
    let l = duplicateFurniture(box(), 's1', 's2');
    expect(l.furniture[1]).toMatchObject({ id: 's2', kind: 'sofa', position: [2.2, 0, 1.7], roomId: 'r1' });
    expect(duplicateFurniture(l, 's1', 's2')).toBe(l); // id taken
    l = duplicateElement(l, { type: 'furniture', id: 's2' }, 's3');
    expect(l.furniture[2]!.position).toEqual([2.4, 0, 1.9]);
    l = deleteFurniture(l, 's2');
    expect(l.furniture.map((f) => f.id)).toEqual(['s1', 's3']);
  });
});

describe('fixtures', () => {
  it('adds at the kind height, moves, sets height and kind', () => {
    let l = addFixture(box(), 'table_lamp', [1, 1], { id: 't' });
    // No table under it: a table lamp is on the floor (the "on the table" tests below put one on a table).
    expect(l.fixtures.at(-1)).toEqual({ id: 't', kind: 'table_lamp', roomId: 'r1', position: [1, 0, 1] });
    l = moveFixture(l, 't', [3, 2]);
    expect(l.fixtures.at(-1)!.position).toEqual([3, 0, 2]);
    l = setFixtureHeight(l, 't', 1.2);
    expect(l.fixtures.at(-1)!.position[1]).toBe(1.2);
    l = setFixtureHeight(l, 't', -1);
    expect(l.fixtures.at(-1)!.position[1]).toBe(0);
    l = setFixtureKind(l, 't', 'pendant');
    expect(l.fixtures.at(-1)!.kind).toBe('pendant');
  });

  it('links one lamp per Hue light, unlinks, and duplicates unlinked', () => {
    let l = addFixture(box(), 'spot', [1, 1], { id: 'f2', hueLightId: 'L1' });
    l = linkFixture(l, 'f1', 'L1');
    expect(l.fixtures.find((f) => f.id === 'f1')!.hueLightId).toBe('L1');
    expect('hueLightId' in l.fixtures.find((f) => f.id === 'f2')!).toBe(false);
    expect(linkFixture(l, 'f1', 'L1')).toBe(l);
    l = duplicateFixture(l, 'f1', 'f3');
    expect(l.fixtures.find((f) => f.id === 'f3')!.hueLightId).toBeUndefined();
    l = linkFixture(l, 'f1', null);
    expect(l.fixtures.find((f) => f.id === 'f1')!.hueLightId).toBeUndefined();
    l = deleteFixture(l, 'f1');
    expect(l.fixtures.map((f) => f.id)).toEqual(['f2', 'f3']);
  });

  it('adding a lamp for a light already shown elsewhere moves the link to it', () => {
    let l = linkFixture(box(), 'f1', 'L1');
    l = addFixture(l, 'bulb', [1, 1], { id: 'f2', hueLightId: 'L1' });
    expect(l.fixtures.map((f) => f.hueLightId ?? null)).toEqual([null, 'L1']);
  });
});

describe('any element', () => {
  it('translate and nudge move every kind of element', () => {
    const l = box();
    expect(translate(l, { type: 'furniture', id: 's1' }, 0.01, 0).furniture[0]!.position).toEqual([2.01, 0, 1.5]);
    expect(translate(l, { type: 'fixture', id: 'f1' }, 0, -0.1).fixtures[0]!.position).toEqual([2, 2.45, 1.4]);
    expect(translate(l, { type: 'room', id: 'r1' }, 1, 0).rooms[0]!.polygon[0]).toEqual([1, 0]);
    expect(translate(l, { type: 'wall', index: 0 }, 0, 1).walls[0]!.a).toEqual([0, 1]);
    expect(nudge(l, { type: 'furniture', id: 's1' }, 'left', 0.1).furniture[0]!.position).toEqual([1.9, 0, 1.5]);
    expect(nudge(l, { type: 'furniture', id: 's1' }, 'up', 0.01).furniture[0]!.position).toEqual([2, 0, 1.49]);
    expect(nudge(l, { type: 'furniture', id: 's1' }, 'down', 0.01).furniture[0]!.position).toEqual([2, 0, 1.51]);
    expect(nudge(l, { type: 'furniture', id: 's1' }, 'right', 0.01).furniture[0]!.position).toEqual([2.01, 0, 1.5]);
  });

  it('repeated 1 cm nudges stay exact', () => {
    let l = box();
    for (let i = 0; i < 7; i++) l = nudge(l, { type: 'furniture', id: 's1' }, 'right', 0.01);
    expect(l.furniture[0]!.position[0]).toBe(2.07);
  });

  it('deleteElement, elementExists, elementCenter and sameRef', () => {
    let l = addOpening(box(), 0, 'door', 1);
    const refs = [
      { type: 'opening', wall: 0, index: 0 }, { type: 'furniture', id: 's1' }, { type: 'fixture', id: 'f1' },
      { type: 'room', id: 'r1' }, { type: 'wall', index: 3 },
    ] as const;
    expect(elementCenter(l, refs[0])).toEqual([1, 0]);
    expect(elementCenter(l, refs[3])).toEqual([2, 1.5]);
    for (const ref of refs) {
      expect(elementExists(l, ref)).toBe(true);
      l = deleteElement(l, ref);
      expect(elementExists(l, ref)).toBe(false);
    }
    expect(duplicateElement(l, { type: 'wall', index: 0 })).toBe(l);
    expect(sameRef({ type: 'wall', index: 1 }, { type: 'wall', index: 1 })).toBe(true);
    expect(sameRef({ type: 'room', id: 'a' }, { type: 'furniture', id: 'a' })).toBe(false);
    expect(sameRef(null, null)).toBe(true);
  });

  it('distances to the nearest wall face on each side', () => {
    const l = box(); // walls 12 cm thick: faces 6 cm in
    const d = nearestWallDistances(l, [1, 1]);
    expect(d.left).toBeCloseTo(0.94, 9);
    expect(d.right).toBeCloseTo(2.94, 9);
    expect(d.up).toBeCloseTo(0.94, 9);
    expect(d.down).toBeCloseTo(1.94, 9);
    const edges = nearestWallDistances(l, [1, 1], [0.5, 0.25]);
    expect(edges.left).toBeCloseTo(0.44, 9);
    expect(edges.up).toBeCloseTo(0.69, 9);
    const outside = nearestWallDistances(l, [-1, 10]);
    expect(outside.left).toBeNull();
    expect(outside.up).toBeNull();
  });
});

describe('validate', () => {
  it('the demo home has no warnings', () => {
    expect(validate(demo())).toEqual([]);
  });

  it('warns about crossed outlines, openings that do not fit, and items outside every room', () => {
    let l = box();
    l = setRoomPolygon(addRoomRect(l, [5, 0], [7, 2], { id: 'bow' }), 'bow', [[5, 0], [7, 2], [7, 0], [5, 2]]);
    l = addOpening(l, 0, 'window', 1);
    l = addOpening(l, 0, 'door', 1.2); // overlaps the window
    l = addOpening(l, 1, 'door', 1);
    l = setWallLength(l, 1, 1.2); // the door no longer fits
    l = addFurniture(l, 'plant', [20, 20], { id: 'out' });
    l = addFixture(l, 'bulb', [-5, -5], { id: 'out-lamp' });
    const w = validate(l);
    expect(w).toEqual(expect.arrayContaining([
      { ref: { type: 'room', id: 'bow' }, message: expect.stringMatching(/crosses itself/) },
      { ref: { type: 'opening', wall: 0, index: 0 }, message: expect.stringMatching(/overlaps/) },
      { ref: { type: 'opening', wall: 0, index: 1 }, message: expect.stringMatching(/overlaps/) },
      { ref: { type: 'opening', wall: 1, index: 0 }, message: 'This door does not fit on its wall.' },
      { ref: { type: 'furniture', id: 'out' }, message: expect.stringMatching(/outside every room/) },
      { ref: { type: 'fixture', id: 'out-lamp' }, message: expect.stringMatching(/outside every room/) },
      // The shortened wall now runs through the sofa.
      { ref: { type: 'furniture', id: 's1' }, message: 'It is inside a wall.' },
    ]));
    expect(w).toHaveLength(7);
  });
});

describe('History', () => {
  const step = (n: number) => ({ ...emptyLayout(), name: `v${n}` });

  it('undoes and redoes; a new push drops the redo branch', () => {
    const h = new History(step(0));
    expect(h.canUndo).toBe(false);
    h.push(step(1));
    h.push(step(2));
    expect(h.undo()!.name).toBe('v1');
    expect(h.canRedo).toBe(true);
    expect(h.redo()!.name).toBe('v2');
    expect(h.redo()).toBeNull();
    h.undo();
    h.push(step(3));
    expect(h.canRedo).toBe(false);
    expect(h.undo()!.name).toBe('v1');
    expect(h.undo()!.name).toBe('v0');
    expect(h.undo()).toBeNull();
  });

  it('coalesces pushes with the same key into one step until undo or a break', () => {
    const h = new History(step(0));
    h.push(step(1), 'drag-a');
    h.push(step(2), 'drag-a');
    h.push(step(3), 'drag-a');
    expect(h.depth).toBe(1);
    expect(h.present.name).toBe('v3');
    h.push(step(4), 'drag-b');
    expect(h.depth).toBe(2);
    h.breakCoalescing();
    h.push(step(5), 'drag-b');
    expect(h.depth).toBe(3);
    h.undo();
    h.push(step(6), 'drag-b'); // after undo: a new step
    expect(h.depth).toBe(3);
    expect(h.undo()!.name).toBe('v4');
  });

  it('keeps at most the limit of undo steps (200 by default)', () => {
    expect(HISTORY_LIMIT).toBe(200);
    const h = new History(step(0));
    for (let i = 1; i <= 250; i++) h.push(step(i));
    expect(h.depth).toBe(200);
    let last = h.present;
    while (h.canUndo) last = h.undo()!;
    expect(last.name).toBe('v50');
  });

  it('reset and map', () => {
    const h = new History(step(0));
    h.push(step(1));
    h.map((l, isPresent) => ({ ...l, name: `${l.name}${isPresent ? '*' : ''}` }));
    expect(h.present.name).toBe('v1*');
    expect(h.undo()!.name).toBe('v0');
    h.reset(step(9));
    expect(h.canUndo || h.canRedo).toBe(false);
  });
});

describe('joined ends are worked out once per drag', () => {
  const two = () => addWall(addWall(emptyLayout(), [0, 0], [2, 0]), [3, 0], [3, 2]);

  it('dragging an end over another wall\'s end does not pick that wall up', () => {
    const l = two();
    const ends = wallEndsAt(l, l.walls[0]!.b); // at the start of the drag: only itself
    let x = moveWallEnd(l, 0, 'b', [3, 0], ends); // a frame lands on wall 1's start
    x = moveWallEnd(x, 0, 'b', [4, 1], ends);
    expect(x.walls[0]).toMatchObject({ a: [0, 0], b: [4, 1] });
    expect(x.walls[1]).toMatchObject({ a: [3, 0], b: [3, 2] });
    // Without the list (worked out each frame) the other wall would have been stretched.
    const each = moveWallEnd(moveWallEnd(l, 0, 'b', [3, 0]), 0, 'b', [4, 1]);
    expect(each.walls[1]!.a).toEqual([4, 1]);
  });

  it('moving a wall over another wall\'s end does not pick that wall up', () => {
    const l = addWall(addWall(emptyLayout(), [0, 0], [0, 2]), [1, 0], [1, 3]);
    const joints = wallJoints(l, 0);
    let x = moveWall(l, 0, 1, 0, joints); // its start lands on wall 1's start
    x = moveWall(x, 0, 1, 0, joints);
    expect(x.walls[0]).toMatchObject({ a: [2, 0], b: [2, 2] });
    expect(x.walls[1]).toMatchObject({ a: [1, 0], b: [1, 3] });
  });

  it('ends joined when the drag starts still move together', () => {
    const l = addWall(addWall(emptyLayout(), [0, 0], [2, 0]), [2, 0], [2, 2]);
    const ends = wallEndsAt(l, [2, 0]);
    const x = moveWallEnd(moveWallEnd(l, 0, 'b', [2.5, 0], ends), 0, 'b', [3, 0.5], ends);
    expect(x.walls[1]!.a).toEqual([3, 0.5]);
    const joints = wallJoints(l, 1);
    expect(moveWall(l, 1, 0.5, 0, joints).walls[0]!.b).toEqual([2.5, 0]);
  });

  it('typed ends use the joints given, so x then y never passes through another wall', () => {
    const l = two();
    const joints = wallJoints(l, 0);
    let x = updateWall(l, 0, { b: [3, 0] }, joints);
    x = updateWall(x, 0, { b: [3, -1] }, joints);
    expect(x.walls[1]!.a).toEqual([3, 0]);
  });
});

describe('the API limits hold for anything the editor can draw', () => {
  it('walls are at most 50 m long', () => {
    const l = emptyLayout();
    expect(addWall(l, [0, 0], [50.5, 0])).toBe(l);
    const w = addWall(l, [0, 0], [10, 0]);
    expect(moveWallEnd(w, 0, 'b', [60, 0])).toBe(w);
    expect(moveWallEnd(w, 0, 'b', [50, 0]).walls[0]!.b).toEqual([50, 0]);
    // A joined wall stretched past 50 m refuses the move too.
    const j = addWall(addWall(l, [0, 0], [49, 0]), [49, 0], [49, 5]);
    expect(moveWall(j, 1, 2, 0)).toBe(j);
    // A door near the far end stays inside what the API accepts for `at`.
    const d = addOpening(moveWallEnd(w, 0, 'b', [50, 0]), 0, 'door', 99);
    expect(d.walls[0]!.openings![0]!.at).toBeLessThanOrEqual(50);
  });
});

describe('nudging a door or window', () => {
  it('moves it exactly one step along its wall, at any wall angle', () => {
    let l = addOpening(addWall(emptyLayout(), [0, 0], [3, 3]), 0, 'door', 2);
    const at0 = l.walls[0]!.openings![0]!.at;
    l = nudge(l, { type: 'opening', wall: 0, index: 0 }, 'right', 0.01);
    expect(l.walls[0]!.openings![0]!.at).toBe(Math.round((at0 + 0.01) * 1e6) / 1e6);
    l = nudge(l, { type: 'opening', wall: 0, index: 0 }, 'up', 0.1);
    expect(l.walls[0]!.openings![0]!.at).toBe(Math.round((at0 - 0.09) * 1e6) / 1e6);
    // Across a vertical wall: left/up go towards the start.
    const v = addOpening(addWall(emptyLayout(), [0, 0], [0, 3]), 0, 'window', 1.5);
    expect(nudge(v, { type: 'opening', wall: 0, index: 0 }, 'left', 0.01).walls[0]!.openings![0]!.at).toBe(1.49);
    expect(nudge(v, { type: 'opening', wall: 0, index: 0 }, 'down', 0.01).walls[0]!.openings![0]!.at).toBe(1.51);
  });
});

describe('elementBounds', () => {
  it('boxes each kind of element on the plan', () => {
    let l = addWall(emptyLayout(), [0, 0], [4, 0]);
    l = addOpening(l, 0, 'door', 2);
    l = addRoomRect(l, [0, 0], [4, 3], { id: 'r' });
    l = addFurniture(l, 'sofa', [2, 1], { id: 's', size: [2, 0.8, 1], rotation: 90 });
    l = addFixture(l, 'ceiling', [1, 1], { id: 'f' });
    expect(elementBounds(l, { type: 'wall', index: 0 })).toEqual([0, 0, 4, 0]);
    expect(elementBounds(l, { type: 'opening', wall: 0, index: 0 })).toEqual([1.55, 0, 2.45, 0]);
    expect(elementBounds(l, { type: 'room', id: 'r' })).toEqual([0, 0, 4, 3]);
    const s = elementBounds(l, { type: 'furniture', id: 's' })!.map((v) => Math.round(v * 1e6) / 1e6);
    expect(s).toEqual([1.5, 0, 2.5, 2]);
    expect(elementBounds(l, { type: 'fixture', id: 'f' })).toEqual([0.85, 0.85, 1.15, 1.15]);
    expect(elementBounds(l, { type: 'fixture', id: 'nope' })).toBeNull();
  });
});

describe('site (live sun)', () => {
  const site = { lat: 59.32934567, lon: 18.06861234, northDeg: 0 };

  it('sets a site to 4 decimals, north to one decimal in [0, 360)', () => {
    const l = deepFreeze(demo());
    const out = setSite(l, { ...site, northDeg: -90 });
    expect(out.site).toEqual({ lat: 59.3293, lon: 18.0686, northDeg: 270 });
    expect(out.placeholder).toBe(false);
    expect(out.rooms).toBe(l.rooms); // the rest is shared
    expect(l.site).toBeUndefined();
    expect(setSite(l, { lat: 1, lon: 2 }).site).toEqual({ lat: 1, lon: 2, northDeg: 0 });
    expect(setSite(l, { lat: -0.00001, lon: 0 }).site!.lat).toBe(0);
    expect(Object.is(setSite(l, { lat: -0.00001, lon: 0 }).site!.lat, -0)).toBe(false);
  });

  it('a patch changes only what it names; the same values change nothing', () => {
    const l = setSite(demo(), site);
    const turned = setSite(l, { northDeg: 12.34 });
    expect(turned.site).toEqual({ lat: 59.3293, lon: 18.0686, northDeg: 12.3 });
    expect(setSite(turned, { northDeg: 12.3 })).toBe(turned);
    expect(setSite(turned, { lat: 59.32931 })).toBe(turned); // same at 4 decimals
    expect(setNorth(turned, 372.3).site!.northDeg).toBe(12.3 + 0);
    expect(setNorth(turned, 359.97).site!.northDeg).toBe(0);
  });

  it('refuses what cannot be a place, and a new site without both coordinates', () => {
    const l = demo();
    expect(setSite(l, { lat: 91, lon: 0 })).toBe(l);
    expect(setSite(l, { lat: 0, lon: -180.5 })).toBe(l);
    expect(setSite(l, { lat: Number.NaN, lon: 0 })).toBe(l);
    expect(setSite(l, { lat: 10 })).toBe(l);
    expect(setSite(l, { northDeg: 90 })).toBe(l);
    expect(setNorth(l, 90)).toBe(l);
    const withSite = setSite(l, site);
    expect(setSite(withSite, { northDeg: Number.POSITIVE_INFINITY })).toBe(withSite);
    expect(setSite(l, { lat: 90, lon: 180 }).site).toEqual({ lat: 90, lon: 180, northDeg: 0 });
    expect(setSite(l, { lat: -90, lon: -180 }).site).toEqual({ lat: -90, lon: -180, northDeg: 0 });
  });

  it('null removes the site (and nothing to remove changes nothing)', () => {
    const l = demo();
    expect(setSite(l, null)).toBe(l);
    const withSite = setSite(l, site);
    const out = setSite(withSite, null);
    expect('site' in out).toBe(false);
    expect(out.walls).toBe(withSite.walls);
  });

  it('north wraps and keeps one decimal', () => {
    expect(normalizeNorth(0)).toBe(0);
    expect(normalizeNorth(360)).toBe(0);
    expect(normalizeNorth(-0.04)).toBe(0);
    expect(normalizeNorth(-45)).toBe(315);
    expect(normalizeNorth(725.26)).toBe(5.3);
    expect(normalizeNorth(Number.NaN)).toBe(0);
    expect(validLatitude(90)).toBe(true);
    expect(validLatitude('1')).toBe(false);
    expect(validLongitude(-180)).toBe(true);
    expect(validLongitude(181)).toBe(false);
  });
});

describe('light types (docs/LIGHT-TYPES.md)', () => {
  const fx = (l: HomeLayout, id: string) => l.fixtures.find((f) => f.id === id)!;
  const at = (kind: Parameters<typeof addFixture>[1], id = 'x') => addFixture(box(), kind, [1, 1], { id });

  it('lists all 11 types with the owner\'s words, in the picker\'s groups', () => {
    expect(LAMP_KINDS.map((k) => [k.kind, k.label, k.group])).toEqual([
      ['ceiling', 'Ceiling light', 'ceiling'],
      ['pendant', 'Pendant light', 'ceiling'],
      ['chandelier', 'Chandelier', 'ceiling'],
      ['recessed', 'Recessed spotlight / downlight', 'ceiling'],
      ['spot', 'Spotlight', 'ceiling'],
      ['track', 'Track lighting', 'ceiling'],
      ['wall', 'Wall light', 'wall'],
      ['floor_lamp', 'Floor lamp', 'standing'],
      ['table_lamp', 'Table lamp', 'standing'],
      ['strip', 'LED strip', 'accent'],
      ['bulb', 'Bulb', 'accent'],
    ]);
    expect(LAMP_GROUPS.map((g) => g.label)).toEqual(['Ceiling', 'Wall', 'Standing', 'Accent']);
    expect(SHADE_STYLES.map((s) => s.id)).toEqual(['drum', 'cone', 'empire', 'dome', 'globe', 'bell', 'cylinder']);
  });

  it('knows which fields each kind uses, and its defaults', () => {
    const uses = Object.fromEntries(LAMP_KINDS.map((k) => [k.kind, [...k.fields].sort()]));
    expect(uses).toEqual({
      ceiling: [], pendant: ['shade'], chandelier: ['arms', 'shade'], recessed: [], spot: ['rotation', 'tilt'],
      track: ['heads', 'length', 'rotation', 'tilt'], wall: ['rotation', 'shade'], floor_lamp: ['shade'], table_lamp: ['shade'],
      strip: ['length', 'rotation'], bulb: [],
    });
    expect(lampKind('track').defaults).toEqual({ rotation: 0, tilt: 90, length: 1.5, heads: 3 });
    expect(lampKind('strip').defaults).toEqual({ rotation: 0, length: 1.0 });
    expect(lampKind('chandelier').defaults).toEqual({ arms: 6 });
    expect(lampKind('spot').defaults).toEqual({ rotation: 0, tilt: 90 });
    for (const k of LAMP_KINDS) {
      expect(carriesShade(k.kind)).toBe(k.shade !== null);
      if (k.shade) expect(fixtureProblems({ id: 'a', kind: k.kind, roomId: 'r', position: [0, 0, 0], shade: k.shade })).toEqual([]);
    }
    expect(fieldApplies('wall', 'rotation')).toBe(true);
    expect(fieldApplies('ceiling', 'rotation')).toBe(false);
    expect(defaultShade('ceiling')).toBeNull();
  });

  it('resolves absent fields to their defaults; null shade is no shade', () => {
    const base = { id: 'a', roomId: 'r', position: [0, 0, 0] as [number, number, number] };
    expect(resolveFixture({ ...base, kind: 'track' })).toEqual({ rotation: 0, tilt: 90, length: 1.5, arms: 0, heads: 3, shade: null });
    expect(resolveFixture({ ...base, kind: 'pendant' }).shade).toEqual(defaultShade('pendant'));
    expect(resolveFixture({ ...base, kind: 'pendant', shade: null }).shade).toBeNull();
    expect(resolveFixture({ ...base, kind: 'chandelier', arms: 8 }).arms).toBe(8);
  });

  it('maps Hue archetypes to a starting kind', () => {
    const cases: [string, string][] = [
      ['pendant_round', 'pendant'], ['ceiling_square', 'ceiling'], ['recessed_ceiling', 'recessed'],
      ['wall_lantern', 'wall'], ['wall_spot', 'wall'], ['hue_lightstrip_tv', 'strip'], ['hue_lightstrip', 'strip'],
      ['floor_shade', 'floor_lamp'], ['table_shade', 'table_lamp'], ['single_spot', 'spot'], ['double_spot', 'spot'],
      ['chandelier', 'chandelier'], ['classic_bulb', 'bulb'], ['hue_go', 'bulb'], ['', 'bulb'],
    ];
    for (const [a, k] of cases) expect([a, fixtureKindForArchetype(a)]).toEqual([a, k]);
  });

  it('adds every kind, with optional fields that apply and are in range', () => {
    for (const k of LAMP_KINDS) {
      const l = at(k.kind);
      // With no table under it a table lamp is on the floor.
      expect(fx(l, 'x')).toEqual({ id: 'x', kind: k.kind, roomId: 'r1', position: [1, k.kind === 'table_lamp' ? 0 : k.height, 1] });
    }
    const strip = addFixture(box(), 'strip', [1, 1], { id: 's', length: 2.37, rotation: 90 });
    expect(fx(strip, 's')).toMatchObject({ length: 2.37, rotation: 90 });
    const b = box();
    expect(addFixture(b, 'ceiling', [1, 1], { id: 'c', length: 1 })).toBe(b);
    expect(addFixture(b, 'strip', [1, 1], { id: 'c', length: 25 })).toBe(b);
    expect(addFixture(b, 'nope' as never, [1, 1], { id: 'c' })).toBe(b);
  });

  it('sets each field exactly, refusing what does not apply or is out of range', () => {
    let l = at('track', 't');
    l = setFixtureRotation(l, 't', 270);
    expect(fx(l, 't').rotation).toBe(-90);
    l = setFixtureTilt(l, 't', 45.5);
    expect(fx(l, 't').tilt).toBe(45.5);
    l = setFixtureLength(l, 't', 3.47);
    expect(fx(l, 't').length).toBe(3.47);
    l = setFixtureHeads(l, 't', 8);
    expect(fx(l, 't').heads).toBe(8);
    for (const op of [
      (x: HomeLayout) => setFixtureRotation(x, 't', 361),
      (x: HomeLayout) => setFixtureRotation(x, 't', Number.NaN),
      (x: HomeLayout) => setFixtureTilt(x, 't', -1),
      (x: HomeLayout) => setFixtureTilt(x, 't', 90.1),
      (x: HomeLayout) => setFixtureLength(x, 't', 0.29),
      (x: HomeLayout) => setFixtureLength(x, 't', 8.01),
      (x: HomeLayout) => setFixtureHeads(x, 't', 0),
      (x: HomeLayout) => setFixtureHeads(x, 't', 9),
      (x: HomeLayout) => setFixtureHeads(x, 't', 2.5),
      (x: HomeLayout) => setFixtureArms(x, 't', 6),
      (x: HomeLayout) => updateFixture(x, 't', { tilt: 10, arms: 6 }),
      (x: HomeLayout) => setFixtureLength(x, 'nope', 1),
    ]) expect(op(l)).toBe(l);
    expect(setFixtureTilt(l, 't', 0)).not.toBe(l);
    expect(setFixtureLength(l, 't', 8)).not.toBe(l);

    let s = at('strip', 's');
    expect(fx(setFixtureLength(s, 's', 20), 's').length).toBe(20);
    expect(setFixtureLength(s, 's', 0.09)).toBe(s);
    expect(setFixtureTilt(s, 's', 10)).toBe(s);
    s = setFixtureLength(s, 's', 0.1);
    expect(fx(s, 's').length).toBe(0.1);

    let c = at('chandelier', 'c');
    c = setFixtureArms(c, 'c', 16);
    expect(fx(c, 'c').arms).toBe(16);
    expect(setFixtureArms(c, 'c', 2)).toBe(c);
    expect(setFixtureArms(c, 'c', 17)).toBe(c);
    expect(setFixtureRotation(c, 'c', 10)).toBe(c);

    const w = at('wall', 'w');
    expect(fx(setFixtureRotation(w, 'w', -360), 'w').rotation).toBe(0);
    expect(fx(setFixtureRotation(w, 'w', 12.5), 'w').rotation).toBe(12.5);
    // undefined puts a field back to its default.
    expect('length' in fx(updateFixture(l, 't', { length: undefined }), 't')).toBe(false);
  });

  it('adds, changes and removes a shade', () => {
    let l = at('floor_lamp', 'f');
    l = addShade(l, 'f');
    expect(fx(l, 'f').shade).toEqual(defaultShade('floor_lamp'));
    l = updateShade(l, 'f', { style: 'cone', color: '#AABBCC', diameter: 0.55, height: 0.4 });
    expect(fx(l, 'f').shade).toEqual({ style: 'cone', color: '#aabbcc', diameter: 0.55, height: 0.4 });
    for (const bad of [
      { diameter: 0.04 }, { diameter: 1.51 }, { height: 0.02 }, { height: 1.01 }, { color: 'red' }, { color: '#abc' },
      { style: 'square' as never },
    ]) expect(updateShade(l, 'f', bad)).toBe(l);
    expect(fx(updateShade(l, 'f', { diameter: 1.5, height: 1 }), 'f').shade).toMatchObject({ diameter: 1.5, height: 1 });
    l = removeShade(l, 'f');
    expect(fx(l, 'f').shade).toBeNull();
    expect(removeShade(l, 'f')).toBe(l);
    expect(updateShade(l, 'f', { diameter: 0.5 })).toBe(l); // nothing to change
    l = addShade(l, 'f', { style: 'globe' });
    expect(fx(l, 'f').shade).toEqual({ ...defaultShade('floor_lamp'), style: 'globe' });
    // A shade-less kind takes none.
    const c = at('ceiling', 'c');
    expect(addShade(c, 'c')).toBe(c);
    expect(removeShade(c, 'c')).toBe(c);
    expect(updateShade(c, 'c', { style: 'drum' })).toBe(c);
    // Absent shade (the built-in one) can be changed directly.
    const p = at('pendant', 'p');
    expect(fx(updateShade(p, 'p', { diameter: 0.6 }), 'p').shade).toEqual({ ...defaultShade('pendant'), diameter: 0.6 });
  });

  it('changing the kind drops unused fields, fills defaults and keeps a shade both carry', () => {
    let l = addFixture(box(), 'strip', [1, 1], { id: 'k', length: 4, rotation: 0, hueLightId: 'L1' });
    // A strip's position is its start, a track's its centre: the line stays where it was.
    l = changeFixtureKind(l, 'k', 'track');
    expect(fx(l, 'k')).toEqual({
      id: 'k', kind: 'track', roomId: 'r1', position: [3, 2.45, 1], hueLightId: 'L1', rotation: 0, length: 4, tilt: 90, heads: 3,
    });
    l = changeFixtureKind(l, 'k', 'strip');
    expect(fx(l, 'k')).toEqual({ id: 'k', kind: 'strip', roomId: 'r1', position: [1, 2.45, 1], hueLightId: 'L1', rotation: 0, length: 4 });
    // A length the new kind cannot take goes back to its default.
    l = setFixtureLength(l, 'k', 15);
    l = changeFixtureKind(l, 'k', 'track');
    expect(fx(l, 'k').length).toBe(1.5);
    expect(fx(l, 'k').position).toEqual([8.5, 2.45, 1]); // the middle of the 15 m strip
    l = changeFixtureKind(l, 'k', 'ceiling');
    expect(fx(l, 'k')).toEqual({ id: 'k', kind: 'ceiling', roomId: 'r1', position: [8.5, 2.45, 1], hueLightId: 'L1' });
    l = changeFixtureKind(l, 'k', 'chandelier');
    expect(fx(l, 'k')).toMatchObject({ arms: 6, shade: defaultShade('chandelier') });
    l = updateShade(l, 'k', { style: 'globe', color: '#112233' });
    l = changeFixtureKind(l, 'k', 'table_lamp');
    expect(fx(l, 'k').shade).toMatchObject({ style: 'globe', color: '#112233' });
    expect('arms' in fx(l, 'k')).toBe(false);
    l = removeShade(l, 'k');
    l = changeFixtureKind(l, 'k', 'wall');
    expect(fx(l, 'k')).toMatchObject({ shade: null, rotation: 0 });
    l = changeFixtureKind(l, 'k', 'spot');
    expect(fx(l, 'k')).toEqual({ id: 'k', kind: 'spot', roomId: 'r1', position: [8.5, 2.45, 1], hueLightId: 'L1', rotation: 0, tilt: 90 });
    expect(changeFixtureKind(l, 'k', 'spot')).toBe(l);
    expect(changeFixtureKind(l, 'k', 'lantern' as never)).toBe(l);
    // Every kind to every kind gives a lamp with no problems.
    for (const a of LAMP_KINDS) for (const b of LAMP_KINDS) {
      const m = changeFixtureKind(at(a.kind), 'x', b.kind);
      expect(fixtureProblems(fx(m, 'x'))).toEqual([]);
    }
  });

  it('changing the kind gives the lamp the new kind\'s height when it mounts differently', () => {
    const h = (from: FixtureKind, to: FixtureKind, height?: number) =>
      fx(changeFixtureKind(addFixture(box(), from, [1, 1], { id: 'k', height }), 'k', to), 'k').position[1];
    // Mounted differently: the new kind's usual height.
    expect(h('ceiling', 'floor_lamp')).toBe(0);
    expect(h('pendant', 'floor_lamp')).toBe(0);
    expect(h('pendant', 'recessed')).toBe(lampKind('recessed').height);
    expect(h('floor_lamp', 'table_lamp')).toBe(0); // no table there: the floor
    expect(h('table_lamp', 'pendant')).toBe(lampKind('pendant').height);
    expect(h('ceiling', 'wall')).toBe(lampKind('wall').height);
    expect(h('strip', 'ceiling', 0.4)).toBe(lampKind('ceiling').height);
    // Mounted the same way: the height the owner set stays.
    expect(h('ceiling', 'recessed', 2.62)).toBe(2.62);
    expect(h('spot', 'track', 2.7)).toBe(2.7);
    expect(h('pendant', 'chandelier', 1.55)).toBe(1.55);
    // A strip or a bare bulb can be at any height: it keeps the lamp's.
    expect(h('table_lamp', 'strip', 0.8)).toBe(0.8);
    expect(h('ceiling', 'bulb', 2.6)).toBe(2.6);
  });

  it('a lamp turned into a strip keeps its middle where the lamp was', () => {
    let l = addFixture(box(), 'pendant', [2, 1], { id: 'k' });
    l = changeFixtureKind(l, 'k', 'strip'); // default 1 m along +x
    expect(fx(l, 'k').position).toEqual([1.5, 1.7, 1]);
    l = changeFixtureKind(l, 'k', 'pendant');
    expect(fx(l, 'k').position).toEqual([2, 1.7, 1]);
  });

  it('cleanFixture drops fields the kind does not use and values out of range', () => {
    const f = { id: 'a', kind: 'ceiling' as const, roomId: 'r', position: [0, 2, 0] as [number, number, number] };
    expect(cleanFixture(f)).toBe(f);
    expect(cleanFixture({ ...f, shade: null, length: 2, tilt: 30 })).toEqual(f);
    expect(cleanFixture({ ...f, kind: 'strip', length: 30, rotation: 10 })).toEqual({ ...f, kind: 'strip', rotation: 10 });
  });

  it('validate warns about fields a lamp\'s type does not use or values out of range', () => {
    const l = box();
    const bad = { ...l, fixtures: [{ ...l.fixtures[0]!, shade: null, arms: 40 }] };
    const msgs = validate(bad).filter((w) => w.ref.type === 'fixture').map((w) => w.message);
    expect(msgs).toEqual(['A ceiling light has no arms.', 'A ceiling light has no shade.']);
    const c = { ...l, fixtures: [{ ...l.fixtures[0]!, kind: 'chandelier' as const, arms: 40 }] };
    expect(validate(c).map((w) => w.message)).toEqual(['Arms must be a whole number from 3 to 16.']);
    expect(validate(at('track', 't'))).toEqual([]);
  });

  it('duplicates keep the type\'s fields', () => {
    let l = addFixture(box(), 'track', [1, 1], { id: 't', length: 2, heads: 5 });
    l = updateShade(l, 't', {}); // no shade on a track: unchanged
    l = duplicateFixture(l, 't', 't2');
    expect(fx(l, 't2')).toMatchObject({ kind: 'track', length: 2, heads: 5 });
  });
});

describe('the inside length of a wall (docs/WALK.md "Fix a wall from inside")', () => {
  it('runs from face to face inside, and round the outside corners outside', () => {
    const l = box(); // 12 cm walls joined at their centre lines
    expect(insideRun(l, 0, [2, 0], [2, 1.5])!.length).toBeCloseTo(3.88, 6);
    expect(insideRun(l, 1, [4, 1], [2, 1.5])!.length).toBeCloseTo(2.88, 6);
    expect(insideRun(l, 0, [2, 0], [2, -1])!.length).toBeCloseTo(4.12, 6);
    expect(insideRun(l, 9, [2, 0], [2, 1])).toBeNull();
  });

  it('stops at a wall meeting it partway along, on your side only, and counts a wall carried on in a second piece as one', () => {
    const l = demo();
    // The bedroom's north wall, from inside the bedroom: the 20 cm west wall to the 12 cm wall at x = -1.2.
    const bed = insideRun(l, 4, [-3, 0.8], [-3, 2])!;
    expect(bed.length).toBeCloseTo(3.84, 6);
    expect(bed.start).toMatchObject({ wall: 3 });
    expect(bed.end).toMatchObject({ wall: 6 });
    // The same wall from the living room: that wall is on the far side; the face runs on into wall 5 up to the hall wall.
    const living = insideRun(l, 4, [-3, 0.8], [-3, -1])!;
    expect(living.length).toBeCloseTo(5.64, 6);
    expect(living.end).toMatchObject({ wall: 9 });
  });

  it('meets an angled wall where the two faces meet', () => {
    let l = emptyLayout();
    l = addWall(l, [0, 0], [0, 2]);
    l = addWall(l, [0, 0], [4, 0]);
    l = addWall(l, [4, 0], [5, 1]); // 135° inside
    const run = insideRun(l, 1, [2, 0], [2, 0.5])!;
    expect(run.length).toBeCloseTo(4 - 0.06 - 0.06 * Math.tan(Math.PI / 8), 6);
    const next = setInsideLength(l, 1, [2, 0], [2, 0.5], 3.5, 'start');
    expect(insideRun(next, 1, [1, 0], [1, 0.5])!.length).toBeCloseTo(3.5, 6);
    expect(wallAngle(next.walls[2]!)).toBeCloseTo(wallAngle(l.walls[2]!), 6); // the angle stays
    // 45° inside: the faces meet further along.
    const sharp = addWall(addWall(addWall(emptyLayout(), [0, 0], [0, 2]), [0, 0], [4, 0]), [4, 0], [3, 1]);
    expect(insideRun(sharp, 1, [2, 0], [2, 0.5])!.length).toBeCloseTo(4 - 0.06 - 0.06 / Math.tan(Math.PI / 8), 6);
  });

  it('moves the wall at the end that is not kept, and what is joined to it follows', () => {
    const l = deepFreeze(demo());
    const next = setInsideLength(l, 4, [-3, 0.8], [-3, 2], 4, 'start');
    expect(insideRun(next, 4, [-3, 0.8], [-3, 2])!.length).toBeCloseTo(4, 6);
    expect(next.walls[6]).toMatchObject({ a: [-1.04, 0.8], b: [-1.04, 3.8] });
    expect(next.walls[3]).toEqual(l.walls[3]); // the kept end stays
    expect(next.rooms.find((r) => r.id === 'bedroom')!.polygon).toContainEqual([-1.04, 3.8]);
    // Keep the end instead: the west wall of the house moves.
    const west = setInsideLength(l, 4, [-3, 0.8], [-3, 2], 3.64, 'end');
    expect(west.walls[3]!.a[0]).toBeCloseTo(-5, 6);
    expect(west.walls[6]).toEqual(l.walls[6]);
  });

  it('keeps the corner nearer to you, and finds the same run again after the change', () => {
    const l = demo();
    const hold = insideHold(l, 4, [-3, 0.8], [-4.5, 2])!; // standing near the west wall
    expect(hold.keep).toBe('start');
    expect(hold.at[0]).toBeCloseTo(-5.08, 6);
    const longer = setInsideLength(l, 4, hold.at, [-4.5, 2], 4.5, hold.keep);
    expect(insideRun(longer, 4, hold.at, [-4.5, 2])!.length).toBeCloseTo(4.5, 6);
    expect(insideHold(l, 4, [-3, 0.8], [-1.5, 2])!.keep).toBe('end');
    expect(insideHold(l, 99, [0, 0], [0, 1])).toBeNull();
  });

  it('at a free end moves the wall end; nothing changes for the same length or nonsense', () => {
    const l = addWall(emptyLayout(), [0, 0], [3, 0], { thickness: 0.1 });
    expect(insideRun(l, 0, [1, 0], [1, 1])!.length).toBeCloseTo(3.1, 6);
    expect(setInsideLength(l, 0, [1, 0], [1, 1], 3.5, 'start').walls[0]!.b).toEqual([3.4, 0]);
    expect(setInsideLength(l, 0, [1, 0], [1, 1], 3.1, 'start')).toBe(l);
    expect(setInsideLength(l, 0, [1, 0], [1, 1], NaN, 'start')).toBe(l);
    expect(setInsideLength(l, 3, [1, 0], [1, 1], 2, 'start')).toBe(l);
  });
});
