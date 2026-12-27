/** Scan a lamp, what happens after the code (docs/HUE.md "Scan a lamp"), on a fake bridge. Every code is made up. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetQrReadForTests } from '../src/lib/qr-read';
import { ProviderError } from '../src/providers/types';
import { StoreContext } from '../src/ui/context';
import { ScanFlow } from '../src/ui/ScanFlow';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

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
