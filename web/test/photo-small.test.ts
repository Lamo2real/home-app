import { describe, expect, it } from 'vitest';
import { smallWidth } from '../src/lib/photo-small';

/** docs/LOOK.md "Photographs": a picture shown small comes at about the size it is shown. */
describe('smallWidth', () => {
  it('a small key or card: the next size up, never one too small for its mount', () => {
    expect(smallWidth(52, 38, 1.5, 1080)).toBe(120);
    expect(smallWidth(104, 76, 1.5, 1080)).toBe(120);
    expect(smallWidth(241, 161, 1.5, 1080)).toBe(270);
    // A mount taller than the picture cuts its sides off: the height decides.
    expect(smallWidth(200, 200, 1.5, 1080)).toBe(400);
  });
  it('shown nearly as large as it is, or not shown at all: the picture itself', () => {
    expect(smallWidth(1040, 650, 1.5, 1080)).toBeNull();
    expect(smallWidth(480, 320, 1.5, 560)).toBeNull();
    expect(smallWidth(0, 0, 1.5, 1080)).toBeNull();
  });
});
