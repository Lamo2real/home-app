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
