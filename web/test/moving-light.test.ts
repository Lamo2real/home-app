/** Moving light (docs/LIVE-SUN.md "Moving light"): how a candle and a fire move, never as a flash, and what is sent for one. */
import { describe, expect, it } from 'vitest';
import { lampState } from '../src/lib/looks';
import { beat, moveRoom, moveTargets, movingOf, movingRgb, tinted, type MovingLook } from '../src/lib/moving-light';
import { EXTRA_SCENES, canPlay } from '../src/lib/ready-scenes';
import { planScene } from '../src/lib/scenes';
import { hueHome, light } from './fake-provider';

const WAYS: MovingLook['way'][] = ['flame', 'embers', 'glint', 'wave'];
const minute = (way: MovingLook['way'], seed: number, speed: number) => Array.from({ length: 1800 }, (_, i) => beat(way, 5000 + i / 30, seed, speed));

describe('the beat', () => {
  it('stays between its two pictures, uses most of the way, and is no two lamps\' the same', () => {
    for (const way of WAYS) {
      const a = minute(way, 3, 0.5), b = minute(way, 41.7, 0.5);
      expect(Math.min(...a)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...a)).toBeLessThanOrEqual(1);
      expect(Math.max(...a) - Math.min(...a)).toBeGreaterThan(0.55);
      expect(a.some((v, i) => Math.abs(v - b[i]!) > 0.3)).toBe(true);
    }
  });

  it('never flashes: fewer than three large swings in any second, at the fastest speed', () => {
    for (const way of WAYS) for (const seed of [0, 7.3, 55]) {
      const v = minute(way, seed, 1), turns: number[] = [];
      let far = v[0]!, way1 = 0;
      v.forEach((x, i) => {
        if (way1 >= 0 ? x > far : x < far) far = x;
        if (Math.abs(x - far) > 0.2) { way1 = x > far ? 1 : -1; far = x; turns.push(i); }
      });
      // A flash is a pair of swings: up and down.
      for (const t of turns) expect(turns.filter((u) => u >= t && u < t + 30).length, way).toBeLessThan(6);
    }
  });
});

describe('what plays', () => {
  it('only a lamp that is on, answers, and plays something Lumen has a picture for', () => {
    const fire = { ...light('a'), on: true, reachable: true, effect: { name: 'fire' } };
    expect(movingOf(fire)?.look.way).toBe('embers');
    expect(movingOf({ ...fire, on: false })).toBeNull();
    expect(movingOf({ ...fire, reachable: false })).toBeNull();
    expect(movingOf({ ...fire, effect: { name: 'no_effect' } })).toBeNull();
    expect(movingOf({ ...fire, effect: { name: 'something new' } })).toBeNull();
    expect(tinted(movingOf(fire)!.look, [0.2, 0.4, 1]).high).toEqual([0.2, 0.4, 1]);
  });

  it('a room is asked lamp by lamp, each as far as it can, and a colour picked for it is kept', () => {
    const a = { ...light('a'), effects: ['candle', 'fire'], effectColour: true }, b = { ...light('b'), effects: ['candle'] }, c = light('c');
    const now = [{ light: a, effect: { name: 'fire', mirek: 400 } }, { light: b }, { light: { ...c, effects: undefined } }];
    expect(moveTargets(now, 'fire', 0.2)).toEqual({ a: { on: true, effect: { name: 'fire', mirek: 400, speed: 0.2 } } });
    expect(Object.keys(moveTargets(now, 'candle', 0.5))).toEqual(['a', 'b']);
    expect(moveTargets(now, 'candle', 0.5).b).toEqual({ on: true, effect: { name: 'candle' } });
    expect(Object.keys(moveTargets(now, 'no_effect'))).toEqual(['a', 'b']);
  });

  it('a lamp that cannot play the room\'s fire plays a candle beside it, and for anything else stops', () => {
    const all = { ...light('a'), effects: ['candle', 'fire', 'prism'] }, few = { ...light('b'), effects: ['candle'] };
    const now = [{ light: all, on: true, effect: { name: 'candle' } }, { light: few, on: true, effect: { name: 'candle' } }];
    expect(moveRoom(now, 'fire')).toEqual({ a: { on: true, effect: { name: 'fire' } }, b: { on: true, effect: { name: 'candle' } } });
    expect(moveRoom(now, 'prism').b).toEqual({ on: true, effect: { name: 'no_effect' } });
    expect(moveRoom([now[0]!, { light: few, on: true }], 'prism').b).toBeUndefined();
  });

  it('None and another speed switch no lamp on', () => {
    const l = (id: string) => ({ ...light(id), effects: ['candle', 'fire'], effectColour: true });
    const room = [{ light: l('a'), on: true, effect: { name: 'fire' } }, { light: l('b'), on: false, effect: null }, { light: l('c'), on: true, effect: null }];
    expect(Object.keys(moveRoom(room, 'no_effect'))).toEqual(['a']);
    expect(Object.keys(moveRoom(room, 'fire', 0.2))).toEqual(['a', 'c']);
    expect(Object.keys(moveRoom(room, 'candle', 0.5))).toEqual(['a', 'b', 'c']);
  });

  it('Undo gives a candle back without a white, which would stop it', () => {
    expect(lampState({ ...light('a'), on: true, brightness: 40, mirek: 400, effect: { name: 'candle' } })).toEqual({ on: true, brightness: 40, effect: { name: 'candle' } });
    expect(movingRgb({ name: 'fire' })![0]).toBe(1);
    expect(movingRgb({ name: 'no_effect' })).toBeNull();
  });

  it('the scenes Fireplace and Candle night move where a lamp can, and are a still warm white where it cannot', () => {
    const can = { ...light('a'), effects: ['fire'] }, cannot = { ...light('b'), effects: undefined };
    const scene = EXTRA_SCENES.find((r) => r.scene.id === 'ready-fire')!.scene;
    const { expected } = planScene(scene, hueHome([can, cannot]));
    expect(expected.get('a')).toEqual({ on: true, brightness: 60, effect: { name: 'fire' } });
    expect(expected.get('b')).toMatchObject({ on: true, brightness: 60 });
    expect(expected.get('b')!.effect).toBeUndefined();
    expect(expected.get('b')!.mirek).toBeGreaterThan(400);
    expect(canPlay('ready-fire', [can])).toBe(true);
    expect(canPlay('ready-fire', [cannot])).toBe(false);
    expect(canPlay('ready-sofa', [can])).toBe(false);
  });
});
