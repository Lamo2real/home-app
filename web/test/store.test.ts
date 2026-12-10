import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoProvider } from '../src/providers/demo';
import { Store } from '../src/state/store';

describe('store: never pretend', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  async function ready(p = new DemoProvider([100, 100])) {
    const s = new Store(p);
    s.setVisible(false); // no polling loop; we drive refresh by hand
    await settle(s.boot());
    return { s, p };
  }
  // The demo bridge answers through timers; let them run.
  async function settle<T>(work: Promise<T>) {
    await vi.advanceTimersByTimeAsync(100);
    return work;
  }

  it('shows pending until the lamp reports the change, then clears', async () => {
    const { s } = await ready();
    const id = s.get().home!.lights.find((l) => !l.on)!.id;
    s.toggleLight(id);
    expect(s.get().pending[id]).toBeTruthy();
    expect(s.light(id)!.on).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    await settle(s.refresh());
    expect(s.get().pending[id]).toBeUndefined();
    expect(s.light(id)!.on).toBe(true);
  });

  it('marks a light that never answers as unreachable after 4 s', async () => {
    const { s, p } = await ready();
    const id = s.get().home!.lights[0]!.id;
    p.setReachable(id, false);
    s.toggleLight(id);
    await vi.advanceTimersByTimeAsync(4500);
    await settle(s.refresh());
    expect(s.get().pending[id]).toBeUndefined();
    expect(s.get().failed[id]).toBe('unreachable');
  });

  it('every built-in scene lands on every light', async () => {
    const { s } = await ready();
    for (const scene of s.scenes) {
      s.applyScene(scene.id);
      await vi.advanceTimersByTimeAsync(200);
      await settle(s.refresh());
      expect(Object.keys(s.get().pending), scene.id).toHaveLength(0);
      expect(Object.keys(s.get().failed), scene.id).toHaveLength(0);
    }
  });
});
