/** The daylight switch in Settings (docs/DAYLIGHT.md "What the owner sees"): what a failed save says. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/providers/types';
import { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { DaylightSettingsCard } from '../src/ui/settings/Daylight';
import { FakeHue } from './fake-provider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  el?.remove();
  vi.restoreAllMocks();
});

async function failedSave(error: unknown) {
  const p = new FakeHue();
  vi.spyOn(p, 'saveDaylight').mockRejectedValue(error);
  const s = new Store(p);
  s.setVisible(false);
  await s.boot();
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root!.render(createElement(StoreContext.Provider, { value: s }, createElement(DaylightSettingsCard))); });
  await act(async () => { el.querySelector<HTMLButtonElement>('button[role="switch"]')!.click(); });
  return el.querySelector('[role="alert"]')?.textContent;
}

describe('Daylight settings card', () => {
  it('blames the internet only when the connection was lost', async () => {
    expect(await failedSave(new ProviderError('network', 'No connection.'))).toBe("Couldn't save that. Check your internet and try again.");
  });

  it('does not blame the internet when the save was refused', async () => {
    expect(await failedSave(new ProviderError('invalid_request', 'Bad settings.', 400))).toBe("Couldn't save that. Try again.");
  });
});
