import { describe, expect, it } from 'vitest';
import type { HomeState, Light } from '../../shared/contract';
import { BUILT_IN_SCENES, activeScene, fitTarget, intendedHome, matches, planScene } from '../src/lib/scenes';

const light = (id: string, roomId: string, extra: Partial<Light> = {}): Light => ({
  id, name: id, archetype: 'classic_bulb', roomId, on: false, brightness: 0, mirek: 366, xy: null,
  colorMode: 'ct', supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 454], reachable: true, ...extra,
});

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
