import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandResult, HomeLayout, LightCommand } from '../../shared/contract';
import { ProviderError } from '../src/providers/types';
import { deleteFixture, linkFixture } from '../src/lib/layout-edit';
import { rebaseLayout, sendFailureReason, Store } from '../src/state/store';
import { deferred, FakeHue, hueHome, light } from './fake-provider';

const unavailable = () => new ProviderError('hue_unavailable', 'Hue answered 502.', 502);
const notLinked = () => new ProviderError('hue_not_linked', 'Hue is not connected.', 409);

async function booted(p = new FakeHue()) {
  const s = new Store(p);
  s.setVisible(false); // no polling loop unless a test wants it
  await s.boot();
  return { s, p };
}

const hasDemoLinks = (l: HomeLayout) => l.fixtures.some((f) => f.hueLightId?.startsWith('demo-')) || l.rooms.some((r) => r.hueRoomId);

describe('boot (findings 8, 9, 27, 28)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a failed first /home keeps the error screen instead of going ready', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(unavailable());
    const { s } = await booted(p);
    expect(s.get().status).toBe('error');
    expect(s.get().message).toBe('Hue answered 502.');
  });

  it('a revoked link found by the first /home lands on unlinked, not an empty ready home', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(notLinked());
    const { s } = await booted(p);
    expect(s.get().status).toBe('unlinked');
  });

  it('an expired session found by the first /home goes to sign-in', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(new ProviderError('signed_out', 'Your session ended.', 401));
    const { s } = await booted(p);
    expect(s.get().status).toBe('signed_out');
  });

  it('calls made while a boot is running share it', async () => {
    const p = new FakeHue();
    const s = new Store(p);
    s.setVisible(false);
    await Promise.all([s.boot(), s.boot(), s.boot()]);
    expect(p.calls.me).toBe(1);
    expect(p.calls.getLayout).toBe(1);
    expect(p.calls.fetchHome).toBe(1);
    expect(s.get().status).toBe('ready');
  });

  it('a refresh already in flight is shared by boot, which still goes ready', async () => {
    const p = new FakeHue();
    const gate = deferred<void>();
    p.onFetch = async () => { await gate.promise; return structuredClone(p.home); };
    const s = new Store(p);
    s.setVisible(false);
    const first = s.refresh();
    const boot = s.boot();
    gate.resolve();
    await Promise.all([first, boot]);
    expect(p.calls.fetchHome).toBe(1);
    expect(s.get().status).toBe('ready');
  });

  it('retry shows the splash again and recovers', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(unavailable());
    const { s } = await booted(p);
    expect(s.get().status).toBe('error');
    p.onFetch = null;
    const again = s.retry();
    expect(s.get().status).toBe('booting');
    await again;
    expect(s.get().status).toBe('ready');
    expect(s.get().message).toBeNull();
  });

  it('with no saved layout, stores the starting layout once (no 404 on every load)', async () => {
    const p = new FakeHue();
    p.home = hueHome([]); // linked, empty bridge: nothing for placement to change
    const { s } = await booted(p);
    expect(p.calls.saveLayout ?? 0).toBe(0);
    await vi.advanceTimersByTimeAsync(800);
    expect(p.calls.saveLayout).toBe(1);
    expect(p.stored?.version).toBe(1);
    expect(hasDemoLinks(p.stored!)).toBe(false);
    expect(s.get().layout.version).toBe(1);
    // Next load finds it.
    const next = new Store(p);
    next.setVisible(false);
    await next.boot();
    expect(next.get().layout.version).toBe(1);
  });

  it('a later boot keeps lamps placed this session instead of stripping them again', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    const placed = s.get().layout.fixtures.filter((f) => f.hueLightId).map((f) => f.hueLightId);
    expect(placed.sort()).toEqual(['l1', 'l2']);
    const gate = deferred<void>();
    p.onFetch = async () => { await gate.promise; return structuredClone(p.home); };
    p.calls = {};
    const again = s.retry();
    await vi.advanceTimersByTimeAsync(0);
    // While the second boot waits for /home, the layout still carries the placed lamps.
    expect(s.get().layout.fixtures.filter((f) => f.hueLightId)).toHaveLength(2);
    gate.resolve();
    await again;
  });
});

describe('unlinked (finding 24, store part)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('signed in without a bridge shows none of the demo home', async () => {
    const p = new FakeHue();
    p.linked = false;
    const { s } = await booted(p);
    expect(s.get().status).toBe('unlinked');
    expect(s.get().home).toBeNull();
    expect(hasDemoLinks(s.get().layout)).toBe(false);
    expect(p.calls.fetchHome ?? 0).toBe(0);
  });

  it('losing the link mid-session clears the home and stops polling', async () => {
    const p = new FakeHue();
    const s = new Store(p);
    await s.boot(); // visible: polls every 5 s
    expect(s.get().status).toBe('ready');
    s.select({ kind: 'light', id: 'l1' });
    p.onFetch = () => Promise.reject(notLinked());
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.get().status).toBe('unlinked');
    expect(s.get().home).toBeNull();
    expect(s.get().selection).toBeNull();
    expect(s.get().me?.hue.linked).toBe(false); // Settings offers "Connect", not a gone bridge
    const fetches = p.calls.fetchHome;
    await vi.advanceTimersByTimeAsync(30_000);
    s.setVisible(true);
    s.setOnline(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(p.calls.fetchHome).toBe(fetches);
  });
});

describe('failed commands (findings 10, 13, 16)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a timed-out command stays failed until a report matches it', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.apply = false; // the bridge accepts but the lamp never changes
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(4500);
    await s.refresh();
    expect(s.get().failed.l1).toBe('timeout');
    await s.refresh();
    await s.refresh();
    expect(s.get().failed.l1).toBe('timeout');
    // The lamp finally gets there (late, or set the same way elsewhere): cleared.
    p.home.lights[0]!.on = true;
    p.home.lights[0]!.brightness = 30;
    await s.refresh();
    expect(s.get().failed.l1).toBeUndefined();
  });

  it('a lamp back online that never got the change is still not confirmed', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.apply = false;
    p.home.lights[0]!.reachable = false;
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(4500);
    await s.refresh();
    expect(s.get().failed.l1).toBe('unreachable');
    p.home.lights[0]!.reachable = true;
    await s.refresh();
    expect(s.get().failed.l1).toBe('timeout');
  });

  it('a lamp that only stopped answering clears once it answers', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.home.lights[0]!.reachable = false;
    await s.refresh();
    expect(s.get().failed.l1).toBe('unreachable');
    p.home.lights[0]!.reachable = true;
    await s.refresh();
    expect(s.get().failed.l1).toBeUndefined();
  });

  it('a new command replaces an old failure', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.onSend = async (c) => c.map((x) => ({ target: x.target, ok: false, error: 'rejected' }));
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().failed.l1).toBe('rejected');
    p.onSend = null;
    s.toggleLight('l1');
    expect(s.get().failed.l1).toBeUndefined();
    expect(s.get().pending.l1).toBeTruthy();
  });

  it('a slider command the bridge refuses fails at once with its reason', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.onSend = async (c) => c.map((x) => ({ target: x.target, ok: false, error: 'rate_limited' }));
    s.adjustLight('l1', { brightness: 40 });
    await vi.advanceTimersByTimeAsync(150);
    expect(s.get().pending.l1).toBeUndefined();
    expect(s.get().failed.l1).toBe('rate_limited');
  });

  it('a room brightness the bridge refuses fails its lamps at once', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.onSend = async (c) => c.map((x) => ({ target: x.target, ok: false, error: 'unavailable' }));
    s.setRoomBrightness('r1', 60);
    await vi.advanceTimersByTimeAsync(150);
    expect(p.sent.at(-1)).toEqual([expect.objectContaining({ target: { type: 'grouped_light', id: 'g1' }, brightness: 60 })]);
    expect(s.get().failed).toEqual({ l1: 'unavailable', l2: 'unavailable' });
  });

  it('a failed slider request ends pending at once with why', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.onSend = () => Promise.reject(new ProviderError('network', 'No connection.'));
    s.adjustLight('l1', { brightness: 40 });
    await vi.advanceTimersByTimeAsync(150);
    expect(s.get().pending.l1).toBeUndefined();
    expect(s.get().failed.l1).toBe('offline');
    expect(s.get().message).toBe('No connection.');
  });

  it('a whole-request failure names the cause, not "the bridge refused"', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.onSend = () => Promise.reject(new ProviderError('hue_rate_limited', 'Hue is busy.', 503));
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().failed.l1).toBe('busy');
    p.onSend = () => Promise.reject(unavailable());
    s.toggleLight('l2');
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().failed.l2).toBe('unavailable');
  });

  it('maps send errors to lamp reasons', () => {
    expect(sendFailureReason(new ProviderError('network', 'x'))).toBe('offline');
    expect(sendFailureReason(new ProviderError('hue_rate_limited', 'x', 503))).toBe('busy');
    expect(sendFailureReason(new ProviderError('hue_unavailable', 'x', 502))).toBe('unavailable');
    expect(sendFailureReason(new ProviderError('invalid_request', 'x', 400))).toBe('rejected');
    expect(sendFailureReason(new ProviderError('signed_out', 'x', 401))).toBeNull();
    expect(sendFailureReason(new ProviderError('hue_not_linked', 'x', 409))).toBeNull();
    expect(sendFailureReason(new Error('boom'))).toBe('unavailable');
  });
});

describe('slider sends (finding 12)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('one request in flight at a time, and the newest value is the last one sent', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    const replies: { d: ReturnType<typeof deferred<CommandResult[]>>; c: LightCommand[] }[] = [];
    let inFlight = 0, most = 0;
    p.onSend = (c) => {
      inFlight++; most = Math.max(most, inFlight);
      const d = deferred<CommandResult[]>();
      replies.push({ d, c });
      return d.promise.finally(() => { inFlight--; });
    };
    // A drag: a move every 50 ms for a second, while each request takes 400 ms.
    let answered = 0;
    const answer = () => {
      for (; answered < replies.length; answered++) {
        const r = replies[answered]!;
        p.applyNow(r.c);
        r.d.resolve(r.c.map((x) => ({ target: x.target, ok: true })));
      }
    };
    for (let b = 10; b <= 30; b++) {
      s.adjustLight('l1', { brightness: b });
      await vi.advanceTimersByTimeAsync(50);
      if (b % 8 === 0) answer();
    }
    // Answer whatever is still open until the queue is drained.
    for (let i = 0; i < 5; i++) { answer(); await vi.advanceTimersByTimeAsync(200); }
    expect(replies.length).toBeGreaterThan(2);
    expect(most).toBe(1);
    expect(replies.at(-1)!.c).toEqual([expect.objectContaining({ target: { type: 'light', id: 'l1' }, brightness: 30 })]);
    await s.refresh();
    expect(s.get().pending.l1).toBeUndefined();
    expect(s.get().failed.l1).toBeUndefined();
    expect(p.home.lights[0]!.brightness).toBe(30);
  });

  it('a late refusal of an older move does not fail the newer one', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    const first = deferred<CommandResult[]>();
    let n = 0;
    p.onSend = (c) => (++n === 1 ? first.promise : Promise.resolve(c.map((x) => ({ target: x.target, ok: true }))));
    s.adjustLight('l1', { brightness: 20 });
    await vi.advanceTimersByTimeAsync(150);
    s.adjustLight('l1', { brightness: 25 }); // newer move while the first is out
    first.resolve([{ target: { type: 'light', id: 'l1' }, ok: false, error: 'rejected' }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().failed.l1).toBeUndefined();
    expect(s.get().pending.l1?.target.brightness).toBe(25);
    await vi.advanceTimersByTimeAsync(10);
    expect(p.sent.at(-1)).toEqual([expect.objectContaining({ brightness: 25 })]);
  });
});

describe('layout saves (finding 11)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('an edit made while a save is in flight is saved after it, with the new version', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    await vi.advanceTimersByTimeAsync(800); // starting layout stored (v1)
    const [a, b] = s.get().layout.fixtures;
    const slow: (() => void)[] = [];
    p.onSave = (l) => new Promise((res, rej) => slow.push(() => { try { res(p.commitLayout(l)); } catch (e) { rej(e); } }));
    s.moveFixture(a!.id, [1, 0, 1]);
    await vi.advanceTimersByTimeAsync(800); // save 1 goes out (cold start: it hangs)
    s.moveFixture(b!.id, [2, 0, 2]);
    await vi.advanceTimersByTimeAsync(800); // timer 2 fires while save 1 is still out
    expect(slow).toHaveLength(1);
    slow.shift()!();
    await vi.advanceTimersByTimeAsync(0);
    expect(slow).toHaveLength(1); // save 2 now, carrying save 1's version
    slow.shift()!();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().message).toBeNull();
    const stored = p.stored!;
    expect(stored.fixtures.find((f) => f.id === a!.id)!.position).toEqual([1, 0, 1]);
    expect(stored.fixtures.find((f) => f.id === b!.id)!.position).toEqual([2, 0, 2]);
    expect(s.get().layout.version).toBe(stored.version);
  });

  it('a real conflict from another device keeps both edits', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    await vi.advanceTimersByTimeAsync(800);
    const [a, b] = s.get().layout.fixtures;
    // Another device moves b and saves first.
    const other = structuredClone(p.stored!);
    other.fixtures.find((f) => f.id === b!.id)!.position = [9, 0, 9];
    p.commitLayout(other);
    s.moveFixture(a!.id, [1, 0, 1]);
    await vi.advanceTimersByTimeAsync(800);
    expect(s.get().message).toBeNull();
    const stored = p.stored!;
    expect(stored.fixtures.find((f) => f.id === a!.id)!.position).toEqual([1, 0, 1]);
    expect(stored.fixtures.find((f) => f.id === b!.id)!.position).toEqual([9, 0, 9]);
    expect(s.get().layout).toEqual(stored);
  });

  it('a first save that loses to another device does not strip that device\'s placements', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    let raced = false;
    p.onSave = async (l) => {
      if (!raced) {
        raced = true;
        // Another device stored the starting layout first, with a lamp placed on fixture 0.
        const other = structuredClone(l);
        other.fixtures[0]!.hueLightId = 'lx';
        p.commitLayout(other);
      }
      return p.commitLayout(l);
    };
    const { s } = await booted(p);
    await vi.advanceTimersByTimeAsync(800);
    expect(s.get().message).toBeNull();
    expect(p.stored!.fixtures[0]!.hueLightId).toBe('lx');
    expect(s.get().layout).toEqual(p.stored);
  });

  it('an edit made while a conflict is being resolved is kept and saved after', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    await vi.advanceTimersByTimeAsync(800);
    const [a, b, c] = s.get().layout.fixtures;
    const other = structuredClone(p.stored!);
    other.fixtures.find((f) => f.id === b!.id)!.position = [9, 0, 9];
    p.commitLayout(other);
    const gate = deferred<void>();
    let n = 0;
    p.onSave = async (l) => { if (++n === 2) await gate.promise; return p.commitLayout(l); };
    s.moveFixture(a!.id, [1, 0, 1]);
    await vi.advanceTimersByTimeAsync(800); // conflict, rebased save hangs
    s.moveFixture(c!.id, [3, 0, 3]);
    gate.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().layout.fixtures.find((f) => f.id === c!.id)!.position).toEqual([3, 0, 3]);
    await vi.advanceTimersByTimeAsync(800);
    const stored = p.stored!;
    expect(stored.fixtures.find((f) => f.id === a!.id)!.position).toEqual([1, 0, 1]);
    expect(stored.fixtures.find((f) => f.id === b!.id)!.position).toEqual([9, 0, 9]);
    expect(stored.fixtures.find((f) => f.id === c!.id)!.position).toEqual([3, 0, 3]);
    expect(s.get().message).toBeNull();
  });

  it('rebaseLayout applies only what changed locally', () => {
    const base = { version: 1, name: 'x', rooms: [{ id: 'r', name: 'R', archetype: 'other' }], fixtures: [
      { id: 'a', kind: 'ceiling', roomId: 'r', position: [0, 0, 0] }, { id: 'b', kind: 'ceiling', roomId: 'r', position: [0, 0, 0] },
    ] } as unknown as HomeLayout;
    const local = structuredClone(base);
    local.fixtures[0]!.position = [1, 1, 1];
    local.fixtures.push({ id: 'new', roomId: 'r', position: [3, 3, 3], hueLightId: 'l9' } as never);
    local.rooms[0]!.hueRoomId = 'hr';
    const fresh = structuredClone(base);
    fresh.version = 2;
    fresh.fixtures[1]!.position = [2, 2, 2];
    const out = rebaseLayout(base, local, fresh);
    expect(out.version).toBe(2);
    expect(out.fixtures.map((f) => [f.id, f.position])).toEqual([['a', [1, 1, 1]], ['b', [2, 2, 2]], ['new', [3, 3, 3]]]);
    expect(out.rooms[0]!.hueRoomId).toBe('hr');
  });
});

describe('scenes (findings 15, 26)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a failed save or delete is reported and returns false', async () => {
    const p = new FakeHue();
    const { s } = await booted(p);
    p.onSaveScene = () => Promise.reject(new ProviderError('network', 'No connection.'));
    expect(await s.saveCustomScene(s.captureScene('Cosy', null))).toBe(false);
    expect(s.get().message).toBe('No connection.');
    expect(s.get().customScenes).toEqual([]);
    p.onSaveScene = null;
    expect(await s.saveCustomScene(s.captureScene('Cosy', null))).toBe(true);
    const id = s.get().customScenes[0]!.id;
    p.onDeleteScene = () => Promise.reject(unavailable());
    expect(await s.deleteCustomScene(id)).toBe(false);
    expect(s.get().customScenes).toHaveLength(1);
    expect(s.get().message).toBe('Hue answered 502.');
  });

  it('with no lamps, a scene is neither saved empty nor applied silently', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    expect(await s.saveCustomScene(s.captureScene('Nothing', null))).toBe(false);
    expect(p.calls.saveScene ?? 0).toBe(0);
    s.dismissMessage();
    s.applyScene('reading');
    expect(s.get().message).toMatch(/no lamps/i);
    expect(p.calls.send ?? 0).toBe(0);
  });
});

describe('auto-placement never undoes the owner\'s lamp edits', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, String(v)); },
      removeItem: (k: string) => { data.delete(k); },
      clear: () => data.clear(),
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const lampFor = (s: Store, id: string) => s.get().layout.fixtures.find((f) => f.hueLightId === id);

  it('places every light on the starting layout', async () => {
    const { s } = await booted();
    expect(lampFor(s, 'l1')).toBeDefined();
    expect(lampFor(s, 'l2')).toBeDefined();
  });

  it('a deleted lamp stays deleted after the next poll; its light waits unplaced', async () => {
    const { s } = await booted();
    const lamp = lampFor(s, 'l1')!;
    const count = s.get().layout.fixtures.length;
    expect(s.editLayout((l) => deleteFixture(l, lamp.id))).toBe(true);
    await s.refresh();
    expect(lampFor(s, 'l1')).toBeUndefined();
    expect(s.get().layout.fixtures).toHaveLength(count - 1);
    // Undo brings it back, as the owner's own step.
    s.undoLayout();
    expect(lampFor(s, 'l1')!.id).toBe(lamp.id);
  });

  it('an unlinked lamp stays unlinked after the next poll', async () => {
    const { s } = await booted();
    const lamp = lampFor(s, 'l2')!;
    s.editLayout((l) => linkFixture(l, lamp.id, null));
    await s.refresh();
    expect(s.get().layout.fixtures.find((f) => f.id === lamp.id)!.hueLightId).toBeUndefined();
    expect(lampFor(s, 'l2')).toBeUndefined();
  });

  it('an empty plan gets no lamps from the next poll', async () => {
    const { s } = await booted();
    s.clearLayout();
    await s.refresh();
    expect(s.get().layout.fixtures).toEqual([]);
  });

  it('a bulb added to the bridge after the owner edited the plan is still placed, once', async () => {
    const { s, p } = await booted();
    const lamp = lampFor(s, 'l1')!;
    s.editLayout((l) => deleteFixture(l, lamp.id));
    p.home = hueHome([light('l1'), light('l2'), light('l3')]);
    await s.refresh();
    expect(lampFor(s, 'l3')).toBeDefined();
    expect(lampFor(s, 'l1')).toBeUndefined();
    s.editLayout((l) => deleteFixture(l, lampFor(s, 'l3')!.id));
    await s.refresh();
    expect(lampFor(s, 'l3')).toBeUndefined();
  });

  it('what was seen is remembered across loads (per bridge)', async () => {
    const { s, p } = await booted();
    s.editLayout((l) => deleteFixture(l, lampFor(s, 'l1')!.id));
    await vi.advanceTimersByTimeAsync(800); // saved, placeholder false
    const next = new Store(p);
    next.setVisible(false);
    await next.boot();
    expect(next.get().layout.placeholder).toBe(false);
    expect(next.get().layout.fixtures.some((f) => f.hueLightId === 'l1')).toBe(false);
    // Known from the last load, so a new bulb is recognised as new.
    p.home = hueHome([light('l1'), light('l2'), light('l3')]);
    await next.refresh();
    expect(next.get().layout.fixtures.some((f) => f.hueLightId === 'l3')).toBe(true);
    expect(next.get().layout.fixtures.some((f) => f.hueLightId === 'l1')).toBe(false);
  });
});

describe('Hue busy (rate limited): never a dead end', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const busy = () => new ProviderError('hue_rate_limited', 'Hue is busy. Try again in a moment.', 503);

  it('busy on the first load waits calmly and tries again by itself, 3 s then 6 s, into the home', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(busy());
    const { s } = await booted(p);
    expect(s.get().status).toBe('hue_busy');
    expect(s.get().message).toBeNull();
    expect(p.calls.fetchHome).toBe(1);
    await vi.advanceTimersByTimeAsync(2900);
    expect(p.calls.fetchHome).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(p.calls.fetchHome).toBe(2);
    expect(s.get().status).toBe('hue_busy');
    await vi.advanceTimersByTimeAsync(5800); // 8.9 s in: the next try is at 3 + 6 = 9 s
    expect(p.calls.fetchHome).toBe(2);
    p.onFetch = null; // Hue answers again
    await vi.advanceTimersByTimeAsync(200);
    expect(p.calls.fetchHome).toBe(3);
    expect(s.get().status).toBe('ready');
    expect(s.get().home).not.toBeNull();
  });

  it('the automatic retries stop at one a minute', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(busy());
    await booted(p);
    // 3 + 6 + 12 + 24 + 48 = 93 s, then every 60 s.
    await vi.advanceTimersByTimeAsync(93_000);
    expect(p.calls.fetchHome).toBe(6);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(p.calls.fetchHome).toBe(6);
    await vi.advanceTimersByTimeAsync(1000);
    expect(p.calls.fetchHome).toBe(7);
  });

  it('Try again on the busy screen goes at once and cancels the timer', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(busy());
    const { s } = await booted(p);
    p.onFetch = null;
    await s.retry();
    expect(s.get().status).toBe('ready');
    const fetches = p.calls.fetchHome;
    await vi.advanceTimersByTimeAsync(10_000); // hidden: no poll, and no leftover retry
    expect(p.calls.fetchHome).toBe(fetches);
  });

  it('a busy poll keeps the home on screen with a quiet note and slows polling down', async () => {
    const p = new FakeHue();
    const s = new Store(p);
    await s.boot(); // visible: polls every 5 s
    expect(s.get().status).toBe('ready');
    p.onFetch = () => Promise.reject(busy());
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.get().status).toBe('ready');
    expect(s.get().home).not.toBeNull();
    expect(s.get().hueBusy).toBe(true);
    expect(s.get().message).toBeNull(); // no alarm toast, no error sound
    const n = p.calls.fetchHome!;
    await vi.advanceTimersByTimeAsync(9900); // the next poll waits 10 s, then 20 s
    expect(p.calls.fetchHome).toBe(n);
    await vi.advanceTimersByTimeAsync(100);
    expect(p.calls.fetchHome).toBe(n + 1);
    await vi.advanceTimersByTimeAsync(19_900);
    expect(p.calls.fetchHome).toBe(n + 1);
    p.onFetch = null;
    await vi.advanceTimersByTimeAsync(100);
    expect(p.calls.fetchHome).toBe(n + 2);
    expect(s.get().hueBusy).toBe(false);
    await vi.advanceTimersByTimeAsync(5000); // back to every 5 s
    expect(p.calls.fetchHome).toBe(n + 3);
    s.setVisible(false);
  });

  it('a stale snapshot shows the note, honours retryInSeconds and does not fail waiting commands', async () => {
    const p = new FakeHue();
    const s = new Store(p);
    await s.boot();
    p.apply = false;
    p.onFetch = async () => ({ ...structuredClone(p.home), stale: true, staleSince: '2026-12-11T21:10:00Z', retryInSeconds: 30 });
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(1500);
    expect(s.get().hueBusy).toBe(true);
    const n = p.calls.fetchHome!;
    await vi.advanceTimersByTimeAsync(29_900);
    expect(p.calls.fetchHome).toBe(n);
    expect(s.get().failed.l1).toBeUndefined(); // stale: not a reason to call the command failed
    expect(s.get().pending.l1).toBeTruthy();
    await vi.advanceTimersByTimeAsync(100);
    expect(p.calls.fetchHome).toBe(n + 1);
    s.setVisible(false);
  });

  it('a busy scene recall tells the owner it did not happen', async () => {
    const p = new FakeHue();
    const s = new Store(p);
    await s.boot();
    p.recallHueScene = () => Promise.reject(busy());
    await s.recallHueScene('s1');
    expect(s.get().status).toBe('ready');
    expect(s.get().hueBusy).toBe(true);
    expect(s.get().message).toBe('Hue is busy. Try that scene again in a moment.');
    s.setVisible(false);
  });

  it('polls wait 1.5 s while a command waits to be confirmed', async () => {
    const p = new FakeHue();
    const s = new Store(p);
    await s.boot();
    p.apply = false;
    s.toggleLight('l1');
    const n = p.calls.fetchHome!;
    await vi.advanceTimersByTimeAsync(1400);
    expect(p.calls.fetchHome).toBe(n);
    await vi.advanceTimersByTimeAsync(100);
    expect(p.calls.fetchHome).toBe(n + 1);
    s.setVisible(false);
  });
});
