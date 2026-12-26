/** What the screens say for an error (providers/types.ts, lib/layoutImport.ts). */
import { describe, expect, test } from 'vitest';
import { importErrorText } from '../src/lib/layoutImport';
import { shortMessage } from '../src/providers/types';

describe('a fault in the code is never read out to a person', () => {
  test.each([new TypeError('null is not an object (evaluating "all.windows")'), new SyntaxError('Unexpected token <')])('%s', (e) => {
    expect(shortMessage(e, 'Try again.')).toBe('Try again.');
    expect(importErrorText(e)).toBe('Something went wrong. Try again.');
  });
  test('a plain sentence is still shown', () => {
    expect(shortMessage(new Error('That photo is too big.'))).toBe('That photo is too big.');
  });
});
