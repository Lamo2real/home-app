// Nobody loses their own floor plan (docs/LAYOUT-EDITOR.md "Saving"): saved plans are shown with or without Hue, and a change
// the server did not get is kept and sent again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout, MeResponse } from '../../shared/contract';
import { noteAccount } from '../src/lib/account';
import { addWall, renameLayout, updateWall } from '../src/lib/layout-edit';
import { networkError, ProviderError } from '../src/providers/types';
import { HueApiProvider } from '../src/providers/hue-api';
import { MESSAGE_MS, NOT_SAVED_TEXT, type Store } from '../src/state/store';
import { deferred, FakeHue, hueHome, memoryStorage } from './fake-provider';
import { bootStore, storedDemo, twoRooms } from './helpers';

let disk: ReturnType<typeof memoryStorage>;
beforeEach(() => { vi.useFakeTimers(); disk = memoryStorage(); vi.stubGlobal('localStorage', disk); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const KEY = 'lumen.unsent.u';
const offline = async (): Promise<never> => { throw networkError(); };
const rename = (s: Store, name: string) => s.editLayout((l) => renameLayout(l, name));
/** The debounce, and one answer. */
const saved = () => vi.advanceTimersByTimeAsync(900);

async function home(plan: HomeLayout = storedDemo(null), linked = true) {
  const p = new FakeHue();
  p.home = hueHome([]);
  p.linked = linked;
  p.stored = plan;
  const s = await bootStore(p);
  await saved();
  return { p, s };
}
const mine = (): HomeLayout => ({ ...twoRooms(), version: 4, name: 'MY PLAN', placeholder: false, site: { lat: 1, lon: 2, northDeg: 3 } });

describe('a saved plan without Hue connected', () => {
  it('is shown, not the sample home, and an edit changes only what was edited', async () => {
    const { p, s } = await home(mine(), false);
    expect(s.get().status).toBe('unlinked');
    expect(s.get().layout).toMatchObject({ name: 'MY PLAN', site: { lat: 1, lon: 2, northDeg: 3 } });
    expect(s.get().layout.rooms).toHaveLength(2);
    rename(s, 'Still mine');
    await saved();
    expect(p.stored).toMatchObject({ name: 'Still mine' });
    expect(p.stored!.rooms).toHaveLength(2);
    expect(p.stored!.walls).toHaveLength(5);
  });

  it('the sample is only for somebody with nothing saved, and is not stored until it is changed', async () => {
    const p = new FakeHue();
    p.linked = false;
    const s = await bootStore(p);
    await saved();
    expect(s.get().status).toBe('unlinked');
    expect(p.stored).toBeNull();
    rename(s, 'First');
    await saved();
    expect(p.stored!.name).toBe('First');
  });

  it('when it can\'t be read, nothing is made up in its place', async () => {
    const p = new FakeHue();
    p.linked = false;
    p.stored = mine();
    p.getLayout = offline;
    const s = await bootStore(p);
    expect(s.get().status).toBe('error');
    rename(s, 'Oops');
    await saved();
    expect(p.stored.name).toBe('MY PLAN');
    expect(p.calls.saveLayout ?? 0).toBe(0);
  });

  it('scenes that do not load do not close the page', async () => {
    const p = new FakeHue();
    p.linked = false;
    p.stored = mine();
    p.listScenes = offline;
    expect((await bootStore(p)).get()).toMatchObject({ status: 'unlinked', layout: { name: 'MY PLAN' } });
  });

  it('an answer that is not our API\'s is not "nothing saved yet"', async () => {
    const answer = (status: number, body: string) => vi.stubGlobal('fetch', async () => new Response(body, { status }));
    const api = new HueApiProvider('/api', async () => 't');
    answer(200, '<html>Sign in to the Wi-Fi</html>');
    await expect(api.getLayout()).rejects.toMatchObject({ code: 'bad_answer' });
    answer(404, '{"error":{"code":"no_layout","message":"x"}}');
    expect(await api.getLayout()).toBeNull();
  });
});

describe('the emails box is not ticked', () => {
  const closed: MeResponse = {
    user: { sub: 'u' }, hue: { linked: false, clientConfigured: true },
    consent: { subscribed: false, exempt: false, version: null, at: null, how: null },
  };

  it('the home is not asked for, and nothing is saved', async () => {
    const p = new FakeHue();
    p.stored = mine();
    p.me = async () => closed;
    const s = await bootStore(p);
    expect(s.get()).toMatchObject({ status: 'unlinked', me: closed });
    expect(p.calls.getLayout ?? 0).toBe(0);
    rename(s, 'Oops');
    await saved();
    expect(p.calls.saveLayout ?? 0).toBe(0);
  });

  it('stopped on another device: the app finds out from the next answer', async () => {
    const { p, s } = await home();
    p.me = async () => closed;
    p.onFetch = async () => { throw new ProviderError('consent_required', 'Tick the box to go on.', 403); };
    await s.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get()).toMatchObject({ status: 'unlinked', me: closed });
  });
});

describe('a change that could not be saved', () => {
  it('is said, tried again with growing pauses, and the words go when it is saved', async () => {
    const { p, s } = await home();
    const before = p.calls.saveLayout ?? 0;
    p.onSave = offline;
    rename(s, 'EDITED');
    await saved();
    expect(s.get().message).toBe(NOT_SAVED_TEXT);
    expect(s.layoutSavePending()).toBe(true);
    await vi.advanceTimersByTimeAsync(16_000); // after 5 s and 10 s
    expect(p.calls.saveLayout! - before).toBe(3);
    await s.refresh();
    expect(s.get().message).toBe(NOT_SAVED_TEXT);
    p.onSave = null;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(p.stored!.name).toBe('EDITED');
    expect(s.get().message).toBeNull();
    expect(s.layoutSavePending()).toBe(false);
    expect(disk.map.has(KEY)).toBe(false);
  });

  it('is said again after another message took its place', async () => {
    const { p, s } = await home();
    p.onSave = offline;
    rename(s, 'EDITED');
    await saved();
    s.applyScene('off');
    expect(s.get().message).toMatch(/no lamps/);
    await vi.advanceTimersByTimeAsync(MESSAGE_MS);
    expect(s.get().message).toBe(NOT_SAVED_TEXT);
  });

  it.each(['online', 'back in the app'])('goes at once: %s', async (how) => {
    const { p, s } = await home();
    p.onSave = offline;
    rename(s, 'EDITED');
    await saved();
    p.onSave = null;
    if (how === 'online') s.setOnline(true); else s.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(p.stored!.name).toBe('EDITED');
  });

  it('is still there after Lumen was closed, on top of what another device did meanwhile', async () => {
    const { p, s } = await home();
    p.onSave = offline;
    rename(s, 'EDITED');
    await saved();
    p.onSave = null;
    p.commitLayout({ ...structuredClone(p.stored!), furniture: p.stored!.furniture.slice(1) });
    const theirs = p.stored!.furniture.length;
    const again = await bootStore(p);
    expect(again.get().layout.name).toBe('EDITED');
    expect(again.get().layout.furniture).toHaveLength(theirs);
    await saved();
    expect(p.stored!.name).toBe('EDITED');
    expect(p.stored!.furniture).toHaveLength(theirs);
    expect(disk.map.has(KEY)).toBe(false);
  });

  it('goes out at once when the app is left, and is kept on the device first', async () => {
    const { p, s } = await home();
    p.onSave = () => new Promise(() => {}); // the page is closed before the answer
    rename(s, 'EDITED');
    s.setVisible(false);
    expect(JSON.parse(disk.map.get(KEY)!).layout.name).toBe('EDITED');
    p.onSave = null;
    expect((await bootStore(p)).get().layout.name).toBe('EDITED');
  });

  it('a save whose answer was lost is not done twice', async () => {
    const { p, s } = await home();
    const walls = p.stored!.walls.length;
    p.onSave = async (l) => { p.commitLayout(l); throw new ProviderError('timeout', 'x'); };
    s.editLayout((l) => addWall(l, [20, 20], [22, 20]));
    await saved();
    p.onSave = null;
    s.editLayout((l) => updateWall(l, walls, { thickness: 0.3 })); // moved on since
    const want = structuredClone(s.get().layout.walls);
    await saved();
    expect(p.stored!.walls).toEqual(want);
    expect(p.stored!.walls).toHaveLength(walls + 1);
  });

  it('nor when Lumen was closed before the answer: it opens on the same plan, with nothing left to save', async () => {
    const { p, s } = await home();
    p.onSave = (l) => { p.commitLayout(l); return new Promise(() => {}); };
    s.editLayout((l) => addWall(l, [20, 20], [22, 20]));
    s.setVisible(false);
    p.onSave = null;
    const tries = p.calls.saveLayout;
    const again = await bootStore(p);
    await saved();
    expect(again.get().layout.walls).toEqual(p.stored!.walls);
    expect(p.calls.saveLayout).toBe(tries);
    expect(disk.map.has(KEY)).toBe(false);
  });

  it('a clear no is not asked again, and the next change is sent', async () => {
    const { p, s } = await home();
    p.onSave = async () => { throw new ProviderError('invalid_request', 'walls.0.height: too big', 400); };
    rename(s, 'BAD');
    await saved();
    const tries = p.calls.saveLayout;
    expect(s.get().message).toMatch(/can’t be saved/);
    expect(s.layoutSavePending()).toBe(false);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    s.setOnline(true);
    expect(p.calls.saveLayout).toBe(tries);
    p.onSave = null;
    rename(s, 'GOOD');
    await saved();
    expect(p.stored!.name).toBe('GOOD');
  });

  it('two devices, and the network drops on the second save: the edit and its undo stay', async () => {
    const { p, s } = await home();
    p.commitLayout({ ...structuredClone(p.stored!), furniture: p.stored!.furniture.slice(1) });
    let n = 0;
    p.onSave = async (l) => { if (++n === 1) return p.commitLayout(l); throw networkError(); };
    rename(s, 'EDITED');
    await saved();
    expect(s.get().layout.name).toBe('EDITED');
    expect(s.get().layoutHistory.canUndo).toBe(true);
    p.onSave = null;
    await vi.advanceTimersByTimeAsync(5000);
    expect(p.stored!.name).toBe('EDITED');
    expect(p.stored!.furniture).toEqual(s.get().layout.furniture);
    s.undoLayout();
    expect(s.get().layout.name).not.toBe('EDITED');
  });

  it('an edit made while a slow save is on its way is saved after it', async () => {
    const { p, s } = await home();
    const slow = deferred<void>();
    p.onSave = async (l) => { await slow.promise; return p.commitLayout(l); };
    rename(s, 'One');
    await saved();
    rename(s, 'Two');
    await saved();
    slow.resolve();
    await saved();
    expect(p.stored!.name).toBe('Two');
    expect(s.layoutSavePending()).toBe(false);
  });

  it('survives a session that ended: signed in again, it is saved', async () => {
    const { p, s } = await home();
    p.onSave = async () => { throw new ProviderError('signed_out', 'Your session ended. Sign in again.', 401); };
    rename(s, 'EDITED');
    await saved();
    expect(s.get().status).toBe('signed_out');
    p.onSave = null;
    s.signedIn();
    await saved();
    expect(p.stored!.name).toBe('EDITED');
  });
});

describe('whose change it is', () => {
  async function unsent() {
    const { p, s } = await home();
    p.onSave = offline;
    rename(s, 'EDITED');
    await saved();
    expect(disk.map.has(KEY)).toBe(true);
    return { p, s };
  }

  it('somebody else on the same device never gets it', async () => {
    noteAccount('u');
    await unsent();
    const other = new FakeHue();
    other.me = async () => ({ user: { sub: 'other' }, hue: { linked: true, clientConfigured: true } });
    other.stored = mine();
    expect((await bootStore(other)).get().layout.name).toBe('MY PLAN');
    noteAccount('other');
    expect([...disk.map.keys()].filter((k) => k.startsWith('lumen.unsent.'))).toEqual([]);
  });

  it('somebody else in the same window starts from nothing', async () => {
    const { p, s } = await unsent();
    p.me = async () => ({ user: { sub: 'other' }, hue: { linked: true, clientConfigured: true } });
    p.stored = null;
    p.onSave = null;
    s.signedOut();
    s.signedIn();
    await saved();
    expect(s.get().status).toBe('ready');
    expect(p.stored!.name).not.toBe('EDITED');
  });

  it('signing out tries once more to save it, and leaves nothing on the device', async () => {
    const { p, s } = await unsent();
    p.onSave = null;
    const out = s.forgetPlace();
    await vi.advanceTimersByTimeAsync(2000);
    await out;
    expect(p.stored!.name).toBe('EDITED');
    expect(disk.map.has(KEY)).toBe(false);
  });

  it('signing out without internet does not wait for ever, and leaves nothing either', async () => {
    const { p, s } = await unsent();
    p.onSave = () => new Promise(() => {});
    let done = false;
    void s.forgetPlace().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(done).toBe(true);
    expect(disk.map.has(KEY)).toBe(false);
  });
});

describe('closed while an earlier save is still on its way', () => {
  it.each([['after the debounce', 5000], ['inside the debounce', 100]])('the newest plan is on the device: %s', async (_how, wait) => {
    const { p, s } = await home();
    p.onSave = () => new Promise(() => {});
    rename(s, 'first');
    await saved();
    rename(s, 'second');
    await vi.advanceTimersByTimeAsync(wait);
    s.setVisible(false);
    expect(JSON.parse(disk.map.get(KEY)!).layout.name).toBe('second');
    p.onSave = null;
    expect((await bootStore(p)).get().layout.name).toBe('second');
  });

  it('signing out waits for the newest edit, not only the one on its way', async () => {
    const { p, s } = await home();
    p.onSave = async (l) => { await new Promise((r) => setTimeout(r, 500)); return p.commitLayout(l); };
    rename(s, 'ONE');
    await saved();
    rename(s, 'TWO');
    let atSignOut = ''; // what the server has when the page is left
    void s.forgetPlace().then(() => { atSignOut = p.stored!.name; });
    await vi.advanceTimersByTimeAsync(3000);
    expect(atSignOut).toBe('TWO');
  });
});

describe('what comes back from the device', () => {
  it('can still be undone, so one change the API refuses does not stay for good', async () => {
    const { p, s } = await home();
    p.onSave = async () => { throw new ProviderError('layout_too_large', 'Remove some walls.', 400); };
    s.editLayout((l) => addWall(l, [20, 20], [22, 20]));
    await saved();
    const again = await bootStore(p);
    await saved();
    expect(again.get().layoutHistory.canUndo).toBe(true);
    p.onSave = null;
    again.undoLayout();
    rename(again, 'GOOD');
    await saved();
    expect(p.stored!.name).toBe('GOOD');
    expect(p.stored!.walls).toHaveLength(storedDemo(null).walls.length);
  });

  it('is not an old copy left over because the storage was full for the newer one', async () => {
    const { p, s } = await home();
    p.onSave = offline;
    rename(s, 'OLD NAME');
    await saved();
    disk.setItem = () => { throw new Error('quota'); };
    p.onSave = null;
    rename(s, 'NEW NAME');
    await saved();
    expect(p.stored!.name).toBe('NEW NAME');
    await bootStore(p);
    await saved();
    expect(p.stored!.name).toBe('NEW NAME');
  });

  it('keeps the earlier changes when the storage is full with no internet, and drops them before the newer can arrive', async () => {
    const { p, s } = await home();
    s.setOnline(false);
    p.onSave = offline;
    rename(s, 'EARLIER');
    await saved();
    const { setItem } = disk;
    disk.setItem = () => { throw new Error('quota'); };
    rename(s, 'LATER');
    await saved();
    expect(JSON.parse(disk.map.get(KEY)!).layout.name).toBe('EARLIER');
    p.onSave = async (l) => { p.commitLayout(l); throw new ProviderError('timeout', 'x'); };
    s.setOnline(true);
    await saved();
    expect(p.stored!.name).toBe('LATER');
    expect(disk.map.has(KEY)).toBe(false);
    disk.setItem = setItem;
  });

  it('is the changes of both windows that had no internet', async () => {
    const { p, s } = await home();
    const other = await bootStore(p);
    const walls = p.stored!.walls.length;
    p.onSave = offline;
    s.editLayout((l) => addWall(l, [20, 20], [22, 20]));
    other.editLayout((l) => addWall(l, [30, 30], [32, 30]));
    await saved();
    s.editLayout((l) => addWall(l, [40, 40], [42, 40])); // each goes on writing its own copy
    await saved();
    expect([...disk.map.keys()].filter((k) => k.startsWith(KEY))).toHaveLength(2);
    p.onSave = null;
    const again = await bootStore(p);
    await saved();
    expect(again.get().layout.walls).toHaveLength(walls + 3);
    expect(p.stored!.walls).toHaveLength(walls + 3);
    expect([...disk.map.keys()].filter((k) => k.startsWith(KEY))).toEqual([]);
  });
});

describe('an answer that is not our API\'s says nothing about the plan', () => {
  it.each([
    [401, '{"message":"Unauthorized"}'], [403, '<html>Sign in to the Wi-Fi</html>'], [404, '<html>Not here</html>'],
  ])('a %i like that is tried again', async (status, body) => {
    vi.stubGlobal('fetch', async () => new Response(body, { status }));
    const api = new HueApiProvider('/api', async () => 't');
    const { p, s } = await home();
    p.onSave = (l) => api.saveLayout(l);
    rename(s, 'EDITED');
    await saved();
    expect(s.get().message).toBe(NOT_SAVED_TEXT);
    expect(s.layoutSavePending()).toBe(true);
    p.onSave = null;
    await vi.advanceTimersByTimeAsync(5000);
    expect(p.stored!.name).toBe('EDITED');
  });

  it('nor does a 401 in our own words', async () => {
    const { p, s } = await home();
    p.onSave = async () => { throw new ProviderError('unauthorized', 'Sign in again.', 401); };
    rename(s, 'EDITED');
    await saved();
    expect(s.layoutSavePending()).toBe(true);
  });
});

describe('a save whose answer was lost, then a change on the second device', () => {
  /** This device adds walls; the server takes them and the answer is lost. */
  async function lost(...ends: [number, number][][]) {
    const { p, s } = await home();
    const walls = p.stored!.walls.length;
    p.onSave = async (l) => { p.commitLayout(l); throw new ProviderError('timeout', 'x'); };
    s.editLayout((l) => ends.reduce((x, [a, b]) => addWall(x, a!, b!), l));
    await saved();
    p.onSave = null;
    return { p, s, walls };
  }
  const theirs = (p: FakeHue, change: (l: HomeLayout) => HomeLayout) => p.commitLayout(change(structuredClone(p.stored!)));

  it('a wall made thicker there stays one wall', async () => {
    const { p, walls } = await lost([[20, 20], [22, 20]]);
    theirs(p, (l) => updateWall(l, walls, { thickness: 0.33 }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(p.stored!.walls).toHaveLength(walls + 1);
    expect(p.stored!.walls[walls]!.thickness).toBe(0.33);
  });

  it('a wall deleted there stays deleted, when another one shows the save got through', async () => {
    const { p, walls } = await lost([[20, 20], [22, 20]], [[30, 30], [32, 30]]);
    theirs(p, (l) => ({ ...l, walls: l.walls.slice(0, -1) }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(p.stored!.walls).toHaveLength(walls + 1);
  });

  it('also when Lumen was closed in between', async () => {
    const { p, walls } = await lost([[20, 20], [22, 20]]);
    theirs(p, (l) => updateWall(l, walls, { thickness: 0.33 }));
    await bootStore(p);
    await saved();
    expect(p.stored!.walls).toHaveLength(walls + 1);
    expect(p.stored!.walls[walls]!.thickness).toBe(0.33);
  });

  it('nothing added here is dropped when the copy that got through is not one of those kept', async () => {
    const { p, s } = await home();
    const walls = p.stored!.walls.length;
    const add = async (x: number) => { s.editLayout((l) => addWall(l, [x, 20], [x + 2, 20])); await saved(); };
    p.onSave = offline;
    for (const x of [20, 24, 28]) await add(x);
    p.onSave = async (l) => { p.commitLayout(l); throw new ProviderError('timeout', 'x'); };
    await add(32);
    p.onSave = offline;
    await add(36);
    await add(40);
    p.onSave = null;
    theirs(p, (l) => updateWall(l, walls, { thickness: 0.33 }));
    await bootStore(p);
    await saved();
    const at = p.stored!.walls.slice(walls).map((w) => w.a[0]);
    expect(at).toEqual(expect.arrayContaining([20, 24, 28, 32, 36, 40]));
  });

  it('a later copy that never left keeps what only it had', async () => {
    const { p, s, walls } = await lost([[20, 20], [22, 20]]);
    p.onSave = offline;
    s.editLayout((l) => addWall(l, [30, 30], [32, 30]));
    await saved();
    p.onSave = null;
    theirs(p, (l) => updateWall(l, walls, { thickness: 0.33 }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(p.stored!.walls).toHaveLength(walls + 2);
    expect(p.stored!.walls[walls]!.thickness).toBe(0.33);
  });
});

describe('a wall two devices both drew does not prove that a save from here arrived', () => {
  const same = (l: HomeLayout) => addWall(l, [20, 20], [22, 20]);
  const theirs = (p: FakeHue, change: (l: HomeLayout) => HomeLayout) => p.commitLayout(change(structuredClone(p.stored!)));

  it.each([[1], [2]])('a name changed here without internet stays, after %i saves of theirs', async (saves) => {
    const { p, s } = await home();
    const walls = p.stored!.walls.length;
    p.onSave = offline; // no answer, though the browser thinks it is online
    rename(s, 'MY NAME');
    await saved();
    s.editLayout(same);
    await saved();
    p.onSave = null;
    theirs(p, same);
    if (saves > 1) theirs(p, (l) => updateWall(l, walls, { thickness: 0.33 }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(p.stored!.name).toBe('MY NAME');
  });

  it.each([['the browser knows it is offline', false, 2], ['they saved once', true, 1]])(
    'a second wall from here stays when %s', async (_why, online, saves) => {
      const { p, s } = await home();
      const walls = p.stored!.walls.length;
      s.setOnline(online);
      p.onSave = offline;
      s.editLayout((l) => addWall(same(l), [30, 30], [32, 30]));
      await saved();
      p.onSave = null;
      theirs(p, same);
      if (saves > 1) theirs(p, (l) => renameLayout(l, 'THEIRS'));
      s.setOnline(true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(p.stored!.walls.slice(walls).map((w) => w.a[0])).toEqual([20, 30]);
    },
  );
});

describe('the copy of a second window', () => {
  /** Two windows with a change each that the server did not answer; the second one's may have arrived. */
  async function two(secondArrives: boolean) {
    const { p, s } = await home();
    const other = await bootStore(p);
    const walls = p.stored!.walls.length;
    p.onSave = offline;
    rename(s, 'FIRST WINDOW');
    await saved();
    p.onSave = async (l) => { if (secondArrives) p.commitLayout(l); throw new ProviderError('timeout', 'x'); };
    other.editLayout((l) => addWall(l, [30, 30], [32, 30]));
    await saved();
    /** The server as it is now, for a Lumen started afresh: the two old windows stay out of it. */
    const later = (from: FakeHue) => Object.assign(new FakeHue(), { home: from.home, stored: structuredClone(from.stored) });
    return { p, walls, later };
  }

  it('whose save arrived without an answer does not double a wall changed since', async () => {
    const { p, walls, later } = await two(true);
    const next = later(p);
    next.commitLayout(updateWall(structuredClone(next.stored!), walls, { thickness: 0.33 }));
    await bootStore(next);
    await saved();
    expect(next.stored!.walls).toHaveLength(walls + 1);
    expect(next.stored!.name).toBe('FIRST WINDOW');
  });

  it('does not come back over newer changes when the storage was full at the start that merged it', async () => {
    const { p, later } = await two(false);
    const next = later(p);
    const { setItem } = disk;
    disk.setItem = (k, v) => { if (k.startsWith(KEY)) throw new Error('quota'); setItem(k, v); };
    await bootStore(next);
    await saved();
    expect(next.stored!.name).toBe('FIRST WINDOW');
    disk.setItem = setItem;
    expect([...disk.map.keys()].filter((k) => k.startsWith(KEY))).toEqual([]);
  });
});

it('the Plan\'s sign stands while a change is not on the server, also after Dismiss', async () => {
  const { p, s } = await home();
  expect(s.get().notSaved).toBe(false);
  p.onSave = offline;
  rename(s, 'EDITED');
  expect(s.get().notSaved).toBe(false); // an ordinary save on its way says nothing
  await saved();
  s.dismissMessage();
  rename(s, 'AGAIN');
  await vi.advanceTimersByTimeAsync(120_000);
  expect(s.get().notSaved).toBe(true);
  p.onSave = null;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(s.get().notSaved).toBe(false);
});

describe('a wall a second window saved for this one does not prove that a later save from here arrived', () => {
  const wall = (s: Store, x: number) => s.editLayout((l) => addWall(l, [x, 20], [x + 2, 20]));

  it.each([['still open', false], ['closed and opened again', true]])('the newer wall stays when this window is %s', async (_how, closed) => {
    const { p, s } = await home();
    const walls = p.stored!.walls.length;
    s.setOnline(false);
    p.onSave = offline;
    wall(s, 20);
    await saved(); // kept on the device
    p.onSave = null;
    await bootStore(p); // a second window takes it along and saves it
    await saved();
    p.commitLayout({ ...structuredClone(p.stored!), name: 'THEIRS' }); // and saves once more
    p.onSave = offline;
    wall(s, 30);
    await saved();
    s.setOnline(true); // this window's first request with the internet back gets nowhere
    await saved();
    p.onSave = null;
    if (closed) await bootStore(p);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(p.stored!.walls.slice(walls).map((w) => w.a[0]).sort()).toEqual([20, 30]);
  });
});
