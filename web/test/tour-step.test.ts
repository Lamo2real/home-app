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
