/** What shows while you walk (docs/WALK.md "Lamps", "The small map", "Walk settings", "A game controller"; src/ui/Walk.tsx), and outside on the street ("Outside"). */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { House } from '../src/engine';
import * as footsteps from '../src/lib/footsteps';
import { resetSoundForTests, setSoundSettings } from '../src/lib/sound';
import { PAD } from '../src/lib/walk-pad';
import { DemoProvider } from '../src/providers/demo';
import { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { WalkHud, WalkWindowCard } from '../src/ui/Walk';
import { hueHome, light, memoryStorage } from './fake-provider';
import { hueStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = Parameters<typeof WalkHud>[0];
const LAMP = { name: 'Reading lamp', on: true, reachable: true, pending: false };
let root: Root, el: HTMLElement, store: Store, house: ReturnType<typeof fakeHouse>, coarse = false, tight = false;

/** The bits of the engine this asks for, and a way to say what it says. */
function fakeHouse() {
  const on = new Map<string, Set<(e: unknown) => void>>();
  return {
    walkMouse: { locked: false, supported: false, asking: false }, walkCamera: 'third', walkWalls: 'open' as string,
    walkSpot: { pos: [-1.5, 0.25] as [number, number], yaw: Math.PI / 2, pitch: 0, roomId: 'living' },
    on(name: string, f: (e: unknown) => void) { if (!on.has(name)) on.set(name, new Set()); on.get(name)!.add(f); return () => { on.get(name)!.delete(f); }; },
    say(name: string, e: unknown) { on.get(name)?.forEach((f) => f(e)); },
    walkUse: vi.fn(), walkMeasure: vi.fn(), walkLevel: vi.fn(), leaveWalk: vi.fn(), walkInput: vi.fn(), setWalkCamera: vi.fn(), setWalkWalls: vi.fn(),
  };
}
const draw = (p: Partial<Props> = {}) => act(async () => {
  root.render(createElement(StoreContext.Provider, { value: store }, createElement(WalkHud, { house: house as unknown as House, aim: null, coarse, stick: true, sheet: false, room: 'Living room', ...p })));
});
const button = (name: string) => [...el.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)!.startsWith(name));
const click = (b: Element | undefined) => act(async () => { (b as HTMLElement).click(); });
const press = (code: string, on: EventTarget = document.body, more: KeyboardEventInit = {}) => act(async () => { on.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, ...more })); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const words = () => el.querySelector('.walk-aim-state')?.textContent;
const map = () => el.querySelector('.walk-map');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('coarse') ? coarse : q.includes('max-width') && tight, media: q, addEventListener() {}, removeEventListener() {} }));
  resetSoundForTests();
  footsteps.resetFootstepsForTests();
  coarse = tight = false;
  const { s, p } = await hueStore(null);
  p.home = hueHome(p.stored!.fixtures.flatMap((f) => (f.hueLightId ? [light(f.hueLightId, { on: f.roomId === 'kitchen' })] : [])));
  await s.refresh?.();
  store = s;
  house = fakeHouse();
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the words under the dot', () => {
  it('say which key switches the lamp; a click only when it is right under the dot', async () => {
    await draw({ aim: LAMP });
    expect(words()).toBe('On · E or click to turn off');
    expect(el.querySelector('.walk-dot')!.getAttribute('data-aim')).toBe('true');
    await act(async () => house.say('aim', { fixtureId: 'x', near: true }));
    expect(words()).toBe('On · E to turn off');
    expect(el.querySelector('.walk-dot')!.getAttribute('data-aim')).toBe('false');
    await draw({ aim: { ...LAMP, on: false } });
    expect(words()).toBe('Off · E to turn on');
  });
  it('are only the state while it changes, and when Hue can’t reach it', async () => {
    await draw({ aim: { ...LAMP, pending: true } });
    expect(words()).toBe('Turning on…');
    await draw({ aim: { ...LAMP, reachable: false } });
    expect(words()).toBe('Can’t reach this lamp');
  });
  it('on a phone say tap, with a button by your thumb that does it; none for a lamp that can’t be reached, none on a computer', async () => {
    await draw({ aim: LAMP });
    expect(button('Turn off Reading lamp')).toBeUndefined();
    await draw({ aim: LAMP, coarse: true });
    expect(words()).toBe('On · tap to turn off');
    await click(button('Turn off Reading lamp'));
    expect(house.walkUse).toHaveBeenCalledOnce();
    await draw({ aim: { ...LAMP, reachable: false }, coarse: true });
    expect(button('Turn')).toBeUndefined();
  });
});

describe('a window tapped while walking', () => {
  const card = (s: Store) => act(async () => { root.render(createElement(StoreContext.Provider, { value: s }, createElement(WalkWindowCard, { id: 'w1', onClose() {} }))); });
  it('has the way to its photos; in the demo, which keeps none, words and no key that leads nowhere', async () => {
    await card(store);
    expect(button(' Take photos of the view')).toBeDefined();
    await card(new Store(new DemoProvider([0, 0])));
    expect([...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))).toEqual(['Close']);
    expect(el.textContent).toContain('Photos of the view need you to sign in.');
  });
});

describe('Escape on the window card', () => {
  it('closes the card alone: the walk, which hears keys on the window, never hears it', async () => {
    const onClose = vi.fn(), walk = vi.fn();
    window.addEventListener('keydown', walk);
    await act(async () => { root.render(createElement(StoreContext.Provider, { value: store }, createElement(WalkWindowCard, { id: 'w1', onClose }))); });
    await press('Escape');
    expect(onClose).toHaveBeenCalledOnce();
    expect(walk).not.toHaveBeenCalled();
    await press('KeyW');
    expect(walk).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    await press('Escape');
    expect(walk).toHaveBeenCalledTimes(2);
    window.removeEventListener('keydown', walk);
  });
});

describe('the small map', () => {
  it('on a phone the key in the top row opens the big one, and a press on it puts it away', async () => {
    const onBigMap = vi.fn();
    coarse = true;
    await draw({ coarse: true });
    expect(map()).toBeNull();
    await draw({ coarse: true, bigMap: true, onBigMap });
    expect(el.querySelector('.walk-map-box')!.getAttribute('data-big')).toBe('true');
    await click(button('Close the map'));
    expect(onBigMap).toHaveBeenCalledOnce();
  });

  it('is there on a computer: you, and the rooms that are lit; M hides it, and it stays hidden', async () => {
    await draw();
    expect(map()!.getAttribute('aria-label')).toBe('Map of your home. You are in Living room. Lights are on in Kitchen.');
    expect([...el.querySelectorAll('.walk-map-room[data-lit=true]')]).toHaveLength(1);
    // The room you are in is blue, one of them, and its name stands under it.
    expect(el.querySelectorAll('.walk-map-room[data-here]')).toHaveLength(1);
    expect(el.querySelector('.walk-map-name')!.textContent).toBe('Living room');
    expect(el.querySelector('.walk-map-you')!.getAttribute('transform')).toBe('translate(-1.500 0.250) rotate(-90.0)');
    house.walkSpot = { ...house.walkSpot, pos: [2, 1], yaw: 0 };
    house.say('anchors', {});
    expect(el.querySelector('.walk-map-you')!.getAttribute('transform')).toBe('translate(2.000 1.000) rotate(0.0)');
    // Small until it is pressed, and small again.
    expect(el.querySelector('.walk-map-box')!.getAttribute('data-big')).toBe('false');
    await click(button('Make the map bigger'));
    expect(el.querySelector('.walk-map-box')!.getAttribute('data-big')).toBe('true');
    await click(button('Make the map small'));
    expect(el.querySelector('.walk-map-box')!.getAttribute('data-big')).toBe('false');
    await press('KeyM');
    expect(map()).toBeNull();
    expect(localStorage.getItem('lumen.walkMap')).toBe('off');
    await press('KeyM', document.body, { repeat: true });
    await press('KeyM', document.body, { metaKey: true });
    const field = document.body.appendChild(document.createElement('input'));
    await press('KeyM', field);
    expect(map()).toBeNull();
    await press('KeyM');
    expect(map()).not.toBeNull();
  });
  it('waits until the hint has gone where there is little room, and on a phone until it is asked for', async () => {
    tight = true;
    await draw();
    expect(map()).toBeNull();
    await pass(6100);
    expect(map()).not.toBeNull();
    await act(async () => root.render(null));
    localStorage.clear();
    await draw({ coarse: true });
    await pass(6100);
    expect(map()).toBeNull();
    await click(button('More')); // a phone held upright: behind the one button
    await click(button('Small map'));
    expect(map()).not.toBeNull();
  });
});

describe('the hint', () => {
  it('asked for while it is still up, stays its whole 6 s from then', async () => {
    const hint = () => el.querySelector('.walk-hint');
    await draw();
    await pass(4000);
    await click(button('More'));
    await click(button('How to walk around'));
    await pass(5900);
    expect(hint()).not.toBeNull();
    await pass(200);
    expect(hint()).toBeNull();
  });
});

describe('a phone held upright', () => {
  beforeEach(() => { tight = coarse = true; });
  it('has one button, More: your eyes, the help and the settings are behind it', async () => {
    await draw({ coarse: true });
    await pass(6100);
    expect([...el.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['More']);
    await click(button('More'));
    await click(button('See through my eyes'));
    expect(house.setWalkCamera).toHaveBeenCalledWith('first');
    expect(el.querySelector('.walk-settings')).toBeNull();
    await click(button('More'));
    await click(button('How to walk around'));
    expect(el.querySelector('.walk-hint')!.textContent).toContain('Use the stick to walk');
  });
  it('the lamp’s button says what a press does', async () => {
    await draw({ aim: LAMP, coarse: true });
    expect(button('Turn off Reading lamp')!.textContent).toBe('Turn off');
    await draw({ aim: { ...LAMP, on: false }, coarse: true });
    expect(button('Turn on Reading lamp')!.textContent).toBe('Turn on');
  });
  it('the stick says what it is for until it has been pushed, on this device', async () => {
    await draw({ coarse: true });
    const stick = el.querySelector<HTMLElement>('.walk-stick')!;
    expect(stick.textContent).toBe('Push to walk');
    stick.getBoundingClientRect = () => new DOMRect(0, 0, 120, 120);
    const at = (type: string, y: number) => act(async () => { stick.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 60, clientY: y })); });
    await at('pointerdown', 60); // a touch in the middle walks nowhere: it still says so
    expect(stick.textContent).toBe('Push to walk');
    await at('pointerdown', 10);
    expect([stick.textContent, localStorage.getItem('lumen.walkStick')]).toEqual(['', 'used']);
  });
});

describe('Walk settings', () => {
  const open = async (p: Partial<Props> = {}) => { await draw(p); await pass(6100); await click(button('More')); };
  it('while the card is open no lamp is named: on a phone its name would shine through the card', async () => {
    coarse = true;
    await open({ aim: LAMP });
    expect(el.querySelector('.walk-settings')).not.toBeNull();
    expect(el.querySelector('.walk-aim')).toBeNull();
    await click(button('Close'));
    expect(words()).toBe('On · tap to turn off');
  });
  const row = (name: string) => [...el.querySelectorAll<HTMLButtonElement>('[role=switch]')].find((b) => b.textContent!.startsWith(name))!;

  it('opens with the keyboard on Close; Escape shuts it and does not leave the walk', async () => {
    await open();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    await press('Escape', document.activeElement!, { key: 'Escape' });
    window.removeEventListener('keydown', heard);
    expect([el.querySelector('.walk-settings'), heard.mock.calls.length]).toEqual([null, 0]);
  });
  it('has whose eyes and how to walk in it on a computer too, each with its key; V works while it is open', async () => {
    await open();
    expect(button('See through my eyes')!.textContent).toContain('My eyesV');
    expect(button('How to walk around')).toBeDefined();
    await press('KeyV', document.activeElement!);
    expect(house.setWalkCamera).toHaveBeenCalledWith('first');
    expect(el.querySelector('.walk-settings')).not.toBeNull();
    await press('KeyV', document.activeElement!, { metaKey: true });
    expect(house.setWalkCamera).toHaveBeenCalledOnce();
    await click(button('How to walk around'));
    expect([el.querySelector('.walk-settings'), !!el.querySelector('.walk-hint')]).toEqual([null, true]);
  });
  it('walls stop the camera instead, at once, and next time too', async () => {
    await open();
    expect(row('Walls open for you').getAttribute('aria-checked')).toBe('true');
    await click(row('Walls open for you'));
    expect(house.setWalkWalls).toHaveBeenCalledWith('solid');
    expect([row('Walls open for you').getAttribute('aria-checked'), localStorage.getItem('lumen.walkWalls')]).toEqual(['false', 'solid']);
  });
  it('each foot that comes down is heard, by its floor; the switch turns that off; with the app’s sounds off it says so', async () => {
    const step = vi.spyOn(footsteps, 'playStep');
    await open();
    house.say('step', { floor: 'tile', run: true, left: false });
    expect(step).toHaveBeenCalledWith('tile', true, false);
    await click(row('Footsteps'));
    expect([row('Footsteps').getAttribute('aria-checked'), footsteps.stepsOn()]).toEqual(['false', false]);
    await act(async () => setSoundSettings({ on: false }));
    expect(row('Footsteps').disabled).toBe(true);
    expect(row('Footsteps').textContent).toContain('All sounds are off in Settings.');
  });
  it('Escape shuts it also when the keyboard is on the page (Safari, after a press on a switch), not the walk', async () => {
    await open();
    (document.activeElement as HTMLElement).blur();
    const heard = vi.fn();
    window.addEventListener('keydown', heard);
    await press('Escape', document.body, { key: 'Escape' });
    window.removeEventListener('keydown', heard);
    expect([el.querySelector('.walk-settings'), heard.mock.calls.length]).toEqual([null, 0]);
  });
  it('a press anywhere else shuts it; a finger on the view does only that, a mouse click goes on to lock', async () => {
    const view = document.createElement('canvas'), heard = vi.fn();
    document.body.append(view);
    view.addEventListener('pointerdown', heard);
    const down = (on: Element, pointerType: string) => act(async () => { on.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true }), { pointerType })); });
    await open();
    await down(row('Footsteps'), 'touch');
    expect(el.querySelector('.walk-settings')).not.toBeNull();
    await down(view, 'touch');
    expect([el.querySelector('.walk-settings'), heard.mock.calls.length]).toEqual([null, 0]);
    await click(button('More'));
    await down(view, 'mouse');
    expect([el.querySelector('.walk-settings'), heard.mock.calls.length]).toEqual([null, 1]);
  });
  it('steps aside for a wall’s sheet', async () => {
    await open();
    await draw({ stick: false, sheet: true });
    expect(el.querySelector('.walk-settings')).toBeNull();
  });
});

describe('a game controller', () => {
  let pad: { axes: number[]; down: number[] } | null = null;
  beforeEach(() => {
    pad = null;
    // A counted function of its own, not a spy put on afterwards: putting a spy back (again, in the hook for every test)
    // would hand the made-up controller on to the tests that come next.
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: vi.fn(() => [pad && { connected: true, mapping: 'standard', axes: pad.axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pad!.down.includes(i), value: 0 })) }]) });
  });
  afterEach(() => { delete (navigator as { getGamepads?: unknown }).getGamepads; });
  const now = async (axes: number[], ...down: number[]) => { pad = { axes, down }; await pass(PAD.every + 20); };
  const REST = [0, 0, 0, 0];

  it('is asked for only once there is one; then the words name its button, and each button does its own', async () => {
    const asked = navigator.getGamepads;
    await draw({ aim: LAMP });
    await pass(1000);
    expect(asked).toHaveBeenCalledTimes(1);
    pad = { axes: REST, down: [] };
    await act(async () => { window.dispatchEvent(new Event('gamepadconnected')); });
    expect(words()).toBe('On · A to turn off');
    for (const [b, done] of [[0, house.walkUse], [2, house.walkMeasure], [11, house.walkLevel], [9, house.leaveWalk]] as const) {
      await now(REST, b);
      await now(REST);
      expect(done, String(b)).toHaveBeenCalledOnce();
    }
    await now(REST, 3);
    expect(house.setWalkCamera).toHaveBeenCalledWith('first');
    await now(REST);
    expect(map()).not.toBeNull();
    await now(REST, 8);
    expect(map()).toBeNull();
    expect(house.walkInput).toHaveBeenLastCalledWith(expect.objectContaining({ forward: 0, right: 0 }));
  });
  it('walks while its stick is pushed and lets go once; untouched it leaves the keys and the phone’s stick alone', async () => {
    pad = { axes: REST, down: [] };
    await draw();
    await pass(500);
    expect(house.walkInput).not.toHaveBeenCalled();
    await now([0, -1, 0, 0]);
    expect(house.walkInput).toHaveBeenLastCalledWith(expect.objectContaining({ forward: 1 }));
    await now(REST);
    const n = house.walkInput.mock.calls.length;
    expect(house.walkInput).toHaveBeenLastCalledWith(expect.objectContaining({ forward: 0 }));
    await pass(500);
    expect(house.walkInput).toHaveBeenCalledTimes(n);
  });
  it('LB and RB go along the scenes and A picks one; then A is the lamp’s again', async () => {
    const bar = document.body.appendChild(document.createElement('div')), picked = vi.fn();
    bar.className = 'scenebar';
    for (const name of ['Reading', 'Movie', 'Dinner']) { const b = bar.appendChild(document.createElement('button')); b.className = 'scene-chip'; b.textContent = name; b.setAttribute('aria-pressed', String(name === 'Reading')); b.onclick = () => picked(name); }
    pad = { axes: REST, down: [] };
    await draw({ aim: LAMP });
    await now(REST, 5);
    await now(REST);
    expect(document.activeElement?.textContent).toBe('Movie');
    await now(REST, 0);
    expect([picked.mock.calls, house.walkUse.mock.calls.length]).toEqual([[['Movie']], 0]);
    await now(REST);
    await now(REST, 9); // the first press of Menu only lets go of the scene
    expect([document.activeElement, house.leaveWalk.mock.calls.length]).toEqual([document.body, 0]);
    await now(REST);
    await now(REST, 0);
    expect(house.walkUse).toHaveBeenCalledOnce();
  });
  it('with the scenes folded into one button, as on a phone held upright, LB and RB open them and go on from the one that is on', async () => {
    function Folded() {
      const [open, setOpen] = useState(false);
      return createElement('div', null, createElement('button', { className: 'walk-scenes', 'aria-expanded': open, onClick: () => setOpen(!open) }, 'Scenes'),
        open && createElement('div', { className: 'scenebar' }, ['Reading', 'Movie', 'Dinner'].map((n) => createElement('button', { key: n, className: 'scene-chip', 'aria-pressed': n === 'Movie' }, n))));
    }
    const at = document.body.appendChild(document.createElement('div')), shelf = createRoot(at);
    await act(async () => shelf.render(createElement(Folded)));
    pad = { axes: REST, down: [] };
    await draw();
    await now(REST, 4);
    expect(at.querySelector('.walk-scenes')!.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.textContent).toBe('Reading');
    await now(REST);
    await now(REST, 5);
    expect(document.activeElement?.textContent).toBe('Movie');
    await act(async () => shelf.unmount());
    at.remove();
  });
});

describe('walking outside, on the street', () => {
  const hint = () => el.querySelector('.walk-hint')!.textContent;
  const START = 'Move the mouse to look around. W A S D to walk, Shift to run. V to see through your own eyes.';

  it('the words are about looking and walking only, for a finger and for each kind of mouse', async () => {
    // A mouse that is never locked turns you round at the edge of the view, and the words say so, as indoors.
    await draw({ outside: true });
    expect(hint()).toBe('Move the mouse to look. Keep it near an edge to turn round. W A S D to walk, Shift to run. V to see through your own eyes. Esc to leave.');
    house.walkMouse = { locked: true, supported: true, asking: false };
    await act(async () => house.say('walkmouse', house.walkMouse));
    expect(hint()).toBe(`${START} Esc frees the mouse; Esc again to leave.`);
    await draw({ outside: true, coarse: true });
    expect(hint()).toBe('Drag to look around. Use the stick to walk.');
  });
  it('names no lamp and has no button for one, even if the engine still says one', async () => {
    await draw({ outside: true, aim: LAMP, coarse: true });
    expect(el.querySelector('.walk-aim')).toBeNull();
    expect(button('Turn')).toBeUndefined();
    // Nothing to aim at out here: no dot in the middle of the street.
    expect(el.querySelector('.walk-dot')).toBeNull();
    expect(el.querySelector('.walk-stick')).not.toBeNull();
  });
  it('has no dot and no arrow in the middle with the mouse locked either', async () => {
    house.walkMouse = { locked: true, supported: true, asking: false };
    await draw({ outside: true });
    expect(el.querySelector('.walk-dot')).toBeNull();
  });
  it('has no small map, and M does nothing to it', async () => {
    await draw({ outside: true });
    await pass(6100);
    expect(map()).toBeNull();
    await press('KeyM');
    expect([map(), localStorage.getItem('lumen.walkMap')]).toEqual([null, null]);
    await draw({ outside: true, bigMap: true });
    expect(map()).toBeNull();
  });
  it('More has your eyes, the help and footsteps: no map and no walls', async () => {
    await draw({ outside: true });
    await pass(6100);
    await click(button('More'));
    expect([...el.querySelectorAll('[role=switch] .walk-row-name')].map((r) => r.textContent)).toEqual(['Footsteps']);
    expect(el.querySelector('.walk-settings')!.textContent).toContain('See the street as you would see it.');
    await click(button('How to walk around'));
    expect(hint()).toContain('W A S D to walk');
  });
  it('on a controller, eyes, level and Menu work; the lamp, wall and map buttons do nothing', async () => {
    let down: number[] = [];
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{ connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: 0 })) }] });
    const tap = async (b: number) => { down = [b]; await pass(PAD.every + 20); down = []; await pass(PAD.every + 20); };
    try {
      await draw({ outside: true, aim: LAMP });
      await pass(PAD.every + 20);
      for (const b of [0, 2, 8]) await tap(b);
      expect([house.walkUse.mock.calls.length, house.walkMeasure.mock.calls.length, localStorage.getItem('lumen.walkMap')]).toEqual([0, 0, null]);
      for (const b of [3, 11, 9]) await tap(b);
      expect(house.setWalkCamera).toHaveBeenCalledWith('first');
      expect([house.walkLevel.mock.calls.length, house.leaveWalk.mock.calls.length]).toEqual([1, 1]);
    } finally { delete (navigator as { getGamepads?: unknown }).getGamepads; }
  });
});
