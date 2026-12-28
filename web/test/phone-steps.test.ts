// "Put on my phone" (src/ui/room/PhoneSteps.tsx): inside an installed app the address is never a link to press.
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetInstallForTests } from '../src/lib/install';
import { PhoneSteps } from '../src/ui/room/PhoneSteps';
import { memoryStorage } from './fake-provider';
import { draw, named, press, undraw } from './react';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const copied = vi.fn(async (_: string) => {});

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  resetInstallForTests();
  copied.mockClear();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
});
afterEach(async () => { await undraw(); resetInstallForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function on(ua: string, installed: boolean) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: installed && q.includes('standalone') }));
  return draw(createElement(PhoneSteps, { id: 'a' }));
}

it('in an iPhone’s browser tab links to the button’s page', async () => {
  const el = await on(IPHONE, false);
  expect(el.querySelector('a')!.getAttribute('href')).toBe('/go/a');
  expect(el.querySelector('.imp-qr')).toBeNull();
  // Pressing it is the first step, before Share.
  expect(el.querySelector('li')!.textContent).toMatch(/^Press the blue key:\s*Open my button$/);
  expect(el.querySelector('li a')!.className).toContain('primary');
});

it('in the app on an iPhone copies the address for Safari, with nothing to press that opens it', async () => {
  const el = await on(IPHONE, true);
  expect(el.querySelector('a')).toBeNull();
  expect(el.textContent).toContain('Open Safari. Paste the link and go.');
  await press(named(el, 'Copy link'));
  expect(copied).toHaveBeenCalledWith(`${location.origin}/go/a`);
  expect(el.textContent).toContain('Link copied.');
});

it('on a computer shows a code for the phone’s camera', async () => {
  const el = await on(MAC, true);
  expect(el.querySelector('a')).toBeNull();
  expect(el.querySelector('.imp-qr')!.getAttribute('data-url')).toBe(`${location.origin}/go/a`);
});
