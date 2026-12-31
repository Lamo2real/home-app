/** lib/keep-last.ts: the same question is answered from memory, any other is worked out. */
import { expect, it, vi } from 'vitest';
import { keepLast } from '../src/lib/keep-last';

it('works a thing out again only when the key or what it is of has changed', () => {
  const make = vi.fn(() => ({}));
  const keep = keepLast<object>(), plan = {}, other = {};
  const first = keep('a', plan, make);
  expect(keep('a', plan, make)).toBe(first);
  expect(make).toHaveBeenCalledTimes(1);
  expect(keep('b', plan, make)).not.toBe(first);
  keep('b', other, make);
  keep('a', plan, make);
  expect(make).toHaveBeenCalledTimes(4);
});
