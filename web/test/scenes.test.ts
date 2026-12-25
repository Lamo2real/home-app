import { describe, expect, it } from 'vitest';
import type { HomeState, Light } from '../../shared/contract';
import { BUILT_IN_SCENES, activeScene, fitTarget, goesDark, intendedHome, matches, nothingToDo, planScene, roomList, roomScenes, roomScenesText } from '../src/lib/scenes';
import { light as fakeLight } from './fake-provider';

const light = (id: string, roomId: string, extra: Partial<Light> = {}): Light => fakeLight(id, { roomId, mirekRange: [153, 454], ...extra });

const home: HomeState = {
  source: 'demo', fetchedAt: '', hueScenes: [],
  rooms: [
    { id: 'r-living', name: 'Living', archetype: 'living_room', lightIds: ['a', 'b'], groupedLightId: 'g-living' },
    { id: 'r-dining', name: 'Dining', archetype: 'dining', lightIds: ['c'], groupedLightId: 'g-dining' },
    { id: 'r-kitchen', name: 'Kitchen', archetype: 'kitchen', lightIds: ['d', 'e'], groupedLightId: 'g-kitchen' },
  ],
  lights: [light('a', 'r-living'), light('b', 'r-living', { supports: { dimming: true, ct: true, color: true } }), light('c', 'r-dining'), light('d', 'r-kitchen'), light('e', 'r-kitchen'), light('z', null as unknown as string)],
};
home.lights[5]!.roomId = null;

const scene = (id: string) => BUILT_IN_SCENES.find((s) => s.id === id)!;

describe('a scene that leaves a room dark', () => {
  const at = (id: string) => BUILT_IN_SCENES.find((s) => s.id === id)!;
  const two: HomeState = { rooms: [
    { id: 'l', name: 'Living', archetype: 'living_room', lightIds: ['a'], groupedLightId: 'g' }, { id: 'h', name: 'Hall', archetype: 'hallway', lightIds: ['b'], groupedLightId: 'h' },
    { id: 'e', name: 'Empty', archetype: 'other', lightIds: [], groupedLightId: 'e' },
  ], lights: [fakeLight('a', { roomId: 'l' }), fakeLight('b', { roomId: 'h' })] } as unknown as HomeState;
  it('is told room by room; for the whole home only when every lamp goes off', () => {
    expect(goesDark(at('night'), two, 'l')).toBe(true);
    expect(goesDark(at('night'), two, 'h')).toBe(false);
    expect(goesDark(at('night'), two)).toBe(false);
    expect(goesDark(at('off'), two)).toBe(true);
    expect(goesDark(at('evening'), two, 'l')).toBe(false);
    expect(goesDark(at('off'), two, 'e')).toBe(false); // no lamps there, so nothing goes off
  });
  it('has nothing to do only where the room is dark already', () => {
    const lit = (on: boolean) => ({ ...two, lights: two.lights.map((l) => ({ ...l, on })) });
    expect(nothingToDo(at('night'), lit(true), 'l')).toBe(false); // it puts them out
    expect(nothingToDo(at('night'), lit(false), 'l')).toBe(true);
    expect(nothingToDo(at('evening'), lit(false), 'l')).toBe(false);
    expect(nothingToDo(at('off'), lit(false), 'l')).toBe(false); // All off is always a key of its own
  });
});

describe('scenes', () => {
  it('every built-in scene sets every light in the home', () => {
    for (const s of BUILT_IN_SCENES) {
      const { expected } = planScene(s, home);
      expect(expected.size, s.id).toBe(home.lights.length);
    }
  });

  it('dinner: warm over the table, living low, kitchen at half', () => {
    const { expected } = planScene(scene('dinner'), home);
    expect(expected.get('c')).toEqual({ on: true, brightness: 70, mirek: 400 });
    expect(expected.get('a')).toEqual({ on: true, brightness: 15, mirek: 400 });
    expect(expected.get('d')).toEqual({ on: true, brightness: 50, mirek: 400 });
  });

  it('dinner and evening share the same warm white', () => {
    expect(scene('dinner').archetypes!.dining!.mirek).toBe(scene('evening').default!.mirek);
  });

  it('uses one grouped command when a whole room gets the same state', () => {
    const { commands } = planScene(scene('dinner'), home);
    const kitchen = commands.filter((c) => c.target.id === 'g-kitchen' || c.target.id === 'd' || c.target.id === 'e');
    expect(kitchen).toEqual([expect.objectContaining({ target: { type: 'grouped_light', id: 'g-kitchen' } })]);
  });

  it('room scope only touches that room', () => {
    const { expected, commands } = planScene(scene('evening'), home, 'r-dining');
    expect([...expected.keys()]).toEqual(['c']);
    expect(commands).toHaveLength(1);
  });

  it('clamps mirek to the bulb and drops colour on white-only bulbs', () => {
    const l = light('x', 'r');
    expect(fitTarget({ on: true, mirek: 500 }, l).mirek).toBe(454);
    expect(fitTarget({ on: true, xy: { x: 0.2, y: 0.1 } }, l)).toEqual({ on: true, mirek: 400 });
  });

  it('matches within the contract tolerances', () => {
    const l = light('x', 'r', { on: true, brightness: 49.5, mirek: 401 });
    expect(matches(l, { on: true, brightness: 50, mirek: 400 })).toBe(true);
    expect(matches(l, { on: true, brightness: 52 })).toBe(false);
    expect(matches({ ...l, on: false }, { on: false })).toBe(true);
  });

  it('recognises the scene the home is showing', () => {
    const lit: HomeState = structuredClone(home);
    const { expected } = planScene(scene('evening'), lit);
    for (const l of lit.lights) Object.assign(l, expected.get(l.id));
    expect(activeScene(BUILT_IN_SCENES, lit)).toBe('evening');
  });

  it('calls a home or room with every lamp off "All off", not a scene that leaves it dark', () => {
    const dark: HomeState = structuredClone(home);
    for (const l of dark.lights) l.on = false;
    expect(activeScene(BUILT_IN_SCENES, dark)).toBe('off');
    const room = dark.rooms[0]!;
    expect(activeScene(BUILT_IN_SCENES, dark, room.id)).toBe('off');
  });

  it('shows the scene just sent while its lamps are still confirming', () => {
    const before: HomeState = structuredClone(home);
    const { expected } = planScene(scene('evening'), before);
    const pending = Object.fromEntries([...expected].map(([id, target]) => [id, { target }]));
    expect(activeScene(BUILT_IN_SCENES, before)).toBe('off');
    expect(activeScene(BUILT_IN_SCENES, intendedHome(before, pending))).toBe('evening');
    expect(intendedHome(before, {})).toBe(before);
  });
});

describe('what is on where', () => {
  /** `ids` lights as the scene leaves them, the rest as given. */
  const after = (h: HomeState, id: string, room?: string) => intendedHome(h, Object.fromEntries([...planScene(scene(id), h, room).expected].map(([k, target]) => [k, { target }])));
  const dark: HomeState = { ...home, lights: home.lights.map((l) => ({ ...l, on: false })) };
  it('names the scene of one room, and counts the dark ones', () => {
    const r = roomScenes(BUILT_IN_SCENES, after(dark, 'evening', 'r-living'));
    expect([...r.on]).toEqual([['evening', ['Living']]]);
    expect(r).toMatchObject({ own: [], dark: 2 });
    expect(roomScenesText(r, BUILT_IN_SCENES)).toBe('Evening is on in Living. 2 rooms are dark.');
  });
  it('says when a room has a light of its own', () => {
    const own = { ...dark, lights: dark.lights.map((l) => (l.id === 'c' ? { ...l, on: true, brightness: 3 } : l)) };
    expect(roomScenesText(roomScenes(BUILT_IN_SCENES, own), BUILT_IN_SCENES)).toBe('Dining has its own light. 2 rooms are dark.');
  });
  it('says nothing about a home that is all dark', () => {
    expect(roomScenesText(roomScenes(BUILT_IN_SCENES, dark), BUILT_IN_SCENES)).toBe('');
  });
  it('lists up to three rooms by name', () => {
    expect([['A'], ['A', 'B'], ['A', 'B', 'C'], ['A', 'B', 'C', 'D']].map(roomList)).toEqual(['A', 'A and B', 'A, B and C', '4 rooms']);
  });
});
