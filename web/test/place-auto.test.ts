/** Saving your place does the rest (docs/BUILDING.md "Saving your place"): which building, the two questions, the street. All made up. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Building, LayoutRoom, Site } from '../../shared/contract';
import { autoHouse } from '../src/engine/house/auto';
import { demoHouse } from '../src/engine/house/demo-house';
import {
  BuildingSearchError, cleanBuilding, fromEnu, HOUSE_COLOURS, nearestColour, parseOverpass, type BuildingCandidate, type P2,
} from '../src/lib/building';
import { choiceNames, houseChoices, metresOff, PlaceFinder, stillHere, type FinderWays, type Finding } from '../src/lib/place-auto';
import { DEMO_BUILDING, demoBuildings, DEMO_SITE } from '../src/providers/demo';
import { StoreContext } from '../src/ui/context';
import { LocationSettings } from '../src/ui/LocationSettings';
import { finderFor, PlaceFinding, startFinding } from '../src/ui/settings/PlaceFinding';
import { memoryStorage } from './fake-provider';
import { hueStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A made-up place in the middle of a field. */
const SITE: Site = { lat: 46.5, lon: 8.25, northDeg: 0 };
const box = (e0: number, n0: number, e1: number, n1: number): P2[] => [[e0, n0], [e1, n0], [e1, n1], [e0, n1]];
const candidate = (id: number, ring: P2[], more: Partial<BuildingCandidate> = {}): BuildingCandidate =>
  ({ osmId: `way/${id}`, name: null, ring, holes: [], levels: 5, height: null, roof: 'flat', roofHeight: null, ...more });

// One house the map holds as two parts, north and south of each other, the pin in the southern one; a house across the street.
const SOUTH = candidate(1, box(-10, -8, 10, 6));
const NORTH = candidate(2, box(-10, 6, 10, 26));
const ACROSS = candidate(3, box(30, -8, 45, 6), { levels: null });

describe('which building is yours', () => {
  it('takes a lone building under the pin without asking', () => {
    expect(houseChoices([ACROSS, SOUTH])).toEqual({ choices: [SOUTH], sure: true, parts: false });
  });

  it('asks which part where the map holds the house as several', () => {
    const c = houseChoices([ACROSS, SOUTH, NORTH]);
    expect(c).toEqual({ choices: [SOUTH, NORTH], sure: false, parts: true });
    expect(choiceNames(c.choices, c.parts)).toEqual(['The southern part', 'The northern part']);
  });

  it('asks when the pin is on none of them, and offers those about as near', () => {
    const left = candidate(4, box(-30, -5, -8, 5)), right = candidate(5, box(12, -5, 30, 5)), far = candidate(6, box(-5, 50, 5, 60));
    const c = houseChoices([far, right, left]);
    expect(c.sure).toBe(false);
    expect(c.parts).toBe(false);
    expect(c.choices).toEqual([left, right]);
    expect(choiceNames(c.choices, false)).toEqual(['The western building', 'The eastern building']);
    // One building only, but not at the pin: still asked.
    expect(houseChoices([far]).sure).toBe(false);
  });

  it('knows the sample home’s own block without asking', () => {
    const c = houseChoices(demoBuildings(DEMO_SITE));
    expect(c).toMatchObject({ sure: true, parts: false });
    expect(c.choices.map((x) => x.name)).toEqual(['Demo block']);
  });

  it('tells two alike apart, and knows nothing from nothing', () => {
    const same = candidate(7, box(-10, -8, 10, 6));
    expect(choiceNames([SOUTH, same], true)).toEqual(['The northern part (1)', 'The northern part (2)']);
    expect(houseChoices([])).toEqual({ choices: [], sure: false, parts: false });
    expect(metresOff([0, 0], SOUTH.ring)).toBe(0);
    expect(metresOff([0, 16], SOUTH.ring)).toBeCloseTo(10);
  });
});

describe('the colour', () => {
  const [white, , , red] = HOUSE_COLOURS;

  it('reads the map’s as the nearest swatch, and nothing as nothing', () => {
    expect(nearestColour('red')).toBe(red.hex);
    expect(nearestColour('Light_Grey')).toBe(HOUSE_COLOURS.find((c) => c.id === 'grey')!.hex);
    expect(nearestColour('#fff')).toBe(white.hex);
    expect(nearestColour('#8a4a3a')).toBe(red.hex);
    expect(nearestColour('sparkly')).toBeNull();
    expect(nearestColour(undefined)).toBeNull();
    // Anybody may write the map's tags.
    for (const word of ['constructor', '__proto__', 'toString', 'light_constructor']) expect(nearestColour(word), word).toBeNull();
    const way = (tags: object) => ({ elements: [{ type: 'way', id: 9, tags: { building: 'yes', ...tags }, geometry: [...SOUTH.ring, SOUTH.ring[0]!].map((p) => fromEnu(p, SITE)) }] });
    expect(parseOverpass(way({ 'building:colour': 'red' }), SITE)[0]!.colour).toBe(red.hex);
    expect(parseOverpass(way({}), SITE)[0]).not.toHaveProperty('colour');
  });

  it('is kept in the layout and painted on the walls', () => {
    const b: Building = { footprint: box(-10, -8, 10, 6), levels: 5, levelHeight: 3, floor: 1, roof: 'flat', origin: [0, 0] };
    expect(cleanBuilding({ ...b, colour: red.hex })).toEqual({ ...b, colour: red.hex });
    expect(cleanBuilding({ ...b, colour: 'red' })).toEqual(b);
    expect(autoHouse({ ...b, colour: red.hex }).materials.wall).toMatchObject({ kind: 'brick', colour: '#722415' });
    expect(autoHouse({ ...b, colour: white.hex }).materials.wall!.colour).toBe(white.hex);
    // A colour the person said is not overruled by the demo's own house.
    expect(demoHouse(DEMO_BUILDING)).not.toBeNull();
    expect(demoHouse({ ...DEMO_BUILDING, colour: red.hex })).toBeNull();
  });

  // A small house otherwise gets a style by the number made from its outline: what the person said comes first.
  it('is painted on small houses too, never a paint of their own', () => {
    const painted: Record<string, string> = { [red.hex]: '#722415', [HOUSE_COLOURS[4].hex]: '#5a3828' };
    for (const c of HOUSE_COLOURS) for (let k = 0; k < 12; k++) for (const [levels, roof] of [[1, 'pitched'], [2, 'pitched'], [2, 'flat'], [5, 'flat'], [10, 'flat']] as const) {
      const house = autoHouse({ footprint: box(k * 11, 0, k * 11 + 9, 7), levels, levelHeight: 3, floor: 0, roof, origin: [0, 0], colour: c.hex });
      expect(house.materials.wall, `${c.id}, ${levels} floors, house ${k}`).toMatchObject({ colour: painted[c.hex] ?? c.hex });
      expect(house.materials.wall!.kind === 'brick', `${c.id}, house ${k}`).toBe(c.brick);
    }
  });
});

const ROOMS: LayoutRoom[] = [{ id: 'a', name: 'A', archetype: 'living_room', polygon: [[-3, -2], [3, -2], [3, 2], [-3, 2]] }];

function fakes(found: BuildingCandidate[], more: Partial<FinderWays> = {}) {
  let building: Building | undefined;
  const ways = {
    find: vi.fn(async () => found),
    home: () => ({ site: SITE, building, rooms: ROOMS }),
    save: vi.fn((b: Building) => { building = b; }),
    houseKnown: vi.fn(async () => false),
    street: vi.fn(async () => 'got' as const),
    ...more,
  };
  const finder = new PlaceFinder(ways);
  const steps: Finding['step'][] = [];
  finder.subscribe(() => { const s = finder.get(); if (s) steps.push(s.step); });
  return { finder, ways, steps, building: () => building };
}

describe('the run', () => {
  it('finds, asks which part, asks floors and colour, saves, then gets the street', async () => {
    const { finder, ways, steps, building } = fakes([SOUTH, NORTH, ACROSS]);
    await finder.start('k');
    expect(finder.get()).toMatchObject({ step: 'which', parts: true });
    await finder.pick('way/1');
    expect(finder.get()).toMatchObject({ step: 'ask', answers: { levels: 5, levelsKnown: true, floor: 0, colour: undefined, askColour: true } });
    // Never a colour nobody said.
    await finder.finish();
    expect(ways.save).not.toHaveBeenCalled();
    finder.answer({ floor: 4 });
    finder.answer({ levels: 3 });
    expect(finder.get()).toMatchObject({ answers: { levels: 3, floor: 2 } });
    finder.answer({ colour: HOUSE_COLOURS[1].hex });
    await finder.finish();
    expect(building()).toMatchObject({ levels: 3, floor: 2, colour: HOUSE_COLOURS[1].hex, osmId: 'way/1', origin: [0, 0] });
    expect(ways.street).toHaveBeenCalledWith(building(), SITE);
    expect(finder.get()).toEqual({ step: 'done', kept: false, street: 'got' });
    expect(steps.filter((s, i) => s !== steps[i - 1])).toEqual(['looking', 'which', 'ask', 'street', 'done']);
  });

  it('goes straight to the questions for a lone building; "Not sure" is an answer; a place file’s house needs none', async () => {
    const one = fakes([candidate(1, SOUTH.ring, { levels: null })]);
    await one.finder.start('k');
    expect(one.finder.get()).toMatchObject({ step: 'ask', answers: { levels: 4, levelsKnown: false } });
    one.finder.answer({ colour: null });
    await one.finder.finish();
    expect(one.building()).not.toHaveProperty('colour');

    const packed = fakes([SOUTH], { houseKnown: vi.fn(async () => true) });
    await packed.finder.start('k');
    await packed.finder.finish();
    expect(packed.building()).toMatchObject({ osmId: 'way/1' });
    expect(packed.building()).not.toHaveProperty('colour');
  });

  it('keeps a building that still stands at the pin: nothing is asked, only the street', async () => {
    const saved: Building = { footprint: box(-10, -6, 10, 8), levels: 5, levelHeight: 3, floor: 1, roof: 'flat', origin: [0, 0] };
    expect(stillHere(saved, SITE)).toBe(true);
    expect(stillHere({ ...saved, origin: [80, 0] }, SITE)).toBe(false);
    const { finder, ways } = fakes([SOUTH], { home: () => ({ site: SITE, building: saved, rooms: ROOMS }) });
    await finder.start('k');
    expect(ways.find).not.toHaveBeenCalled();
    expect(finder.get()).toEqual({ step: 'done', kept: true, street: 'got' });
  });

  it('says why when it cannot, and a street that does not come leaves the building saved', async () => {
    for (const [find, why] of [
      [async () => [], 'none'],
      [async () => { throw new BuildingSearchError('offline'); }, 'offline'],
      [async () => { throw new Error('x'); }, 'failed'],
    ] as const) {
      const { finder, ways } = fakes([], { find });
      await finder.start('k');
      expect(finder.get()).toEqual({ step: 'failed', why });
      expect(ways.street).not.toHaveBeenCalled();
    }
    const lost = fakes([SOUTH], { street: async () => { throw new Error('busy'); } });
    await lost.finder.start('k');
    lost.finder.answer({ colour: null });
    await lost.finder.finish();
    expect(lost.ways.save).toHaveBeenCalledTimes(1);
    expect(lost.finder.get()).toMatchObject({ step: 'done', street: 'failed' });
  });

  it('puts the rooms inside the chosen part, also when the dot is in the other one', async () => {
    for (const id of ['way/1', 'way/2']) {
      const { finder, building } = fakes([SOUTH, NORTH]);
      await finder.start('k');
      await finder.pick(id);
      finder.answer({ colour: null });
      await finder.finish();
      for (const p of ROOMS[0]!.polygon!) expect(metresOff(p, building()!.footprint)).toBe(0);
      // With the dot in the part they stay right at it.
      if (id === 'way/1') expect(building()!.origin).toEqual([0, 0]);
    }
  });

  it('never writes over a building saved by hand while it was asking', async () => {
    const byHand: Building = { footprint: box(-10, -26, 10, -6), levels: 3, levelHeight: 3, floor: 1, roof: 'flat', origin: [0, 0], osmId: 'way/2' };
    const { finder, ways, building } = fakes([SOUTH, NORTH]);
    await finder.start('k');
    await finder.pick('way/1');
    finder.answer({ colour: null });
    ways.save(byHand); // Settings, My building
    await finder.finish();
    expect(building()).toBe(byHand);
    expect(finder.get()).toBeNull();
  });

  it('drops an answer for a run that was closed or started again', async () => {
    let answer!: (f: BuildingCandidate[]) => void;
    const { finder } = fakes([], { find: () => new Promise<BuildingCandidate[]>((ok) => { answer = ok; }) });
    const run = finder.start('k');
    finder.close();
    answer([SOUTH]);
    await run;
    expect(finder.get()).toBeNull();
  });
});

describe('Sun and weather', () => {
  let root: Root | null = null;
  let el: HTMLElement;
  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    root = null;
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });
  const button = (name: RegExp) => [...el.querySelectorAll('button')].find((b) => name.test(b.textContent ?? ''));
  const card = () => el.querySelector('[data-testid="place-finding"]');
  const type = (label: string, value: string) => {
    const input = [...el.querySelectorAll('label')].find((l) => l.textContent === label)!.control as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('says what is sent before the press; saving finds the building, and north stays unset', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    localStorage.setItem('lumen.street', 'off'); // no 3D here: this device draws no street
    const { s, p } = await hueStore(null);
    const find = vi.fn(async () => [SOUTH, NORTH]);
    p.findBuildings = find;
    el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => {
      root!.render(createElement(StoreContext.Provider, { value: s }, createElement(PlaceFinding), createElement(LocationSettings)));
    });
    expect(el.querySelector('[data-testid="place-sends"]')!.textContent).toContain('OpenStreetMap’s free map server');
    expect(find).not.toHaveBeenCalled();
    expect(card()).toBeNull();

    await act(async () => { type('First number (latitude)', String(SITE.lat)); type('Second number (longitude)', String(SITE.lon)); });
    await act(async () => { button(/Save location/)!.click(); await new Promise((ok) => setTimeout(ok, 20)); });
    expect(find).toHaveBeenCalledTimes(1);
    expect(card()!.textContent).toContain('Which part is yours?');
    expect(s.get().layout.building).toBeUndefined();

    await act(async () => button(/The northern part/)!.click());
    const save = () => button(/That’s my building/)!;
    expect(save().disabled).toBe(true);
    await act(async () => button(/Red brick/)!.click());
    await act(async () => { save().click(); await new Promise((ok) => setTimeout(ok, 20)); });
    expect(s.get().layout.building).toMatchObject({ osmId: 'way/2', colour: HOUSE_COLOURS[3].hex, floor: 0, levels: 5 });
    expect(s.get().layout.site).toEqual(SITE);
    expect(s.get().northConfirmed).toBe(false);
    expect(card()!.getAttribute('data-step')).toBe('done');

    // Forgetting the place takes the card with it.
    await act(async () => { s.setSite(null); });
    expect(card()).toBeNull();
    await act(async () => finderFor(s).close());
  });

  it('shows nothing of a run made for another place', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const { s, p } = await hueStore(SITE);
    p.findBuildings = async () => [SOUTH, NORTH];
    el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => { root!.render(createElement(StoreContext.Provider, { value: s }, createElement(PlaceFinding))); });
    await act(async () => { startFinding(s); await new Promise((ok) => setTimeout(ok, 20)); });
    expect(card()).not.toBeNull();
    await act(async () => { s.setSite({ lat: 47, lon: 9 }); });
    expect(card()).toBeNull();
  });
});
