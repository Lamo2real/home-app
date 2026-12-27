/** Getting started (docs/GETTING-STARTED.md): which step is done, which is next, what is kept, and the new person's demo. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import { DemoProvider } from '../src/providers/demo';
import { emptyLayout } from '../src/lib/layout-edit';
import { NO_SETUP, planDrawn, readSetup, setupSteps, setupWanted, type SetupFacts } from '../src/lib/setup';
import { unlinkedCopy } from '../src/lib/placement';
import demoLayout from '../src/engine/demo-layout.json';
import { bootStore } from './helpers';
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
  installed: false, hueLinked: false, hasSite: false, layout: emptyLayout(), ...over,
});

vi.mock('../src/lib/sound', () => ({ playSound: () => {} }));
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('the steps', () => {
  it('are four: the lights, the rooms, where you live, then this device', () => {
    const steps = setupSteps(facts());
    expect(steps.map((s) => s.title)).toEqual(['Connect your lights', 'Make your rooms', 'Say where you live', 'Put Lumen on this device']);
    expect(steps.every((s) => !s.done)).toBe(true);
  });

  it('every step has plain words and a place to do it', () => {
    for (const s of setupSteps(facts())) {
      expect(s.title.length).toBeGreaterThan(5);
      expect(s.why.endsWith('.')).toBe(true);
      expect(s.path.startsWith('/')).toBe(true);
    }
  });

  it('knows a step is done from what is true, not from a click', () => {
    const s = setupSteps(facts({ installed: true, hueLinked: true, hasSite: true, layout: drawn() }));
    expect(s.map((x) => [x.id, x.done])).toEqual([['hue', true], ['plan', true], ['place', true], ['app', true]]);
  });

  it('a saved place is enough: north is not asked for', () => {
    expect(setupSteps(facts()).find((s) => s.id === 'place')!.done).toBe(false);
    expect(setupSteps(facts({ hasSite: true })).find((s) => s.id === 'place')!.done).toBe(true);
  });

  it('the sample plan is not a floor plan yet; an edited one is', () => {
    expect(planDrawn(unlinkedCopy({ ...(structuredClone(demoLayout) as HomeLayout), placeholder: true }))).toBe(false);
    // Saving a place or a lamp saves the layout, and clears the flag: it is still the sample.
    expect(planDrawn({ ...sample(), site })).toBe(false);
    expect(planDrawn(drawn())).toBe(true);
    expect(planDrawn(emptyLayout())).toBe(false);
  });
});

describe('what is still needed', () => {
  it('only the lights: the chip goes once they are connected, whatever else is open', () => {
    expect(setupWanted(setupSteps(facts()), NO_SETUP)).toBe(true);
    expect(setupWanted(setupSteps(facts({ hueLinked: true })), NO_SETUP)).toBe(false);
    expect(setupWanted(setupSteps(facts({ installed: true, hasSite: true, layout: drawn() })), NO_SETUP)).toBe(true);
  });

  it('the chip can be put away, and skipping the lights puts it away too', () => {
    expect(setupWanted(setupSteps(facts()), { ...NO_SETUP, hidden: true })).toBe(false);
    const kept = { ...NO_SETUP, skipped: ['hue' as const] };
    const steps = setupSteps(facts(), kept);
    expect(steps[0]).toMatchObject({ done: false, skipped: true });
    expect(setupWanted(steps, kept)).toBe(false);
  });

  it('a skipped step that is then done counts as done, not skipped', () => {
    const steps = setupSteps(facts({ hueLinked: true }), { ...NO_SETUP, skipped: ['hue'] });
    expect(steps[0]).toMatchObject({ done: true, skipped: false });
  });

  it('what is kept reads back, a step that is gone is dropped, and a broken value starts over', () => {
    // 'lamps' and 'scene' were steps once: what an older version kept still reads.
    expect(readSetup(JSON.stringify({ skipped: ['hue', 'lamps', 'scene', 'nope'], hidden: true, sceneTried: true }))).toEqual({ skipped: ['hue'], hidden: true });
    expect(readSetup('{broken')).toEqual(NO_SETUP);
    expect(readSetup(null)).toEqual(NO_SETUP);
  });
});

describe('what the store keeps', () => {
  it('skipping, bringing back and hiding are kept for this person', async () => {
    const s = await bootStore(new FakeHue());
    s.skipSetupStep('app');
    s.hideSetup(true);
    expect(s.get().setup).toEqual({ skipped: ['app'], hidden: true });
    expect(JSON.parse(localStorage.getItem('lumen.setup.u')!)).toMatchObject({ skipped: ['app'], hidden: true });
    s.skipSetupStep('app', false);
    expect(s.get().setup.skipped).toEqual([]);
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

  it('walks the steps on a booted store', async () => {
    const d = new DemoProvider([0, 0], { fresh: true });
    const s = await bootStore(d);
    const { layout, home } = s.get();
    const steps = () => setupSteps(facts({ hueLinked: !!s.get().me?.hue.linked, layout: s.get().layout, hasSite: !!s.get().layout.site }), s.get().setup);
    expect(steps().filter((x) => x.done)).toHaveLength(0);
    expect(layout.placeholder).toBe(true);
    expect(home!.lights.length).toBeGreaterThan(0);
    d.pretendConnect();
    await s.refreshMe();
    expect(steps().find((x) => x.id === 'hue')!.done).toBe(true);
  });
});
