// Gradients and effects in scenes, a group's look, undo's commands and the copy an automation keeps (src/lib/looks.ts).
import { describe, expect, it } from 'vitest';
import type { AppScene, Automation, XY } from '../../shared/contract';
import { lampState, lookFromScene, planBack, planLook, withScene } from '../src/lib/looks';
import { allGroups } from '../src/lib/groups';
import { fitTarget, intendedHome, matches, planScene } from '../src/lib/scenes';
import { hueHome, light } from './fake-provider';

const A: XY = { x: 0.2, y: 0.3 }, B: XY = { x: 0.5, y: 0.4 };
const strip = () => light('s', {
  on: true, brightness: 50, supports: { dimming: true, ct: true, color: true }, effects: ['candle'],
  gradient: { points: [A, B], mode: 'interpolated_palette', modes: ['interpolated_palette'], maxPoints: 3 },
});
const scene: AppScene = {
  id: 'custom-1', name: 'Stripes', builtIn: false, swatch: '#000000',
  lights: { s: { on: true, brightness: 60, gradient: { points: [B, A] } }, l1: { on: true, brightness: 60, gradient: { points: [B, A] } } },
};
const home = () => hueHome([strip(), light('l1')]);

describe('gradients and effects', () => {
  it('go to a lamp that has them; another shows the first colour as well as it can', () => {
    const [s, l1] = home().lights;
    expect(fitTarget(scene.lights!.s!, s!)).toEqual({ on: true, brightness: 60, gradient: { points: [B, A] } });
    expect(fitTarget(scene.lights!.l1!, l1!)).toEqual({ on: true, brightness: 60, mirek: 400 });
    expect(fitTarget({ on: true, effect: { name: 'fire' } }, s!)).toEqual({ on: true });
  });

  it('are said lamp by lamp, never to a group', () => {
    const plan = planScene(scene, home());
    expect(plan.commands.map((c) => c.target.type)).toEqual(['light', 'light']);
    expect(plan.commands[0]!.gradient).toEqual({ points: [B, A] });
  });

  it('are matched by what the lamp reports, and a scene without an effect ends the one running', () => {
    const s = strip();
    expect(matches(s, { on: true, gradient: { points: [A, B] } })).toBe(true);
    expect(matches(s, { on: true, gradient: { points: [B, A] } })).toBe(false);
    const h = home();
    h.lights[0]!.effect = { name: 'candle' };
    expect(matches(h.lights[0]!, { on: true, effect: { name: 'candle' } })).toBe(true);
    expect(planScene(scene, h).expected.get('s')!.effect).toEqual({ name: 'no_effect' });
    expect(intendedHome(h, { s: { target: { on: true, effect: { name: 'no_effect' } } } }).lights[0]!.effect).toBeNull();
  });
});

describe('a look for a group', () => {
  const room = (h = home()) => allGroups(h).find((g) => g.id === 'r1')!;

  it('is exact, and each lamp takes what it can of it', () => {
    const { expected } = planLook(home(), room(), { brightness: 10, kelvin: 4000 }, 0);
    expect([...expected.values()]).toEqual([{ on: true, brightness: 10, mirek: 250 }, { on: true, brightness: 10, mirek: 250 }]);
  });

  it('off says nothing else', () => {
    expect(planLook(home(), room(), { on: false }, 0).commands).toEqual([{ target: { type: 'grouped_light', id: 'g1' }, on: false, transitionMs: 0 }]);
  });
});

describe('undo', () => {
  it('keeps a gradient or a colour as it was, and nothing of an off lamp', () => {
    expect(lampState(strip())).toEqual({ on: true, brightness: 50, gradient: { points: [A, B], mode: 'interpolated_palette' } });
    expect(lampState(light('l'))).toEqual({ on: false });
    expect(lampState(light('l'), { on: true, brightness: 70, xy: A })).toEqual({ on: true, brightness: 70, xy: A });
  });

  it('ends an effect started since, and leaves out a lamp that is gone', () => {
    const now = home();
    now.lights[0]!.effect = { name: 'candle' };
    const { commands } = planBack(new Map([['s', { on: true, brightness: 50 }], ['gone', { on: true }]]), home(), now, 0);
    expect(commands).toEqual([{ target: { type: 'light', id: 's' }, on: true, brightness: 50, effect: { name: 'no_effect' }, transitionMs: 0 }]);
  });
});

describe('the scene an automation keeps', () => {
  const automation: Automation = {
    id: 'a', name: 'Evening', enabled: true, timeZone: 'UTC', targets: { groupIds: ['r1'], lightIds: [] },
    kind: 'schedule', time: { at: 'clock', time: '19:00' }, days: [], fadeMin: 0, look: { kind: 'lights', name: 'Old', sceneId: 'custom-1', lights: {} },
  };

  it('is taken again when the scene changes', () => {
    const next = withScene(automation, scene, home())!;
    expect(next.kind === 'schedule' && next.look).toEqual(lookFromScene(scene, home(), ['s', 'l1']));
    expect(withScene(automation, { ...scene, id: 'custom-2' }, home())).toBeNull();
  });

  it('stays as it was when the scene now sets none of its lamps (the API takes no empty one)', () => {
    expect(withScene(automation, { ...scene, lights: {} }, home())).toBeNull();
  });
});
