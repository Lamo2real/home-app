import { afterEach, describe, expect, it, vi } from 'vitest';
import { createImportApi } from '../src/lib/layoutImport';
import { createSnapApi, SNAP_KEY, takeSnapCode } from '../src/lib/phone-pairing';
import { createPhotoAttempts } from '../src/lib/photo-attempt';
import { API_TIMEOUT_MS, isTimeout, PUT_TIMEOUT_MS, timed } from '../src/lib/timeout';

/** docs/LAYOUT-IMPORT.md "Phone camera": coming back to the photo tour from another app. */
const CODE = 'AbCdEfGhIjKlMnOpQrSt_-';
/** A fetch that never answers (iOS stopped the page half way), but stops when its signal fires. */
const hanging = (seen: AbortSignal[] = []) => vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
  if (init?.signal) { seen.push(init.signal); init.signal.addEventListener('abort', () => reject(new Error('aborted'))); }
}));

/** jsdom's Blob reads through FileReader, which waits on timers: a blob that answers at once. */
const bytes = (n: number) => Object.assign(new Blob([new Uint8Array(n)]), { arrayBuffer: async () => new Uint8Array(n).buffer });

afterEach(() => { vi.useRealTimers(); });

describe('time limits', () => {
  it('gives up at the limit, even when the work never listens, and clears its timer', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const p = timed(1000, (s) => { signal = s; return new Promise<never>(() => {}); });
    const caught = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(999);
    expect(signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isTimeout(await caught)).toBe(true);
    expect(signal!.aborted).toBe(true);
    await expect(timed(1000, async () => 7)).resolves.toBe(7);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the phone's calls stop after 15 s and the photo's bytes after 30 s", async () => {
    vi.useFakeTimers();
    const seen: AbortSignal[] = [];
    const api = createSnapApi('/api', CODE, hanging(seen) as unknown as typeof fetch);
    const s = api.session().catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS);
    expect(isTimeout(await s)).toBe(true);
    expect(seen[0]!.aborted).toBe(true);

    // The link comes back at once; the PUT to S3 hangs.
    const f = vi.fn((url: string, init?: RequestInit) => url.endsWith('/snap/uploads')
      ? Promise.resolve(new Response(JSON.stringify({ upload: { photoId: 'p_1', method: 'PUT', url: 'https://b/x', headers: {} } })))
      : hanging(seen)(url, init));
    const send = createSnapApi('/api', CODE, f as unknown as typeof fetch).sendPhoto(bytes(2), { room: 0, shot: 0 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(PUT_TIMEOUT_MS - 1);
    expect(f).toHaveBeenCalledTimes(2);
    let settled = false;
    void send.then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(isTimeout(await send)).toBe(true);
  });

  it("the computer's upload link and bytes have the same limits", async () => {
    vi.useFakeTimers();
    const request = vi.fn((_m: string, _p: string, _b?: unknown, o?: { signal?: AbortSignal }) => new Promise<never>((_, reject) => {
      o?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const api = createImportApi({ request: request as never }, hanging() as unknown as typeof fetch);
    const links = api.uploadUrls('s_1', [{ kind: 'photo', bytes: 2 }]).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(API_TIMEOUT_MS);
    expect(isTimeout(await links)).toBe(true);
    expect(request.mock.calls[0]![3]!.signal!.aborted).toBe(true);
    const put = api.upload({ photoId: 'p', kind: 'photo', method: 'PUT', url: 'https://b/x', headers: {} } as never, bytes(1)).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(PUT_TIMEOUT_MS);
    expect(isTimeout(await put)).toBe(true);
  });
});

describe('a photo saving while the page was away', () => {
  it('is given up when the page comes back, and its late result is dropped', () => {
    const a = createPhotoAttempts();
    const one = a.start();
    a.hidden();
    expect(a.back()).toBe(true); // "That photo didn't save. Take it again."
    expect(a.busy).toBe(false);
    expect(a.end(one)).toBe(false); // the old upload finishing later changes nothing
  });

  it('is kept when the page was not away while it saved', () => {
    const a = createPhotoAttempts();
    a.hidden(); // the camera itself, before any photo was saving
    const one = a.start();
    expect(a.back()).toBe(false);
    expect(a.busy).toBe(true);
    expect(a.end(one)).toBe(true);
    expect(a.back()).toBe(false);
  });

  it('a new photo replaces an older one still saving', () => {
    const a = createPhotoAttempts();
    const one = a.start();
    const two = a.start();
    expect(a.end(one)).toBe(false);
    expect(a.end(two)).toBe(true);
  });
});

describe('the code is kept for this tab', () => {
  const store = (throws = false) => {
    const m = new Map<string, string>();
    return { m, getItem: (k: string) => { if (throws) throw new Error('off'); return m.get(k) ?? null; }, setItem: (k: string, v: string) => { if (throws) throw new Error('off'); m.set(k, v); } };
  };
  it('a reload (no # any more) goes on with the kept code', () => {
    const s = store();
    expect(takeSnapCode({ hash: `#${CODE}` }, s, () => {})).toBe(CODE);
    expect(s.m.get(SNAP_KEY)).toBe(CODE);
    expect(takeSnapCode({ hash: '' }, s, () => {})).toBe(CODE);
  });
  it('works for this load when storage is off', () => {
    expect(takeSnapCode({ hash: `#${CODE}` }, store(true), () => {})).toBe(CODE);
    expect(takeSnapCode({ hash: '' }, store(true), () => {})).toBeNull();
  });
});

describe('a photo given up that saved after all', () => {
  it('counts once, unless a newer photo was started', () => {
    const a = createPhotoAttempts();
    const one = a.start();
    a.hidden();
    a.back();
    expect(a.end(one)).toBe(false);
    expect(a.late(one)).toBe(true);
    expect(a.late(one)).toBe(false);
    const two = a.start();
    a.hidden();
    a.back();
    a.start(); // a newer photo
    expect(a.late(two)).toBe(false);
  });
});
