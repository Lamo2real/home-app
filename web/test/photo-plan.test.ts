import { describe, expect, it } from 'vitest';
import type { AppScene, HomeLayout, HomeState, LightTarget } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { SUGGESTIONS } from '../src/lib/modes';
import { layoutKey, mainRoom, nearViews, photoRoom, roomViewSteps, viewKnown, photoSpec, roomView, sceneRoom, sunFor, type PlanInput } from '../src/lib/photo-plan';
import { inPicture } from '../src/lib/photo-spot';
import { photoName, askedPhotos, forgetPhotos, onForget, photoShown, setPhoto } from '../src/lib/photo-store';
import { PHOTO_BYTES, toDrop } from '../src/lib/photo-cache';
import { skyStep } from '../src/lib/photo-sky';
import { allScenes, readyMade } from '../src/lib/ready-scenes';
import { hueHome, light } from './fake-provider';
import { twoRooms } from './helpers';

/** What a photograph shows, and when it is made again (docs/LOOK.md "Photographs"). */
const noon = { altitude: 40, dir: [0.3, 0.7, 0.6] as const, direct: 1 };
const night = { altitude: -25, dir: [0, 1, 0] as const, direct: 0 };
const lights = () => [
  light('one', { on: true, brightness: 60, mirek: 366 }), light('two', { on: true, brightness: 30, mirek: 366 }), light('three', { on: false, brightness: 80, mirek: 366 }),
];
const home = (l = lights()): HomeState => ({ ...hueHome(l), rooms: [
  { id: 'ha', name: 'A', archetype: 'living_room', lightIds: ['one', 'two'], groupedLightId: 'g' }, { id: 'hb', name: 'B', archetype: 'kitchen', lightIds: ['three'], groupedLightId: 'g2' },
] });
const scene = (id: string, target: LightTarget): AppScene => ({ id, name: id, builtIn: true, swatch: '#ffb35c', default: target });
const input = (more: Partial<PlanInput> = {}): PlanInput => ({ layout: twoRooms(), home: home(), scenes: [scene('low', { on: true, brightness: 10, mirek: 454 }), scene('off', { on: false })], sky: noon, picked: null, size: '720x480', ...more });

describe('a room', () => {
  it('shows its lamps as Hue has confirmed them, under the sky of now', () => {
    const s = photoSpec('room:a', input())!;
    expect(s.roomId).toBe('a');
    expect([...s.lamps.keys()].sort()).toEqual(['one', 'two']);
    expect(s.lamps.get('one')!.level).toBeCloseTo(0.6);
    expect(s.sky.altitude).toBeGreaterThan(30);
    expect(s.lit).toBe(1);
  });
  it('is made again when a lamp or the sky really changes, and not for anything else', () => {
    const key = (more: Partial<PlanInput>) => photoSpec('room:a', input(more))!.key;
    const was = key({});
    expect(key({ home: { ...home(), fetchedAt: 'later' } })).toBe(was);
    expect(key({ home: home(lights().map((l) => ({ ...l, name: `${l.name}!` }))) })).toBe(was);
    expect(key({ home: home(lights().map((l) => (l.id === 'one' ? { ...l, brightness: 90 } : l))) })).not.toBe(was);
    expect(key({ home: home(lights().map((l) => (l.id === 'two' ? { ...l, on: false } : l))) })).not.toBe(was);
    expect(key({ sky: night })).not.toBe(was);
    const moved = twoRooms();
    (moved.furniture[0] as { position: number[] }).position = [1.5, 0, 2.4];
    expect(key({ layout: moved })).not.toBe(was);
    const renamed = twoRooms();
    renamed.rooms[0]!.name = 'Den';
    expect(key({ layout: renamed })).toBe(was);
    expect(key({ size: '660x440' })).not.toBe(was);
  });
  it('a lamp that does not answer gives no light, and a room that is gone has no picture', () => {
    expect(photoSpec('room:a', input({ home: home(lights().map((l) => ({ ...l, reachable: false }))) }))!.lamps.size).toBe(0);
    expect(photoSpec('room:x', input())).toBeNull();
  });
});

describe('a scene', () => {
  it('every ready-made one has its photograph, from the list the store hands the photo maker', () => {
    const scenes = allScenes({}, []);
    for (const { scene: s } of readyMade()) expect(photoSpec(`scene:${s.id}`, input({ scenes })), s.id).not.toBeNull();
  });

  it('always shows after dark, in the living room, so scenes can be compared', () => {
    const s = photoSpec('scene:low', input())!;
    expect(s.roomId).toBe('a');
    expect(s.sky).toMatchObject({ altitude: -20, direct: 0 });
    expect(s.lamps.get('one')!.level).toBeCloseTo(0.1);
    expect(s.key).toBe(photoSpec('scene:low', input({ sky: night }))!.key);
    expect(photoSpec('scene:off', input())!.lamps.size).toBe(0);
    expect(photoSpec('scene:off', input())!.lit).toBe(0);
  });
  it('in the room you picked', () => {
    expect(photoSpec('scene:low', input({ picked: { roomId: 'b', hueRoomId: 'hb' } }))!.roomId).toBe('b');
  });
  it('on Scenes, in the room its card names, whatever room is picked on Home; the whole home is the living room', () => {
    const picked = { roomId: 'a', hueRoomId: 'ha' };
    const s = photoSpec(photoName({ kind: 'scene', id: 'low', room: 'b' }), input({ picked }))!;
    expect(s.roomId).toBe('b');
    expect([...s.lamps.keys()]).not.toContain('one'); // the scene changes that room only
    expect(photoSpec(photoName({ kind: 'idea', id: SUGGESTIONS[0]!.key, room: 'b' }), input({ picked }))!.roomId).toBe('b');
    const whole = photoSpec(photoName({ kind: 'scene', id: 'low', room: null }), input({ picked: { roomId: 'b', hueRoomId: 'hb' } }))!;
    expect(whole.roomId).toBe('a');
    expect(whole.key).toBe(photoSpec('scene:low', input())!.key); // the same picture as on Home, taken once
  });
  it('a room that is not on the plan has no picture: its cards stay plain instead of showing another room', () => {
    expect(photoSpec(photoName({ kind: 'scene', id: 'low', room: '__none' }), input())).toBeNull();
  });
  it('one that is gone has no picture, an idea has one', () => {
    expect(photoSpec('scene:nothing', input())).toBeNull();
    const idea = photoSpec(`idea:${SUGGESTIONS[0]!.key}`, input())!;
    expect(idea.sky.altitude).toBe(-20);
    expect(idea.lamps.size).toBeGreaterThan(0);
  });
});

it('for the whole home each scene shows in the room it is made for, when the home has one', () => {
  const l = twoRooms();
  l.rooms[1]!.archetype = 'office';
  expect(sceneRoom(l, 'idea:deep-work')).toBe('b');
  expect(sceneRoom(l, 'scene:work')).toBe('b');
  expect(sceneRoom(l, 'idea:cinema')).toBe('a');
  expect(sceneRoom(l, 'scene:my-own')).toBe('a');
  l.rooms[1]!.archetype = 'storage';
  expect(sceneRoom(l, 'idea:deep-work')).toBe('a');
});

it('for the whole home a book is read in the armchair and a film is on the television; in one room each small picture is of its own thing there', () => {
  const l = demo as unknown as HomeLayout, into = { roomId: 'living', hueRoomId: null };
  const at = (name: string, picked: typeof into | null = null) => photoRoom(name, input({ layout: l, picked }))!;
  expect(at('scene:reading')).toEqual({ roomId: 'living', of: 'seat' });
  expect(at('scene:movie')).toEqual({ roomId: 'living', of: 'screen' });
  expect(at('scene:evening')).toEqual({ roomId: 'living', of: 'sofa' });
  expect(at('scene:movie', into).of).toBe('screen');
  expect(at('~scene@living:reading')).toEqual({ roomId: 'living', of: 'seat' }); // the small one on the room's own card
  // The large ones of one room on Scenes are all from one spot, so their light can be compared.
  expect(at('scene@living:movie')).toEqual({ roomId: 'living', of: 'room' });
  // Every picture is of the room picked, never of another: without a desk, the whole of it from the other side, so its bright light shows.
  expect(at('scene:work', into)).toEqual({ roomId: 'living', of: 'across' });
  for (const r of l.rooms) for (const s of ['reading', 'work', 'movie', 'evening', 'dinner', 'night', 'off']) expect(at(`scene:${s}`, { roomId: r.id, hueRoomId: null }).roomId).toBe(r.id);
  const five = ['reading', 'work', 'movie', 'evening', 'dinner'].map((s) => { const v = at(`scene:${s}`, into); return `${v.roomId}|${v.of}`; });
  expect(new Set(five).size).toBe(5); // never the same view twice
  const kitchen = { roomId: l.rooms.find((r) => r.archetype === 'kitchen')!.id, hueRoomId: null };
  expect(at('scene:work', kitchen)).toEqual({ roomId: kitchen.roomId, of: 'desk' }); // the worktop
  expect(at('scene:evening', kitchen)).toEqual({ roomId: kitchen.roomId, of: 'across' }); // no sofa: the room seen the other way
  // In a bathroom the ones that light it are four different views, and what is seen across is the other side of the room.
  const bath = { roomId: 'bath', hueRoomId: null };
  expect(new Set(['reading', 'work', 'evening', 'night'].map((s) => at(`scene:${s}`, bath).of)).size).toBe(4);
  expect(Math.cos(roomView(l, 'bath')!.spot.yaw - roomView(l, 'bath', 'across')!.spot.yaw)).toBeLessThan(0.3);
  const chair = l.furniture.find((f) => f.kind === 'armchair')!.position, tv = l.furniture.find((f) => f.kind === 'tv')!.position;
  for (const [of, p] of [['seat', chair], ['screen', tv]] as const) {
    const q = inPicture(roomView(l, 'living', of)!.spot, [p[0], of === 'seat' ? 0.4 : p[1], p[2]])!;
    expect(Math.max(Math.abs(q.u), Math.abs(q.v)), of).toBeLessThan(0.75);
  }
  // The sofa from its front: the camera stands on the side of the television it looks at.
  const sofa = l.furniture.find((f) => f.kind === 'sofa')!.position, from = roomView(l, 'living', 'sofa')!.spot.pos;
  expect((from[0] - sofa[0]) * (tv[0] - sofa[0]) + (from[2] - sofa[2]) * (tv[2] - sofa[2])).toBeGreaterThan(0);
  const bare = twoRooms(); // no such piece: the room as it is
  expect(photoRoom('scene:movie', input({ layout: bare }))!.of).toBe('room');
});

it('where the camera stands can be worked out a little at a time, before anyone walks in, and is the same spot', () => {
  const l = structuredClone(demo) as unknown as HomeLayout, all = nearViews(l), bath = all.filter((v) => v.roomId === 'bath');
  expect(new Set(all.map((v) => v.roomId)).size).toBe(l.rooms.length);
  expect(bath.map((v) => v.of).sort()).toEqual(['across', 'lamps', 'other', 'room']);
  let steps = 0;
  for (const it = roomViewSteps(l, 'bath', 'other'); !it.next().done;) steps++;
  expect(steps).toBeGreaterThan(10);
  expect(viewKnown(l, { roomId: 'bath', of: 'other' })).toBe(true);
  expect(roomView(l, 'bath', 'other')!.spot).toEqual(roomView(demo as unknown as HomeLayout, 'bath', 'other')!.spot);
});

it('the living room is the one for scenes; without one, the largest room with a lamp', () => {
  const l = twoRooms();
  expect(mainRoom(l)).toBe('a');
  l.rooms[0]!.archetype = 'bedroom';
  l.rooms[1]!.polygon = [[4, 0], [9, 0], [9, 3], [4, 3]];
  expect(mainRoom(l)).toBe('b');
  l.fixtures = l.fixtures.filter((f) => f.roomId === 'a');
  expect(mainRoom(l)).toBe('a');
});

it('a lamp in the next room counts when its light comes through the open door', () => {
  const l = twoRooms(), v = roomView(l, 'a')!;
  expect(v.reach.has('one')).toBe(true);
  expect(roomView(l, 'a')).toBe(v); // worked out once
  expect(layoutKey(l)).toBe(layoutKey(twoRooms()));
});

it('under a mood you picked the sun comes in where the picture shows it; the real one is never moved', () => {
  const l = demo as unknown as HomeLayout, v = roomView(l, 'living')!, to = sunFor(v, 'living', noon.dir);
  expect(Math.hypot(...to)).toBeCloseTo(1, 1);
  expect(to[1]).toBeGreaterThan(0.3);
  expect(sunFor(v, 'living', noon.dir)).toBe(to); // worked out once
  const live = photoSpec('room:living', input({ layout: l }))!.sky, mood = photoSpec('room:living', input({ layout: l, sky: { ...noon, fixed: true } }))!.sky;
  expect(live.dir).toEqual(skyStep(noon).dir);
  expect(mood.dir).toEqual(skyStep({ ...noon, dir: to }).dir);
});

describe('kept on this device only', () => {
  it('the ones not looked at for longest go first, down to 30 MB', () => {
    const rows = [{ key: 'new', size: 20, at: 3 }, { key: 'old', size: 20, at: 1 }, { key: 'mid', size: 20, at: 2 }];
    expect(toDrop(rows, 100)).toEqual([]);
    expect(toDrop(rows, 45)).toEqual(['old']);
    expect(toDrop(rows, 20)).toEqual(['old', 'mid']);
    expect(PHOTO_BYTES).toBe(30 * 1024 * 1024);
  });
  it('at sign-out every one goes, and the maker is told', () => {
    let told = 0;
    const stop = onForget(() => told++);
    setPhoto(photoName({ kind: 'room', id: 'a' }), 'blob:x');
    expect(photoShown('room:a')).toBe('blob:x');
    forgetPhotos();
    expect(photoShown('room:a')).toBeNull();
    expect(told).toBe(1);
    expect(askedPhotos()).toEqual([]);
    stop();
  });
});
