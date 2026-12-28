// Several lamps at once (src/ui/lamp/MultiColour.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LightCommand } from '../../shared/contract';
import type { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { askTargets, MultiColour, REST_MS } from '../src/ui/lamp/MultiColour';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, slide, undraw } from './react';

const colour = light('c', { name: 'Arc', supports: { dimming: true, ct: true, color: true }, on: true, brightness: 80 });
const white = light('w', { name: 'Bedside', mirekRange: [153, 454], on: true, brightness: 20 });
const gone = light('x', { name: 'Gone', reachable: false });

let p: FakeHue, store: Store, el: HTMLElement, closed: number, sent: LightCommand[][];
const wait = (ms = 250) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const tap = async (name: string | RegExp) => { await press(named(el, name)); await wait(); };

beforeEach(async () => {
  closed = 0;
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
  p = new FakeHue();
  p.home = hueHome([colour, white, gone].map((l) => structuredClone(l)));
  sent = [];
  p.onSend = async (c) => { sent.push(c); p.applyNow(c); return c.map((x) => ({ target: x.target, ok: true })); };
  store = await bootStore(p);
  el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(MultiColour, { groupId: 'r1', onClose: () => { closed++; } })));
});
afterEach(async () => { await undraw(); store.setVisible(false); vi.unstubAllGlobals(); });

describe('several lamps', () => {
  it('tick, next, then one press for all of them', async () => {
    expect(named(el, 'Next').disabled).toBe(true);
    expect(el.textContent).toContain('Tick at least 1 lamp.');
    expect([...el.querySelectorAll('[role="checkbox"]')].map((b) => (b as HTMLButtonElement).disabled)).toEqual([false, false, true]);
    await tap('Tick all');
    await tap('Next: set 2 lamps');
    expect(el.textContent).toContain('2 lamps');
    expect(el.textContent).toContain('Only 1 of these 2 lamps can show colour.');
    await tap('Low 40 %');
    expect(sent.at(-1)!.flatMap((c) => c.brightness)).toContain(40);
    expect(undoNote()!.text).toBe('2 lamps are 40 % bright.');
    await tap('Candle 2200 K');
    expect(store.get().pending.w?.target.mirek ?? p.home.lights[1]!.mirek).toBe(454);
    await tap('Blue');
    await wait(REST_MS + 100);
    expect(undoNote()!.text).toBe('1 lamp is blue.');
    await press(named(el, 'Back'));
    await press(named(el, 'Back'));
    expect(closed).toBe(1);
  });

  it('a dragged slider is sent once the hand rests, and Undo goes back to before the drag', async () => {
    await tap('Tick all');
    await tap('Next: set 2 lamps');
    const slider = el.querySelector<HTMLInputElement>('input[aria-label="Brightness"]')!;
    for (const v of [50, 60, 70]) await slide(slider, v);
    expect(sent).toEqual([]);
    await wait(REST_MS + 150);
    expect(sent).toHaveLength(1);
    await act(async () => store.undoLamps());
    await wait();
    expect([p.home.lights[0]!.brightness, p.home.lights[1]!.brightness]).toEqual([80, 20]);
  });
});

it('a lamp is asked only for what it can do', () => {
  const plug = light('p', { supports: { dimming: false, ct: false, color: false } });
  const moving = light('m', { supports: { dimming: true, ct: true, color: true }, effect: { name: 'candle' }, effects: ['candle'] });
  expect(askTargets([colour, white, gone, plug], { brightness: 40 })).toEqual({ c: { on: true, brightness: 40 }, w: { on: true, brightness: 40 } });
  expect(askTargets([colour, white, plug], { xy: { x: 0.2, y: 0.2 } })).toEqual({ c: { on: true, xy: { x: 0.2, y: 0.2 } } });
  expect(askTargets([white], { kelvin: 2000 })).toEqual({ w: { on: true, mirek: 454 } });
  expect(askTargets([moving], { kelvin: 2700 }).m).toEqual({ on: true, mirek: 370, effect: { name: 'no_effect' } });
});
