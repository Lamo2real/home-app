// The number pad (src/ui/parts/NumberPad.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NumberPad, padValue, type NumberPadProps } from '../src/ui/parts/NumberPad';
import { memoryStorage } from './fake-provider';
import { draw, named, press, undraw } from './react';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

async function pad(p: Partial<NumberPadProps> = {}) {
  const props = { kind: 'warm' as const, value: 2700, name: 'Living', onStep: vi.fn(), onDone: vi.fn(), onBack: vi.fn(), ...p };
  const el = await draw(createElement(NumberPad, props));
  return { el, ...props, onStep: props.onStep as ReturnType<typeof vi.fn>, onDone: props.onDone as ReturnType<typeof vi.fn>, onBack: props.onBack as ReturnType<typeof vi.fn> };
}
const big = (el: Element) => el.querySelector('.number-big')!.textContent;
const line = (el: Element) => el.querySelector('.number-line')!.textContent;
const type = async (el: Element, digits: string) => { for (const d of digits) await press(named(el, d)); };
const key = async (k: string, on: EventTarget = document.body) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  await act(async () => { on.dispatchEvent(e); });
  return e;
};

describe('typing a number', () => {
  it('says what it is, the word and the ends', async () => {
    const { el } = await pad({ value: 4000 });
    expect(el.querySelector('h3')!.textContent).toBe('How warm, exactly?');
    expect(el.querySelector('.number-name')!.textContent).toBe('Living');
    expect(big(el)).toBe('4000 K');
    expect(el.querySelector('.number-word')!.textContent).toBe('Soft white');
    expect(line(el)).toBe('From 2000 (orange) to 6500 (blue-white).');
  });

  it('the first digit replaces the number; Done sends it and goes back', async () => {
    const { el, onDone, onBack } = await pad();
    await type(el, '3');
    expect(big(el)).toBe('3 K');
    await type(el, '1509');
    expect(big(el)).toBe('3150 K');
    await press(named(el, 'Done'));
    expect(onDone).toHaveBeenCalledWith(3150);
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('past an end: the end is sent and said, and the pad stays until Done again', async () => {
    const { el, onDone, onBack } = await pad();
    await type(el, '900');
    await press(named(el, 'Done'));
    expect(onDone).toHaveBeenCalledWith(2000);
    expect(onBack).not.toHaveBeenCalled();
    expect(line(el)).toBe('2000 K is the warmest.');
    expect(big(el)).toBe('2000 K');
    await press(named(el, 'Done'));
    expect(onDone).toHaveBeenCalledOnce();
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('a number left as it was, or all erased, is not sent', async () => {
    const { el, onDone, onBack } = await pad({ kind: 'bright', value: 42 });
    await press(named(el, 'Done'));
    for (let i = 0; i < 3; i++) await press(named(el, 'Erase'));
    expect(big(el)).toBe('–');
    await press(named(el, 'Done'));
    expect(onDone).not.toHaveBeenCalled();
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('− and + change the lamps at once, inside the ends', async () => {
    const { el, onStep } = await pad({ kind: 'bright', value: 98 });
    await press(named(el, '+ 5'));
    await press(named(el, '− 5'));
    expect(onStep.mock.calls).toEqual([[100], [95]]);
    expect(big(el)).toBe('95 %');
  });

  it('a lamp’s own range', async () => {
    const { el, onDone } = await pad({ range: [2200, 6500] });
    expect(line(el)).toBe('From 2200 (orange) to 6500 (blue-white).');
    await type(el, '2000');
    await press(named(el, 'Done'));
    expect(onDone).toHaveBeenCalledWith(2200);
    expect(line(el)).toBe('2200 K is the warmest.');
  });

  it('a timer’s and a time’s own number is sent as it is', async () => {
    const timer = await pad({ kind: 'minutes', value: 30 });
    await press(named(timer.el, 'Done'));
    expect(timer.onDone).toHaveBeenCalledWith(30);
    await undraw();
    const time = await pad({ kind: 'time', value: 7 * 60 });
    expect(big(time.el)).toBe('07:00');
    await type(time.el, '2030');
    expect(big(time.el)).toBe('20:30');
    await press(named(time.el, 'Done'));
    expect(time.onDone).toHaveBeenCalledWith(20 * 60 + 30);
  });

  it('knows the ends of each kind', () => {
    expect(padValue('bright', '0')).toEqual({ value: 1, said: '1 % is the lowest.' });
    expect(padValue('bright', '35')).toEqual({ value: 35, said: null });
    expect(padValue('warm', '9999')).toEqual({ value: 6500, said: '6500 K is the coolest.' });
    expect(padValue('minutes', '999')).toEqual({ value: 720, said: '720 minutes is the longest.' });
    expect(padValue('time', '730')).toEqual({ value: 450, said: null });
    expect(padValue('time', '2575')).toEqual({ value: 23 * 60 + 59, said: 'There is no such time. This is 23:59.' });
  });

  it('reads one or two digits of a time as the hour, and shows it while typing', async () => {
    expect(padValue('time', '7')).toEqual({ value: 7 * 60, said: null });
    expect(padValue('time', '21')).toEqual({ value: 21 * 60, said: null });
    expect(padValue('time', '0')).toEqual({ value: 0, said: null });
    expect(padValue('time', '45')).toEqual({ value: 23 * 60, said: 'There is no such time. This is 23:00.' });
    const { el, onDone } = await pad({ kind: 'time', value: 6 * 60 + 40 });
    expect(line(el)).toBe('Type 7 for 07:00, or 730 for 07:30.');
    await type(el, '7');
    expect(big(el)).toBe('07:00');
    await press(named(el, 'Done'));
    expect(onDone).toHaveBeenCalledWith(7 * 60);
  });

  it('clears an untouched time whole on Erase', async () => {
    const { el } = await pad({ kind: 'time', value: 7 * 60 });
    await press(named(el, 'Erase'));
    expect(big(el)).toBe('–');
  });

  it('a computer’s keys type too, and the panel behind hears none of them', async () => {
    const behind = vi.fn();
    window.addEventListener('keydown', behind);
    const { el, onDone, onBack } = await pad();
    for (const k of ['4', '1', '0', '0', 'Backspace', '0']) await key(k);
    expect(big(el)).toBe('4100 K');
    await key('ArrowRight');
    await key('Enter');
    expect(onDone).toHaveBeenCalledWith(4100);
    await key('5');
    await key('Escape');
    expect(onDone).toHaveBeenCalledOnce();
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(behind).not.toHaveBeenCalled();
    // Return on a key reached with Tab is that key’s own press, not Done.
    expect((await key('Enter', named(el, '7'))).defaultPrevented).toBe(false);
    expect(onDone).toHaveBeenCalledOnce();
    window.removeEventListener('keydown', behind);
  });
});
