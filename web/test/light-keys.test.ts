// "How bright?" and "How warm?" (src/ui/parts/light-keys.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrightBlock, WarmBlock, warmNote, WHITE_ONLY, type BrightBlockProps, type WarmBlockProps } from '../src/ui/parts/light-keys';
import { memoryStorage, light } from './fake-provider';
import { draw, named, press, slide, undraw } from './react';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(async () => { await undraw(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const bright = (p: Partial<BrightBlockProps> = {}) => ({ value: 40, onKey: vi.fn(), onSlide: vi.fn(), onType: vi.fn(), ...p });
const warm = (p: Partial<WarmBlockProps> = {}) => ({ kelvin: 2700, onKey: vi.fn(), onSlide: vi.fn(), onType: vi.fn(), ...p });
const pressed = (el: Element) => [...el.querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent);
const slider = (el: Element) => el.querySelector<HTMLInputElement>('input[type="range"]')!;

describe('How bright?', () => {
  it('has four keys with a word and a number, and the one that matches is blue', async () => {
    const p = bright();
    const el = await draw(createElement(BrightBlock, p));
    expect(el.querySelector('h3')!.textContent).toBe('How bright?');
    expect([...el.querySelectorAll('.light-key')].map((b) => b.textContent)).toEqual(['Tiny 10 %', 'Low 40 %', 'Bright 70 %', 'Full 100 %']);
    expect(pressed(el)).toEqual(['Low 40 %']);
    await press(named(el, 'Bright 70 %'));
    expect(p.onKey).toHaveBeenCalledWith(70);
    await press(named(el, '40 %, type a number'));
    expect(p.onType).toHaveBeenCalledOnce();
    expect(slider(el).getAttribute('aria-label')).toBe('Brightness');
  });

  it('a mixed room has no blue key and shows the mean; all off says Off', async () => {
    const el = await draw(createElement(BrightBlock, bright({ mixed: true, label: 'Living brightness' })));
    expect(pressed(el)).toEqual([]);
    expect(el.querySelector('.light-value')!.textContent!.trim()).toBe('40 %');
    expect(slider(el).getAttribute('aria-label')).toBe('Living brightness');
    await draw(createElement(BrightBlock, bright({ off: true })));
    expect(pressed(el)).toEqual([]);
    expect(el.querySelector('.light-value')!.textContent!.trim()).toBe('Off');
  });

  it('the number follows the hand, then the lamps’ own stands again', async () => {
    vi.useFakeTimers();
    const p = bright();
    const el = await draw(createElement(BrightBlock, p));
    await slide(slider(el), 71);
    expect(p.onSlide).toHaveBeenCalledWith(71);
    expect(pressed(el)).toEqual(['Bright 70 %']);
    await act(async () => { slider(el).dispatchEvent(new Event('pointerup', { bubbles: true })); await vi.advanceTimersByTimeAsync(900); });
    expect(pressed(el)).toEqual(['Low 40 %']);
  });

  it('greys out with the reason in words', async () => {
    const el = await draw(createElement(BrightBlock, bright({ disabled: true, why: 'These lamps only switch on and off.' })));
    expect([...el.querySelectorAll<HTMLButtonElement>('button, input')].every((x) => x.disabled)).toBe(true);
    const group = el.querySelector('[role="group"]')!;
    expect(el.querySelector(`[id="${group.getAttribute('aria-describedby')}"]`)!.textContent).toBe('These lamps only switch on and off.');
  });
});

describe('How warm?', () => {
  it('has Candle, Warm, Soft and Cool; 50 K from a key is that key', async () => {
    const p = warm({ kelvin: 2740 });
    const el = await draw(createElement(WarmBlock, p));
    expect([...el.querySelectorAll('.light-key')].map((b) => b.textContent)).toEqual(['Candle 2200 K', 'Warm 2700 K', 'Soft 4000 K', 'Cool 5500 K']);
    expect(pressed(el)).toEqual(['Warm 2700 K']);
    expect(slider(el).getAttribute('aria-label')).toBe('Colour temperature');
    expect(slider(el).getAttribute('aria-valuetext')).toBe('Warm white, 2740 K');
    expect([slider(el).min, slider(el).max, slider(el).step]).toEqual(['2000', '6500', '50']);
    await press(named(el, 'Cool 5500 K'));
    expect(p.onKey).toHaveBeenCalledWith(5500);
  });

  it('a colour has no blue key; a lamp keeps its own range and the number asked for', async () => {
    const el = await draw(createElement(WarmBlock, warm({ colour: true })));
    expect(pressed(el)).toEqual([]);
    expect(el.querySelector('.light-value')!.textContent!.trim()).toBe('Colour');
    await draw(createElement(WarmBlock, warm({ kelvin: 2000, range: [2200, 6500] })));
    expect(slider(el).value).toBe('2200');
    expect(el.querySelector('.light-value')!.textContent!.trim()).toBe('2000 K');
  });

  it('says where lamps stop, only when it is true', () => {
    const low = light('a', { mirekRange: [153, 454] }), all = light('b'), plain = light('c', { supports: { dimming: true, ct: false, color: false } });
    expect(warmNote([all])).toBeNull();
    expect(warmNote([all, low])).toBe('Some lamps stop at 2200 K.');
    expect(warmNote([low], true)).toBe('This lamp goes down to 2200 K.');
    expect(warmNote([plain])).toBe(WHITE_ONLY);
    expect(warmNote([plain, all])).toBeNull();
    expect(warmNote([])).toBeNull();
  });
});
