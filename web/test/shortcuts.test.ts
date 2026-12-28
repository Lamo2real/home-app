// One-tap shortcuts and their links (src/lib/shortcuts.ts).
import { describe, expect, it } from 'vitest';
import type { Shortcut, ShortcutAction } from '../../shared/contract';
import { BUILT_IN_SCENES } from '../src/lib/scenes';
import {
  actionFromGroup, allShortcuts, goId, newShortcutId, shortcutById, shortcutFacts, shortcutName, shortcutPath, shortcutPlan,
} from '../src/lib/shortcuts';
import { hueHome, light } from './fake-provider';

const home = () => {
  const h = hueHome([light('l1'), light('l2', { mirekRange: [153, 454] })]);
  h.hueScenes = [{ id: 'hs', name: 'Relax', roomId: 'r1' }];
  return h;
};
const context = () => ({ home: home(), zones: [], scenes: BUILT_IN_SCENES });
const set: ShortcutAction = { type: 'set', groupId: 'r1', on: true, brightness: 40, kelvin: 2000 };

describe('shortcuts', () => {
  it('always has “I’m leaving” and “I’m home”, unless the owner saved their own under that id', () => {
    expect(allShortcuts([]).map((s) => [s.id, s.name])).toEqual([['leaving', 'I’m leaving'], ['home', 'I’m home']]);
    const mine: Shortcut = { id: 'home', name: 'Back', pinned: true, action: set };
    expect(allShortcuts([mine]).map((s) => s.id)).toEqual(['home', 'leaving']);
    expect(shortcutById([mine], 'home')).toBe(mine);
  });

  it('keeps a typed Kelvin inside each lamp’s range, and shows the number that was typed', () => {
    const plan = shortcutPlan(set, context());
    expect(plan && 'expected' in plan && [...plan.expected.values()].map((t) => t.mirek)).toEqual([500, 454]);
    expect(shortcutFacts(set, context())).toEqual({ where: 'Living', on: true, brightness: 40, kelvin: 2000, xy: undefined });
  });

  it('sets 10 % as 10 %', () => {
    const plan = shortcutPlan({ type: 'set', groupId: 'r1', on: true, brightness: 10 }, context());
    expect(plan && 'commands' in plan && plan.commands).toEqual([{ target: { type: 'grouped_light', id: 'g1' }, on: true, brightness: 10, transitionMs: 400 }]);
  });

  it('plays a Hue scene, and says nothing for what is gone', () => {
    expect(shortcutPlan({ type: 'hueScene', sceneId: 'hs' }, context())).toEqual({ hueSceneId: 'hs' });
    expect(shortcutPlan({ type: 'hueScene', sceneId: 'no' }, context())).toBeNull();
    expect(shortcutPlan({ type: 'scene', sceneId: 'no' }, context())).toBeNull();
    expect(shortcutPlan({ type: 'set', groupId: 'no', on: false }, context())).toBeNull();
  });

  it('names a new one by what it does', () => {
    expect(shortcutName(set, context())).toBe('Living 40 % 2000 K');
    expect(shortcutName({ type: 'set', groupId: 'r1', on: false }, context())).toBe('Living off');
    expect(shortcutName({ type: 'scene', sceneId: 'evening', groupId: 'r1' }, context())).toBe('Evening in Living');
    expect(shortcutName({ type: 'scene', sceneId: 'evening' }, context())).toBe('Evening');
    expect(shortcutName({ type: 'hueScene', sceneId: 'hs' }, context())).toBe('Relax in Living');
  });

  it('keeps a group as it is now', () => {
    const h = home();
    expect(actionFromGroup(h, [], 'r1')).toEqual({ type: 'set', groupId: 'r1', on: false });
    h.lights[0]!.on = true;
    h.lights[0]!.brightness = 33;
    expect(actionFromGroup(h, [], 'r1')).toEqual({ type: 'set', groupId: 'r1', on: true, brightness: 33, kelvin: 2730 });
  });

  it('keeps the warmth of the first lamp that has one, past a plug or a dim-only lamp', () => {
    const h = hueHome([
      light('plug', { on: true, mirek: null, supports: { dimming: false, ct: false, color: false } }),
      light('dim', { on: true, brightness: 40, mirek: null, supports: { dimming: true, ct: false, color: false } }),
      light('warm', { on: true, brightness: 40, mirek: 370 }),
    ]);
    expect(actionFromGroup(h, [], 'r1')).toEqual({ type: 'set', groupId: 'r1', on: true, brightness: 40, kelvin: 2700 });
  });

  it('has a link of its own, and reads only a well-formed one', () => {
    const id = newShortcutId(1, 0.5);
    expect(goId(shortcutPath(id))).toBe(id);
    expect(goId('/go/leaving/')).toBe('leaving');
    for (const bad of ['/go', '/go/', '/go/a/b', '/go/a b', `/go/${'a'.repeat(65)}`, '/rooms']) expect(goId(bad)).toBeNull();
  });
});
