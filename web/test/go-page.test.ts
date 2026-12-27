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
afterEach(async () => { await undraw(); resetInstallForTests(); vi.unstubAllGlobals(); });

async function page(id: string) {
  const p = new FakeHue();
  p.home = hueHome([light('l1')]);
  const s = await bootStore(p);
  await s.prefs.load();
  await s.prefs.edit(saveShortcut({ id: 'a', name: 'Cosy', pinned: true, action: { type: 'set', groupId: 'r1', on: true, brightness: 40 } }));
  const run = vi.spyOn(s, 'runShortcut');
  const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(GoPage, { id })));
  return { s, el, run };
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
