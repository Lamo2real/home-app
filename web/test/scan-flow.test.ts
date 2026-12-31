/** Scan a lamp, what happens after the code (docs/HUE.md "Scan a lamp"), on a fake bridge. Every code is made up. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addFixture } from '../src/lib/layout-edit';
import { resetQrReadForTests } from '../src/lib/qr-read';
import { ProviderError } from '../src/providers/types';
import { StoreContext, useApp } from '../src/ui/context';
import { ASK_MS, ELSEWHERE_MS, resetScanFlowForTests, ScanFlow } from '../src/ui/ScanFlow';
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
  it('names a lamp the home has, and will not add it', async () => {
    const p = new FakeHue();
    p.addresses['00:00:00:00:00:00:00:aa'] = 'l1';
    await open(p);
    await photo();
    expect(sheet().getAttribute('data-state')).toBe('warn');
    expect(sheet().textContent).toContain('This lamp is already added.');
    expect(sheet().textContent).toContain(`${light('l1').name} is already added`);
    expect(sheet().querySelector('.scan-tile')).toBeNull();
    expect(sheet().querySelector('.scan-next')).toBeNull();
    expect(p.calls.searchLamps).toBeUndefined();
  });

  it('a code scanned twice is in the tray once, and the bridge was asked about it once', async () => {
    const p = new FakeHue();
    await open(p);
    await photo();
    await photo();
    expect(sheet().textContent).toContain('You just scanned this one.');
    expect(sheet().querySelectorAll('.scan-tile')).toHaveLength(1);
    expect(p.calls.identifyLamp).toBe(1);
  });

  it('a slow bridge holds nobody up: the lamp goes in the tray, and is taken off the list when the home had it', async () => {
    const p = new FakeHue();
    let answer!: (r: { lightId: string }) => void;
    vi.spyOn(p, 'identifyLamp').mockImplementation(() => new Promise((ok) => { answer = ok; }));
    await open(p);
    await photo();
    await act(async () => { await new Promise((ok) => setTimeout(ok, ASK_MS + 20)); });
    expect(sheet().querySelector('.scan-next')!.textContent).toBe('Add this lamp');
    await act(async () => answer({ lightId: 'l1' }));
    expect(sheet().querySelector('.scan-tile')!.textContent).toContain('Already added');
    expect(sheet().querySelector('.scan-next')).toBeNull();
  });

  it('asks once more by itself when the bridge was slow, and never blames it for a slow answer', async () => {
    const p = new FakeHue();
    p.addresses['00:00:00:00:00:00:00:aa'] = 'l1';
    vi.spyOn(p, 'identifyLamp').mockRejectedValueOnce(new ProviderError('timeout', 'slow'));
    await open(p);
    await photo();
    expect(sheet().textContent).toContain(`${light('l1').name} is already added`);
    p.onSearch = async () => { throw new ProviderError('timeout', 'slow'); };
    p.addresses = {};
    await act(async () => root.unmount());
    el.remove();
    await open(p);
    await photo();
    await press('Add this lamp');
    expect(sheet().textContent).toContain('The answer took too long. Wait a moment, then press Try again.');
    expect(sheet().textContent).not.toContain('Bridge');
  });

  it('refused, then added in the Hue app: the next scan knows it', async () => {
    const p = new FakeHue();
    p.onSearch = async () => { throw new ProviderError('hue_code_refused', 'no', 409); };
    await open(p);
    await photo();
    await press('Add this lamp');
    p.addresses['00:00:00:00:00:00:00:aa'] = 'l1';
    await press('Scan again');
    await photo();
    expect(sheet().textContent).toContain(`${light('l1').name} is already added`);
  });

  it('Add pressed before a slow bridge has answered: a lamp the home has is still never given to it', async () => {
    const p = new FakeHue();
    let answer!: (r: { lightId: string }) => void;
    vi.spyOn(p, 'identifyLamp').mockImplementation(() => new Promise((ok) => { answer = ok; }));
    await open(p);
    await photo();
    await act(async () => { await new Promise((ok) => setTimeout(ok, ASK_MS + 20)); });
    await press('Add this lamp');
    expect(p.calls.searchLamps).toBeUndefined();
    await act(async () => { answer({ lightId: 'l1' }); await new Promise((ok) => setTimeout(ok, 0)); });
    expect(p.calls.searchLamps).toBeUndefined();
    expect(sheet().textContent).toContain(`${light('l1').name} is already added`);
  });

  it('closed with a found lamp still waiting: the next scan starts at the camera', async () => {
    const p = new FakeHue();
    const store = await open(p);
    await photo();
    vi.useFakeTimers();
    await press('Add this lamp');
    p.home = hueHome([...p.home.lights, light('one')]);
    p.addresses['00:00:00:00:00:00:00:aa'] = 'one';
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(sheet().textContent).toContain('Found your new lamp.');
    await act(async () => sheet().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
    await act(async () => root.render(createElement(StoreContext.Provider, { value: store }, createElement(ScanFlow, { key: 'next' }))));
    expect(sheet().textContent).toContain('The square code is on the lamp or its box.');
  });

  it('adds several, one code after another, and comes back for the next one after each place', async () => {
    const p = new FakeHue();
    const store = await open(p);
    await photo();
    resetQrReadForTests(async () => HUE.replace('00AA', '00BB'));
    await photo();
    vi.useFakeTimers();
    await press('Add 2 lamps');
    expect(p.codes).toHaveLength(2);
    p.home = hueHome([...p.home.lights, light('one'), light('two')]);
    p.addresses['00:00:00:00:00:00:00:aa'] = 'one';
    p.addresses['00:00:00:00:00:00:00:bb'] = 'two';
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(sheet().textContent).toContain('Found 2 new lamps.');
    await press('Place this one');
    await press('Table');
    expect(store.get().lampForPlan).toEqual({ lightId: 'one', kind: 'table_lamp' });
    await act(async () => store.editLayout((l) => addFixture(l, 'table_lamp', [1, 1.5], { hueLightId: 'one' })));
    await act(async () => { await vi.advanceTimersByTimeAsync(ELSEWHERE_MS); });
    expect(store.get().scanning).toBe(true);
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
    const away = vi.spyOn(store, 'putAwayLamps');
    await press('Leave it there');
    expect(away).toHaveBeenCalledWith(['here:fresh']); // Home does not ask about it again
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
