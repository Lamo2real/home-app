import { describe, expect, it } from 'vitest';
import type { AppScene } from '../../shared/contract';
import { EXTRA_SCENES, SCENE_KINDS, activeIn, allScenes, isExtraScene, readyMade, sceneTargets } from '../src/lib/ready-scenes';
import { BUILT_IN_SCENES, planScene } from '../src/lib/scenes';
import { hueHome, light } from './fake-provider';

const home = () => ({
  ...hueHome([light('a'), light('b'), light('c', { roomId: null })]),
  hueZones: [{ id: 'zone', name: 'Corner', archetype: 'living_room' as const, lightIds: ['a', 'c'] }],
});

describe('ready-made scenes (docs/MODES.md "Ready-made")', () => {
  it('keeps the seven as they were and adds the named ones, each in one kind, on the default only', () => {
    const all = readyMade();
    expect(all.filter((r) => r.kind === 'Every day').map((r) => r.scene.id)).toEqual(BUILT_IN_SCENES.map((s) => s.id));
    expect(EXTRA_SCENES.map((r) => [r.kind, r.scene.name])).toEqual([
      ['Cosy', 'Fireplace'], ['Cosy', 'Candle night'], ['Cosy', 'Cosy sofa'], ['Cosy', 'Sunset'],
      ['Day', 'Morning'], ['Day', 'Bright day'], ['Day', 'Homework'], ['Day', 'Tidy up'],
      ['Night', 'Sleepy'], ['Night', 'Story time'],
      ['Colours', 'Sea'], ['Colours', 'Forest'], ['Colours', 'Party'], ['Colours', 'Berry'],
    ]);
    for (const { scene, kind } of EXTRA_SCENES) {
      expect(SCENE_KINDS).toContain(kind);
      expect(scene).toMatchObject({ builtIn: true, default: { on: true } });
      expect(scene.id).toMatch(/^ready-[a-z]+$/);
      expect(scene.rooms ?? scene.lights ?? scene.archetypes).toBeUndefined();
    }
    expect(EXTRA_SCENES.find((r) => r.scene.id === 'ready-fire')!.scene.default).toEqual({ on: true, brightness: 60, mirek: 500, effect: { name: 'fire' } });
    expect(EXTRA_SCENES.find((r) => r.scene.id === 'ready-sea')!.scene.default).toEqual({ on: true, brightness: 50, xy: { x: 0.17, y: 0.32 } });
  });

  it('a change is laid over a ready-made one and removing it puts it back', () => {
    const change = { default: { on: true, brightness: 5, mirek: 400 }, swatch: '#000000' };
    const changed = readyMade({ 'ready-sea': change, reading: change });
    expect(changed.find((r) => r.scene.id === 'ready-sea')!.scene).toMatchObject({ name: 'Sea', ...change });
    expect(changed.find((r) => r.scene.id === 'reading')!.scene).toMatchObject({ name: 'Reading', ...change });
    expect(changed.find((r) => r.scene.id === 'reading')!.scene.archetypes).toBeUndefined();
    expect(readyMade().find((r) => r.scene.id === 'ready-sea')!.scene.default).toMatchObject({ brightness: 50 });
  });

  it('every scene there is to pick: the seven, then the owner’s own, then the other ready-made ones, each as changed', () => {
    const mine: AppScene = { id: 'm1', name: 'Mine', builtIn: false, swatch: '#ffffff', default: { on: true } };
    const all = allScenes({ 'ready-sea': { swatch: '#000000', default: { on: true, brightness: 9 } } }, [mine]);
    expect(all.map((s) => s.id)).toEqual([...BUILT_IN_SCENES.map((s) => s.id), 'm1', ...EXTRA_SCENES.map((r) => r.scene.id)]);
    expect(all.find((s) => s.id === 'ready-sea')!.default).toEqual({ on: true, brightness: 9 });
    expect(all.filter((s) => isExtraScene(s.id)).length).toBe(14);
    expect(isExtraScene('evening')).toBe(false);
  });

  it('knows which scene a zone shows', () => {
    const h = home();
    const sea = EXTRA_SCENES.find((r) => r.scene.id === 'ready-homework')!.scene;
    const { expected } = planScene(sea, h, 'zone');
    const shown = { ...h, lights: h.lights.map((l) => { const t = expected.get(l.id); return t ? { ...l, on: t.on, brightness: t.brightness!, mirek: t.mirek! } : l; }) };
    const scenes: AppScene[] = [...BUILT_IN_SCENES, sea];
    expect(activeIn(scenes, shown, 'zone')).toBe('ready-homework');
    expect(activeIn(scenes, shown, null)).toBeNull();
    expect(activeIn(scenes, { ...h, lights: h.lights.map((l) => ({ ...l, on: false })) }, 'zone')).toBe('off');
    expect(Object.keys(sceneTargets(sea, h, 'zone'))).toEqual(['a', 'c']);
  });
});
