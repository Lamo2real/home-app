/** One yes for the home, on every device (docs/STREET.md "From the map", CONTRACT v1.32). Made-up places only. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Building, HomeLayout } from '../../shared/contract';
import { cleanBuilding, fromEnu } from '../src/lib/building';
import { setBuilding, setSite, withStreetAnswer } from '../src/lib/layout-edit';
import { noteAccount } from '../src/lib/account';
import { askForStreet, LATER_MS, stopAsking } from '../src/lib/street-ask';
import { findStreet, resetStreetForTests } from '../src/lib/street-source';
import { sayStreetYes, STREET_PASSED_KEY, STREET_YES_KEY, mayStreet } from '../src/lib/street-yes';
import { ProviderError } from '../src/providers/types';
import { rebaseLayout } from '../src/state/store';
import { FakeHue } from './fake-provider';
import { bootStore, storedDemo } from './helpers';

const SITE = { lat: 46.5, lon: 8.25, northDeg: 0 };
const BUILDING: Building = { footprint: [[-9, -6], [15, -6], [15, 7], [-9, 7]], origin: [0, 0], levels: 5, floor: 2, levelHeight: 3, roof: 'flat', osmId: 'way/101' };
const home = (streetOk?: boolean, building: Building = BUILDING): HomeLayout =>
  ({ ...storedDemo(SITE), building: { ...building, ...(streetOk === undefined ? {} : { streetOk }) } });

/** A linked home on a fake server that keeps what it is sent. */
async function booted(stored: HomeLayout) {
  const p = new FakeHue(), sent: HomeLayout[] = [];
  p.stored = stored;
  p.onSave = async (l) => { sent.push(structuredClone(l)); p.stored = { ...l, version: l.version + 1 }; return structuredClone(p.stored); };
  const s = await bootStore(p);
  await vi.advanceTimersByTimeAsync(5000);
  return { s, p, sent };
}

beforeEach(() => {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k), clear: () => map.clear() });
  vi.useFakeTimers();
  sayStreetYes(null);
  resetStreetForTests();
});
afterEach(() => { stopAsking(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the answer stays with its building', () => {
  it('is read back, and anything else is dropped', () => {
    expect([true, false, 'yes', 1].map((streetOk) => cleanBuilding({ ...BUILDING, streetOk })?.streetOk)).toEqual([true, false, undefined, undefined]);
  });

  it('moving the pin, a new colour and a stale draft keep the home’s answer; another building has none', () => {
    const l = home(true);
    expect(setSite(l, { lat: 46.5001 }).building?.streetOk).toBe(true);
    expect(setBuilding(l, { ...BUILDING, colour: '#aabbcc' }).building?.streetOk).toBe(true);
    expect(setBuilding(home(false), { ...BUILDING, streetOk: true }).building?.streetOk).toBe(false);
    expect(setBuilding(l, { ...BUILDING, osmId: 'way/2', streetOk: true }).building).not.toHaveProperty('streetOk');
    expect(withStreetAnswer(l, 'way/2', false)).toBe(l);
  });

  it('a merge takes the answer apart from the rest of the building', () => {
    const base = home(), moved = home(undefined, { ...BUILDING, colour: '#112233' });
    // Said here, the building changed over there: both.
    expect(rebaseLayout(base, home(true), moved).building).toMatchObject({ colour: '#112233', streetOk: true });
    // The building changed here, the answer given over there: both.
    expect(rebaseLayout(base, moved, home(false)).building).toMatchObject({ colour: '#112233', streetOk: false });
    // Taken back over there stands against an older yes that was not touched here.
    expect(rebaseLayout(home(true), home(true), home(false)).building?.streetOk).toBe(false);
  });
});

describe('the store', () => {
  it('saves the yes with the home, and no undo takes it or its taking back away', async () => {
    const { s, p } = await booted(home());
    s.editLayout((l) => ({ ...l, name: 'Renamed' }));
    s.sayStreet('way/101', true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(p.stored?.building?.streetOk).toBe(true);
    s.undoLayout();
    expect([s.get().layout.name, s.get().layout.building?.streetOk]).not.toContain('Renamed');
    expect(s.get().layout.building?.streetOk).toBe(true);
    s.sayStreet('way/101', false);
    await vi.advanceTimersByTimeAsync(5000);
    s.redoLayout();
    expect(s.get().layout.building?.streetOk).toBe(false);
    expect(localStorage.getItem(STREET_YES_KEY)).toBeNull();
  });

  it('passes this device’s older yes to the home once, with no undo step', async () => {
    sayStreetYes('way/101');
    const { s, sent } = await booted(home());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.building?.streetOk).toBe(true);
    expect(s.get().layout.building?.streetOk).toBe(true);
    expect(s.get().layoutHistory.canUndo).toBe(false);
    expect(localStorage.getItem(STREET_PASSED_KEY)).toBe('way/101');
  });

  it('a server that drops the field is told only once', async () => {
    sayStreetYes('way/101');
    const p = new FakeHue();
    let saves = 0;
    p.stored = home();
    p.onSave = async (l) => { saves++; return { ...l, version: l.version + 1 }; };
    await bootStore(p);
    await vi.advanceTimersByTimeAsync(60_000);
    await bootStore(p);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(saves).toBe(1);
  });

  it.each([
    ['a no for the home', home(false)],
    ['the example plan', { ...home(), placeholder: true }],
    ['another building', home(undefined, { ...BUILDING, osmId: 'way/2' })],
  ])('passes nothing over %s', async (_what, stored) => {
    sayStreetYes('way/101');
    const { sent } = await booted(stored);
    expect(sent.filter((l) => l.building?.streetOk === true)).toEqual([]);
  });

  it('a newer copy from another device refuses it, and nothing is sent again', async () => {
    sayStreetYes('way/101');
    const p = new FakeHue();
    let saves = 0;
    p.stored = home();
    p.onSave = async () => { saves++; throw new ProviderError('version_conflict', 'Newer.', 409); };
    const s = await bootStore(p);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(saves).toBe(1);
    expect(s.get().notSaved).toBe(false);
    expect(s.get().layout.building).not.toHaveProperty('streetOk');
  });

  it('somebody else signing in forgets what was passed', () => {
    noteAccount('one');
    localStorage.setItem(STREET_PASSED_KEY, 'way/101');
    noteAccount('two');
    expect(localStorage.getItem(STREET_PASSED_KEY)).toBeNull();
  });
});

describe('a map that does not answer a press', () => {
  it('is asked again by itself after ten minutes, and the yes is kept when it answers', async () => {
    let up = false;
    const map = vi.fn(async () => (up ? new Response(JSON.stringify({ elements: [{ type: 'way', id: 1, tags: { highway: 'residential' }, geometry: [fromEnu([-90, -22], SITE), fromEnu([90, -22], SITE)] }] })) : new Response('busy', { status: 504 })));
    vi.stubGlobal('fetch', map);
    const kept = vi.fn();
    const home = { kept, still: async () => true };
    await askForStreet({ building: BUILDING, site: SITE }, home);
    expect(kept).not.toHaveBeenCalled();
    const first = map.mock.calls.length;
    await vi.advanceTimersByTimeAsync(LATER_MS - 2000);
    expect(map.mock.calls.length).toBe(first);
    up = true;
    await vi.advanceTimersByTimeAsync(3000);
    await vi.waitFor(() => expect(kept).toHaveBeenCalledTimes(1));
  });

  it('is left alone after Not now', async () => {
    const map = vi.fn(async () => new Response('busy', { status: 504 }));
    vi.stubGlobal('fetch', map);
    await askForStreet({ building: BUILDING, site: SITE }, { kept: () => {}, still: async () => true });
    const asked = map.mock.calls.length;
    stopAsking();
    await vi.advanceTimersByTimeAsync(3 * LATER_MS);
    expect(map.mock.calls.length).toBe(asked);
  });
});

describe('the retry asks the home first', () => {
  const busy = () => vi.fn(async () => new Response('busy', { status: 504 }));

  /** A press the map did not answer, then `change`, then ten minutes. */
  async function pressThen(change: (b: Awaited<ReturnType<typeof booted>>) => void | Promise<void>) {
    const map = busy();
    vi.stubGlobal('fetch', map);
    const b = await booted(home());
    await askForStreet({ building: BUILDING, site: SITE }, b.s.streetHome('way/101', SITE));
    const asked = map.mock.calls.length;
    expect(asked).toBeGreaterThan(0);
    await change(b);
    await vi.advanceTimersByTimeAsync(3 * LATER_MS);
    return { ...b, more: map.mock.calls.length - asked };
  }

  it('goes on while nothing changed', async () => {
    expect((await pressThen(() => {})).more).toBeGreaterThan(0);
  });

  it('stops at another device’s no, takes it, and never writes over it', async () => {
    const { more, s, p, sent } = await pressThen(({ p }) => { p.stored = { ...home(false), version: 99 }; });
    expect([more, sent.filter((l) => l.building?.streetOk).length]).toEqual([0, 0]);
    expect(p.stored?.building?.streetOk).toBe(false);
    expect(s.get().layout.building?.streetOk).toBe(false);
  });

  it.each([['the building was removed', (l: HomeLayout) => setBuilding(l, null)], ['the place was forgotten', (l: HomeLayout) => setSite(l, null)]])('stops when %s', async (_what, edit) => {
    const { more, sent } = await pressThen(async ({ s }) => { s.editLayout(edit); await vi.advanceTimersByTimeAsync(5000); });
    expect([more, sent.filter((l) => l.building?.streetOk).length]).toEqual([0, 0]);
    expect(localStorage.getItem(STREET_YES_KEY)).toBeNull();
  });

  it('a tab that comes back takes the yes given on another device, with nothing sent', async () => {
    const { s, p, sent } = await booted(home());
    p.stored = { ...home(true), version: 99 };
    s.setVisible(false);
    s.setVisible(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.get().layout.building?.streetOk).toBe(true);
    expect(sent).toEqual([]);
  });
});

describe('a device’s own yes', () => {
  const may = (l: HomeLayout) => mayStreet(l.building);

  it('speaks for a home that never kept an answer, and no longer once the server kept one', async () => {
    sayStreetYes('way/101');
    expect(may(home())).toBe(true);
    await booted(home(true));
    // Removed and saved again elsewhere: the home says nothing now.
    expect(may(home())).toBe(false);
  });

  it('still counts where the server drops the field', async () => {
    sayStreetYes('way/101');
    const p = new FakeHue();
    p.stored = home();
    p.onSave = async (l) => ({ ...l, building: { ...l.building!, streetOk: undefined }, version: l.version + 1 });
    await bootStore(p);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(may(home())).toBe(true);
  });
});

describe('the map', () => {
  const answer = (elements: unknown[]) => vi.fn(async () => new Response(JSON.stringify({ elements })));
  const wish = { demo: false, mayAsk: true, building: BUILDING, site: SITE };

  it('is asked once by two who want the same street, and one leaving does not stop the other', async () => {
    const map = answer([{ type: 'way', id: 1, tags: { highway: 'residential' }, geometry: [fromEnu([-90, -22], SITE), fromEnu([90, -22], SITE)] }]);
    vi.stubGlobal('fetch', map);
    const stop = new AbortController();
    const first = findStreet(wish, { signal: stop.signal }).catch((e: Error) => e.name), second = findStreet(wish);
    await vi.advanceTimersByTimeAsync(0);
    stop.abort();
    expect([await second, map.mock.calls.length]).toEqual([expect.objectContaining({ v: 1 }), 1]);
    await first;
  });

  it('with no streets there is an answer: the yes is kept and nothing is asked again', async () => {
    const map = answer([]);
    vi.stubGlobal('fetch', map);
    const kept = vi.fn();
    await askForStreet({ building: BUILDING, site: SITE }, { kept, still: async () => true });
    await vi.advanceTimersByTimeAsync(3 * LATER_MS);
    expect([kept.mock.calls.length, map.mock.calls.length]).toEqual([1, 1]);
  });

});
