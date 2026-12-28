// A button's own page (src/ui/GoPage.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { GoPage } from '../src/ui/GoPage';
import { saveShortcut } from '../src/lib/prefs';
import { resetInstallForTests } from '../src/lib/install';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetInstallForTests();
});
afterEach(async () => { await undraw(); resetInstallForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function page(id: string) {
  const p = new FakeHue();
  p.home = hueHome([light('l1')]);
  const s = await bootStore(p);
  await s.prefs.load();
  await s.prefs.edit(saveShortcut({ id: 'a', name: 'Cosy', pinned: true, action: { type: 'set', groupId: 'r1', on: true, brightness: 40 } }));
  const run = vi.spyOn(s, 'runShortcut');
  const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(GoPage, { id })));
  return { s, p, el, run };
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

it('in a browser tab waits for Turn on', async () => {
  const { el, run } = await page('a');
  expect(run).not.toHaveBeenCalled();
  await press(named(el, 'Turn on'));
  await settle();
  expect(run).toHaveBeenCalledWith('a');
  expect(el.textContent).toContain('Done');
  await press(named(el, 'Undo'));
  expect(el.textContent).toContain('Put back.');
});

it('in a phone’s browser tab says how to put the button on the Home Screen', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1');
  resetInstallForTests();
  const { el } = await page('a');
  expect(el.textContent).toContain('Press Share.');
  expect(el.textContent).toContain('Add to Home Screen.');
});

it('opened as the installed app runs at once', async () => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone') }));
  const { el, run } = await page('a');
  await settle();
  expect(run).toHaveBeenCalledTimes(1);
  expect(el.textContent).toContain('Done');
  expect(el.textContent).toContain('Open Lumen');
});

it('says when the button is gone, and runs nothing', async () => {
  const { el, run } = await page('nope');
  expect(el.textContent).toContain('This button is gone.');
  expect(run).not.toHaveBeenCalled();
});

it('opened as the installed app, runs again each time the phone brings it back, and by its own key', async () => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('standalone') }));
  const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const { el, run } = await page('a');
  await settle();
  const go = async (state: 'hidden' | 'visible') => {
    seen.mockReturnValue(state);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
  };
  await go('hidden');
  expect(run).toHaveBeenCalledTimes(1);
  await go('visible');
  expect(run).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenLastCalledWith('a', { fresh: true });
  await press(named(el, 'Turn on'));
  await settle();
  expect(run).toHaveBeenCalledTimes(3);
  seen.mockRestore();
});

it('does not run by itself in a browser tab brought back', async () => {
  const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const { run } = await page('a');
  seen.mockReturnValue('visible');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await settle();
  expect(run).not.toHaveBeenCalled();
  seen.mockRestore();
});

it('says Turn off for a button that turns lamps off, and names the icon after the button', async () => {
  const meta = document.head.appendChild(Object.assign(document.createElement('meta'), { name: 'apple-mobile-web-app-title', content: 'Lumen' }));
  const { el } = await page('leaving');
  expect(named(el, 'Turn off')).toBeTruthy();
  expect(document.title).toBe('I’m leaving');
  expect(meta.content).toBe('I’m leaving');
  await undraw();
  expect([document.title, meta.content]).toEqual(['Lumen', 'Lumen']);
  meta.remove();
});

it('does not say Done when the lamps were not told', async () => {
  const { s, p, el } = await page('a');
  p.onSend = async (commands) => commands.map((c) => ({ target: c.target, ok: false, error: 'rejected' }));
  await press(named(el, 'Turn on'));
  await settle();
  expect(el.textContent).toContain('That did not work.');
  expect(el.textContent).not.toContain('Done');
  expect(s.get().lampUndo).toBeNull();
  p.onSend = null;
  await press(named(el, 'Try again'));
  await settle();
  expect(el.textContent).toContain('Done');
});

it('says when the buttons cannot be read, tries only when asked, and runs no built-in one', async () => {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { on: true })]);
  // Late, as a real server is: a try that sets off the next one would show here.
  p.onGetPrefs = () => new Promise((_, no) => setTimeout(() => no(new Error('down')), 5));
  const s = await bootStore(p);
  const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(GoPage, { id: 'leaving' })));
  const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
  await wait();
  const asked = p.calls.getPrefs;
  await wait();
  expect(p.calls.getPrefs).toBe(asked);
  expect(el.textContent).toContain('Lumen can’t reach this button just now.');
  expect(el.textContent).toContain('Open Lumen');
  expect(await s.runShortcut('leaving')).toBe(false);
  expect(p.calls.send ?? 0).toBe(0);
  p.onGetPrefs = null;
  await press(named(el, 'Try again'));
  await wait();
  expect(named(el, 'Turn off')).toBeTruthy();
});
