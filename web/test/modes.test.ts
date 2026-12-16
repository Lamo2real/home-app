// docs/MODES.md: the owner's light modes, pure logic (lib/modes.ts) and the Hue calls they cost.
import { describe, expect, it } from 'vitest';
import type { AppScene, HomeLayout, HomeState, Light } from '../../shared/contract';
import { clampKelvin, kelvinToContractMirek, mirekToShownKelvin } from '../src/lib/color';
import {
  SUGGESTIONS, captureDraft, copyName, describeMode, draftFromScene, draftHasTargets, duplicateScene, newDraft,
  openSuggestions, sceneFromDraft, suggestionScene, tvSideLights,
} from '../src/lib/modes';
import { activeScene, planScene } from '../src/lib/scenes';

const light = (id: string, roomId: string | null, extra: Partial<Light> = {}): Light => ({
  id, name: id, archetype: 'classic_bulb', roomId, on: false, brightness: 0, mirek: 366, xy: null,
  colorMode: 'ct', supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 500], reachable: true, ...extra,
});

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
      .toBe('Whole home · 10% · 2200 K');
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
    const { Store } = await import('../src/state/store');
    const { FakeHue, hueHome, light: fakeLight } = await import('./fake-provider');
    const p = new FakeHue();
    p.home = hueHome([fakeLight('l1'), fakeLight('l2')]);
    const s = new Store(p);
    s.setVisible(false);
    await s.boot();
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
