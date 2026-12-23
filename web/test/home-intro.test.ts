import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { House } from '../src/engine';
import { resetHomeShowForTests, SETTLE_MS } from '../src/lib/home-show';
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
  const house = { view: 'building', settleOutside: vi.fn((ms: number) => ms), on: vi.fn(() => () => {}), tour } as unknown as House;
  const onDone = vi.fn();
  act(() => root.render(createElement(StrictMode, null, createElement(HomeIntro, { house, quality: 'high', onDone }))));
  return { tour, onDone };
}
const press = (key: string) => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });

describe('the opening of Home, mounted twice', () => {
  it('goes on to the fly-in once the building has settled', () => {
    const { tour, onDone } = open();
    expect(tour.show).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(SETTLE_MS); });
    expect(tour.start).toHaveBeenCalledTimes(1);
    expect(tour.show.mock.calls.map(([shot]) => shot)).toEqual([{ kind: 'plan' }]);
    expect(onDone).not.toHaveBeenCalled();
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
