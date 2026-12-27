/** Scan a lamp (docs/HUE.md "Scanning the code on a lamp"): the camera, the photo and typing. Every code is made up. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetQrReadForTests } from '../src/lib/qr-read';
import { ScanLamp } from '../src/ui/ScanLamp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CODE = '00112233445566778899AABBCCDDEEFF0011';
const HUE = `HUE:Z:${CODE} M:AABBCCDDEEFF0011 D:L3B A:1184`;

let root: Root;
let el: HTMLElement;
let hidden = false;
const onFound = vi.fn(), onClose = vi.fn();
const stopTrack = vi.fn();
const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }));

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  for (const f of [onFound, onClose, stopTrack, getUserMedia]) f.mockClear();
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(480);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    { drawImage: () => {}, getImageData: () => ({}) } as never);
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  resetQrReadForTests();
  delete window.__LUMEN_DESKTOP__;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open() {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root.render(createElement(ScanLamp, { onFound, onClose })); });
  await pass(0); // jsdom's own timer from focusing the sheet
}
const sheet = () => document.querySelector<HTMLElement>('.scan-lamp')!;
const button = (words: string) => [...sheet().querySelectorAll('button')].find((b) => b.textContent!.trim() === words);
const press = (words: string) => act(async () => button(words)!.click());
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const hide = (now: boolean) => act(async () => { hidden = now; document.dispatchEvent(new Event('visibilitychange')); });
const warning = () => sheet().querySelector('[role="alert"]')?.textContent;
const photoInput = () => sheet().querySelector<HTMLInputElement>('input[type="file"]');

async function type(text: string) {
  const input = sheet().querySelector<HTMLInputElement>('input.input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press('Use this code');
}

describe('typing the 6 characters', () => {
  it('is all there is where the device can’t read a code', async () => {
    await open();
    expect(button('Open the camera')).toBeUndefined();
    expect(photoInput()).toBeNull();
    await type('12');
    expect(onFound).not.toHaveBeenCalled();
    expect(warning()).toContain('6 long');
    await type('1a2o3c');
    expect(onFound).toHaveBeenCalledWith({ serial: '1A203C' });
  });

  it('is offered in the desktop app, which never asks for the camera', async () => {
    resetQrReadForTests(async () => HUE);
    window.__LUMEN_DESKTOP__ = { version: '1.0.0', os: 'macos' };
    await open();
    expect(sheet().textContent).toContain('Scan with your phone.');
    expect(button('Open the camera')).toBeUndefined();
    expect(photoInput()).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe('the camera', () => {
  it('starts only on a tap, reports the lamp once and stops', async () => {
    let seen: string | null = null;
    resetQrReadForTests(async () => seen);
    await open();
    expect(getUserMedia).not.toHaveBeenCalled();
    await press('Open the camera');
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ video: expect.objectContaining({ facingMode: 'environment' }) }));
    const video = sheet().querySelector('video')!;
    expect(video.hasAttribute('playsinline') && video.muted).toBe(true);
    await pass(1000);
    expect(onFound).not.toHaveBeenCalled();
    seen = HUE;
    await pass(1000);
    expect(onFound).toHaveBeenCalledOnce();
    expect(onFound).toHaveBeenCalledWith({ mac: 'aa:bb:cc:dd:ee:ff:00:11', code: CODE });
    expect(stopTrack).toHaveBeenCalled();
    expect(sheet().querySelector('video')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps looking past a Matter code or another one, saying so', async () => {
    let seen = 'MT:ABC';
    resetQrReadForTests(async () => seen);
    await open();
    await press('Open the camera');
    expect(warning()).toContain('Matter');
    seen = 'https://example.com';
    await pass(300);
    expect(warning()).toContain('not a lamp’s code');
    expect(onFound).not.toHaveBeenCalled();
    expect(stopTrack).not.toHaveBeenCalled();
  });

  it('stops while the page is hidden, starts again on return, and stops on close', async () => {
    resetQrReadForTests(async () => null);
    await open();
    await press('Open the camera');
    await hide(true);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await hide(false);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
    expect(stopTrack).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops a camera that answers after the sheet has gone', async () => {
    resetQrReadForTests(async () => null);
    let answer!: (s: unknown) => void;
    getUserMedia.mockImplementationOnce(() => new Promise((r) => { answer = r as typeof answer; }));
    await open();
    await press('Open the camera');
    await act(async () => root.unmount());
    await act(async () => answer({ getTracks: () => [{ stop: stopTrack }] }));
    expect(stopTrack).toHaveBeenCalled();
  });

  it('refused: says so, and photo and typing are still there', async () => {
    resetQrReadForTests(async () => null);
    getUserMedia.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
    await open();
    await press('Open the camera');
    expect(warning()).toContain('can’t use the camera');
    expect(button('Open the camera')).toBeDefined();
    expect(photoInput()).not.toBeNull();
    expect(sheet().querySelector('form')).not.toBeNull();
  });

  it('closes on Escape', async () => {
    await open();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('a photo', () => {
  async function take() {
    const input = photoInput()!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  }
  beforeEach(() => { vi.stubGlobal('createImageBitmap', async () => ({ width: 3000, height: 2000, close: () => {} })); });

  it('reports the lamp in it', async () => {
    resetQrReadForTests(async () => HUE);
    await open();
    await take();
    expect(onFound).toHaveBeenCalledWith({ mac: 'aa:bb:cc:dd:ee:ff:00:11', code: CODE });
  });

  it('still being read when a wrong code is typed: it is dropped and another can be taken', async () => {
    let answer!: (text: string) => void;
    resetQrReadForTests(() => new Promise((r) => { answer = r; }));
    await open();
    await take();
    expect(photoInput()!.disabled).toBe(true);
    await type('12');
    expect(photoInput()!.disabled).toBe(false);
    await act(async () => answer(HUE));
    expect(onFound).not.toHaveBeenCalled();
  });

  it('with no code says what to do, and takes a fresh input for the next one', async () => {
    resetQrReadForTests(async () => null);
    await open();
    const first = photoInput();
    await take();
    expect(warning()).toContain('No code found');
    expect(photoInput()).not.toBe(first);
    expect(onFound).not.toHaveBeenCalled();
  });
});
