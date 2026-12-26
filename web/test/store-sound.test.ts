import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/providers/types';
import { DemoProvider } from '../src/providers/demo';
import { NORTH_SET_KEY, Store } from '../src/state/store';
import { FakeHue, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

const played: string[] = [];
vi.mock('../src/lib/sound', () => ({ playSound: (name: string) => { played.push(name); } }));

async function ready(p = new FakeHue()) {
  const s = await bootStore(p);
  played.length = 0;
  return { s, p };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  played.length = 0;
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('store: what plays where', () => {
  it('a lamp toggle plays success once when sent; the bridge confirming plays nothing more', async () => {
    const { s } = await ready();
    s.toggleLight('l1');
    expect(played).toEqual(['success']);
    await flush();
    await s.refresh();
    expect(s.get().pending.l1).toBeUndefined();
    expect(s.light('l1')!.on).toBe(true);
    expect(played).toEqual(['success']);
  });

  it('a lamp Hue can\'t reach is not switched: error, and nothing is sent', async () => {
    const p = new FakeHue();
    p.home.lights.find((l) => l.id === 'l1')!.reachable = false;
    const { s } = await ready(p);
    s.toggleLight('l1');
    await flush();
    expect(played).toEqual(['error']);
    expect(p.calls.send ?? 0).toBe(0);
    expect(s.get().pending.l1).toBeUndefined();
  });

  it('a room switch, a scene and a time of day play success', async () => {
    const { s } = await ready();
    s.setRoomOn('r1', true);
    s.applyScene(s.scenes[0]!.id);
    s.setTimeOfDay('sunset');
    s.setLive();
    expect(played).toEqual(['success', 'success', 'success', 'success']);
  });

  it('a command the bridge refuses plays error', async () => {
    const { s, p } = await ready();
    p.onSend = async (cmds) => cmds.map((c) => ({ target: c.target, ok: false, error: 'rejected' }));
    s.toggleLight('l1');
    await flush();
    expect(s.get().failed.l1).toBe('rejected');
    expect(played).toEqual(['success', 'error']);
  });

  it('a command that never confirms plays error once, when it times out', async () => {
    vi.useFakeTimers();
    const { s, p } = await ready();
    p.apply = false;
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(10);
    await s.refresh();
    expect(played).toEqual(['success']);
    await vi.advanceTimersByTimeAsync(4500);
    await s.refresh();
    expect(s.get().failed.l1).toBe('timeout');
    await s.refresh();
    expect(played).toEqual(['success', 'error']);
  });

  it('a network failure plays error once, for the lamps and the toast together', async () => {
    const { s, p } = await ready();
    p.onSend = async () => { throw new ProviderError('network', 'You seem to be offline.'); };
    s.toggleLight('l1');
    await flush();
    expect(s.get().message).toBeTruthy();
    // The lamp failing and the toast are one event: the sound throttle (tested in sound.test.ts)
    // keeps them to one sound; here both report an error and nothing else.
    expect(played.filter((x) => x !== 'error')).toEqual(['success']);
    expect(played.includes('error')).toBe(true);
    // The same message again (a poll failing the same way) does not play again.
    const before = played.length;
    p.onFetch = async () => { throw new ProviderError('network', 'You seem to be offline.'); };
    await s.refresh();
    expect(played.length).toBe(before);
  });

  it('going offline plays error; plain selection and navigation are quiet', async () => {
    const { s } = await ready();
    s.select({ kind: 'light', id: 'l1' });
    s.setFocusRoom('x');
    s.setEditMode(true);
    expect(played).toEqual([]);
    s.setOnline(false);
    expect(played).toEqual(['error']);
  });

  it('going offline is quiet in the demo: its pretend lamps go on, and no note is shown', async () => {
    const s = new Store(new DemoProvider([0, 0]));
    await s.boot();
    played.length = 0;
    s.setOnline(false);
    expect(played).toEqual([]);
    s.setVisible(false); // no more polls after this test
  });

  it('Plan undo and redo play success; nothing to undo is quiet', async () => {
    const { s } = await ready();
    s.undoLayout();
    expect(played).toEqual([]);
    s.editLayout((l) => ({ ...l, name: 'Renamed' }));
    expect(played).toEqual([]); // the Plan plays for adds and deletes itself
    s.undoLayout();
    s.redoLayout();
    expect(played).toEqual(['success', 'success']);
  });

  it('refused twice for the same reason is heard twice', async () => {
    const { s, p } = await ready();
    p.deleteScene = async () => { throw new ProviderError('network', 'You seem to be offline.'); };
    expect(await s.deleteCustomScene('x')).toBe(false);
    expect(await s.deleteCustomScene('x')).toBe(false);
    expect(played).toEqual(['error', 'error']);
  });

  it('a saved scene plays success, a refused one error', async () => {
    const { s, p } = await ready();
    expect(await s.saveCustomScene(s.captureScene('Evening', null))).toBe(true);
    expect(played).toEqual(['success']);
    p.onSaveScene = async () => { throw new ProviderError('http', 'That scene could not be saved.', 400); };
    expect(await s.saveCustomScene(s.captureScene('Evening 2', null))).toBe(false);
    expect(played).toEqual(['success', 'error']);
  });
});

describe('store: north confirmed', () => {
  it('is off until the owner turns or confirms the compass, then kept per home on this device', async () => {
    const { s } = await ready();
    expect(s.get().northConfirmed).toBe(false);
    s.confirmNorth();
    expect(s.get().northConfirmed).toBe(true);
    expect(localStorage.getItem(`${NORTH_SET_KEY}.u`)).toBe('1');
    // A new visit for the same home remembers it.
    const again = await ready();
    expect(again.s.get().northConfirmed).toBe(true);
  });

  it('is forgotten with the home’s location', async () => {
    const { s } = await ready();
    s.setSite({ lat: 59.3293, lon: 18.0686 });
    s.confirmNorth();
    s.setSite(null);
    expect(s.get().northConfirmed).toBe(false);
    expect(localStorage.getItem(`${NORTH_SET_KEY}.u`)).toBeNull();
  });

  it('comes back when Undo brings the location back, and goes again on Redo', async () => {
    const { s } = await ready();
    s.setSite({ lat: 59.3293, lon: 18.0686 });
    s.confirmNorth(); // north set at 0°
    s.setSite(null);
    expect(s.get().northConfirmed).toBe(false);
    s.undoLayout();
    expect(s.get().layout.site).not.toBeNull();
    expect(s.get().northConfirmed).toBe(true);
    expect(localStorage.getItem(`${NORTH_SET_KEY}.u`)).toBe('1');
    s.redoLayout();
    expect(s.get().layout.site ?? null).toBeNull();
    expect(s.get().northConfirmed).toBe(false);
    s.undoLayout();
    expect(s.get().northConfirmed).toBe(true);
  });

  it('stays unset after Undo when north was never set', async () => {
    const { s } = await ready();
    s.setSite({ lat: 59.3293, lon: 18.0686 });
    s.setSite(null);
    s.undoLayout();
    expect(s.get().northConfirmed).toBe(false);
  });
});
