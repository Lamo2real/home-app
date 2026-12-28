// One lamp's panel and its pages (src/ui/Inspector.tsx, src/ui/lamp/).
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Device, Light, LightCommand } from '../../shared/contract';
import type { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { BLINK_REST_MS, Inspector } from '../src/ui/Inspector';
import { powerSetting } from '../src/ui/lamp/PowerUp';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

const MODES = ['interpolated_palette', 'segmented_palette'] as const;
const full = (extra: Partial<Light> = {}) => light('l1', {
  name: 'TV strip', deviceId: 'd1', supports: { dimming: true, ct: true, color: true }, mirekRange: [153, 454], on: true, brightness: 50,
  effects: ['candle', 'fire', 'strobe'], effect: null, gradient: { points: [], mode: 'interpolated_palette', modes: [...MODES], maxPoints: 3 },
  powerUp: { preset: 'safety' }, ...extra,
});
const DEVICE: Device = {
  id: 'd1', name: 'TV strip', category: 'light', archetype: 'hue_lightstrip', roomId: 'r1', lightIds: ['l1'], productName: 'Strip', modelId: 'M-1',
  manufacturer: 'Demo', firmware: '1.2.3', zigbeeAddress: '00:00:00:00:00:00:00:01',
};

let p: FakeHue, store: Store, el: HTMLElement, closed: number;
let sent: LightCommand[];

async function open(lamp: Light = full()) {
  p = new FakeHue();
  p.home = hueHome([lamp, light('l2', { powerUp: { preset: 'safety' } })]);
  p.devices = [structuredClone(DEVICE)];
  sent = [];
  p.onSend = async (c) => { sent.push(...c); p.applyNow(c); return c.map((x) => ({ target: x.target, ok: true })); };
  store = await bootStore(p);
  el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(Inspector, { lightId: 'l1', onClose: () => { closed++; } })));
}
const wait = (ms = 250) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const key = (name: string | RegExp) => named(el, name);
const tap = async (name: string | RegExp) => { await press(key(name)); await wait(); };
const has = (name: string) => [...el.querySelectorAll('button')].some((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name);

beforeEach(() => {
  closed = 0;
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
});
afterEach(async () => { await undraw(); store.setVisible(false); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('the panel', () => {
  it('how bright, how warm and a colour, each one press, said for Undo', async () => {
    await open();
    expect([...el.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['How bright?', 'How warm?', 'Colour']);
    await tap('Bright 70 %');
    expect(sent.at(-1)).toMatchObject({ brightness: 70, on: true });
    expect(undoNote()!.text).toBe('TV strip is 70 % bright.');
    await tap('Candle 2200 K');
    expect(sent.at(-1)!.mirek).toBe(454);
    await tap('Red');
    expect(sent.at(-1)!.xy).toEqual({ x: 0.68, y: 0.31 });
    expect(undoNote()!.text).toBe('TV strip is red.');
    expect(el.querySelector('.light-why')!.textContent).toBe('This lamp goes down to 2200 K.');
  });

  it('a lamp offers only what it can: white, no blink extras, and says so', async () => {
    await open(light('l1', { name: 'Hall', on: true, brightness: 30 }));
    expect([...el.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['How bright?', 'How warm?']);
    expect(el.textContent).toContain('This lamp only does white.');
    expect(has('Moving light')).toBe(false);
    expect(has('Stripes')).toBe(false);
    expect(has('Blink it')).toBe(true);
    await tap('More');
    expect(el.textContent).not.toContain('After a power cut');
    expect(el.textContent).not.toContain('Forget this lamp');
    expect(has('Put a scene on this lamp')).toBe(true);
  });

  it('a typed warmth goes to the lamp, inside its own range', async () => {
    await open();
    await press(el.querySelectorAll('.light-value')[1]!);
    expect(el.textContent).toContain('How warm, exactly?');
    for (const d of '3150') await press(key(d));
    await tap('Done');
    expect(sent.at(-1)!.mirek).toBe(317);
    expect(el.textContent).toContain('3150 K');
  });

  it('blinks once, and waits before it can blink again', async () => {
    await open();
    await press(key('Blink it'));
    await press(key('Blink it'));
    await wait();
    expect(sent.filter((c) => c.alert)).toEqual([{ target: { type: 'light', id: 'l1' }, alert: 'breathe' }]);
    expect(el.textContent).toContain('Watch the lamp');
    expect(BLINK_REST_MS).toBeGreaterThanOrEqual(2000);
  });

  it('a lamp that does not answer is greyed, with what to do', async () => {
    await open(full({ reachable: false }));
    expect(el.textContent).toContain('Not responding. Check that the lamp has power.');
    expect((key('Blink it')).disabled).toBe(true);
    await press(key('What can I do?'));
    expect(el.querySelectorAll('.help-steps li')).toHaveLength(3);
    await press(key('Back'));
    expect(el.querySelector('.help-steps')).toBeNull();
  });
});

describe('moving light', () => {
  it('only the gentle effects the lamp has, and None; a speed once one runs', async () => {
    await open(full({ effectColour: true }));  // only such a lamp takes a speed
    await press(key('Moving light'));
    expect([...el.querySelectorAll('.effect-tile')].map((b) => b.textContent)).toEqual(['None', 'Candle', 'Fireplace']);
    expect(el.textContent).not.toContain('strobe');
    expect(key('Slow').disabled).toBe(true);
    await tap('Candle');
    expect(sent.at(-1)!.effect).toEqual({ name: 'candle', speed: 0.5 });
    await tap('Slow');
    expect(sent.at(-1)!.effect).toEqual({ name: 'candle', speed: 0.2 });
    await tap('None');
    expect(sent.at(-1)!.effect).toEqual({ name: 'no_effect' });
  });

  it('a lamp that takes no speed has no Speed keys, and is sent the name only', async () => {
    await open();
    await press(key('Moving light'));
    expect(el.textContent).not.toContain('Speed');
    expect(el.textContent).not.toContain('Pick a moving light first.');
    await tap('Candle');
    expect(sent.at(-1)!.effect).toEqual({ name: 'candle' });
  });

  it('Esc goes back to the panel before it closes it', async () => {
    await open();
    await press(key('Moving light'));
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(el.querySelector('.effect-tiles')).toBeNull();
    expect(closed).toBe(0);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(closed).toBe(1);
  });
});

describe('stripes', () => {
  it('sends nothing until something is changed; then colours, more and a kind', async () => {
    await open();
    await press(key('Stripes'));
    await wait();
    expect(sent).toEqual([]);
    expect(el.querySelectorAll('.stripe-dot')).toHaveLength(2);
    expect([...el.querySelectorAll('.stripe-style')].map((b) => b.textContent)).toEqual(['Linear', 'Segmented']);
    await press(key(/^Colour 2/));
    await tap('Green');
    expect(sent.at(-1)!.gradient!.points[1]).toEqual({ x: 0.21, y: 0.65 });
    await tap('One more');
    expect(sent.at(-1)!.gradient!.points).toHaveLength(3);
    expect(key('One more').disabled).toBe(true);
    await tap('Segmented');
    expect(sent.at(-1)!.gradient!.mode).toBe('segmented_palette');
    await tap('Back to white');
    expect(sent.at(-1)!.mirek).toBe(370);
    expect(el.querySelector('.stripe-bar')).toBeNull();
  });
});

describe('More', () => {
  it('renames, picks a picture and tells about the lamp', async () => {
    await open();
    await tap('More');
    expect(el.textContent).toContain('Strip (M-1)');
    expect(el.textContent).toContain('1.2.3');
    const input = el.querySelector<HTMLInputElement>('.lamp-name input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Film light');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await tap('Save');
    await tap('Ceiling');
    expect(p.writes).toEqual([['changeDevice', 'd1', { name: 'Film light' }], ['changeDevice', 'd1', { archetype: 'ceiling_round' }]]);
  });

  it('after a power cut: one lamp, then all of them', async () => {
    await open();
    await tap('More');
    await tap('Like before the cut');
    expect(p.writes.at(-1)).toEqual(['setPowerUp', ['l1'], { preset: 'powerfail' }]);
    await tap('My own light');
    expect(p.writes.at(-1)).toEqual(['setPowerUp', ['l1'], { preset: 'custom', on: 'on', brightness: 50, mirek: 366 }]);
    await tap('All lamps too');
    expect(p.writes.at(-1)![1]).toEqual(['l1', 'l2']);
    expect(el.textContent).toContain('Saved for all lamps.');
  });

  it('forgetting asks first', async () => {
    await open();
    await tap('More');
    await press(key('Forget this lamp'));
    expect(document.body.textContent).toContain('Forget TV strip?');
    await press(named(document.body, 'Keep it'));
    expect(p.writes).toEqual([]);
    await press(key('Forget this lamp'));
    await press(named(document.body, 'Yes, forget it'));
    await wait();
    expect(p.writes).toEqual([['deleteDevice', 'd1']]);
    expect(closed).toBe(1);
  });

  it('puts a scene on this lamp alone', async () => {
    await open();
    await tap('More');
    await press(key('Put a scene on this lamp'));
    await tap(/Reading|Relax|Night/);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((c) => c.target.id === 'l1')).toBe(true);
  });
});

it('“My own light” keeps the colour of a coloured lamp', () => {
  expect(powerSetting('custom', light('a', { colorMode: 'xy', xy: { x: 0.2, y: 0.2 }, mirek: null, brightness: 33 })))
    .toEqual({ preset: 'custom', on: 'on', brightness: 33, xy: { x: 0.2, y: 0.2 } });
  expect(powerSetting('safety', light('a'))).toEqual({ preset: 'safety' });
});
