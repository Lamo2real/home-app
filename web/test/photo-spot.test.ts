import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { pointInPolygon } from '../src/lib/layout-edit';
import { cast, lampPoint, photoWorld } from '../src/lib/photo-rays';
import { inPicture, mainPieces, NEAREST, photoSpot, pictureRay, PHOTO_ASPECT, scoreSpot } from '../src/lib/photo-spot';
import { twoRooms } from './helpers';

/** Where the camera stands (docs/LOOK.md "Photographs"). */
const home = demo as unknown as HomeLayout;

describe('photoSpot', () => {
  const world = photoWorld(home);
  it.each([['dining', 'dining_table'], ['bedroom', 'bed'], ['office', 'desk'], ['living_room', 'sofa'], ['kitchen', 'counter'], ['bathroom', 'bathtub'], ['hallway', 'bench']])('%s: the picture is of its %s', (archetype, kind) => {
    const room = home.rooms.find((r) => r.archetype === archetype)!, s = photoSpot(home, room.id, world)!, main = mainPieces(home, room.id);
    expect([...main].map((i) => home.furniture[i]!.kind)).toContain(kind);
    let star = 0, sofa = 0, all = 0;
    for (let u = -0.95; u <= 0.951; u += 0.1) for (let v = -0.95; v <= 0.951; v += 0.1) {
      const h = cast(world, s.pos, pictureRay(s, u, v), 14, true);
      all++;
      if (h.what === 'thing' && main.has(h.id)) star++;
      if (h.what === 'thing' && home.furniture[h.id]?.kind === 'sofa') sofa++;
    }
    expect(star / all).toBeGreaterThan(0.06);
    if (kind !== 'sofa') expect(sofa / all).toBeLessThan(0.04);
  });
  it.each(home.rooms.map((r) => [r.name, r.id]))('%s: in the room or its doorway, at eye height, with nothing right in front', (_, id) => {
    const s = photoSpot(home, id, world)!, ring = home.rooms.find((r) => r.id === id)!.polygon;
    expect(s.pos[1]).toBeCloseTo(1.45);
    const near = [[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]].some(([x, z]) => pointInPolygon([s.pos[0] + x!, s.pos[2] + z!], ring));
    expect(near).toBe(true);
    for (let u = -0.7; u <= 0.71; u += 0.35) for (let v = -0.7; v <= 0.71; v += 0.35) expect(cast(world, s.pos, pictureRay(s, u, v), 14, true).t).toBeGreaterThanOrEqual(NEAREST * 0.9);
    // It looks into that room, not out of it: a third of the picture or more is the room (open rooms show their
    // neighbours too), with one of its things in it, or more than half of it is the room itself (a hallway, whose
    // bench is round the corner). And nobody frames a bare wall: no single wall fills half of the middle.
    let own = 0, all = 0, mid = 0;
    const walls = new Map<number, number>();
    for (let u = -0.95; u <= 0.951; u += 0.1) for (let v = -0.95; v <= 0.951; v += 0.1) {
      const d = pictureRay(s, u, v), h = cast(world, s.pos, d, 14, true);
      all++;
      if (pointInPolygon([s.pos[0] + d[0] * (h.t - 0.05), s.pos[2] + d[2] * (h.t - 0.05)], ring)) own++;
      if (Math.abs(u) > 0.6 || Math.abs(v) > 0.65) continue;
      mid++;
      if (h.what === 'wall') walls.set(h.id, (walls.get(h.id) ?? 0) + 1);
    }
    const things = home.furniture.filter((f) => f.roomId === id);
    const shows = things.some((f) => { const q = inPicture(s, [f.position[0], 0.5, f.position[2]]); return q && Math.abs(q.u) < 1 && Math.abs(q.v) < 1.1; });
    expect(own / all).toBeGreaterThan(shows ? 1 / 3 : 0.5);
    expect(Math.max(0, ...walls.values()) / mid).toBeLessThan(0.5);
  });
  it.each(home.rooms.map((r) => [r.name, r.id]))('%s: no fridge or wardrobe fills the middle of it', (_, id) => {
    const s = photoSpot(home, id, world)!, tall = new Map<number, number>();
    let all = 0;
    for (let u = -0.6; u <= 0.61; u += 0.05) for (let v = -0.65; v <= 0.66; v += 0.05) {
      const d = pictureRay(s, u, v), h = cast(world, s.pos, d, 14, true);
      all++;
      if (h.what === 'thing' && s.pos[1] + d[1] * h.t > 1.1) tall.set(h.id, (tall.get(h.id) ?? 0) + 1);
    }
    expect(Math.max(0, ...tall.values()) / all).toBeLessThan(0.2);
  });
  it('living room: the sofa stands whole in it, seen from its front; kitchen: the fridge is no more than a strip of it', () => {
    const spot = (kind: string) => photoSpot(home, home.rooms.find((r) => r.archetype === kind)!.id, world)!, s = spot('living_room'), sofa = home.furniture.find((f) => f.kind === 'sofa')!, tv = home.furniture.find((f) => f.kind === 'tv')!;
    for (const y of [0.05, 0.7]) for (const z of [-0.9, 0.9]) { const q = inPicture(s, [sofa.position[0], y, sofa.position[2] + z])!; expect(Math.max(Math.abs(q.u), Math.abs(q.v))).toBeLessThan(1); }
    expect((s.pos[0] - sofa.position[0]) * (tv.position[0] - sofa.position[0])).toBeGreaterThan(0);
    const k = spot('kitchen');
    let fridge = 0, all = 0;
    for (let u = -0.95; u <= 0.951; u += 0.1) for (let v = -0.95; v <= 0.951; v += 0.1) { const h = cast(world, k.pos, pictureRay(k, u, v), 14, true); all++; if (h.what === 'thing' && home.furniture[h.id]?.kind === 'fridge') fridge++; }
    expect(fridge / all).toBeLessThan(0.1);
  });
  it('living room: a lamp hangs whole in it, for its card works the lamps, and no strip of a shelf stands at its edge', () => {
    const id = home.rooms.find((r) => r.archetype === 'living_room')!.id, s = photoSpot(home, id, world)!, lamp = home.fixtures.find((f) => f.roomId === id && f.kind === 'ceiling')!;
    const q = inPicture(s, lampPoint(lamp, world.top))!;
    expect(Math.abs(q.u)).toBeLessThan(0.9);
    expect(Math.abs(q.v)).toBeLessThan(0.86);
    for (const u of [-0.98, 0.98]) for (let v = -0.9; v < 1; v += 0.1) { const h = cast(world, s.pos, pictureRay(s, u, v), 14, true); if (h.what === 'thing') expect(h.t).toBeGreaterThan(0.9); }
  });
  it('always the same spot for the same home, and none for a room without a shape', () => {
    expect(photoSpot(home, home.rooms[0]!.id)).toEqual(photoSpot(home, home.rooms[0]!.id));
    const l = twoRooms();
    l.rooms[0]!.polygon = [[0, 0], [1, 1]];
    expect(photoSpot(l, 'a')).toBeNull();
    expect(photoSpot(l, 'nobody')).toBeNull();
  });
  it('a picture with a cupboard right in front is never taken', () => {
    const l = twoRooms(), w = photoWorld(l);
    expect(scoreSpot(w, { pos: [0.3, 1.45, 1.5], yaw: Math.PI / 2, pitch: 0, fov: 60 }, [], 'a')).toBe(-Infinity);
  });
});

it('every camera is level, so what stands upright stands upright in the picture', () => {
  for (const r of home.rooms) {
    const s = photoSpot(home, r.id)!, [x, , z] = s.pos, d = pictureRay(s, 0.6, 0);
    expect(s.pitch).toBe(0);
    const low = inPicture(s, [x + d[0] * 3, 0.2, z + d[2] * 3])!, high = inPicture(s, [x + d[0] * 3, 2.4, z + d[2] * 3])!;
    expect(low.u).toBeCloseTo(high.u);
  }
});

it('a point is found again where its line of sight went', () => {
  const s = { pos: [1, 1.45, 2] as const, yaw: 0.7, pitch: -0.15, fov: 60, shift: -0.3 };
  for (const [u, v] of [[0, 0], [0.5, -0.4], [-0.9, 0.8]] as const) {
    const d = pictureRay(s, u, v), q = inPicture(s, [s.pos[0] + d[0] * 3, s.pos[1] + d[1] * 3, s.pos[2] + d[2] * 3])!;
    expect(q.u).toBeCloseTo(u);
    expect(q.v).toBeCloseTo(v);
  }
  expect(inPicture(s, [s.pos[0] + Math.sin(s.yaw) * 2, 1.45, s.pos[2] + Math.cos(s.yaw) * 2])).toBeNull(); // behind you
  expect(PHOTO_ASPECT).toBe(1.5);
});

it('a picture of a room’s lamps has its lamp in it (Night light: docs/LOOK.md "Photographs")', () => {
  const room = home.rooms.find((r) => r.archetype === 'hallway')!, s = photoSpot(home, room.id, photoWorld(home), 'lamps')!;
  const shown = home.fixtures.filter((f) => f.roomId === room.id).map((f) => inPicture(s, [f.position[0], f.position[1], f.position[2]]));
  expect(shown.some((q) => q && Math.abs(q.u) < 1 && Math.abs(q.v) < 1)).toBe(true);
});
