// The Plan says when a change is not saved (docs/LAYOUT-EDITOR.md "Saving"): offline too, and after Dismiss.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renameLayout } from '../src/lib/layout-edit';
import { networkError } from '../src/providers/types';
import { StoreContext } from '../src/ui/context';
import { Shell } from '../src/ui/Shell';
import { FakeHue, hueHome, memoryStorage } from './fake-provider';
import { bootStore, storedDemo } from './helpers';

vi.mock('../src/ui/Stage', () => ({ Stage: () => null, hueNotLinked: () => false }));
vi.mock('../src/ui/Plan', () => ({ PlanPage: () => null }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  history.replaceState(null, '', '/plan');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });

it('on the Plan, offline and online', async () => {
  const p = new FakeHue();
  p.home = hueHome([]);
  p.stored = storedDemo(null);
  const s = await bootStore(p);
  await vi.advanceTimersByTimeAsync(900);
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  await act(async () => root.render(createElement(StoreContext.Provider, { value: s }, createElement(Shell, {}))));
  const says = () => box.querySelector('.main')!.textContent;
  p.onSave = async () => { throw networkError(); };
  await act(async () => { s.setOnline(false); s.editLayout((l) => renameLayout(l, 'x')); await vi.advanceTimersByTimeAsync(900); });
  expect(says()).toContain('Your floor plan is not saved yet.');
  await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
  expect(says()).toContain('Offline, not saved yet');
  await act(async () => { s.setOnline(true); await vi.advanceTimersByTimeAsync(0); s.dismissMessage(); });
  expect(says()).toContain('Not saved yet');
  p.onSave = null;
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(says()).not.toMatch(/not saved/i);
  await act(async () => root.unmount());
  box.remove();
});
