// Any colour (src/ui/lamp/ColourWheel.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ColourWheel, pointSpot, spotRgb, spotXy, xySpot } from '../src/ui/lamp/ColourWheel';
import { memoryStorage } from './fake-provider';
import { draw, undraw } from './react';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(async () => { await undraw(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('red at three o’clock, green a third of the way round, white in the middle', () => {
  expect(spotRgb({ h: 0, s: 1 })).toEqual([1, 0, 0]);
  expect(spotRgb({ h: 120, s: 1 })).toEqual([0, 1, 0]);
  expect(spotRgb({ h: 240, s: 1 })).toEqual([0, 0, 1]);
  expect(spotRgb({ h: 77, s: 0 })).toEqual([1, 1, 1]);
  expect(pointSpot(0, 1)).toEqual({ h: 90, s: 1 });
  expect(pointSpot(-2, 0)).toEqual({ h: 180, s: 1 });
  const back = xySpot(spotXy({ h: 200, s: 0.9 }));
  expect(Math.abs(back.h - 200)).toBeLessThan(8);
  expect(xySpot(null)).toEqual({ h: 0, s: 0 });
});

it('the arrow keys move the ring and ask for that colour', async () => {
  const onPick = vi.fn();
  const el = await draw(createElement(ColourWheel, { value: null, onPick }));
  const wheel = el.querySelector<HTMLElement>('[role="slider"]')!;
  expect(wheel.getAttribute('aria-valuetext')).toBe('White');
  const key = (k: string) => act(async () => { wheel.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
  await key('ArrowRight');
  expect(onPick).toHaveBeenLastCalledWith(spotXy({ h: 8, s: 0.8 }));
  await key('ArrowDown');
  expect(onPick.mock.calls.length).toBe(2);
  await key('a');
  expect(onPick.mock.calls.length).toBe(2);
});

it('greyed, it asks for nothing', async () => {
  const onPick = vi.fn();
  const el = await draw(createElement(ColourWheel, { value: null, disabled: true, onPick }));
  const wheel = el.querySelector<HTMLElement>('[role="slider"]')!;
  await act(async () => { wheel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
  expect(onPick).not.toHaveBeenCalled();
  expect(wheel.getAttribute('aria-disabled')).toBe('true');
});
