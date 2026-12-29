/** Which street stands round the home (docs/STREET.md "Where it comes from"): the order, and how rarely the map is asked. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Building } from '../../shared/contract';
import { demoStreet } from '../src/engine/street/demo';
import { noteAccount } from '../src/lib/account';
import { planToEnu, type P2 } from '../src/lib/building';
import { findStreet, resetStreetForTests, STREET_DB, type PlaceStreet, type StreetWish } from '../src/lib/street-source';
import { moveStreet, readStreet } from '../src/lib/street-spec';
import { sayStreetYes, streetYes } from '../src/lib/street-yes';
import { DEMO_BUILDING, DEMO_SITE } from '../src/providers/demo';
import { fakeIndexedDB } from './fake-idb';
import { memoryStorage } from './fake-provider';
import { mapAnswer } from './street-map';

const MAPPED: Building = { ...DEMO_BUILDING, osmId: 'way/1' }, wish = (o: Partial<StreetWish> = {}): StreetWish => ({ demo: false, mayAsk: true, building: MAPPED, site: DEMO_SITE, ...o });
const mine = readStreet({ ...demoStreet(), credits: ['Mine'] }).spec;
const place = (data: unknown, picture: PlaceStreet['picture'] = async () => null): PlaceStreet => ({ data, picture });
const map = (answer: () => Response | Promise<Response> = () => new Response(JSON.stringify(mapAnswer(DEMO_SITE)))) => vi.fn(async () => answer());
const ask = (f: unknown, now = 0) => ({ fetch: f as typeof fetch, now: () => now });
let db: ReturnType<typeof fakeIndexedDB>;
beforeEach(() => { resetStreetForTests(); db = fakeIndexedDB(); vi.stubGlobal('indexedDB', db); vi.stubGlobal('localStorage', memoryStorage()); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the order', () => {
  it('the owner’s own place comes first, and then nobody is asked', async () => {
    const f = map();
    expect((await findStreet(wish({ place: place(mine) }), ask(f)))?.credits).toEqual(['Mine']);
    expect((await findStreet(wish({ demo: true, place: place(mine) }), ask(f)))?.credits).toEqual(['Mine']);
    expect(f).not.toHaveBeenCalled();
  });
  it('moves that street to where the app has the building', async () => {
    const s = (await findStreet(wish({ place: place(moveStreet(mine, [12, -9])) }), ask(map())))!;
    const easts = (o: typeof mine) => o.cars.map((c) => Math.round(c.at[0] * 100)).sort((a, b) => a - b);
    expect(s.credits).toEqual(['Mine']); expect(s.home!.outline[0]![0]).toBeCloseTo(mine.home!.outline[0]![0]); expect(easts(s)).toEqual(easts(mine));
  });
  it('goes on to the next when it is broken, or made for another building', async () => {
    const other = { ...mine, home: { ...mine.home!, outline: [[0, 0], [90, 0], [90, 80], [0, 80]] as P2[] } };
    for (const data of ['nonsense', { v: 9 }, other]) { db.dbs.clear(); const f = map(); expect((await findStreet(wish({ place: place(data) }), ask(f)))?.credits).toEqual(['Street © OpenStreetMap contributors']); expect(f).toHaveBeenCalledTimes(1); }
  });
  it('the sample home gets its made-up street and never asks the internet', async () => {
    const f = map(), s = await findStreet(wish({ demo: true }), ask(f));
    expect(s?.houses.length).toBeGreaterThan(200); expect(f).not.toHaveBeenCalled();
  });
  it('a building that was drawn by hand gets none: the map is not asked where nobody looked for a building', async () => {
    const f = map(); expect(await findStreet(wish({ building: DEMO_BUILDING }), ask(f))).toBeNull(); expect(f).not.toHaveBeenCalled();
  });
  it('a building from the map gets none either until the owner says yes: nothing goes out by itself', async () => {
    const f = map(); expect(await findStreet(wish({ mayAsk: false }), ask(f))).toBeNull(); expect(f).not.toHaveBeenCalled();
  });
  it('the yes is for that one building, stays on this device, can be taken back, and goes with the account', () => {
    expect(streetYes('way/1')).toBe(false);
    sayStreetYes('way/1');
    expect([streetYes('way/1'), streetYes('way/2'), streetYes(undefined), localStorage.getItem('lumen.streetYes')]).toEqual([true, false, false, 'way/1']);
    sayStreetYes(null); expect(streetYes('way/1')).toBe(false);
    noteAccount('one'); sayStreetYes('way/1'); noteAccount('two'); expect(streetYes('way/1')).toBe(false);
  });
  it('swaps the names of its photos for links, and leaves out one that will not open', async () => {
    const at = { west: -50, east: 50, south: -50, north: 50, turn: 0 }, photos = ['near.jpg', 'lost.jpg', 'broken.jpg'].map((url) => ({ url, ...at }));
    const s = await findStreet(wish({ place: place({ ...mine, photos }, async (n) => { if (n === 'broken.jpg') throw new Error('no'); return n === 'near.jpg' ? 'blob:x/1' : null; }) }), ask(map()));
    expect(s?.photos.map((p) => p.url)).toEqual(['blob:x/1']);
  });
});

describe('the map is asked once', () => {
  it('and what it said is kept on this device for three months', async () => {
    const f = map(), first = await findStreet(wish(), ask(f)), again = await findStreet(wish(), ask(f, 89 * 86400_000));
    expect(f).toHaveBeenCalledTimes(1); expect(again).toEqual(first);
    await findStreet(wish(), ask(f, 91 * 86400_000)); expect(f).toHaveBeenCalledTimes(2);
  });
  it('and anew when it was kept by an app that read the map differently', async () => {
    const f = map(); await findStreet(wish(), ask(f));
    const kept = [...db.dbs.values()][0]!.get('street')!;
    for (const [k, v] of [...kept]) { expect(k.startsWith('1|'), 'raise RULES with lib/street-osm.ts').toBe(false); kept.delete(k); kept.set(k.replace(/^\d+/, '1'), v); }
    await findStreet(wish(), ask(f)); expect(f).toHaveBeenCalledTimes(2);
  });
  it('and again only for another building', async () => {
    const f = map(); await findStreet(wish(), ask(f)); await findStreet(wish({ building: { ...MAPPED, osmId: 'way/2' } }), ask(f)); expect(f).toHaveBeenCalledTimes(2);
  });
  it('after a "no" it is left alone for ten minutes, and an old street is better than none', async () => {
    const no = map(() => new Response('busy', { status: 429 }));
    expect(await findStreet(wish(), ask(no))).toBeNull(); expect(await findStreet(wish(), ask(no, 9 * 60_000))).toBeNull(); expect(no).toHaveBeenCalledTimes(1);
    expect(await findStreet(wish(), ask(map(), 11 * 60_000))).not.toBeNull();
    const old = await findStreet(wish(), ask(no, 100 * 86400_000)); expect(no).toHaveBeenCalledTimes(2); expect(old?.houses.length).toBeGreaterThan(100);
  });
  it('works without a place to keep things, and stops when it is told to', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await findStreet(wish(), ask(map()))).not.toBeNull();
    resetStreetForTests();
    await expect(findStreet(wish(), ask(() => { throw new DOMException('stop', 'AbortError'); }))).rejects.toMatchObject({ name: 'AbortError' });
    expect(await findStreet(wish(), ask(map())), 'stopping is not a "no"').not.toBeNull();
  });
  it('goes on without the kept copy when the browser never answers', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB({ silent: true }));
    const f = map(), t = Date.now();
    expect(await findStreet(wish(), ask(f))).not.toBeNull(); expect(f).toHaveBeenCalledTimes(1); expect(Date.now() - t).toBeLessThan(6000);
  }, 10_000);
  it('waits for a kept copy that comes late because the page is busy', async () => {
    await findStreet(wish(), ask(map()));
    // The browser's answer is there at once, but every turn of the page first draws for 400 ms: 2 s are over long before.
    const real = db.open.bind(db); let busy = true;
    db.open = ((name: string) => { const req = real(name) as { onsuccess?: () => void; onupgradeneeded?: () => void }, slow: Record<string, unknown> = {}; const later = (n: number, go: () => void) => { if (n) setTimeout(() => { const end = Date.now() + 400; while (Date.now() < end); later(n - 1, go); }, 0); else go(); };
      req.onsuccess = () => later(busy ? 6 : 0, () => { slow.result = (req as { result?: unknown }).result; (slow.onsuccess as () => void)(); }); return slow; }) as never;
    const f = map(); expect(await findStreet(wish(), ask(f))).not.toBeNull(); busy = false;
    expect(f).not.toHaveBeenCalled();
  }, 20_000);
  it('and forgotten when somebody else signs in', async () => {
    noteAccount('one'); await findStreet(wish(), ask(map())); expect(db.dbs.has(STREET_DB)).toBe(true);
    noteAccount('two'); expect(db.dbs.has(STREET_DB)).toBe(false);
  });
  it('knows the home at every angle of the plan', async () => {
    const turned = { ...DEMO_SITE, northDeg: 37 }, enu = DEMO_BUILDING.footprint.map((p) => planToEnu([p[0], p[1]], 37, DEMO_BUILDING.origin));
    const s = await findStreet(wish({ site: turned }), ask(map())); s!.home!.outline.forEach((p) => expect(Math.min(...enu.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))).toBeLessThan(0.01));
  });
});
