// When loading the home fails or Hue is busy (docs/HUE.md, CONTRACT.md §7 and v1.6): plain words, and polls that wait as long as the API asks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/providers/types';
import { errorText, MESSAGE_MS } from '../src/state/store';
import { FakeHue } from './fake-provider';
import { bootStore } from './helpers';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('when the home does not load', () => {
  it('says what is wrong in plain words, never a status number', async () => {
    const p = new FakeHue();
    p.onFetch = () => Promise.reject(new ProviderError('hue_unavailable', 'Hue answered 502.', 502));
    const s = await bootStore(p);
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
    const s = await bootStore(p);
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

describe('a message can be read', () => {
  const full = () => Promise.reject(new ProviderError('too_many_scenes', 'You can keep at most 100 modes. Delete one first.', 409));
  const down = () => Promise.reject(new ProviderError('network', 'No connection. Check your internet and try again.'));

  it('the next good poll leaves it, a failed one does not take its place, and it goes by itself', async () => {
    const p = new FakeHue();
    const s = await bootStore(p);
    p.onSaveScene = full;
    await s.saveCustomScene(s.captureScene('One more', null));
    await s.refresh();
    expect(s.get().message).toMatch(/at most 100 modes/);
    p.onFetch = down;
    await s.refresh();
    expect(s.get().message).toMatch(/at most 100 modes/);
    p.onFetch = null;
    await vi.advanceTimersByTimeAsync(MESSAGE_MS);
    expect(s.get().message).toBeNull();
  });

  it('what a failed poll said stands until a poll works again', async () => {
    const p = new FakeHue();
    const s = await bootStore(p);
    p.onFetch = down;
    await s.refresh();
    await vi.advanceTimersByTimeAsync(MESSAGE_MS * 2);
    expect(s.get().message).toMatch(/No connection/);
    p.onFetch = null;
    await s.refresh();
    expect(s.get().message).toBeNull();
  });
});

describe('without Hue connected', () => {
  it('something that fails is said on the page: the page is not taken away', async () => {
    const p = new FakeHue();
    p.linked = false;
    const s = await bootStore(p);
    expect(s.get().status).toBe('unlinked');
    for (const status of [0, 429, 503]) {
      p.onDeleteScene = () => Promise.reject(new ProviderError(status ? `http_${status}` : 'network', 'x', status));
      await s.deleteCustomScene('a');
      expect(s.get().status).toBe('unlinked');
      expect(s.get().message).toBeTruthy();
    }
  });
});

it('the error screen tries again by itself when the internet is back', async () => {
  const p = new FakeHue();
  p.onFetch = () => Promise.reject(new ProviderError('network', 'No connection.'));
  const s = await bootStore(p);
  expect(s.get().status).toBe('error');
  p.onFetch = null;
  s.setOnline(false);
  expect(s.get().status).toBe('error');
  s.setOnline(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(s.get().status).toBe('ready');
});

it('what a poll said goes when Hue is then disconnected', async () => {
  const p = new FakeHue();
  const s = await bootStore(p);
  p.onFetch = () => Promise.reject(new ProviderError('hue_unavailable', 'x', 502));
  await s.refresh();
  expect(s.get().message).toMatch(/Bridge isn’t answering/);
  p.onFetch = () => Promise.reject(new ProviderError('hue_not_linked', 'x', 409));
  await s.refresh();
  expect(s.get()).toMatchObject({ status: 'unlinked', message: null });
});
