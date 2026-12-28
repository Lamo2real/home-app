/** Scan a lamp, what happens after the code (docs/HUE.md "Scan a lamp"), on a fake bridge. Every code is made up. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addFixture } from '../src/lib/layout-edit';
import { resetQrReadForTests } from '../src/lib/qr-read';
import { ProviderError } from '../src/providers/types';
import { StoreContext, useApp } from '../src/ui/context';
import { ELSEWHERE_MS, resetScanFlowForTests, ScanFlow } from '../src/ui/ScanFlow';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore, twoRooms } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HUE = `HUE:Z:${'0'.repeat(36)} M:00000000000000AA D:L3B A:1234`;
let root: Root, el: HTMLElement;

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  resetQrReadForTests(async () => HUE);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {}, getImageData: () => ({}) } as never);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 10, height: 10, close: () => {} }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  resetQrReadForTests();
  resetScanFlowForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(p: FakeHue) {
  const store = await bootStore(p);
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root.render(createElement(StoreContext.Provider, { value: store }, createElement(ScanFlow))); });
  return store;
}
const sheet = () => document.querySelector<HTMLElement>('.scan-lamp')!;
const press = async (words: string) => {
  const b = [...sheet().querySelectorAll('button')].find((x) => x.textContent!.trim() === words)!;
  await act(async () => b.click());
};
async function photo() {
  const input = sheet().querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [new File(['x'], 'code.png', { type: 'image/png' })] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { await new Promise((ok) => setTimeout(ok, 0)); });
}

describe('after the code', () => {
  it('names a lamp Hue has, and writes nothing', async () => {
    const p = new FakeHue();
    p.addresses['00:00:00:00:00:00:00:aa'] = 'l1';
    await open(p);
    await photo();
    expect(sheet().textContent).toContain(`This is ${light('l1').name}.`);
    expect(p.calls.searchLamps).toBeUndefined();
  });

  it('asks the bridge only on the press, and says what to do when it will not take the code', async () => {
    const p = new FakeHue();
    p.onSearch = async () => { throw new ProviderError('hue_code_refused', 'no', 409); };
    await open(p);
    await photo();
    expect(p.calls.searchLamps).toBeUndefined();
    await press('Add this lamp');
    expect(sheet().textContent).toContain('Add it in the Hue app, then scan it again. Lumen will know which one it is.');
    expect(p.codes).toEqual([{ mac: '00:00:00:00:00:00:00:aa', code: '0'.repeat(36) }]);
  });

  it('offers no second try to a bridge that cannot search', async () => {
    const p = new FakeHue();
    p.onSearch = async () => { throw new ProviderError('hue_search_unavailable', 'no', 409); };
    await open(p);
    await photo();
    await press('Add this lamp');
    expect(sheet().textContent).toContain('Add it in the Hue app, then scan it again.');
    expect([...sheet().querySelectorAll('button')].map((b) => b.textContent!.trim())).not.toContain('Try again');
    await press('Scan again');
    expect(sheet().querySelector('input[type="file"]')).not.toBeNull();
  });

  it('a found lamp goes on to the Plan as the kind picked, for the owner to place', async () => {
    const p = new FakeHue();
    const store = await open(p);
    await photo();
    vi.useFakeTimers();
    await press('Add this lamp');
    p.home = hueHome([...p.home.lights, light('fresh')]);
    p.addresses['00:00:00:00:00:00:00:aa'] = 'fresh';
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(sheet().textContent).toContain('Found your new lamp.');
    expect(store.get().layout.fixtures.some((f) => f.hueLightId === 'fresh')).toBe(false);
    await press('Next');
    await press('Table');
    expect(store.get().lampForPlan).toEqual({ lightId: 'fresh', kind: 'table_lamp' });
    expect(store.get().scanning).toBe(false);
  });
});

describe('a lamp tapped into another room than the one picked for it', () => {
  /** As the Shell has it: the sheet is there while the store says scanning. */
  const Host = () => (useApp((s) => s.scanning) ? createElement(ScanFlow) : null);
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  /** Scans a new lamp, picks the room B for it, says it is a table lamp, then taps the plan at `x`. */
  async function tapped(x: number) {
    const p = new FakeHue();
    p.home.rooms.push({ id: 'r2', name: 'B', archetype: 'kitchen', lightIds: [], groupedLightId: 'g2' });
    p.stored = { ...twoRooms(), version: 1, placeholder: false, fixtures: [] };
    const store = await bootStore(p);
    el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => { root.render(createElement(StoreContext.Provider, { value: store }, createElement(Host))); });
    await act(async () => store.openScan());
    await photo();
    vi.useFakeTimers();
    await press('Add this lamp');
    p.home.lights.push(light('fresh', { roomId: null }));
    p.addresses['00:00:00:00:00:00:00:aa'] = 'fresh';
    await pass(6000);
    await press('B');
    await press('Next');
    await press('Table');
    expect(sheet()).toBeNull();
    await act(async () => store.editLayout((l) => addFixture(l, 'table_lamp', [x, 1.5], { hueLightId: 'fresh' })));
    await pass(ELSEWHERE_MS);
    return store;
  }
  const rooms = (store: Awaited<ReturnType<typeof tapped>>) => store.get().layout.fixtures.filter((f) => f.hueLightId === 'fresh').map((f) => f.roomId);

  it('says so in plain words, and can leave it there', async () => {
    const store = await tapped(1);
    expect(sheet().textContent).toContain('You put the lamp in the A.');
    expect(sheet().textContent).toContain('But you picked the B for it. It still goes on and off with the B.');
    await press('Leave it there');
    expect(sheet()).toBeNull();
    expect(rooms(store)).toEqual(['a']);
    // Said once: the next scan starts at the code.
    await act(async () => store.openScan());
    expect(sheet().textContent).not.toContain('You put the lamp');
  });

  it('takes the tap back to be done again in the picked room', async () => {
    const store = await tapped(1);
    await press('Tap again in the B');
    expect(sheet()).toBeNull();
    expect(rooms(store)).toEqual([]);
    expect(store.get().lampForPlan).toEqual({ lightId: 'fresh', kind: 'table_lamp' });
    await act(async () => store.editLayout((l) => addFixture(l, 'table_lamp', [6, 1.5], { hueLightId: 'fresh' })));
    await pass(ELSEWHERE_MS);
    expect(sheet()).toBeNull();
    expect(rooms(store)).toEqual(['b']);
  });

  it('says nothing when it went where it was picked', async () => {
    const store = await tapped(6);
    expect(sheet()).toBeNull();
    expect(rooms(store)).toEqual(['b']);
  });
});
