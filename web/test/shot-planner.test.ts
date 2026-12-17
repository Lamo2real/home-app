import { describe, expect, it } from 'vitest';
import type { HomeLayout, LayoutRoom } from '../../shared/contract';
import { emptyLayout, pointInPolygon, type Point } from '../src/lib/layout-edit';
import {
  ACROSS_TEXT, againShot, canAddPhoto, CLOSE_UP_TEXT, corners, cutText, doorwayFor, EXTRA_TEXT, extrasTaken, headingDeg, MAX_PHOTOS, MAX_SHOTS_PER_ROOM, missingShot, nextShot,
  fillSlots, photoSignature, PHOTOS_PER_ROOM_READ, PLANNED_SHOTS_PER_ROOM, planRoomTour, planShots, planTour, prevShot, roomPhotoIds, roomWord, shotCount, sideOf, withExtras,
} from '../src/lib/shot-planner';

const rect = (w: number, d: number, x = 0, z = 0): Point[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
const room = (id: string, poly: Point[], name = 'Bedroom', archetype: LayoutRoom['archetype'] = 'bedroom'): LayoutRoom => ({ id, name, archetype, polygon: poly });

describe('shot planner', () => {
  it('drops points where the outline runs straight on', () => {
    expect(corners([[0, 0], [2, 0], [4, 0], [4, 3], [0, 3]])).toEqual([[0, 0], [4, 0], [4, 3], [0, 3]]);
  });

  it('gives more photos to bigger rooms and to rooms with more corners', () => {
    expect([shotCount(4), shotCount(8), shotCount(12), shotCount(30), shotCount(50)]).toEqual([6, 8, 10, 12, 14]);
    expect(shotCount(27, 6)).toBe(14);
    expect(shotCount(500, 40)).toBe(PLANNED_SHOTS_PER_ROOM - 1);
    expect(planShots(room('r', rect(2, 2))).length).toBe(6);
    expect(planShots(room('r', rect(4, 3))).length).toBe(10);
    expect(planShots(room('r', rect(4, 3)), { ceiling: true }).length).toBe(11);
    expect(planShots(room('r', rect(6, 5))).length).toBe(12);
  });

  it('a 4 × 3 m room: every corner, a close-up of each wall, then across the room from the long walls', () => {
    const shots = planShots(room('r', rect(4, 3)));
    expect(shots.map((s) => s.kind)).toEqual(['corner', 'corner', 'corner', 'corner', 'closeup', 'closeup', 'closeup', 'closeup', 'wall', 'wall']);
    for (const s of shots) expect(pointInPolygon(s.stand, rect(4, 3))).toBe(true);
    const close = shots.filter((s) => s.kind === 'closeup');
    // Close to the wall (1 m at most) and facing it: the arrow ends at the wall.
    for (const s of close) {
      expect(Math.hypot(s.look[0] - s.stand[0], s.look[1] - s.stand[1])).toBeLessThanOrEqual(1);
      expect(Math.min(s.look[0], 4 - s.look[0], s.look[1], 3 - s.look[1])).toBeLessThan(0.1);
      expect(s.text).toBe(CLOSE_UP_TEXT);
    }
    // Across: back to the middle of a 4 m wall, pointing 3 m over to the other one.
    for (const s of shots.filter((x) => x.kind === 'wall')) {
      expect(s.stand[0]).toBeCloseTo(2);
      expect(Math.abs(s.look[1] - s.stand[1])).toBeGreaterThan(2);
      expect(s.text).toBe(ACROSS_TEXT);
    }
  });

  it('an L-shaped room gets more: all six corners and a close-up of all six walls', () => {
    const l: Point[] = [[0, 0], [6, 0], [6, 3], [3, 3], [3, 6], [0, 6]];
    const shots = planShots(room('r', l), { ceiling: true });
    expect(shots.length).toBe(15);
    expect(shots.filter((s) => s.kind === 'corner').length).toBe(6);
    expect(shots.filter((s) => s.kind === 'closeup').length).toBe(6);
    for (const s of shots) expect(pointInPolygon(s.stand, l) || s.kind === 'ceiling' || s.kind === 'corner').toBe(true);
    for (const s of shots.filter((x) => x.kind === 'closeup')) expect(pointInPolygon(s.stand, l)).toBe(true);
  });

  it('uses plain words for every shot', () => {
    expect(CLOSE_UP_TEXT).toBe('Stand close to the wall the arrow points at. Take a photo of what is on it, top to bottom.');
    for (const s of planShots(room('r', rect(5, 4)), { doorway: [2.5, 3.6], ceiling: true })) {
      expect(s.text.length).toBeLessThanOrEqual(200);
      expect(s.text).toMatch(/^Stand /);
    }
  });

  it('stands just inside a corner and points at the opposite corner', () => {
    const shots = planShots(room('r', rect(6, 5))).filter((s) => s.kind === 'corner');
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
    expect(shots.map((s) => s.kind)).toEqual(['doorway', 'corner', 'corner', 'corner', 'corner', 'closeup', 'closeup', 'closeup', 'closeup', 'wall']);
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

  it('plans a tour for every room, never more than 1000 photos, and points the arrow', () => {
    expect(MAX_PHOTOS).toBe(1000);
    const rooms = Array.from({ length: 100 }, (_, i) => room(`r${i}`, rect(6, 5, i * 7)));
    const tour = planTour({ ...emptyLayout(), rooms });
    const total = tour.reduce((n, r) => n + r.shots.length, 0);
    expect(total).toBe(1000);
    expect(tour.every((r) => r.shots.length <= PLANNED_SHOTS_PER_ROOM)).toBe(true);
    // A room with a lamp gets no ceiling photo.
    const one = planTour({ ...emptyLayout(), rooms: [rooms[0]!], fixtures: [{ id: 'f', kind: 'ceiling', roomId: 'r0', position: [1, 2.5, 1] }] });
    expect(one[0]!.shots.some((s) => s.kind === 'ceiling')).toBe(false);
    expect(headingDeg({ kind: 'corner', stand: [0, 0], look: [1, 1], text: '' })).toBeCloseTo(45);
  });

  it('plans a retake of one room with as many photos as one read takes (20 at most), the ceiling last', () => {
    const l: HomeLayout = {
      ...emptyLayout(),
      walls: [{ a: [0, 3], b: [4, 3], thickness: 0.12, openings: [{ kind: 'door', at: 1, width: 0.9 }] }],
      rooms: [room('a', rect(4, 3)), room('b', rect(4, 3, 5))],
      // A lamp is already there: the retake still photographs the ceiling, so the lamps are seen again.
      fixtures: [{ id: 'f', kind: 'ceiling', roomId: 'a', position: [2, 2.5, 1.5] }],
    };
    const [t, ...rest] = planRoomTour(l, 'a', PHOTOS_PER_ROOM_READ);
    expect(rest).toEqual([]);
    expect(t!.roomId).toBe('a');
    // Doorway, 4 corners, 4 close-ups, 4 across, 4 more close-ups at the ends of the two 4 m walls, the ceiling.
    expect(t!.shots.length).toBe(18);
    expect(t!.shots[0]!.kind).toBe('doorway');
    expect(t!.shots.at(-1)!.kind).toBe('ceiling');
    expect(t!.shots.filter((s) => s.kind === 'closeup').length).toBe(8);
    expect(planRoomTour(l, 'a', 6)[0]!.shots.map((s) => s.kind)).toEqual(['doorway', 'corner', 'corner', 'corner', 'corner', 'ceiling']);
    // Fewer allowed: the first ones, the ceiling last.
    expect(planRoomTour(l, 'a', 3)[0]!.shots.map((s) => s.kind)).toEqual(['doorway', 'corner', 'ceiling']);
    // The plan asks for 20 at most (more can be added, up to 150), and nothing for a room that is not there.
    expect(PLANNED_SHOTS_PER_ROOM).toBe(20);
    expect(MAX_SHOTS_PER_ROOM).toBe(150);
    expect(PHOTOS_PER_ROOM_READ).toBe(150);
    const big: HomeLayout = { ...l, rooms: [room('big', [[0, 0], [12, 0], [12, 4], [8, 4], [8, 9], [4, 9], [4, 4], [0, 4]])] };
    expect(planRoomTour(big, 'big', 60)[0]!.shots.length).toBe(PLANNED_SHOTS_PER_ROOM);
    expect(planRoomTour(l, 'b', 60)[0]!.shots.length).toBeLessThanOrEqual(PLANNED_SHOTS_PER_ROOM);
    expect(planRoomTour(l, 'gone', 6)).toEqual([]);
  });

  describe('added photos ("Add another photo of this room")', () => {
    const planned = planShots(room('r', rect(4, 3)));

    it('adds steps at the end, never past the cap, the planned ones kept', () => {
      const two = withExtras(planned, 2, room('r', rect(4, 3)));
      expect(two.length).toBe(12);
      expect(two.slice(0, 10)).toEqual(planned);
      expect(two[10]).toEqual({ kind: 'extra', stand: [2, 1.5], look: [2, 1.5], text: EXTRA_TEXT });
      expect(withExtras(planned, 200, room('r', rect(4, 3))).length).toBe(MAX_SHOTS_PER_ROOM);
      expect(withExtras(planned, 5, room('r', rect(4, 3)), 12).length).toBe(12);
      expect(withExtras(planned, 0, room('r', rect(4, 3)))).toBe(planned);
      expect(canAddPhoto(149)).toBe(true);
      expect(canAddPhoto(150)).toBe(false);
      expect(canAddPhoto(6, 6)).toBe(false);
    });

    it('counts added photos already saved (the phone after a reload)', () => {
      expect(extrasTaken(['0:0', '0:3', '1:12', '0:11'], 0, 10)).toBe(2);
      expect(extrasTaken(['0:0', '0:3'], 0, 10)).toBe(0);
      expect(extrasTaken(['1:12'], 1, 10)).toBe(3);
      expect(extrasTaken([], 0, 10)).toBe(0);
    });

    it('sends every photo of the room to its read, the added ones last', () => {
      const taken = { '0:0': { photoId: 'a' }, '0:2': { photoId: 'b' }, '0:10': { photoId: 'x' }, '0:11': { photoId: 'y' }, '1:0': { photoId: 'other' } };
      expect(roomPhotoIds(taken, 0, MAX_SHOTS_PER_ROOM)).toEqual(['a', 'b', 'x', 'y']);
      expect(roomPhotoIds(taken, 1, MAX_SHOTS_PER_ROOM)).toEqual(['other']);
    });

    it('goes on through the planned shots, passes over added ones already taken, and comes back after one added mid-room', () => {
      const has = (set: number[]) => (i: number) => set.includes(i);
      expect(nextShot(3, 10, 10, has([]))).toBe(4);
      expect(nextShot(9, 10, 10, has([]))).toBeNull();
      expect(nextShot(4, 10, 10, has([5, 6]))).toBe(5); // planned ones are never passed over
      expect(nextShot(9, 12, 10, has([10]))).toBe(11);
      expect(nextShot(9, 12, 10, has([10, 11]))).toBeNull();
      expect(nextShot(10, 11, 10, has([10]), 3)).toBe(3); // added from shot 4: back to it
    });
  });

  describe("Lumen's asks and Replace (docs/ROOM-PHOTOS.md)", () => {
    const r = room('r', rect(4, 3));
    const ask = (over: Partial<{ kind: 'wall' | 'corner' | 'ceiling' | 'object'; wall: number | null; corner: number | null }>) =>
      ({ text: 'Take a photo of the top of the wardrobe.', kind: 'wall' as const, wall: null, corner: null, ...over });

    it('a wall ask: stand 1 m in from the middle of that wall, looking at it', () => {
      // Wall 2 (0-based 1) runs from (4, 0) to (4, 3).
      const s = missingShot(r, ask({ wall: 1 }));
      expect(s.kind).toBe('extra');
      expect(s.stand[0]).toBeCloseTo(3);
      expect(s.stand[1]).toBeCloseTo(1.5);
      expect(s.look[0]).toBeCloseTo(3.95);
      expect(s.text).toBe('Take a photo of the top of the wardrobe.');
    });

    it('a corner ask: 1 m from the corner along its middle line, looking at it', () => {
      const s = missingShot(r, ask({ kind: 'corner', corner: 2 }));
      const k = 1 / Math.SQRT2;
      expect(s.stand[0]).toBeCloseTo(4 - k);
      expect(s.stand[1]).toBeCloseTo(3 - k);
      expect(pointInPolygon(s.stand, rect(4, 3))).toBe(true);
      expect(Math.hypot(s.look[0] - 4, s.look[1] - 3)).toBeLessThan(0.1);
    });

    it('the ceiling, the floor or nowhere known: the middle of the room; numbers out of range are ignored', () => {
      expect(missingShot(r, ask({ kind: 'ceiling', wall: 1 })).stand).toEqual([2, 1.5]);
      expect(missingShot(r, ask({ kind: 'object' })).stand).toEqual([2, 1.5]);
      expect(missingShot(r, ask({ wall: 9 })).stand).toEqual([2, 1.5]);
    });

    it('Replace: the old shot again with "Take this photo again", cut to 200 characters', () => {
      const s = againShot({ shot: { kind: 'corner', stand: [0.4, 0.4], look: [3.9, 2.9], text: 'Stand in the corner with the dot.' }, ask: null }, r);
      expect(s).toEqual({ kind: 'extra', stand: [0.4, 0.4], look: [3.9, 2.9], text: 'Take this photo again: Stand in the corner with the dot.' });
      const none = againShot({ shot: null, ask: null }, r);
      expect(none.stand).toEqual([2, 1.5]);
      expect(none.text.startsWith('Take this photo again.')).toBe(true);
      const long = againShot({ shot: { kind: 'wall', stand: null, look: null, text: 'word '.repeat(60) }, ask: null }, r);
      expect(long.text.length).toBeLessThanOrEqual(200);
      expect(long.text.endsWith('…')).toBe(true);
      expect(cutText('a  b\n c')).toBe('a b c');
    });
  });
});

// docs/LAYOUT-IMPORT.md "Look back, choose, save"
describe('look back, choose, save', () => {
  const counts = [3, 0, 5];
  const count = (r: number) => counts[r] ?? 0;
  it('Back: the shot before, then the last shot of the room before (rooms with no shots passed over)', () => {
    expect(prevShot({ room: 2, shot: 3 }, count)).toEqual({ room: 2, shot: 2 });
    expect(prevShot({ room: 2, shot: 0 }, count)).toEqual({ room: 0, shot: 2 });
    expect(prevShot({ room: 0, shot: 1 }, count)).toEqual({ room: 0, shot: 0 });
    expect(prevShot({ room: 0, shot: 0 }, count)).toBeNull();
  });
  it('the photo signature: which photo is on which shot, gaps and the array\'s length do not matter', () => {
    expect(photoSignature(['a', undefined, 'b'])).toBe('0=a|2=b');
    expect(photoSignature(['a', undefined, 'b', undefined, undefined])).toBe(photoSignature(['a', undefined, 'b']));
    const sparse: (string | undefined)[] = [];
    sparse[2] = 'b'; sparse[0] = 'a';
    expect(photoSignature(sparse)).toBe('0=a|2=b');
    // A photo taken again (a new id), or one moved to another shot, changes it.
    expect(photoSignature(['a', undefined, 'c'])).not.toBe('0=a|2=b');
    expect(photoSignature([undefined, 'a', 'b'])).not.toBe('0=a|2=b');
    expect(photoSignature([])).toBe('');
  });
  it('several chosen photos: this shot, then the next empty ones in order, then added ones up to the cap', () => {
    const taken = new Set([0, 2, 3]);
    const has = (i: number) => taken.has(i);
    // At shot 1 of 6: 1, then the empty 4 and 5, then new shots 6 and 7.
    expect(fillSlots(1, 6, has, 5, 150)).toEqual({ slots: [1, 4, 5, 6, 7], dropped: 0 });
    // This shot is taken already: it is the first to be replaced; the taken ones after it are left alone.
    expect(fillSlots(0, 6, has, 2, 150)).toEqual({ slots: [0, 1], dropped: 0 });
    // The room's cap: what does not fit is counted.
    expect(fillSlots(1, 6, has, 5, 7)).toEqual({ slots: [1, 4, 5, 6], dropped: 1 });
    expect(fillSlots(5, 6, () => true, 3, 6)).toEqual({ slots: [5], dropped: 2 });
    expect(fillSlots(0, 3, has, 0)).toEqual({ slots: [], dropped: 0 });
    // On an added photo past the planned ones (the last shot): it, then new ones after it.
    expect(fillSlots(6, 7, () => false, 2, 150)).toEqual({ slots: [6, 7], dropped: 0 });
  });
});
