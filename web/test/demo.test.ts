/** The demo home (src/providers/demo.ts): what a new person's first presses do, and what this device keeps of it (docs/GETTING-STARTED.md "The demo"). */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppScene } from '../../shared/contract';
import { noteAccount } from '../src/lib/account';
import { DEMO_LAYOUT_KEY, DEMO_SCENES_KEY, demoHomeLayout, DemoProvider } from '../src/providers/demo';
import { StoreContext } from '../src/ui/context';
import { SettingsPage } from '../src/ui/settings/SettingsPage';
import { memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('a dark room in the demo', () => {
  it('gives light when its one big switch is pressed: its lamps remember how bright they were', async () => {
    const s = await bootStore(new DemoProvider([0, 0]));
    const kitchen = () => s.get().home!.lights.filter((l) => l.roomId === 'kitchen');
    expect(kitchen().map((l) => l.on)).toEqual([false, false]);
    s.setRoomOn('kitchen', true);
    await vi.waitFor(async () => {
      await s.refresh();
      expect(kitchen().map((l) => [l.on, l.brightness])).toEqual([[true, 60], [true, 60]]);
    });
  });

  it('is still dark to begin with, and the lamps that are on are as bright as they were', async () => {
    const { lights } = await new DemoProvider([0, 0]).fetchHome();
    expect(lights.filter((l) => l.on).map((l) => l.roomId)).toEqual(['living', 'living', 'living', 'living', 'dining']);
    expect(new Set(lights.filter((l) => l.on).map((l) => l.brightness))).toEqual(new Set([55]));
  });
});

const PIZZA: AppScene = { id: 'pizza', name: 'Pizza time', builtIn: false, swatch: '#ffb35c', default: { on: true, brightness: 40 } };
/** The demo opened, a scene made, and the kitchen's lamps taken off the plan. */
async function played(opts?: { fresh?: boolean }) {
  const d = new DemoProvider([0, 0], opts), plan = await d.getLayout();
  await d.saveScene(PIZZA);
  await d.saveLayout({ ...plan, name: 'My plan', fixtures: plan.fixtures.filter((f) => f.roomId !== 'kitchen') });
  return d;
}

describe('what this device keeps of the demo', () => {
  it('a new device starts with exactly the demo home, and nothing is written until something is changed', async () => {
    const s = await bootStore(new DemoProvider([0, 0]));
    expect(s.get().layout).toEqual(demoHomeLayout());
    expect(s.get().customScenes).toEqual([]);
    expect([localStorage.getItem(DEMO_LAYOUT_KEY), localStorage.getItem(DEMO_SCENES_KEY)]).toEqual([null, null]);
  });

  it('a made scene and a changed plan are still there after a reload, and the pretend bridge has all its lamps', async () => {
    const lamps = (await new DemoProvider([0, 0]).fetchHome()).lights.length;
    await played();
    const s = await bootStore(new DemoProvider([0, 0]));
    expect(s.get().customScenes).toEqual([PIZZA]);
    expect(s.get().layout.name).toBe('My plan');
    expect(s.get().layout.fixtures.some((f) => f.roomId === 'kitchen')).toBe(false);
    expect(s.get().home!.lights).toHaveLength(lamps);
    await s.deleteCustomScene('pizza');
    expect(await new DemoProvider([0, 0]).listScenes()).toEqual([]);
  });

  it('the new person’s demo starts anew each time, and leaves the other one alone', async () => {
    await played({ fresh: true });
    expect(await new DemoProvider([0, 0]).listScenes()).toEqual([]);
    await played();
    const fresh = new DemoProvider([0, 0], { fresh: true });
    expect(await fresh.listScenes()).toEqual([]);
    expect((await fresh.getLayout()).placeholder).toBe(true);
  });

  it('something kept that cannot be read is the first demo again, never a broken home', async () => {
    for (const bad of ['{', 'null', '7', '{"version":2}', '[null]']) {
      localStorage.setItem(DEMO_LAYOUT_KEY, bad);
      localStorage.setItem(DEMO_SCENES_KEY, bad);
      const d = new DemoProvider([0, 0]);
      expect(await d.getLayout(), bad).toEqual(demoHomeLayout());
      expect(await d.listScenes(), bad).toEqual([]);
    }
  });

  it('goes when somebody else signs in here: a plan can hold where a home is', async () => {
    noteAccount('one');
    await played();
    noteAccount('two');
    expect([localStorage.getItem(DEMO_LAYOUT_KEY), localStorage.getItem(DEMO_SCENES_KEY)]).toEqual([null, null]);
  });

  it('My lights: "Start the demo again" asks first, then the demo is as new, here and after a reload', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    history.replaceState(null, '', '/settings/lights');
    await played();
    const s = await bootStore(new DemoProvider([0, 0]));
    const el = document.body.appendChild(document.createElement('div')), root = createRoot(el);
    await act(async () => { root.render(createElement(StoreContext.Provider, { value: s }, createElement(SettingsPage, { screen: 'lights' }))); });
    const press = (name: string) => act(async () => { [...document.querySelectorAll('button')].find((b) => b.textContent!.trim().startsWith(name))!.click(); });
    await press('Start the demo again');
    await press('Keep my things');
    expect(s.get().customScenes).toEqual([PIZZA]);
    await press('Start the demo again');
    await press('Yes, start again');
    await vi.waitFor(async () => {
      await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
      expect(el.textContent).toContain('The demo is new again.');
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(s.get().customScenes).toEqual([]);
    expect(s.get().layout).toEqual(demoHomeLayout());
    expect(await new DemoProvider([0, 0]).getLayout()).toEqual(demoHomeLayout());
    await act(async () => root.unmount());
    el.remove();
  });
});
