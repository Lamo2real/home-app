/** The colours a lamp can take from scenes (lib/scene-colours.ts, docs/LOOK.md "The lamp panel", B5, B7). */
import { describe, expect, it } from 'vitest';
import type { AppScene, XY } from '../../shared/contract';
import { coloursIn, hueSceneOn, OWN_SCENES, SCENE_COLOURS_MAX, sceneColours } from '../src/lib/scene-colours';
import { allScenes } from '../src/lib/ready-scenes';
import { hueHome, light } from './fake-provider';

const RED: XY = { x: 0.68, y: 0.31 }, BLUE: XY = { x: 0.155, y: 0.1 }, SEA: XY = { x: 0.17, y: 0.32 };
const lamp = (id: string, extra = {}) => light(id, { on: true, brightness: 50, supports: { dimming: true, ct: true, color: true }, ...extra });
const home = (l = [lamp('a'), lamp('b')]) => ({ ...hueHome(l), rooms: [{ id: 'r1', name: 'Room', archetype: 'living_room' as const, lightIds: l.map((x) => x.id), groupedLightId: 'g' }] });
const mine: AppScene = { id: 'm1', name: 'Mine', builtIn: false, swatch: '#ff0000', lights: { a: { on: true, xy: RED }, b: { on: true, xy: BLUE } } };

describe('scene colours', () => {
  it('are each said once, stripes too, from lamps that are on, never more than eight', () => {
    expect(coloursIn([{ on: true, xy: RED }, { on: true, xy: { x: 0.681, y: 0.31 } }, { on: false, xy: BLUE }, { on: true, gradient: { points: [RED, SEA] } }])).toEqual([RED, SEA]);
    expect(coloursIn([{ on: true, xy: RED }], [BLUE])).toEqual([BLUE, RED]);
    const many = Array.from({ length: 20 }, (_, i) => ({ on: true, xy: { x: 0.1 + i * 0.03, y: 0.3 } }));
    expect(coloursIn(many).length).toBe(SCENE_COLOURS_MAX);
  });

  it('are those of the scene the room shows, else of the owner’s own scenes, else there are none', () => {
    const sea = home([lamp('a', { colorMode: 'xy', xy: SEA, mirek: null }), lamp('b', { colorMode: 'xy', xy: SEA, mirek: null })]);
    expect(sceneColours(allScenes({}, [mine]), sea, 'r1')).toEqual({ from: 'Sea', colours: [SEA] });
    expect(sceneColours(allScenes({}, [mine]), home(), 'r1')).toEqual({ from: OWN_SCENES, colours: [RED, BLUE] });
    expect(sceneColours(allScenes({}, []), home(), 'r1')).toBeNull();
    expect(sceneColours(allScenes({}, []), sea, null)).toBeNull();
  });

  it('a Hue scene counts while its room or zone shows it', () => {
    const h = { ...home(), hueScenes: [{ id: 'h1', name: 'Aurora', roomId: 'r1', status: 'inactive' as const }] };
    expect(hueSceneOn(h, 'r1')).toBeUndefined();
    expect(hueSceneOn({ ...h, hueScenes: [{ ...h.hueScenes[0]!, status: 'static' as const }] }, 'r1')?.id).toBe('h1');
    expect(hueSceneOn(h, null)).toBeUndefined();
  });
});
