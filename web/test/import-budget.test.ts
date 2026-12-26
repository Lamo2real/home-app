import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  importErrorText, isNoScan, nextUtcMidnight, outOfReads, outOfReadsText, resetTimeText, SCAN_KEY, scanKeeper, waitForJob,
  type ImportApi, type ImportInfo, type Job, type Scan,
} from '../src/lib/layoutImport';
import { hasCode, ProviderError } from '../src/providers/types';

const hhmm = (d: Date) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const scan = (id: string): Scan => ({ id, createdAt: '', planReads: 0, roomReads: 0, photos: 0, plans: 0, usage: { inputTokens: 0, outputTokens: 0, calls: 0 } });

describe('the daily AI-read budget, in plain words', () => {
  const now = new Date('2026-12-11T15:30:00Z');

  it('resets at the next UTC midnight, shown in this device time', () => {
    expect(nextUtcMidnight(now).toISOString()).toBe('2026-12-12T00:00:00.000Z');
    expect(resetTimeText('2026-12-12T00:00:00.000Z', now)).toBe(hhmm(new Date('2026-12-12T00:00:00Z')));
    // A missing, broken or past reset time from the API: the next UTC midnight instead.
    for (const bad of [undefined, null, 'nonsense', '2026-12-10T00:00:00.000Z']) {
      expect(resetTimeText(bad, now)).toBe(hhmm(new Date('2026-12-12T00:00:00Z')));
    }
  });

  it('says when more come', () => {
    expect(outOfReadsText('2026-12-12T00:00:00.000Z', now)).toMatch(/^You've used today's AI reads\. More at \d\d:\d\d\.$/);
    expect(importErrorText({ code: 'daily_limit', message: 'server words' }, { resetAt: '2099-01-01T00:00:00.000Z' }))
      .toBe(`You've used today's AI reads. More at ${hhmm(new Date('2099-01-01T00:00:00Z'))}.`);
  });

  it('knows when the reads are used up', () => {
    const info = (today: number): ImportInfo => ({
      aiConnected: true, aiReadsToday: today, costHint: '', underlay: null,
      limits: { aiReadsPerDay: 40, planReadsPerScan: 3, roomReadsPerScan: 30, photosPerScan: 200, plansPerScan: 3, photosPerRoomRead: 20, maxUploadBytes: 1 },
    });
    expect(outOfReads(null)).toBe(false);
    expect(outOfReads(info(39))).toBe(false);
    expect(outOfReads(info(40))).toBe(true);
  });

  it('says why a read failed, for every job error code', () => {
    const codes = ['ai_not_connected', 'ai_unreadable', 'ai_timeout', 'ai_busy', 'ai_unavailable', 'bad_photo',
      'worker_unavailable', 'worker_timeout', 'internal_error'];
    const texts = codes.map((code) => importErrorText({ code, message: 'Server text.' }));
    expect(new Set(texts).size).toBe(codes.length); // each its own sentence
    expect(texts).not.toContain('Server text.');
    expect(importErrorText({ code: 'ai_timeout' })).toBe('The AI took too long to answer. Try again.');
    expect(importErrorText({ code: 'worker_timeout' })).toBe('Reading stopped before it finished. Try again.');
    expect(importErrorText({ code: 'something_new', message: 'Its own words.' })).toBe('Its own words.');
    // no_photo means more than one thing (a job's missing picture, a room photo gone on another device): the API's words.
    expect(importErrorText({ code: 'no_photo', message: 'That photo is not there any more.' })).toBe('That photo is not there any more.');
    expect(importErrorText({ code: 'no_photo' })).toBe('A picture did not finish uploading. Add it again.');
  });
});

describe('one scan per tab', () => {
  beforeEach(() => sessionStorage.clear());

  it('tells API error codes apart', () => {
    expect(hasCode({ code: 'photo_limit' }, 'photo_limit')).toBe(true);
    expect(hasCode({ code: 'room_read_limit' }, 'photo_limit')).toBe(false);
    expect(hasCode(null, 'photo_limit')).toBe(false);
    expect(isNoScan({ code: 'no_scan' })).toBe(true);
  });

  it('makes one scan, even when asked twice at once, and keeps it for the tab', async () => {
    const createScan = vi.fn(async () => scan('s_abc'));
    const keeper = scanKeeper({ createScan });
    expect(await Promise.all([keeper.get(), keeper.get()])).toEqual(['s_abc', 's_abc']);
    expect(createScan).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(SCAN_KEY)).toBe('s_abc');
    // Coming back to the page: the same scan, no new one.
    const again = scanKeeper({ createScan });
    expect(await again.get()).toBe('s_abc');
    expect(createScan).toHaveBeenCalledTimes(1);
  });

  it('makes a new one only after forget, and only for the scan that was forgotten', async () => {
    let n = 0;
    const createScan = vi.fn(async () => scan(`s_${++n}`));
    const keeper = scanKeeper({ createScan });
    expect(await keeper.get()).toBe('s_1');
    keeper.forget('s_other'); // a stale forget does nothing
    expect(await keeper.get()).toBe('s_1');
    keeper.forget('s_1');
    expect(sessionStorage.getItem(SCAN_KEY)).toBeNull();
    expect(await keeper.get()).toBe('s_2');
    expect(createScan).toHaveBeenCalledTimes(2);
  });

  it('ignores a stored value that is not a scan id, and a failed create can be tried again', async () => {
    sessionStorage.setItem(SCAN_KEY, '<script>');
    const createScan = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(scan('s_ok'));
    const keeper = scanKeeper({ createScan });
    await expect(keeper.get()).rejects.toThrow('offline');
    expect(await keeper.get()).toBe('s_ok');
  });

  it('knows the API saying the scan is gone', () => {
    expect(isNoScan({ code: 'no_scan' })).toBe(true);
    expect(isNoScan({ code: 'no_photo' })).toBe(false);
    expect(isNoScan(null)).toBe(false);
  });
});

describe('waiting for a read', () => {
  const job = (status: Job['status']): Job => ({
    id: 'j', scanId: 's', type: 'room', status, createdAt: '', updatedAt: '', result: null, error: null,
  } as unknown as Job);

  it('keeps waiting for a slow read the worker still finishes (6 minutes), and gives up only after the API would', async () => {
    vi.useFakeTimers();
    try {
      const start = Date.now();
      const api = { job: async () => job(Date.now() - start >= 6 * 60_000 ? 'done' : 'running') } as unknown as ImportApi;
      const slow = waitForJob(api, job('queued'));
      await vi.advanceTimersByTimeAsync(6 * 60_000 + 2000);
      expect((await slow).status).toBe('done');

      const never = { job: async () => job('running') } as unknown as ImportApi;
      const stuck = waitForJob(never, job('queued'));
      let settled = false;
      const caught = stuck.catch((e: { code?: string }) => e.code).finally(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(11 * 60_000);
      expect(settled).toBe(false); // the API has not given up on it yet
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(await caught).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['no internet', () => Promise.reject(new ProviderError('network', 'No connection.'))],
    ['a sign-in that could not be checked', () => Promise.reject(new ProviderError('auth_unavailable', 'Later.'))],
    ['a busy server', () => Promise.reject(new ProviderError('http_429', 'Busy.', 429))],
    ['a server in trouble', () => Promise.reject(new ProviderError('http_503', 'Down.', 503))],
    ['a check that is never answered', () => new Promise<never>(() => {})],
  ])('one check lost to %s does not throw the read away', async (_, lost) => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const api = { job: () => { n += 1; return n === 3 ? lost() : Promise.resolve(job(n >= 5 ? 'done' : 'running')); } } as unknown as ImportApi;
      const read = waitForJob(api, job('queued'));
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await read).status).toBe('done');
      expect(n).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a real answer still ends the wait at once: the job is gone, or the session is over', async () => {
    for (const e of [new ProviderError('no_job', 'Gone.', 404), new ProviderError('signed_out', 'Sign in again.', 401)]) {
      const check = vi.fn().mockRejectedValue(e);
      await expect(waitForJob({ job: check } as unknown as ImportApi, job('queued'), { everyMs: 1 })).rejects.toBe(e);
      expect(check).toHaveBeenCalledTimes(1);
    }
  });

  it('with no internet for good, it gives up at the time limit', async () => {
    const api = { job: () => Promise.reject(new ProviderError('network', 'No connection.')) } as unknown as ImportApi;
    await expect(waitForJob(api, job('queued'), { everyMs: 1, timeoutMs: 20 })).rejects.toMatchObject({ code: 'timeout' });
  });

  it('stopped by the person while a check is on its way: a late answer changes nothing', async () => {
    const ctl = new AbortController();
    const api = { job: async () => { ctl.abort(); return job('done'); } } as unknown as ImportApi;
    await expect(waitForJob(api, job('queued'), { everyMs: 1, signal: ctl.signal })).rejects.toMatchObject({ code: 'cancelled' });
  });
});
