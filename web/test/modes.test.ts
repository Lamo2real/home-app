// docs/MODES.md: the owner's light modes, pure logic (lib/modes.ts) and the Hue calls they cost.
import { describe, expect, it } from 'vitest';
import type { AppScene, HomeLayout, HomeState, Light } from '../../shared/contract';
import { clampKelvin, kelvinToContractMirek, mirekToShownKelvin } from '../src/lib/color';
import {
  SUGGESTIONS, canMix, captureDraft, cleanTarget, copyName, copyToGroup, dealOut, describeMode, draftFromScene, draftHasTargets, duplicateScene,
  folderOf, freeName, mixTargets, moveToFolder, newDraft, openSuggestions, palette, reorder, sceneFromDraft, suggestionScene, tvSideLights,
} from '../src/lib/modes';
import { activeScene, planScene } from '../src/lib/scenes';
import { FakeHue, hueHome, light as fakeLight } from './fake-provider';
import { bootStore } from './helpers';

const light = (id: string, roomId: string | null, extra: Partial<Light> = {}): Light => fakeLight(id, { roomId, ...extra });

const home = (): HomeState => ({
  source: 'demo', fetchedAt: '', hueScenes: [],
  rooms: [
    { id: 'living', name: 'Living room', archetype: 'living_room', lightIds: ['a', 'b', 'tv'], groupedLightId: 'g-living' },
    { id: 'bed', name: 'Bedroom', archetype: 'bedroom', lightIds: ['c'], groupedLightId: 'g-bed' },
  ],
  lights: [light('a', 'living'), light('b', 'living'), light('tv', 'living'), light('c', 'bed')],
});

describe('warmth: Kelvin on screen, mirek in the contract', () => {
  it('converts and clamps to 2000..6500 K and 153..500 mirek', () => {
    expect(kelvinToContractMirek(2000)).toBe(500);
    expect(kelvinToContractMirek(6500)).toBe(154);
    expect(kelvinToContractMirek(2200)).toBe(455);
    expect(kelvinToContractMirek(900)).toBe(500);
    expect(kelvinToContractMirek(20000)).toBe(154);
    expect(clampKelvin(Number.NaN)).toBe(2700);
    expect(mirekToShownKelvin(370)).toBe(2700);
    expect(mirekToShownKelvin(153)).toBe(6500);
    expect(mirekToShownKelvin(500)).toBe(2000);
  });

  it('a typed Kelvin survives save and reopen', () => {
    for (const k of [2000, 2200, 2700, 3000, 3500, 4000, 5000, 5500, 6500]) {
      expect(mirekToShownKelvin(kelvinToContractMirek(k)), String(k)).toBe(k);
    }
  });
});

describe('the editor draft', () => {
  it('a new mode is the whole home, all the same, and saves as one default', () => {
    const d = newDraft(home(), ' Cinema ');
    d.all = { on: true, brightness: 10, kelvin: 2200 };
    const s = sceneFromDraft(d);
    expect(s).toMatchObject({ name: 'Cinema', builtIn: false, default: { on: true, brightness: 10, mirek: 455 } });
    expect(s.rooms).toBeUndefined();
    expect(s.lights).toBeUndefined();
    expect(s.swatch).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('room by room: a whole room, each lamp, and rooms left alone', () => {
    const d = newDraft(home(), 'Reading');
    d.everywhere = false;
    d.rooms.living = { use: 'lamps', room: { on: true, brightness: 80, kelvin: 3000 }, lamps: {
      a: { on: true, brightness: 80, kelvin: 3000 }, b: null, tv: { on: false, brightness: 0, kelvin: 2700 },
    } };
    d.rooms.bed = { ...d.rooms.bed!, use: 'room', room: { on: true, brightness: 30, kelvin: 2400 } };
    const s = sceneFromDraft(d);
    expect(s.default).toBeUndefined();
    expect(s.rooms).toEqual({ bed: { on: true, brightness: 30, mirek: 417 } });
    expect(s.lights).toEqual({ a: { on: true, brightness: 80, mirek: 333 }, tv: { on: false } });
    // and back: the editor opens it the same way
    const back = draftFromScene(s, home());
    expect(back.everywhere).toBe(false);
    expect(back.rooms.bed).toMatchObject({ use: 'room', room: { on: true, brightness: 30, kelvin: 2400 } });
    expect(back.rooms.living!.use).toBe('lamps');
    expect(back.rooms.living!.lamps).toMatchObject({ a: { brightness: 80, kelvin: 3000 }, b: null, tv: { on: false } });

    d.rooms.living!.use = 'skip';
    d.rooms.bed!.use = 'skip';
    expect(draftHasTargets(d)).toBe(false);
  });

  it('brightness and Kelvin are kept in range', () => {
    const d = newDraft(home(), 'X');
    d.all = { on: true, brightness: 140.4, kelvin: 9000 };
    expect(sceneFromDraft(d).default).toEqual({ on: true, brightness: 100, mirek: 154 });
  });

  it('"Use how my lights are now" fills every room from the lamps, keeping the name', () => {
    const h = home();
    Object.assign(h.lights[0]!, { on: true, brightness: 42, mirek: 370 });
    Object.assign(h.lights[1]!, { on: true, brightness: 42, mirek: 370 });
    Object.assign(h.lights[2]!, { on: false });
    Object.assign(h.lights[3]!, { on: true, brightness: 20, mirek: 500 });
    const d = captureDraft(h, newDraft(h, 'Evening work'));
    expect(d.name).toBe('Evening work');
    expect(d.everywhere).toBe(false);
    expect(d.rooms.bed).toMatchObject({ use: 'room', room: { on: true, brightness: 20, kelvin: 2000 } });
    expect(d.rooms.living!.use).toBe('lamps');
    const s = sceneFromDraft(d);
    expect(s.lights).toEqual({ a: { on: true, brightness: 42, mirek: 370 }, b: { on: true, brightness: 42, mirek: 370 }, tv: { on: false } });
    // Applied, it shows on the lamps exactly as they were: the mode is active at once.
    expect(activeScene([s], h)).toBe(s.id);
  });

  it('duplicate gets a new id and a free name', () => {
    expect(copyName('Cinema', ['Cinema'])).toBe('Cinema copy');
    expect(copyName('Cinema', ['Cinema', 'cinema copy'])).toBe('Cinema copy 2');
    expect(copyName('x'.repeat(40), []).length).toBe(40);
    const s: AppScene = { id: 'm1', name: 'Cinema', builtIn: false, swatch: '#fff', default: { on: false } };
    const d = duplicateScene(s, ['Cinema'], 'm2');
    expect(d).toEqual({ ...s, id: 'm2', name: 'Cinema copy' });
  });

  it('describes a mode in a few words', () => {
    expect(describeMode({ id: 'x', name: 'C', builtIn: false, swatch: '#fff', default: { on: true, brightness: 10, mirek: 455 } }, home()))
      .toBe('Whole home · 10 % · warm white');
    expect(describeMode({ id: 'x', name: 'C', builtIn: false, swatch: '#fff', rooms: { bed: { on: false } } }, home())).toBe('Bedroom · Off');
    expect(describeMode({ id: 'x', name: 'C', builtIn: false, swatch: '#fff', rooms: { bed: { on: false } }, lights: { a: { on: false } } }, home())).toBe('2 rooms');
  });
});

describe('ideas', () => {
  const layout = {
    version: 1, name: 'x', placeholder: false, rooms: [], walls: [],
    furniture: [{ id: 'tv1', kind: 'tv', roomId: 'living', position: [0, 1.2, 0] }],
    fixtures: [
      { id: 'f1', kind: 'floor_lamp', roomId: 'living', position: [1.5, 0, 0.5], hueLightId: 'tv' },
      { id: 'f2', kind: 'ceiling', roomId: 'living', position: [4, 2.5, 0], hueLightId: 'a' },
      { id: 'f3', kind: 'table_lamp', roomId: 'living', position: [0.5, 0.7, 0] },
    ],
  } as HomeLayout;

  it('has the owner’s ideas with sensible defaults', () => {
    expect(SUGGESTIONS.map((s) => s.name)).toEqual(
      ['Cinema', 'Reading', 'Deep work', 'Evening work', 'Late night work', 'Friends over', 'Night', 'Daylight']);
    for (const s of SUGGESTIONS) {
      expect(s.target.brightness).toBeGreaterThan(0);
      expect(s.target.kelvin).toBeGreaterThanOrEqual(2000);
      expect(s.target.kelvin).toBeLessThanOrEqual(6500);
    }
  });

  it('Cinema: 10 % at 2200 K, the lamps by the TV off', () => {
    expect(tvSideLights(layout)).toEqual(['tv']);
    const s = suggestionScene(SUGGESTIONS[0]!, home(), layout, 'm1');
    expect(s).toMatchObject({ id: 'm1', name: 'Cinema', builtIn: false, default: { on: true, brightness: 10, mirek: 455 }, lights: { tv: { on: false } } });
    const { expected } = planScene(s, home());
    expect(expected.get('tv')).toEqual({ on: false });
    expect(expected.get('a')).toEqual({ on: true, brightness: 10, mirek: 455 });
    // Without a layout (or a TV) it is just low and warm everywhere.
    expect(suggestionScene(SUGGESTIONS[0]!, home(), null).lights).toBeUndefined();
  });

  it('Cinema opened and saved again still reaches the lamps in no room', () => {
    const h = home();
    h.lights.push(light('hall', null));
    const s = suggestionScene(SUGGESTIONS[0]!, h, layout, 'm1');
    const d = draftFromScene(s, h);
    expect(d.everywhere).toBe(false);
    expect(d.loose).toEqual({ use: 'room', room: { on: true, brightness: 10, kelvin: 2200 }, lamps: { hall: { on: true, brightness: 10, kelvin: 2200 } } });
    const again = sceneFromDraft(d);
    expect(again.default).toEqual({ on: true, brightness: 10, mirek: 455 });
    const { expected } = planScene(again, h);
    expect(expected.get('hall')).toEqual({ on: true, brightness: 10, mirek: 455 });
    expect(expected.get('tv')).toEqual({ on: false });
    expect(expected.get('c')).toEqual({ on: true, brightness: 10, mirek: 455 });
  });

  it('with a room left alone, the lamps in no room are named one by one, not by a default', () => {
    const h = home();
    h.lights.push(light('hall', null));
    const d = draftFromScene(suggestionScene(SUGGESTIONS[0]!, h, layout, 'm1'), h);
    d.rooms.bed!.use = 'skip';
    const s = sceneFromDraft(d);
    expect(s.default).toBeUndefined();
    expect(s.lights?.hall).toEqual({ on: true, brightness: 10, mirek: 455 });
    expect(planScene(s, h).expected.has('c')).toBe(false);
    // And left alone, they are left alone too.
    d.loose.use = 'skip';
    expect(sceneFromDraft(d).lights?.hall).toBeUndefined();
  });

  it('a lamp in no room by the TV keeps its own setting when Cinema is opened and saved again', () => {
    const h = home();
    h.lights.push(light('hall', null), light('tvside', null));
    const withLoose = { ...layout, fixtures: [...layout.fixtures, { id: 'f4', kind: 'floor_lamp', roomId: 'living', position: [1, 0, 1], hueLightId: 'tvside' }] } as HomeLayout;
    const s = suggestionScene(SUGGESTIONS[0]!, h, withLoose, 'm1');
    expect(s.lights?.tvside).toEqual({ on: false });
    const d = draftFromScene(s, h);
    expect(d.loose.use).toBe('lamps');
    expect(d.loose.lamps).toEqual({ hall: { on: true, brightness: 10, kelvin: 2200 }, tvside: { on: false, brightness: 60, kelvin: 2700 } });
    const { expected } = planScene(sceneFromDraft(d), h);
    expect(expected.get('tvside')).toEqual({ on: false });
    expect(expected.get('hall')).toEqual({ on: true, brightness: 10, mirek: 455 });
    expect(expected.get('tv')).toEqual({ on: false });
  });

  it('an idea goes away once a mode has its name', () => {
    const saved = [{ id: 'm', name: ' cinema ', builtIn: false, swatch: '#fff' }];
    expect(openSuggestions(saved).map((s) => s.name)).not.toContain('Cinema');
    expect(openSuggestions(saved)).toHaveLength(SUGGESTIONS.length - 1);
  });
});

describe('applying a mode costs few Hue calls', () => {
  it('one grouped_light per room when the room is all the same', () => {
    const d = newDraft(home(), 'Night');
    d.all = { on: true, brightness: 5, kelvin: 2000 };
    const { commands } = planScene(sceneFromDraft(d), home());
    expect(commands.map((c) => c.target)).toEqual([{ type: 'grouped_light', id: 'g-living' }, { type: 'light', id: 'c' }]);
    expect(commands.every((c) => c.transitionMs === 600)).toBe(true);
  });

  it('lamps already showing the mode get no call; a room all there gets none', () => {
    const h = home();
    const s: AppScene = { id: 'm', name: 'M', builtIn: false, swatch: '#fff', default: { on: true, brightness: 50, mirek: 370 } };
    for (const l of h.lights) Object.assign(l, { on: true, brightness: 50, mirek: 370 });
    expect(planScene(s, h, null, h).commands).toEqual([]);
    h.lights[3]!.brightness = 20; // the bedroom lamp is not there yet
    const plan = planScene(s, h, null, h);
    expect(plan.commands.map((c) => c.target.id)).toEqual(['c']);
    expect([...plan.expected.keys()]).toEqual(['c']);
    // Without `shown` everything is planned, so the active-mode check still sees every lamp.
    expect(planScene(s, h).expected.size).toBe(4);
  });
});

describe('store: tapping a mode', () => {
  it('sends only what changes, and a second tap sends nothing', async () => {
    const p = new FakeHue();
    p.home = hueHome([fakeLight('l1'), fakeLight('l2')]);
    const s = await bootStore(p);
    const sent: number[] = [];
    p.onSend = async (cmds) => { sent.push(cmds.length); p.applyNow(cmds); return cmds.map((c) => ({ target: c.target, ok: true })); };
    const mode: AppScene = { id: 'm', name: 'Night', builtIn: false, swatch: '#fff', default: { on: true, brightness: 5, mirek: 500 } };
    s.applySceneObject(mode);
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([1]); // one grouped_light for the room
    await s.refresh();
    s.applySceneObject(mode);
    await new Promise((r) => setTimeout(r, 0));
    expect(sent).toEqual([1]);
  });
});

describe('a scene as a set of colours (docs/MODES.md "More")', () => {
  const a = { on: true, brightness: 80, mirek: 300 }, b = { on: true, brightness: 20, xy: { x: 0.2, y: 0.2 } }, off = { on: false };
  const room = { id: 'bed', kind: 'room', name: 'Bedroom', archetype: 'bedroom' as const, lightIds: ['x', 'y', 'z'] };

  it('palette: each setting once, lit ones first and brightest first; dealt out in turn', () => {
    expect(palette([off, b, a, a])).toEqual([a, b, off]);
    expect(dealOut([off, b, a], ['1', '2', '3'])).toEqual({ 1: a, 2: b, 3: a });
    expect(dealOut([off], ['1'])).toEqual({ 1: off });
    expect(dealOut([], ['1'])).toEqual({});
  });

  it('copies to a room: its colours go round the lamps there, and the name says where', () => {
    const scene: AppScene = { id: 's', name: 'Film', builtIn: false, swatch: '#111111', lights: { p: a, q: b } };
    const got = copyToGroup(scene, [a, b], room, ['Film in Bedroom'], 'mode-1');
    expect(got).toEqual({ id: 'mode-1', name: 'Film in Bedroom 2', builtIn: false, swatch: '#111111', lights: { x: a, y: b, z: a } });
    expect(copyToGroup(scene, [a], { ...room, id: 'z_1', kind: 'lumen' }, [], 'mode-2').groupId).toBe('z_1');
    // What the scene says for that kind of room is kept.
    const reading: AppScene = { id: 'r', name: 'Reading', builtIn: true, swatch: '#222222', default: a, archetypes: { bedroom: b } };
    expect(copyToGroup(reading, [a], room, [], 'mode-3').lights).toEqual({ x: b, y: b, z: b });
  });

  it('mixes the lit settings between the lamps and leaves off lamps off', () => {
    const targets = { x: a, y: b, z: off };
    expect(canMix(targets)).toBe(true);
    expect(canMix({ x: a, y: a, z: off })).toBe(false);
    for (const r of [0, 0.5, 0.999]) expect(mixTargets(targets, () => r)).toEqual({ x: b, y: a, z: off });
    expect(mixTargets({ x: a, y: a }, () => 0.3)).toEqual({ x: a, y: a });
  });

  it('keeps stripes and a moving light through the editor, and a moved warmth drops the stripes', () => {
    const home = hueHome([fakeLight('l1'), fakeLight('l2')]);
    const striped = { on: true, brightness: 50, gradient: { points: [{ x: 0.2, y: 0.2 }, { x: 0.5, y: 0.4 }], mode: 'segmented_palette' as const } };
    const candle = { on: true, brightness: 40, mirek: 400, effect: { name: 'candle' } };
    const scene: AppScene = { id: 'mode-fx', name: 'Fx', builtIn: false, swatch: '#ffffff', lights: { l1: striped, l2: candle } };
    const again = sceneFromDraft(draftFromScene(scene, home));
    expect(again.lights ?? {}).toMatchObject({ l1: { gradient: striped.gradient }, l2: { effect: { name: 'candle' } } });
    const plain = cleanTarget({ on: true, brightness: 50, kelvin: 3000, gradient: undefined, effect: undefined });
    expect(Object.keys(plain)).toEqual(['on', 'brightness', 'kelvin']);
  });

  it('orders a shelf and keeps the others, and puts a scene in one folder at most', () => {
    expect(reorder(['z', 'a'], ['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c', 'z']);
    expect(reorder([], ['a', 'b'], 'b', 1)).toBeNull();
    expect(reorder([], ['a', 'b'], 'nobody', 1)).toBeNull();
    const folders = [{ id: 'f1', name: 'One', sceneIds: ['a'] }, { id: 'f2', name: 'Two', sceneIds: [] }];
    const moved = moveToFolder(folders, 'a', 'f2');
    expect(moved.map((f) => f.sceneIds)).toEqual([[], ['a']]);
    expect(folderOf(moved, 'a')!.id).toBe('f2');
    expect(moveToFolder(moved, 'a', null).map((f) => f.sceneIds)).toEqual([[], []]);
    expect(freeName('Sea', ['sea', 'Sea 2'])).toBe('Sea 3');
  });
});
