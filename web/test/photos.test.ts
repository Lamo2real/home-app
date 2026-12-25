/** Who makes the photographs (docs/LOOK.md "Photographs"): when it works, when it waits, when it stops for good. */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { House } from '../src/engine';
import type { PhotoSession, Studio } from '../src/engine/photo/studio';
import { keepPhoto } from '../src/lib/photo-cache';
import { askedPhotos, askPhoto, forgetPhotos, measurePhoto, photosComing as coming, preferPhoto, photoShown, setPhoto } from '../src/lib/photo-store';
import { startPhotos } from '../src/ui/look/photos';
import { Photo } from '../src/ui/parts/Photo';
import { hueStore } from './helpers';

vi.mock('../src/lib/photo-cache', async (real) => { const m = await real<typeof import('../src/lib/photo-cache')>(); return { ...m, keepPhoto: vi.fn(m.keepPhoto) }; });

// Where the camera stands in every room is worked out while the home rests: seconds of sums that these tests are not about (test/photo-plan.test.ts).
vi.mock('../src/lib/photo-plan', async (real) => ({ ...(await real<typeof import('../src/lib/photo-plan')>()), nearViews: () => [] }));

const CARD = 'scene:reading';
type Sitting = { lost: boolean; closed: boolean; drawings: number; prints: number };

/** A home whose studio draws nothing but keeps count. `during` runs at each drawing, `print` hands over the picture. */
function fakeHouse({ during, print = () => new Blob(['x'], { type: 'image/jpeg' }), finer = () => 'here', tour }: { tour?: { running: boolean }; during?: (s: Sitting, nth: number) => void; print?: () => Blob | null; finer?: Studio['finer'] } = {}) {
  const sittings: Sitting[] = [];
  const widths: number[] = [];
  const open = ({ width }: { width: number }): PhotoSession => {
    widths.push(width);
    const s: Sitting = { lost: false, closed: false, drawings: 0, prints: 0 };
    const nth = sittings.push(s);
    return {
      get over() { return s.lost || s.closed; },
      *draw() { for (let i = 0; i < 4; i++) { s.drawings++; during?.(s, nth); yield; } },
      print: async () => { s.prints++; return print(); },
      close() { s.closed = true; },
    };
  };
  const house = { photos: { able: true, weak: false, own: <T>(go: () => T) => go(), settled: async () => {}, open, finer }, frames: 0, walking: false, tour };
  return { house: house as unknown as House, sittings, widths };
}

describe('the photograph maker', () => {
  const ends: (() => void)[] = [];
  /** The maker at work for one card on the screen. */
  async function begin(o?: Parameters<typeof fakeHouse>[0]) {
    const { s } = await hueStore(null), f = fakeHouse(o);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
    ends.push(askPhoto(CARD), startPhotos(s, f.house, 'high'));
    return { ...f, store: s };
  }
  let n = 0;
  beforeEach(() => {
    n = 0;
    vi.mocked(keepPhoto).mockClear();
    URL.createObjectURL = () => `blob:${++n}`;
    URL.revokeObjectURL = () => {};
  });
  afterEach(() => { ends.splice(0).reverse().forEach((f) => f()); forgetPhotos(); vi.useRealTimers(); });

  it('takes the photograph a card asks for once, and then nothing runs', async () => {
    const { sittings } = await begin();
    await vi.advanceTimersByTimeAsync(4000);
    expect(photoShown(CARD)).toBe('blob:1');
    expect(sittings).toMatchObject([{ drawings: 4, prints: 1 }]);
    expect(keepPhoto).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sittings).toMatchObject([{ drawings: 4, prints: 1, closed: true }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits for as long as a finger is down', async () => {
    const { sittings } = await begin();
    window.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sittings.every((s) => s.drawings === 0)).toBe(true);
    window.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(4000);
    expect(photoShown(CARD)).toBe('blob:1');
  });

  it('the chosen one is made first, and all of them wait for each other; a card with nothing to photograph holds nobody up', async () => {
    const set = [CARD, 'scene:evening'] as const;
    ends.push(askPhoto(set[0]), askPhoto(set[1]), askPhoto('scene:nothing-like-it'));
    preferPhoto(set[1]);
    ends.push(() => preferPhoto(null));
    expect(coming([...set])).toBe(false); // nothing is being made: nothing to wait for
    await begin();
    expect(coming([...set, 'scene:nothing-like-it'])).toBe(true);
    for (let i = 0; i < 4000 && coming([...set]); i++) await vi.advanceTimersByTimeAsync(2);
    expect(set.map(photoShown)).toEqual(['blob:2', 'blob:1']); // in the order they were made
    expect(coming([...set, 'scene:nothing-like-it'])).toBe(false);
  });

  it('several bare cards get a quick picture each before any of them gets its full one', async () => {
    const set = [CARD, 'scene:evening'], seen: number[] = [];
    ends.push(askPhoto(set[1]!));
    const { sittings } = await begin({ during: () => { seen.push(set.filter((n) => photoShown(n)).length); } });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sittings.map((s) => s.prints).reduce((a, n) => a + n, 0)).toBe(4); // a quick one and a full one for each
    expect(seen.lastIndexOf(1)).toBeLessThan(8); // both stand there after the first eight drawings
    expect(keepPhoto).toHaveBeenCalledTimes(2); // only the full ones are kept for the next visit
    expect(vi.getTimerCount()).toBeLessThan(2);
  });

  it('the quick picture of a large card has every point of the card: it is never stretched; a small card has a small one', async () => {
    ends.push(askPhoto('scene:evening'));
    measurePhoto(CARD, 1040);
    measurePhoto('scene:evening', 480);
    const { widths } = await begin();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(widths.slice(0, 2)).toEqual([540, 1080]); // the first card asked for is made first
    expect(widths.slice(2).every((w) => w === 1080)).toBe(true);
  });

  it('begins again when the graphics were lost half way: a half-made photograph is never shown', async () => {
    const { sittings } = await begin({ during: (s, nth) => { if (nth === 1 && s.drawings === 2) s.lost = true; } });
    await vi.advanceTimersByTimeAsync(8000);
    expect(sittings).toMatchObject([{ prints: 0, closed: true }, { drawings: 4, prints: 1 }]);
    expect(photoShown(CARD)).toBe('blob:1');
  });

  it('rests while the tour runs, and begins when it is over', async () => {
    const tour = { running: true };
    const { sittings } = await begin({ tour });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sittings.filter((x) => x.drawings)).toEqual([]);
    tour.running = false;
    await vi.advanceTimersByTimeAsync(4000);
    expect(photoShown(CARD)).toBe('blob:1');
  });

  it('waits until the surfaces and the furniture of the home are in', async () => {
    let state: ReturnType<Studio['finer']> = 'coming';
    const { sittings } = await begin({ finer: () => state });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sittings).toEqual([]);
    state = 'here';
    await vi.advanceTimersByTimeAsync(4000);
    expect(photoShown(CARD)).toBe('blob:1');
    expect(keepPhoto).toHaveBeenCalledTimes(1);
  });

  it('shows a photograph with stand-ins in it when some of them never came, and does not keep it for the next visit', async () => {
    await begin({ finer: () => 'missing' });
    await vi.advanceTimersByTimeAsync(4000);
    expect(photoShown(CARD)).toBe('blob:1');
    expect(keepPhoto).not.toHaveBeenCalled();
  });

  it('signed out while a photograph is being printed: it is neither shown nor kept, and no other is taken', async () => {
    let hand: (b: Blob) => void = () => {};
    const { sittings } = await begin({ print: () => new Promise<Blob>((ok) => { hand = ok; }) as unknown as Blob });
    await vi.advanceTimersByTimeAsync(4000);
    expect(sittings).toMatchObject([{ prints: 1 }]);
    forgetPhotos();
    hand(new Blob(['x'], { type: 'image/jpeg' }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(photoShown(CARD)).toBeNull();
    expect(keepPhoto).not.toHaveBeenCalled();
    expect(sittings).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('you went to another room while a photograph was being printed: a card never shows a room you are not in', async () => {
    const hand: ((b: Blob) => void)[] = [], blob = () => new Blob(['x'], { type: 'image/jpeg' });
    const { sittings, store } = await begin({ print: () => new Promise<Blob>((ok) => { hand.push(ok); }) as unknown as Blob });
    // Two rooms with a place to read of their own: one without has the whole home's picture (docs/LOOK.md "Photographs").
    const { rooms } = store.get().layout, a = rooms.find((r) => r.archetype === 'living_room'), b = rooms.find((r) => r.archetype === 'bedroom');
    store.setFocusRoom(a!.id);
    await vi.advanceTimersByTimeAsync(4000);
    expect(sittings.at(-1)).toMatchObject({ prints: 1 });
    store.setFocusRoom(b!.id);
    hand.at(-1)!(blob());
    await vi.advanceTimersByTimeAsync(4000);
    expect(photoShown(CARD)).toBeNull(); // the first room's is kept for later; this one's is still being printed
    hand.at(-1)!(blob());
    await vi.advanceTimersByTimeAsync(4000);
    expect(photoShown(CARD)).toBe('blob:2');
    store.setFocusRoom(a!.id);
    expect(photoShown(CARD)).toBe('blob:1');
  });

  it('in another room the pictures of the last one go at once, before it is known from where the new ones are taken', async () => {
    const { store } = await begin(), rooms = store.get().layout.rooms.map((r) => r.id);
    store.setFocusRoom(rooms[0]!);
    await vi.advanceTimersByTimeAsync(6000);
    expect(photoShown(CARD)).toMatch(/^blob:/);
    store.setFocusRoom(rooms[1]!); // nobody has looked at this one yet, and no time goes by
    expect(photoShown(CARD)).toBeNull();
    await vi.advanceTimersByTimeAsync(6000);
    expect(photoShown(CARD)).toMatch(/^blob:/);
  });

  it('stops asking a device that cannot hand over a picture, and the card stays plain', async () => {
    const { sittings } = await begin({ print: () => null });
    await vi.advanceTimersByTimeAsync(60_000);
    const tries = sittings.reduce((a, s) => a + s.prints, 0);
    expect(tries).toBe(3);
    expect(photoShown(CARD)).toBeNull();
    expect(sittings.every((s) => s.closed)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('a card out of sight asks for no photograph; it asks when it is seen, and stops when it is not', () => {
  const root = createRoot(document.createElement('div'));
  const show = (ask: boolean) => flushSync(() => root.render(createElement(Photo, { of: { kind: 'scene', id: 'movie' }, ask })));
  show(false); expect(askedPhotos()).toEqual([]);
  show(true); expect(askedPhotos()).toEqual(['scene:movie']);
  show(false); expect(askedPhotos()).toEqual([]);
  root.unmount();
});

it('a card whose picture is taken away shows none, not the one it had before: with Reduce Motion no fade ever ends', () => {
  const el = document.createElement('div'), root = createRoot(el);
  const set = (url: string | null) => flushSync(() => setPhoto(CARD, url));
  const seen = () => [...el.querySelectorAll('img')].map((i) => i.getAttribute('src'));
  flushSync(() => root.render(createElement(Photo, { of: { kind: 'scene', id: 'reading' } })));
  set('blob:one');
  flushSync(() => el.querySelector('img')!.dispatchEvent(new Event('load')));
  set('blob:two'); // the old one stays under the new one until that has faded in
  expect(seen()).toEqual(['blob:one', 'blob:two']);
  set(null); // you went to another room
  expect(seen()).toEqual([]);
  set('blob:three');
  expect(seen()).toEqual(['blob:three']);
  root.unmount();
  forgetPhotos();
});
