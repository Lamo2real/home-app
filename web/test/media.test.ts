import { afterEach, expect, it, vi } from 'vitest';
import { lowEnd } from '../src/ui/media';

afterEach(() => vi.unstubAllGlobals());

/** src/ui/media.ts: Safari says 4 cores on every iPhone, so an iPhone is never taken for a slow phone. */
it('an iPhone gets the full look; a phone with fewer than four cores the cheaper one, a computer never', () => {
  const on = (phone: boolean, cores: number | undefined) => {
    vi.stubGlobal('matchMedia', () => ({ matches: phone }));
    vi.stubGlobal('navigator', { hardwareConcurrency: cores });
    return lowEnd();
  };
  expect(on(true, 4)).toBe(false);
  expect(on(true, 8)).toBe(false);
  expect(on(true, undefined)).toBe(false);
  expect(on(true, 2)).toBe(true);
  expect(on(false, 2)).toBe(false);
});
