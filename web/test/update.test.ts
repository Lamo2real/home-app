import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RELOAD_GUARD_MS, SNOOZE_KEY, SNOOZE_MS, applyUpdate, checkForUpdates, getUpdateSnapshot, isSnoozed, makeSnooze,
  mayReload, readSnooze, resetUpdatesForTests, snoozeUpdate, startUpdates,
} from '../src/lib/update';

const T0 = Date.UTC(2026, 11, 10, 12);

describe('snooze (Later)', () => {
  it('holds for 6 hours for the same version in the same launch', () => {
    const s = makeSnooze('v2', T0, 'launch-a');
    expect(s.until).toBe(T0 + SNOOZE_MS);
    expect(SNOOZE_MS).toBe(6 * 60 * 60 * 1000);
    expect(isSnoozed(s, 'v2', T0 + 1000, 'launch-a')).toBe(true);
    expect(isSnoozed(s, 'v2', T0 + SNOOZE_MS, 'launch-a')).toBe(false);
  });
  it('comes back on the next launch, or for a newer version', () => {
    const s = makeSnooze('v2', T0, 'launch-a');
    expect(isSnoozed(s, 'v2', T0 + 1000, 'launch-b')).toBe(false);
    expect(isSnoozed(s, 'v3', T0 + 1000, 'launch-a')).toBe(false);
    expect(isSnoozed(null, 'v2', T0, 'launch-a')).toBe(false);
  });
  it('reads what it stored', () => {
    expect(readSnooze(JSON.stringify(makeSnooze('v2', T0, 'x')))).toEqual({ version: 'v2', until: T0 + SNOOZE_MS, launch: 'x' });
    expect(readSnooze('nope')).toBeNull();
    expect(readSnooze(null)).toBeNull();
  });
});

describe('reload-loop guard', () => {
  it('reloads once, not again moments later', () => {
    expect(mayReload(null, T0)).toBe(true);
    expect(mayReload(T0, T0 + 1000)).toBe(false);
    expect(mayReload(T0, T0 + RELOAD_GUARD_MS + 1)).toBe(true);
    expect(mayReload(T0 + 5000, T0)).toBe(true); // clock went back
    expect(mayReload(Number.NaN, T0)).toBe(true);
  });
});

// ---------- the store, with a fake service worker ----------

type Listener = (e?: unknown) => void;
class Emitter {
  private m = new Map<string, Set<Listener>>();
  addEventListener(t: string, l: Listener) { if (!this.m.has(t)) this.m.set(t, new Set()); this.m.get(t)!.add(l); }
  removeEventListener(t: string, l: Listener) { this.m.get(t)?.delete(l); }
  emit(t: string, e?: unknown) { this.m.get(t)?.forEach((l) => l(e)); }
}
class FakeWorker extends Emitter {
  state = 'installed';
  messages: unknown[] = [];
  constructor(private version = 'v2') { super(); }
  postMessage(msg: { type: string }, ports?: MessagePort[]) {
    this.messages.push(msg);
    if (msg.type === 'GET_VERSION') ports?.[0]?.postMessage({ version: this.version });
  }
}
class FakeReg extends Emitter {
  waiting: FakeWorker | null = null;
  installing: FakeWorker | null = null;
  update = vi.fn(async () => {});
}
class FakeContainer extends Emitter {
  controller: object | null = {};
  reg = new FakeReg();
  register = vi.fn(async () => this.reg);
}

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear(),
  };
}

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };

describe('update store', () => {
  let reload: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    resetUpdatesForTests();
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('sessionStorage', memoryStorage());
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
  });
  afterEach(() => { vi.unstubAllGlobals(); resetUpdatesForTests(); });

  it('a worker already waiting at launch shows the pop-up', async () => {
    const c = new FakeContainer();
    c.reg.waiting = new FakeWorker('v2');
    startUpdates(c as unknown as ServiceWorkerContainer);
    await vi.waitFor(() => expect(getUpdateSnapshot()).toMatchObject({ available: true, version: 'v2' }));
  });

  it('the very first install (no controller) shows nothing', async () => {
    const c = new FakeContainer();
    c.controller = null;
    c.reg.waiting = new FakeWorker();
    startUpdates(c as unknown as ServiceWorkerContainer);
    await flush();
    expect(getUpdateSnapshot().available).toBe(false);
  });

  it('updatefound → installed while a controller exists shows the pop-up', async () => {
    const c = new FakeContainer();
    startUpdates(c as unknown as ServiceWorkerContainer);
    await flush();
    const w = new FakeWorker('v3');
    w.state = 'installing';
    c.reg.installing = w;
    c.reg.emit('updatefound');
    w.state = 'installed';
    w.emit('statechange');
    await vi.waitFor(() => expect(getUpdateSnapshot()).toMatchObject({ available: true, version: 'v3' }));
  });

  it('Later hides it and stores the snooze for that version', async () => {
    const c = new FakeContainer();
    c.reg.waiting = new FakeWorker('v2');
    startUpdates(c as unknown as ServiceWorkerContainer);
    await vi.waitFor(() => expect(getUpdateSnapshot().version).toBe('v2'));
    snoozeUpdate(Date.now());
    expect(getUpdateSnapshot().available).toBe(false);
    expect(JSON.parse(localStorage.getItem(SNOOZE_KEY)!)).toMatchObject({ version: 'v2' });
  });

  it('Update now posts SKIP_WAITING and reloads once on controllerchange', async () => {
    const c = new FakeContainer();
    const w = new FakeWorker('v2');
    c.reg.waiting = w;
    startUpdates(c as unknown as ServiceWorkerContainer);
    await vi.waitFor(() => expect(getUpdateSnapshot().available).toBe(true));
    expect(applyUpdate()).toBe(true);
    expect(w.messages).toContainEqual({ type: 'SKIP_WAITING' });
    c.emit('controllerchange');
    c.emit('controllerchange');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a controllerchange nobody asked for does not reload', async () => {
    const c = new FakeContainer();
    startUpdates(c as unknown as ServiceWorkerContainer);
    await flush();
    c.emit('controllerchange');
    expect(reload).not.toHaveBeenCalled();
  });

  it('Check for updates: "latest" with nothing new, "available" (even if snoozed) when one is waiting', async () => {
    const c = new FakeContainer();
    startUpdates(c as unknown as ServiceWorkerContainer);
    await flush();
    await expect(checkForUpdates()).resolves.toBe('latest');
    expect(c.reg.update).toHaveBeenCalled();
    c.reg.waiting = new FakeWorker('v2');
    await expect(checkForUpdates()).resolves.toBe('available');
    await vi.waitFor(() => expect(getUpdateSnapshot().version).toBe('v2'));
    snoozeUpdate(Date.now());
    expect(getUpdateSnapshot().available).toBe(false);
    await expect(checkForUpdates()).resolves.toBe('available');
    expect(getUpdateSnapshot().available).toBe(true);
  });

  it('stays hidden until the worker says its version, so an early Later cannot store "unknown"', async () => {
    const c = new FakeContainer();
    const w = new FakeWorker('v2');
    let answer: ((v: unknown) => void) | null = null;
    w.postMessage = (msg: { type: string }, ports?: MessagePort[]) => {
      w.messages.push(msg);
      if (msg.type === 'GET_VERSION') answer = () => ports?.[0]?.postMessage({ version: 'v2' });
    };
    c.reg.waiting = w;
    startUpdates(c as unknown as ServiceWorkerContainer);
    await flush();
    expect(getUpdateSnapshot()).toMatchObject({ waiting: true, available: false, version: null });
    snoozeUpdate(Date.now());
    expect(localStorage.getItem(SNOOZE_KEY)).toBeNull();
    answer!(null);
    await vi.waitFor(() => expect(getUpdateSnapshot()).toMatchObject({ available: true, version: 'v2' }));
    snoozeUpdate(Date.now());
    expect(getUpdateSnapshot().available).toBe(false);
    expect(JSON.parse(localStorage.getItem(SNOOZE_KEY)!)).toMatchObject({ version: 'v2' });
  });

  it('after another window updated, Update now here reloads onto the new version', async () => {
    const c = new FakeContainer();
    const w = new FakeWorker('v2');
    c.reg.waiting = w;
    startUpdates(c as unknown as ServiceWorkerContainer);
    await vi.waitFor(() => expect(getUpdateSnapshot().available).toBe(true));
    // The other window pressed Update now: the worker took over, and this window was not asked.
    w.state = 'activated';
    c.reg.waiting = null;
    c.emit('controllerchange');
    expect(reload).not.toHaveBeenCalled(); // never reload under the owner's hands
    expect(getUpdateSnapshot().available).toBe(true); // still on the old build: keep offering
    expect(applyUpdate()).toBe(true);
    expect(w.messages).not.toContainEqual({ type: 'SKIP_WAITING' });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('Check for updates says "failed" when offline or with no service worker, never "latest"', async () => {
    await expect(checkForUpdates()).resolves.toBe('failed');
    const c = new FakeContainer();
    c.reg.update.mockRejectedValue(new TypeError('Failed to fetch'));
    startUpdates(c as unknown as ServiceWorkerContainer);
    await flush();
    await expect(checkForUpdates()).resolves.toBe('failed');
    // A version already waiting is still shown, offline or not.
    c.reg.waiting = new FakeWorker('v2');
    await expect(checkForUpdates()).resolves.toBe('available');
  });

  it('checks again when Lumen comes back to the foreground', async () => {
    const c = new FakeContainer();
    startUpdates(c as unknown as ServiceWorkerContainer);
    await flush();
    c.reg.update.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(c.reg.update).toHaveBeenCalled();
  });
});
