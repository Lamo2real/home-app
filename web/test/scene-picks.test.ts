// The ready-made scenes beyond the Scenes page (lib/ready-scenes.ts), a search's way there, a button made from a scene,
// colours in a Hue scene and on a moving light (docs/MODES.md, docs/LOOK.md, docs/SHORTCUTS.md).
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LightCommand } from '../../shared/contract';
import { newSchedule } from '../src/lib/automations';
import { lookFromScene } from '../src/lib/looks';
import { DemoProvider } from '../src/providers/demo';
import { StoreContext } from '../src/ui/context';
import { Inspector } from '../src/ui/Inspector';
import { ScenesPage } from '../src/ui/ScenesPage';
import { tinted } from '../src/ui/scenes/HueSceneEditor';
import { resetUndoNoteForTests } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
  history.replaceState(null, '', '/scenes');
});
afterEach(async () => {
  await undraw();
  vi.unstubAllGlobals();
});

const settle = (ms = 700) => act(async () => { await new Promise((ok) => setTimeout(ok, ms)); });
const demo = async () => {
  const store = await bootStore(new DemoProvider([0, 0]));
  await store.prefs.load();
  return store;
};
const page = async (store: Awaited<ReturnType<typeof demo>>) => draw(createElement(StoreContext.Provider, { value: store }, createElement(ScenesPage)));
const sheet = () => document.querySelector('[role="dialog"]')!;

describe('a ready-made scene that was changed', () => {
  it('is taken again by the automation that carries it', async () => {
    const store = await demo();
    const home = store.get().home!;
    const room = home.rooms.find((r) => r.lightIds.length)!;
    const evening = store.scenes.find((s) => s.id === 'evening')!;
    const made = newSchedule({ id: 'a-eve', timeZone: 'Europe/Stockholm', groupId: room.id }, lookFromScene(evening, home, room.lightIds));
    await store.automations.save(made);
    await store.changeReadyScene('evening', { swatch: evening.swatch, default: { on: true, brightness: 7, mirek: 400 } });
    await settle(100);
    const look = () => {
      const a = store.get().automations!.automations.find((x) => x.id === 'a-eve')!;
      return a.kind === 'schedule' && a.look.kind === 'lights' ? Object.values(a.look.lights).map((t) => t.brightness) : [];
    };
    expect(new Set(look())).toEqual(new Set([7]));
    await store.changeReadyScene('evening', null);
    await settle(100);
    expect(look()).not.toContain(7);
  });
});

describe('the Scenes page', () => {
  it('opens on the scene a search named: its kind picked and its card in hand', async () => {
    history.replaceState(null, '', '/scenes#scene=ready-party');
    const el = await page(await demo());
    await settle(50);
    expect(named(el, 'Colours').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement?.textContent).toContain('Party');
    expect(location.hash).toBe('');
  });

  it('makes a button from a scene, for the room picked', async () => {
    const store = await demo();
    const el = await page(store);
    await press(named(el, 'Kitchen'));
    await press(named(el, 'More for Work'));
    await press(named(sheet(), 'Make a button'));
    await press(named(sheet(), 'Save'));
    await settle();
    expect(store.get().prefs.shortcuts.at(-1)).toMatchObject({ name: 'Work in Kitchen', pinned: true, action: { type: 'scene', sceneId: 'work', groupId: 'kitchen' } });
  });

  it('makes a button from a scene of the Hue app', async () => {
    const store = await demo();
    const el = await page(store);
    await press(named(el, 'Make a button for Relax'));
    await press(named(sheet(), 'Save'));
    await settle();
    expect(store.get().prefs.shortcuts.at(-1)!.action).toEqual({ type: 'hueScene', sceneId: 'demo-hs-relax' });
  });

  it('a lamp of a Hue scene takes a colour or a white', () => {
    const was = { on: true, brightness: 40, gradient: { points: [{ x: 0.2, y: 0.2 }] }, effect: { name: 'candle', mirek: 300, speed: 0.5 } };
    expect(tinted(was, { xy: { x: 0.6, y: 0.3 } })).toEqual({ on: true, brightness: 40, xy: { x: 0.6, y: 0.3 }, effect: { name: 'candle', speed: 0.5, xy: { x: 0.6, y: 0.3 } } });
    expect(tinted({ on: true, xy: { x: 0.6, y: 0.3 } }, { mirek: 366 })).toEqual({ on: true, mirek: 366 });
  });
});

describe('a moving light', () => {
  const lamp = (effectColour?: boolean) => light('l1', {
    on: true, brightness: 50, supports: { dimming: true, ct: true, color: true }, effects: ['candle'], effect: { name: 'candle' }, ...(effectColour ? { effectColour } : {}),
  });
  async function open(effectColour?: boolean) {
    const p = new FakeHue();
    p.home = hueHome([lamp(effectColour)]);
    const sent: LightCommand[] = [];
    p.onSend = async (c) => { sent.push(...c); p.applyNow(c); return c.map((x) => ({ target: x.target, ok: true })); };
    const store = await bootStore(p);
    const el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(Inspector, { lightId: 'l1', onClose: () => {} })));
    await press(named(el, 'Moving light'));
    return { el, sent };
  }

  it('takes a colour, a white and a speed that keeps them, where the lamp can', async () => {
    const { el, sent } = await open(true);
    expect(el.textContent).toContain('How bright also says how strong it is.');
    await press(named(el, 'Blue'));
    await settle(400);
    expect(sent.at(-1)).toMatchObject({ effect: { name: 'candle', xy: { x: 0.155, y: 0.1 } } });
    await press(named(el, 'Slow'));
    await settle(400);
    expect(sent.at(-1)).toMatchObject({ effect: { name: 'candle', xy: { x: 0.155, y: 0.1 }, speed: 0.2 } });
    await press(named(el, 'Warm 2700 K'));
    await settle(400);
    expect(sent.at(-1)!.effect).toMatchObject({ name: 'candle', mirek: 370 });
    expect(sent.at(-1)!.effect!.xy).toBeUndefined();
  });

  it('offers no colour where the bridge takes only the name', async () => {
    const { el } = await open();
    expect(el.textContent).not.toContain('How warm?');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent === 'Blue')).toBe(false);
  });
});
