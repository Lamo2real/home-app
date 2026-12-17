/** Getting started (docs/GETTING-STARTED.md): which step is done, which is next, what is kept, and the new person's demo. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import { DemoProvider } from '../src/providers/demo';
import { emptyLayout } from '../src/lib/layout-edit';
import { NO_SETUP, planDrawn, readSetup, setupProgress, setupSteps, setupWanted, type SetupFacts } from '../src/lib/setup';
import { unlinkedCopy } from '../src/lib/placement';
import demoLayout from '../src/engine/demo-layout.json';
import { bootStore, storedDemo } from './helpers';
import { FakeHue, memoryStorage } from './fake-provider';

const site = { lat: 59.3, lon: 18.1, northDeg: 0 };
/** The sample apartment with one room renamed: the person made it their own. */
const drawn = (): HomeLayout => {
  const l = { ...(structuredClone(demoLayout) as HomeLayout), placeholder: false };
  l.rooms[0]!.name = 'Studio';
  return l;
};
const sample = (): HomeLayout => ({ ...(structuredClone(demoLayout) as HomeLayout), placeholder: false });
const facts = (over: Partial<SetupFacts> = {}): SetupFacts => ({
  installed: false, hueLinked: false, hasSite: false, northConfirmed: false, layout: emptyLayout(), home: null, sceneTried: false, ...over,
});

vi.mock('../src/lib/sound', () => ({ playSound: () => {} }));
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('the steps', () => {
  it('start with the install, then the lights, the place, the plan, the lamps and a scene', () => {
    const steps = setupSteps(facts());
    expect(steps.map((s) => s.id)).toEqual(['app', 'hue', 'place', 'plan', 'lamps', 'scene']);
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(setupProgress(steps).current?.id).toBe('app');
  });

  it('every step has plain words, a why and a button', () => {
    for (const s of setupSteps(facts())) {
      expect(s.title.length).toBeGreaterThan(5);
      expect(s.why.endsWith('.')).toBe(true);
      expect(s.button.split(' ').length).toBeLessThanOrEqual(5);
      expect(s.path.startsWith('/')).toBe(true);
    }
  });

  it('knows a step is done from what is true, not from a click', () => {
    const home = { source: 'hue', rooms: [], lights: [], hueScenes: [], fetchedAt: '' } as never;
    const s = setupSteps(facts({ installed: true, hueLinked: true, hasSite: true, northConfirmed: true, layout: drawn(), home }));
    expect(s.map((x) => [x.id, x.done])).toEqual([['app', true], ['hue', true], ['place', true], ['plan', true], ['lamps', false], ['scene', false]]);
  });

  it('a place needs north too, not only an address', () => {
    expect(setupSteps(facts({ hasSite: true })).find((s) => s.id === 'place')!.done).toBe(false);
    expect(setupSteps(facts({ hasSite: true, northConfirmed: true })).find((s) => s.id === 'place')!.done).toBe(true);
  });

  it('the sample plan is not a floor plan yet; an edited one is', () => {
    expect(planDrawn(unlinkedCopy({ ...(structuredClone(demoLayout) as HomeLayout), placeholder: true }))).toBe(false);
    // Saving a place or a lamp saves the layout, and clears the flag: it is still the sample.
    expect(planDrawn({ ...sample(), site })).toBe(false);
    expect(planDrawn(drawn())).toBe(true);
    expect(planDrawn(emptyLayout())).toBe(false);
  });

  it('lamps are done when every light has a lamp in one of the rooms, once the plan is drawn', async () => {
    const p = new FakeHue();
    p.stored = storedDemo(site);
    const s = await bootStore(p);
    const { home } = s.get();
    // The bridge's lights are new to this plan: they wait for a lamp each.
    const layout = structuredClone(s.get().layout);
    const sampleName = layout.rooms[0]!.name;
    layout.rooms[0]!.name = 'Studio';
    layout.fixtures.forEach((f) => { delete f.hueLightId; });
    expect(setupSteps(facts({ layout, home })).find((x) => x.id === 'lamps')!.done).toBe(false);
    home!.lights.forEach((l, i) => { layout.fixtures.filter((f) => !f.hueLightId)[i]!.hueLightId = l.id; });
    const steps = (l: HomeLayout) => setupSteps(facts({ layout: l, home }));
    expect(steps(layout).find((x) => x.id === 'lamps')!.done).toBe(true);
    // A lamp taken off its light: that light is waiting to be placed again.
    const gone = structuredClone(layout);
    delete gone.fixtures.find((f) => f.hueLightId)!.hueLightId;
    expect(steps(gone).find((x) => x.id === 'lamps')!.done).toBe(false);
    // The sample plan: nothing to place yet.
    const untouched = structuredClone(layout);
    untouched.rooms[0]!.name = sampleName;
    expect(steps(untouched).find((x) => x.id === 'lamps')!.done).toBe(false);
  });
});

describe('where you are', () => {
  it('is the first step not done and not skipped', () => {
    const steps = setupSteps(facts({ installed: true, hueLinked: true }), { ...NO_SETUP, skipped: ['place'] });
    const p = setupProgress(steps);
    expect(p.current?.id).toBe('plan');
    expect(p.passed).toBe(3);
    expect(p.complete).toBe(false);
  });

  it('is complete when every step is done or skipped', () => {
    const steps = setupSteps(facts(), { ...NO_SETUP, skipped: ['app', 'hue', 'place', 'plan', 'lamps', 'scene'] });
    expect(setupProgress(steps).complete).toBe(true);
    expect(setupProgress(steps).current).toBeNull();
  });

  it('a skipped step that is then done counts as done, not skipped', () => {
    const steps = setupSteps(facts({ installed: true }), { ...NO_SETUP, skipped: ['app'] });
    expect(steps[0]).toMatchObject({ done: true, skipped: false });
  });

  it('the chip waits only on the four core steps, and can be put away', () => {
    const done = facts({ installed: true });
    expect(setupWanted(setupSteps(done), NO_SETUP)).toBe(true);
    expect(setupWanted(setupSteps(done), { ...NO_SETUP, hidden: true })).toBe(false);
    // Nobody is nagged about a scene or the install once their home is set up.
    const set = setupSteps(facts({ hueLinked: true, hasSite: true, northConfirmed: true, layout: drawn(), home: { source: 'hue', rooms: [], lights: [], hueScenes: [], fetchedAt: '' } as never }), NO_SETUP);
    expect(setupWanted(set.map((s) => (s.id === 'lamps' ? { ...s, done: true } : s)), NO_SETUP)).toBe(false);
  });

  it('what is kept reads back, and a broken value starts over', () => {
    expect(readSetup(JSON.stringify({ skipped: ['hue', 'nope'], hidden: true, sceneTried: true }))).toEqual({ skipped: ['hue'], hidden: true, sceneTried: true });
    expect(readSetup('{broken')).toEqual(NO_SETUP);
    expect(readSetup(null)).toEqual(NO_SETUP);
  });
});

describe('what the store keeps', () => {
  it('skipping, bringing back and hiding are kept for this person', async () => {
    const s = await bootStore(new FakeHue());
    s.skipSetupStep('app');
    s.hideSetup(true);
    expect(s.get().setup).toEqual({ skipped: ['app'], hidden: true, sceneTried: false });
    expect(JSON.parse(localStorage.getItem('lumen.setup.u')!)).toMatchObject({ skipped: ['app'], hidden: true });
    s.skipSetupStep('app', false);
    expect(s.get().setup.skipped).toEqual([]);
  });

  it('trying a scene is remembered', async () => {
    const p = new FakeHue();
    p.stored = storedDemo(site);
    const s = await bootStore(p);
    s.applySceneObject({ id: 'x', name: 'X', builtIn: false, lights: {} } as never);
    expect(s.get().setup.sceneTried).toBe(true);
  });
});

describe('the new person’s demo', () => {
  it('starts with the bridge not connected, the sample plan and no place', async () => {
    const d = new DemoProvider([0, 0], { fresh: true });
    expect((await d.me()).hue.linked).toBe(false);
    const layout = await d.getLayout();
    expect(layout!.placeholder).toBe(true);
    expect(layout!.site).toBeUndefined();
    expect(layout!.fixtures.every((f) => !f.hueLightId)).toBe(true);
    d.pretendConnect();
    expect((await d.me()).hue.linked).toBe(true);
  });

  it('the ready-made demo is unchanged: no steps to walk', async () => {
    const d = new DemoProvider([0, 0]);
    expect(d.fresh).toBe(false);
    expect((await d.me()).hue.linked).toBe(false);
    expect((await d.getLayout())!.site).toBeDefined();
  });

  it('walks the steps one by one on a booted store', async () => {
    const d = new DemoProvider([0, 0], { fresh: true });
    const s = await bootStore(d);
    let { layout, home } = s.get();
    const steps = () => setupSteps(facts({ hueLinked: !!s.get().me?.hue.linked, layout: s.get().layout, home: s.get().home, hasSite: !!s.get().layout.site, northConfirmed: s.get().northConfirmed }), s.get().setup);
    expect(steps().filter((x) => x.done)).toHaveLength(0);
    expect(layout.placeholder).toBe(true);
    expect(home!.lights.length).toBeGreaterThan(0);
    d.pretendConnect();
    await s.refreshMe();
    expect(steps().find((x) => x.id === 'hue')!.done).toBe(true);
  });
});
