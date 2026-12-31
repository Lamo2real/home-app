/** Scan a lamp (docs/HUE.md "Scan a lamp"): the camera, the photo and typing. Every code is made up. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetQrReadForTests } from '../src/lib/qr-read';
import { GOT_MS, NOT_MS, ScanLamp, type ScanFound, type ScanItem, type ScanVerdict } from '../src/ui/ScanLamp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CODE = '00112233445566778899AABBCCDDEEFF0011';
const HUE = `HUE:Z:${CODE} M:AABBCCDDEEFF0011 D:L3B A:1184`;

let root: Root;
let el: HTMLElement;
let hidden = false;
const onFound = vi.fn(async (_: ScanFound): Promise<ScanVerdict> => ({ state: 'new', says: 'Got it.' })), onClose = vi.fn(), onRemove = vi.fn(), onNext = vi.fn();
const stopTrack = vi.fn();
const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }));

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  for (const f of [onFound, onClose, onRemove, onNext, stopTrack, getUserMedia]) f.mockClear();
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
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

async function open(items: ScanItem[] = []) {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root.render(createElement(ScanLamp, { items, onFound, onClose, onRemove, onNext })); });
  await pass(0); // jsdom's own timer from focusing the sheet
}
const sheet = () => document.querySelector<HTMLElement>('.scan-lamp')!;
const button = (words: string) => [...sheet().querySelectorAll('button')].find((b) => b.textContent!.trim() === words);
const press = (words: string) => act(async () => button(words)!.click());
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const hide = (now: boolean) => act(async () => { hidden = now; document.dispatchEvent(new Event('visibilitychange')); });
const state = () => sheet().getAttribute('data-state');
const warning = () => sheet().querySelector('[role="alert"]')?.textContent;
const photoInput = () => sheet().querySelector<HTMLInputElement>('input[type="file"]');

async function type(text: string) {
  const input = sheet().querySelector<HTMLInputElement>('input.input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => sheet().querySelector<HTMLButtonElement>('.scan-type button[type="submit"]')!.click());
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
  it('on a computer starts only on a tap, and goes on looking after a lamp, which is told once', async () => {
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
    await pass(200);
    expect(onFound).toHaveBeenCalledWith({ mac: 'aa:bb:cc:dd:ee:ff:00:11', code: CODE });
    expect(state()).toBe('got');
    await pass(GOT_MS);
    expect(state()).toBe('look');
    // Still in the picture: not told again, however long it is held there.
    await pass(5000);
    expect(onFound).toHaveBeenCalledOnce();
    expect(stopTrack).not.toHaveBeenCalled();
    // Taken away and shown again: that is a new scan.
    seen = null;
    await pass(1500);
    seen = HUE;
    await pass(300);
    expect(onFound).toHaveBeenCalledTimes(2);
  });

  it('on a phone is on at once: the press on Scan a lamp was the press for it', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    resetQrReadForTests(async () => null);
    await open();
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it('says it in light when the home has the lamp, and reads nothing while it is said', async () => {
    onFound.mockResolvedValueOnce({ state: 'added', says: 'This lamp is already added.' });
    const read = vi.fn(async () => HUE);
    resetQrReadForTests(read);
    await open();
    await press('Open the camera');
    expect(state()).toBe('warn');
    expect(warning()).toBe('This lamp is already added.');
    const looks = read.mock.calls.length;
    await pass(NOT_MS - 200);
    expect(read.mock.calls.length).toBe(looks);
    await pass(400);
    expect(state()).toBe('look');
  });

  it('keeps looking past a Matter code or another one, saying so', async () => {
    let seen = 'MT:ABC';
    resetQrReadForTests(async () => seen);
    await open();
    await press('Open the camera');
    expect(state()).toBe('no');
    expect(warning()).toContain('Matter');
    seen = 'https://example.com';
    await pass(NOT_MS + 300);
    expect(warning()).toContain('not a lamp’s code');
    expect(onFound).not.toHaveBeenCalled();
    expect(stopTrack).not.toHaveBeenCalled();
  });

  it('says how to hold it when nothing is read for a while, and has the phone’s light where there is one', async () => {
    resetQrReadForTests(async () => null);
    const applyConstraints = vi.fn(async () => {});
    getUserMedia.mockResolvedValueOnce({ getTracks: () => [{ stop: stopTrack, getCapabilities: () => ({ torch: true }), applyConstraints }] } as never);
    await open();
    await press('Open the camera');
    const lamp = sheet().querySelector<HTMLButtonElement>('.scan-torch')!;
    await act(async () => lamp.click());
    expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
    expect(lamp.getAttribute('aria-pressed')).toBe('true');
    await pass(7100);
    expect(sheet().querySelector('.scan-says')!.textContent).toBe('A hand away, and hold still');
  });

  it('closed while an answer shows: no timer is left', async () => {
    resetQrReadForTests(async () => HUE);
    await open();
    await press('Open the camera');
    await act(async () => root.unmount());
    await pass(0);
    expect(vi.getTimerCount()).toBe(0);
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
    await pass(NOT_MS);
    expect(button('Open the camera')).toBeDefined();
    expect(photoInput()).not.toBeNull();
    await press('Type it');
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
    expect(state()).toBe('got');
    expect(onFound).toHaveBeenCalledWith({ mac: 'aa:bb:cc:dd:ee:ff:00:11', code: CODE });
  });

  it('still being read when a wrong code is typed: it is dropped and another can be taken', async () => {
    let answer!: (text: string) => void;
    resetQrReadForTests(() => new Promise((r) => { answer = r; }));
    await open();
    await take();
    expect(photoInput()!.disabled).toBe(true);
    await press('Type it');
    await type('12');
    expect(photoInput()!.disabled).toBe(false);
    await act(async () => answer(HUE));
    expect(onFound).not.toHaveBeenCalled();
  });

  it('is free again when the camera read the code first', async () => {
    let answer!: (text: string) => void, first = true;
    resetQrReadForTests(async () => { if (first) { first = false; return new Promise<string>((r) => { answer = r; }); } return HUE; });
    await open();
    await take();
    expect(photoInput()!.disabled).toBe(true);
    await press('Open the camera');
    await pass(200);
    expect(onFound).toHaveBeenCalledOnce();
    await act(async () => answer(HUE));
    expect(photoInput()!.disabled).toBe(false);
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

describe('the tray', () => {
  const what: ScanFound = { serial: '1A2B3C' };
  it('shows each lamp, takes one out, and adds only those the home does not have', async () => {
    resetQrReadForTests(async () => null);
    await open([{ key: 'a', name: 'Lamp 1', what }, { key: 'b', name: 'Lamp 2', what }, { key: 'c', name: 'Lamp 3', what, added: true }]);
    expect(sheet().querySelector('[data-added]')!.textContent).toContain('Already added');
    await act(async () => sheet().querySelector<HTMLButtonElement>('[aria-label="Take out Lamp 2"]')!.click());
    expect(onRemove).toHaveBeenCalledWith('b');
    await press('Add 2 lamps');
    expect(onNext).toHaveBeenCalledOnce();
  });
});
