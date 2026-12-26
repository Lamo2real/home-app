// The real client's time limits (src/lib/timeout.ts): no request may wait for ever. `fetch` is a fake; nothing leaves the test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_TIMEOUT_MS, CHANGE_TIMEOUT_MS, COMMAND_TIMEOUT_MS } from '../src/lib/timeout';
import { HueApiProvider } from '../src/providers/hue-api';

const hang = vi.fn((..._a: unknown[]) => new Promise<Response>(() => {}));

beforeEach(() => { vi.useFakeTimers(); hang.mockClear(); vi.stubGlobal('fetch', hang); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** How long `call` takes to give up, and why. */
async function givesUp(call: (p: HueApiProvider) => Promise<unknown>, token: () => Promise<string | null> = async () => 't') {
  const from = Date.now();
  let end: { code: string; after: number } | null = null;
  void call(new HueApiProvider('/api', token)).catch((e: { code: string }) => { end = { code: e.code, after: Date.now() - from }; });
  await vi.advanceTimersByTimeAsync(60_000);
  return end;
}

describe('a request that never answers', () => {
  it('ends: 15 s to read, longer for the lamps and for a save', async () => {
    for (const read of [(p: HueApiProvider) => p.me(), (p: HueApiProvider) => p.fetchHome(), (p: HueApiProvider) => p.getLayout()]) {
      expect(await givesUp(read)).toEqual({ code: 'timeout', after: API_TIMEOUT_MS });
    }
    expect(await givesUp((p) => p.send([{ target: { type: 'light', id: 'l1' }, on: false }]))).toEqual({ code: 'timeout', after: COMMAND_TIMEOUT_MS });
    expect(await givesUp((p) => p.recallHueScene('s'))).toEqual({ code: 'timeout', after: COMMAND_TIMEOUT_MS });
    expect(await givesUp((p) => p.saveLayout({} as never))).toEqual({ code: 'timeout', after: CHANGE_TIMEOUT_MS });
  });

  it('ends too when it is the sign-in check that hangs', async () => {
    expect(await givesUp((p) => p.fetchHome(), () => new Promise(() => {}))).toEqual({ code: 'timeout', after: API_TIMEOUT_MS });
  });

  it('a caller with its own limit keeps it', async () => {
    const own = new AbortController();
    expect(await givesUp((p) => p.request('POST', '/import/x', {}, { signal: own.signal }))).toBeNull();
    expect((hang.mock.calls.at(-1)![1] as RequestInit).signal).toBe(own.signal);
  });
});

it('a floor plan save goes on when the page is closed; one too large for that is sent as usual, and nothing else asks for it', async () => {
  const p = new HueApiProvider('/api', async () => 't'), last = () => (hang.mock.calls.at(-1)![1] as RequestInit).keepalive;
  for (const [name, want] of [['Home', true], ['é'.repeat(40_000), undefined]] as const) {
    void p.saveLayout({ name } as never).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toBe(want);
  }
  void p.getLayout().catch(() => undefined);
  await vi.advanceTimersByTimeAsync(0);
  expect(last()).toBeUndefined();
});
