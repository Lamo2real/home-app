// A room's light, Keep this and a new button (src/ui/room/RoomSheet.tsx, KeepSheet.tsx, NewButton.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { pointSpot, spotXy } from '../src/ui/lamp/ColourWheel';
import { NewButton } from '../src/ui/room/NewButton';
import { RoomSheet } from '../src/ui/room/RoomSheet';
import { dropUndoNote, resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { resetAskedForTests } from '../src/lib/buttons';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
  resetAskedForTests();
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

async function booted(lamps = [light('l1', { on: true, brightness: 80 }), light('l2', { on: true, brightness: 80 })]) {
  const p = new FakeHue();
  p.home = hueHome(lamps);
  const s = await bootStore(p);
  await s.prefs.load();
  return s;
}
type Booted = Awaited<ReturnType<typeof booted>>;
const of = (s: Booted, node: ReturnType<typeof createElement>) => draw(createElement(StoreContext.Provider, { value: s }, node));

it('sets the whole group with one press and says what it did', async () => {
  const s = await booted();
  const spy = vi.spyOn(s, 'setGroup');
  const el = await of(s, createElement(RoomSheet, { groupId: 'r1', variant: 'page' }));
  await press(named(el, /^Low/));
  expect(spy).toHaveBeenLastCalledWith('r1', { brightness: 40 }, { slide: false });
  expect(undoNote()?.text).toBe('Living is 40 % bright.');
  await press(named(el, /^Warm/));
  expect(spy).toHaveBeenLastCalledWith('r1', { kelvin: 2700 }, { slide: false });
  expect(undoNote()?.text).toBe('Living is 2700 K.');
});

it('greys out what these lamps can’t do, with the reason', async () => {
  const s = await booted([light('l1', { on: true, brightness: 50 })]);
  const el = await of(s, createElement(RoomSheet, { groupId: 'r1', variant: 'page' }));
  expect(named(el, 'Colour').disabled).toBe(true);
  expect(el.textContent).toContain('These lamps only do white.');
});

it('keeps the light as a button in two presses', async () => {
  const s = await booted();
  const el = await of(s, createElement(RoomSheet, { groupId: 'r1', variant: 'page' }));
  await press(named(el, /^Keep this/));
  expect(el.querySelector('input')!.value).toBe('Living 80 % 2730 K');
  await press(named(el, 'Save'));
  const made = s.get().prefs.shortcuts.at(-1)!;
  expect(made).toMatchObject({ pinned: true, action: { type: 'set', groupId: 'r1', on: true, brightness: 80 } });
  expect(undoNote()?.text).toBe('Button saved.');
  await act(async () => undoNote()!.undo!());
  expect(s.get().prefs.shortcuts.some((x) => x.id === made.id)).toBe(false);
});

it('offers “Put on my phone” only for the light just kept, and never brings it back', async () => {
  const s = await booted();
  const el = await of(s, createElement(RoomSheet, { groupId: 'r1', variant: 'page' }));
  const keys = () => [...el.querySelectorAll('.room-light-keys button')].map((b) => b.textContent!.trim());
  await press(named(el, /^Keep this/));
  await press(named(el, 'Save'));
  expect(keys()).toEqual(['Colour', 'Put on my phone']);
  await new Promise((r) => setTimeout(r, 120));
  await press(named(el, /^Low/));
  expect(keys()).toEqual(['Colour', 'Keep this']);
  await act(async () => dropUndoNote()); // the Undo bar goes after 10 s, on Undo and on a tab change
  expect(keys()).toEqual(['Colour', 'Keep this']);

  await press(named(el, /^Keep this/));
  await press(named(el, 'Save'));
  await act(async () => { undoNote()!.undo!(); dropUndoNote(); }); // Undo on “Button saved.”
  expect(keys()).toEqual(['Colour', 'Keep this']);
});

it('starts a new button by asking which room', async () => {
  const s = await booted();
  const closed = vi.fn();
  await of(s, createElement(NewButton, { onClose: closed }));
  const sheet = document.querySelector('[role="dialog"]')!;
  expect(sheet.getAttribute('aria-label')).toBe('New button');
  expect(sheet.textContent).toContain('Which room?');
  await press(named(sheet, 'Living'));
  expect(sheet.textContent).toContain('Set the light, then press Keep this.');
  await press(named(sheet, /^Keep this/));
  await press(named(sheet, 'Save'));
  expect(closed).toHaveBeenCalled();
});

it('sends a drag on the colour wheel as a slider: one group command a second, the last colour, one Undo', async () => {
  vi.useFakeTimers();
  try {
    const colour = (id: string) => light(id, { on: true, brightness: 80, supports: { dimming: true, ct: true, color: true } });
    const s = await booted([colour('l1'), colour('l2')]);
    const send = vi.spyOn((s as unknown as { provider: FakeHue }).provider, 'send');
    const el = await of(s, createElement(RoomSheet, { groupId: 'r1', variant: 'page' }));
    await press(named(el, 'Colour'));
    await press(named(el, 'Any colour'));
    const wheel = el.querySelector<HTMLElement>('[role="slider"][aria-label="Colour wheel"]')!;
    wheel.getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 240 }) as DOMRect;
    const pointer = (type: string, x: number) => act(async () => {
      wheel.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 120 }));
    });
    await pointer('pointerdown', 130);
    for (let x = 135; x <= 230; x += 5) {
      await pointer('pointermove', x);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    }
    await pointer('pointerup', 230);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    // Twenty moves in two seconds: the first at once, then one a second, the last colour last.
    expect(send.mock.calls.length).toBeLessThanOrEqual(3);
    expect(send.mock.calls.at(-1)![0]).toEqual([expect.objectContaining({ target: { type: 'grouped_light', id: 'g1' }, xy: spotXy(pointSpot((230 / 240) * 2 - 1, 0)) })]);
    await act(async () => { s.undoLamps(); await vi.advanceTimersByTimeAsync(3000); await s.refresh(); });
    expect([s.light('l1')!.xy, s.light('l1')!.mirek]).toEqual([null, 366]);
  } finally {
    vi.useRealTimers();
  }
});
