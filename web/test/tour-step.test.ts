import { act, createElement, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { planTour } from '../src/lib/shot-planner';
import { NOT_SAVED_TEXT, TourStep } from '../src/ui/import/TourStep';

vi.mock('../src/lib/sound', () => ({ playSound: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** docs/LAYOUT-IMPORT.md "Phone camera": the photo tour itself, coming back from another app. */
const layout = demoLayout as unknown as HomeLayout;
const tour = planTour(layout);
let root: Root;
let el: HTMLElement;
beforeEach(() => { el = document.createElement('div'); document.body.append(el); root = createRoot(el); });
afterEach(() => { act(() => root.unmount()); el.remove(); });

type Given = Record<string, { url: string; photoId: string }>;
function render(p: { prepare: (b: Blob) => Promise<never> | Promise<{ blob: Blob; url: string; width: number; height: number }>; upload: () => Promise<string>; given?: Given }) {
  act(() => root.render(createElement(StrictMode, null, createElement(TourStep, {
    layout: { rooms: layout.rooms, walls: layout.walls }, tour, prepare: p.prepare as never, upload: p.upload,
    onRoomDone: () => {}, onFinish: () => {}, given: p.given,
  }))));
}
const input = () => el.querySelector('input[type=file]') as HTMLInputElement;
async function takePhoto() {
  const i = input();
  Object.defineProperty(i, 'files', { configurable: true, value: [new File([new Uint8Array(3)], 'a.jpg', { type: 'image/jpeg' })] });
  await act(async () => { i.dispatchEvent(new Event('change')); });
}
function setVisible(v: boolean) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: v ? 'visible' : 'hidden' });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}
const pic = { blob: new Blob([]), url: 'blob:x', width: 1, height: 1 };
globalThis.URL.revokeObjectURL ??= () => {};

describe('the photo tour', () => {
  it('saves one photo once, even under StrictMode (the camera input is listened to once)', async () => {
    const prepare = vi.fn(async () => pic);
    const upload = vi.fn(async () => 'p_1');
    render({ prepare, upload });
    await takePhoto();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('a hanging upload is given up on coming back, and the camera works again', async () => {
    render({ prepare: async () => pic, upload: () => new Promise<never>(() => {}) });
    await takePhoto();
    expect(input().disabled).toBe(true);
    setVisible(false);
    setVisible(true);
    expect(input().disabled).toBe(false);
    expect(el.textContent).toContain(NOT_SAVED_TEXT);
  });

  it('never says both "didn\'t save" and "saved": the API listing it takes the words back', async () => {
    const prepare = async () => pic;
    const upload = () => new Promise<never>(() => {});
    render({ prepare, upload, given: {} });
    await takePhoto();
    setVisible(false);
    setVisible(true);
    expect(el.textContent).toContain(NOT_SAVED_TEXT);
    render({ prepare, upload, given: { '0:0': { url: '', photoId: '' } } });
    expect(el.textContent).not.toContain(NOT_SAVED_TEXT);
    expect(el.textContent).toContain('This photo is saved.');
  });

  it('an upload that finishes after it was given up is kept after all', async () => {
    let finish!: (id: string) => void;
    render({ prepare: async () => pic, upload: () => new Promise<string>((r) => { finish = r; }) });
    await takePhoto();
    setVisible(false);
    setVisible(true);
    expect(el.textContent).toContain(NOT_SAVED_TEXT);
    await act(async () => { finish('p_1'); });
    expect(el.textContent).not.toContain(NOT_SAVED_TEXT);
    expect(el.querySelector('img.imp-thumb')).not.toBeNull();
  });
});

/** docs/LAYOUT-IMPORT.md "Look back, choose, save": back and forth, a room sent again only when it changed, several chosen. */
describe('the photo tour: look back, choose', () => {
  const small = tour.slice(0, 2).map((t) => ({ ...t, shots: t.shots.slice(0, 3) }));
  let n = 0;
  function renderSmall(onRoomDone: (roomId: string, ids: string[]) => void, onFinish = () => {}) {
    n = 0;
    act(() => root.render(createElement(TourStep, {
      layout: { rooms: layout.rooms, walls: layout.walls }, tour: small, prepare: async () => ({ ...pic, url: `blob:${n}` }), upload: async () => `p_${++n}`,
      onRoomDone, onFinish,
    })));
  }
  const button = (name: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name)!;
  const click = async (name: string) => { await act(async () => { button(name).click(); }); };
  const count = () => el.querySelector('.imp-tour-count')!.textContent;
  const choose = async (files: number) => {
    const i = el.querySelector('input[type=file][multiple]') as HTMLInputElement;
    Object.defineProperty(i, 'files', { configurable: true, value: Array.from({ length: files }, (_, k) => new File([new Uint8Array(3)], `${k}.jpg`, { type: 'image/jpeg' })) });
    await act(async () => { i.dispatchEvent(new Event('change', { bubbles: true })); });
  };

  it('Back goes to the shot before and into the room before; the row of squares goes to any shot', async () => {
    renderSmall(() => {});
    expect(button('Back').disabled).toBe(true);
    await takePhoto();
    await click('Next');
    expect(count()).toContain('photo 2 of 3');
    await click('Back');
    expect(count()).toContain('photo 1 of 3');
    expect(el.querySelector('img.imp-thumb')).not.toBeNull();
    await click('Photo 3, not taken yet');
    expect(count()).toContain('photo 3 of 3');
    expect(el.querySelector('[aria-current="step"]')!.getAttribute('aria-label')).toBe('Photo 3, not taken yet');
    await click('Skip this photo');
    expect(count()).toMatch(/2 of 2 · photo 1 of 3/);
    await click('Back');
    expect(count()).toMatch(/1 of 2 · photo 3 of 3/);
  });

  it('a room is sent again only when its photos changed since, and once', async () => {
    const sent: [string, string[]][] = [];
    renderSmall((id, ids) => sent.push([id, ids]));
    await takePhoto();
    await click('Next'); await click('Skip this photo'); await click('Skip this photo');
    expect(sent).toEqual([[small[0]!.roomId, ['p_1']]]);
    // Back into the sent room, only looking: leaving it again sends nothing.
    await click('Back'); await click('Back'); await click('Back');
    expect(count()).toMatch(/1 of 2 · photo 1 of 3/);
    await click('Next'); await click('Skip this photo'); await click('Skip this photo');
    expect(sent).toHaveLength(1);
    // Back again and one photo more: sent again, with both, once.
    await click('Back');
    await takePhoto();
    await click('Next');
    expect(sent).toEqual([[small[0]!.roomId, ['p_1']], [small[0]!.roomId, ['p_1', 'p_2']]]);
    await click('Stop the photo tour');
    expect(sent).toHaveLength(2);
  });

  it('a sent room changed and then skipped is not sent at the end', async () => {
    const sent: [string, string[]][] = [];
    renderSmall((id, ids) => sent.push([id, ids]));
    await takePhoto();
    await click('Next'); await click('Skip this photo'); await click('Skip this photo');
    expect(sent).toHaveLength(1);
    await click('Back');
    await takePhoto();
    const skip = Array.from(el.querySelectorAll('.imp-tour-foot button')).find((b) => b.textContent?.startsWith('Skip '))! as HTMLButtonElement;
    await act(async () => { skip.click(); });
    await click('Stop the photo tour');
    expect(sent).toHaveLength(1);
  });

  it('several chosen photos fill this shot and the empty ones after it, then become added photos', async () => {
    renderSmall(() => {});
    await click('Photo 2, not taken yet');
    await choose(4);
    expect(el.querySelector('[data-testid="tour-note"]')!.textContent).toBe('4 photos added.');
    // Shots 2 and 3, then two added: 5 in the room now, the first one still empty.
    expect(count()).toContain('photo 2 of 5');
    const squares = Array.from(el.querySelectorAll('.imp-strip-btn')).map((b) => b.getAttribute('aria-label'));
    expect(squares).toEqual(['Photo 1, not taken yet', 'Photo 2, taken', 'Photo 3, taken', 'Photo 4, taken', 'Photo 5, taken']);
  });
});
