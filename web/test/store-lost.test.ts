// Requests that never answer (src/lib/timeout.ts): the lamps on screen must not stay frozen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeState } from '../../shared/contract';
import { ProviderError } from '../src/providers/types';
import { deferred, FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('a poll that never answers', () => {
  it('is given up on when the app comes back, and a late answer to it is not listened to', async () => {
    const p = new FakeHue();
    p.home = hueHome([light('l1', { on: true, brightness: 50 })]);
    const s = await bootStore(p);
    const lost = deferred<HomeState>();
    p.onFetch = () => lost.promise;
    void s.refresh();
    p.onFetch = null;
    p.home.lights[0]!.on = false;
    await vi.advanceTimersByTimeAsync(5000);
    s.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.light('l1')!.on).toBe(false);
    lost.resolve(hueHome([light('l1', { on: true, brightness: 50 })]));
    await vi.advanceTimersByTimeAsync(0);
    expect(s.light('l1')!.on).toBe(false);
  });

  it('a young one is shared, not asked for twice', async () => {
    const p = new FakeHue();
    const s = await bootStore(p);
    p.onFetch = () => new Promise(() => {});
    void s.refresh();
    const asked = p.calls.fetchHome!;
    s.setVisible(true);
    s.setOnline(true);
    expect(p.calls.fetchHome).toBe(asked);
  });
});

it('a command that ran out of time fails its lamp like a lost connection', async () => {
  const p = new FakeHue();
  const s = await bootStore(p);
  p.onSend = async () => { throw new ProviderError('timeout', 'This is taking too long. Try again.'); };
  s.toggleLight('l1');
  await vi.advanceTimersByTimeAsync(0);
  expect(s.get().failed.l1).toBe('offline');
});
