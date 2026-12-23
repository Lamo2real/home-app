import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { House } from '../src/engine';
import { FLIGHT_MS } from '../src/lib/flight';
import { introBeats, introMs, resetHomeShowForTests, SETTLE_MS } from '../src/lib/home-show';
import { HomeIntro } from '../src/ui/HomeShow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** docs/BUILDING.md "Opening Home": the opening, as `npm run dev` runs it (StrictMode mounts every effect twice). */
let root: Root;
let el: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers();
  resetHomeShowForTests();
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => { act(() => root.unmount()); el.remove(); vi.useRealTimers(); });

function open() {
  const tour = { start: vi.fn(), show: vi.fn(), end: vi.fn() };
  const goInside = vi.fn();
  const house = { view: 'building', settleOutside: vi.fn((ms: number) => ms), goInside, on: vi.fn(() => () => {}), tour } as unknown as House;
  const onDone = vi.fn();
  act(() => root.render(createElement(StrictMode, null, createElement(HomeIntro, { house, quality: 'high', onDone }))));
  return { tour, goInside, onDone };
}
const press = (key: string) => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

describe('the opening of Home, mounted twice', () => {
  it('goes on to the fly-in once the building has settled', () => {
    const { tour, goInside, onDone } = open();
    expect(goInside).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(SETTLE_MS); });
    expect(goInside).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
    // The camera lands on Home by itself: the opening is over once, and nothing of the blueprint tour was used.
    act(() => { vi.advanceTimersByTime(FLIGHT_MS); });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(goInside).toHaveBeenCalledTimes(1);
    expect(tour.start).not.toHaveBeenCalled();
    expect(tour.show).not.toHaveBeenCalled();
  });

  it('a skip in the middle of the flight still lands on Home at once', () => {
    const { tour, onDone } = open();
    act(() => { vi.advanceTimersByTime(SETTLE_MS + 300); });
    press('Enter');
    expect(tour.end).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(FLIGHT_MS * 2); });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('a key skips to the end, once', () => {
    const { tour, onDone } = open();
    press('Shift'); // a modifier alone is a shortcut being started
    expect(onDone).not.toHaveBeenCalled();
    press('Escape');
    press('Escape');
    expect(tour.end).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe('what the opening plays', () => {
  it('settles, then flies in; nothing with Reduce motion or without a building to fly in from', () => {
    expect(introBeats({ building: true, reduced: false }).map((b) => b.kind)).toEqual(['settle', 'inside']);
    expect(introMs(introBeats({ building: true, reduced: false }))).toBe(SETTLE_MS + FLIGHT_MS);
    expect(introBeats({ building: true, reduced: true })).toEqual([]);
    expect(introBeats({ building: false, reduced: false })).toEqual([]);
  });
});
