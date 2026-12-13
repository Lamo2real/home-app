import { describe, expect, it } from 'vitest';
import type { HomeLayout, LayoutRoom } from '../../shared/contract';
import { emptyLayout, pointInPolygon, type Point } from '../src/lib/layout-edit';
import { corners, doorwayFor, headingDeg, MAX_SHOTS_PER_ROOM, planRoomTour, planShots, planTour, roomWord, shotCount, sideOf } from '../src/lib/shot-planner';

const rect = (w: number, d: number, x = 0, z = 0): Point[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
const room = (id: string, poly: Point[], name = 'Bedroom', archetype: LayoutRoom['archetype'] = 'bedroom'): LayoutRoom => ({ id, name, archetype, polygon: poly });

describe('shot planner', () => {
  it('drops points where the outline runs straight on', () => {
    expect(corners([[0, 0], [2, 0], [4, 0], [4, 3], [0, 3]])).toEqual([[0, 0], [4, 0], [4, 3], [0, 3]]);
  });

  it('gives small rooms 2 shots, middle 3, large 4', () => {
    expect(shotCount(4)).toBe(2);
    expect(shotCount(12)).toBe(3);
    expect(shotCount(30)).toBe(4);
    expect(planShots(room('r', rect(2, 2))).length).toBe(2);
    expect(planShots(room('r', rect(4, 3))).length).toBe(3);
    expect(planShots(room('r', rect(6, 5))).length).toBe(4);
  });

  it('stands just inside a corner and points at the opposite corner', () => {
    const shots = planShots(room('r', rect(6, 5)));
    for (const s of shots) {
      expect(s.kind).toBe('corner');
      expect(pointInPolygon(s.stand, rect(6, 5))).toBe(true);
      // Aimed across the room: the target is more than the room's short side away.
      expect(Math.hypot(s.look[0] - s.stand[0], s.look[1] - s.stand[1])).toBeGreaterThan(5);
    }
    // Four different corners, so every wall is seen.
    const quadrants = new Set(shots.map((s) => `${s.stand[0] < 3 ? 'L' : 'R'}${s.stand[1] < 2.5 ? 'T' : 'B'}`));
    expect(quadrants.size).toBe(4);
    // The first two are opposite ends of the longest diagonal.
    const [a, b] = shots;
    expect(Math.hypot(a!.stand[0] - b!.stand[0], a!.stand[1] - b!.stand[1])).toBeGreaterThan(6);
  });

  it('starts at the doorway when there is one, in plain words', () => {
    const shots = planShots(room('r', rect(4, 3)), { doorway: [2, 2.7] });
    expect(shots[0]!.kind).toBe('doorway');
    expect(shots[0]!.stand).toEqual([2, 2.7]);
    expect(shots[0]!.text).toMatch(/^Stand in the bedroom doorway\. Point at the far (left|right) corner\.$/);
    expect(shots.length).toBe(3);
  });

  it('adds a ceiling photo when the lamps are unknown', () => {
    const shots = planShots(room('r', rect(4, 3)), { ceiling: true });
    const last = shots[shots.length - 1]!;
    expect(last.kind).toBe('ceiling');
    expect(last.stand).toEqual([2, 1.5]);
    expect(last.text).toBe('Stand in the middle of the bedroom. Point the phone up at the ceiling.');
  });

  it('says left and right as you face into the room (plan y runs down)', () => {
    // Facing up the plan (towards -y): +x is on the right.
    expect(sideOf([0, 0], [0, -1], [1, -1])).toBe('right');
    expect(sideOf([0, 0], [0, -1], [-1, -1])).toBe('left');
    expect(sideOf([0, 0], [0, -1], [0, -5])).toBe('ahead');
  });

  it('uses the owner’s own room name as typed', () => {
    expect(roomWord({ name: 'Bedroom', archetype: 'bedroom' })).toBe('the bedroom');
    expect(roomWord({ name: 'Living room', archetype: 'living_room' })).toBe('the living room');
    expect(roomWord({ name: "Emma's room", archetype: 'kids_bedroom' })).toBe("Emma's room");
    const own = planShots({ name: "Emma's room", archetype: 'kids_bedroom', polygon: rect(4, 3) }, { doorway: [2, 2.7], ceiling: true });
    expect(own[0]!.text).toMatch(/^Stand in the doorway of Emma's room\. /);
    expect(own.at(-1)!.text).toBe("Stand in the middle of Emma's room. Point the phone up at the ceiling.");
  });

  it('finds the door on the room outline and stands just inside it', () => {
    const l: HomeLayout = {
      ...emptyLayout(),
      walls: [{ a: [0, 3], b: [4, 3], thickness: 0.12, openings: [{ kind: 'door', at: 1, width: 0.9 }] }],
      rooms: [room('r', rect(4, 3))],
    };
    const d = doorwayFor(l, l.rooms[0]!)!;
    expect(d[0]).toBeGreaterThan(0.9);
    expect(d[1]).toBeLessThan(3);
    expect(pointInPolygon(d, rect(4, 3))).toBe(true);
    // A window is not a doorway.
    const w: HomeLayout = { ...l, walls: [{ ...l.walls[0]!, openings: [{ kind: 'window', at: 1, width: 0.9 }] }] };
    expect(doorwayFor(w, w.rooms[0]!)).toBeNull();
  });

  it('plans a tour for every room, never more than 60 photos, and points the arrow', () => {
    const rooms = Array.from({ length: 20 }, (_, i) => room(`r${i}`, rect(6, 5, i * 7)));
    const tour = planTour({ ...emptyLayout(), rooms });
    const total = tour.reduce((n, r) => n + r.shots.length, 0);
    expect(total).toBe(60);
    // A room with a lamp gets no ceiling photo.
    const one = planTour({ ...emptyLayout(), rooms: [rooms[0]!], fixtures: [{ id: 'f', kind: 'ceiling', roomId: 'r0', position: [1, 2.5, 1] }] });
    expect(one[0]!.shots.some((s) => s.kind === 'ceiling')).toBe(false);
    expect(headingDeg({ kind: 'corner', stand: [0, 0], look: [1, 1], text: '' })).toBeCloseTo(45);
  });

  it('plans a retake of one room with as many photos as one read takes: doorway, every corner, the ceiling', () => {
    const l: HomeLayout = {
      ...emptyLayout(),
      walls: [{ a: [0, 3], b: [4, 3], thickness: 0.12, openings: [{ kind: 'door', at: 1, width: 0.9 }] }],
      rooms: [room('a', rect(4, 3)), room('b', rect(4, 3, 5))],
      // A lamp is already there: the retake still photographs the ceiling, so the lamps are seen again.
      fixtures: [{ id: 'f', kind: 'ceiling', roomId: 'a', position: [2, 2.5, 1.5] }],
    };
    const [t, ...rest] = planRoomTour(l, 'a', 6);
    expect(rest).toEqual([]);
    expect(t!.roomId).toBe('a');
    expect(t!.shots.map((s) => s.kind)).toEqual(['doorway', 'corner', 'corner', 'corner', 'corner', 'ceiling']);
    // Fewer allowed: the first ones, the ceiling last.
    expect(planRoomTour(l, 'a', 3)[0]!.shots.map((s) => s.kind)).toEqual(['doorway', 'corner', 'ceiling']);
    // Never more than the phone takes for one room, and nothing for a room that is not there.
    expect(planRoomTour(l, 'b', 50)[0]!.shots.length).toBeLessThanOrEqual(MAX_SHOTS_PER_ROOM);
    expect(planRoomTour(l, 'gone', 6)).toEqual([]);
  });
});
