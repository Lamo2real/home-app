// When loading the home fails or Hue is busy (docs/HUE.md, CONTRACT.md §7 and v1.6): plain words, and polls that wait as long as the API asks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/providers/types';
import { errorText, Store } from '../src/state/store';
import { FakeHue } from './fake-provider';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('when the home does not load', () => {
  it('says what is wrong in plain words, never a status number', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(new ProviderError('hue_unavailable', 'Hue answered 502.', 502));
    const s = new Store(p);
    s.setVisible(false);
    await s.boot();
    expect(s.get().status).toBe('error');
    expect(s.get().message).toBe('Your Hue Bridge isn’t answering. Check it has power and internet, then try again.');
  });

  it('turns gateway errors and stray exceptions into sentences', () => {
    expect(errorText(new ProviderError('http_503', 'Request failed (503).', 503))).toBe('Lumen isn’t answering right now. Try again in a moment.');
    expect(errorText(new ProviderError('internal_error', 'Traceback…', 500))).toBe('Lumen isn’t answering right now. Try again in a moment.');
    expect(errorText(new ProviderError('http_413', 'Request failed (413).', 413))).toBe('Something went wrong. Try again.');
    expect(errorText(new TypeError('x is undefined'))).toBe('Something went wrong. Try again.');
    // The API's own messages are already plain sentences.
    expect(errorText(new ProviderError('network', 'No connection. Check your internet and try again.'))).toBe('No connection. Check your internet and try again.');
  });
});

describe('while Hue is busy', () => {
  async function busyStore(retryInSeconds: number) {
    const p = new FakeHue();
    p.home = { ...p.home, stale: true, retryInSeconds };
    const s = new Store(p);
    s.setVisible(false);
    await s.boot();
    await s.refresh(); // a stale answer: the polls slow down
    s.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    p.calls.fetchHome = 0;
    return { s, p };
  }

  it('waits as long as the API says, also past a minute', async () => {
    const { p } = await busyStore(300);
    await vi.advanceTimersByTimeAsync(299_000);
    expect(p.calls.fetchHome ?? 0).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(p.calls.fetchHome).toBe(1);
  });

  it('never waits longer than the 5-minute back-off, whatever the API says', async () => {
    const { p } = await busyStore(86_400);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(p.calls.fetchHome).toBe(1);
  });
});
