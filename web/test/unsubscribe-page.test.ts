/** The stop link of an email (docs/SIGNUP.md "Stop emails"): nothing is sent until the one tap. `fetch` is stubbed. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnsubscribePage } from '../src/ui/UnsubscribePage';
import { memoryStorage } from './fake-provider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let box: HTMLElement;
const fetched = vi.fn();
const answer = (status: number, body: string) => fetched.mockResolvedValueOnce(new Response(body, { status }));
const key = () => box.querySelector('button');
const said = () => box.querySelector('[role=alert], [role=status]')?.textContent ?? '';
const tap = () => act(async () => { key()!.click(); });

async function open(hash: string, apiBase: string | null = '/api') {
  history.replaceState(null, '', `/unsubscribe${hash}`);
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(createElement(UnsubscribePage, { apiBase })));
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('fetch', fetched);
  fetched.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe('the stop link', () => {
  it('waits for the tap, then posts the token with no sign-in', async () => {
    await open('#t=v1.abc.sig');
    expect(fetched).not.toHaveBeenCalled(); // mail programs open links by themselves
    answer(200, '{"ok":true}');
    await tap();
    expect(fetched).toHaveBeenCalledTimes(1);
    const [url, init] = fetched.mock.calls[0]!;
    expect(url).toBe('/api/unsubscribe');
    expect(init).toMatchObject({ method: 'POST', body: '{"token":"v1.abc.sig"}', headers: { 'Content-Type': 'application/json' } });
    expect(Object.keys(init.headers)).toEqual(['Content-Type']);
    expect(said()).toContain('no more emails');
    expect(key()).toBeNull();
  });

  it('a link that can never work says what to do instead', async () => {
    await open('#t=nonsense');
    answer(400, '{"error":{"code":"bad_token","message":"That link does not work. Open Lumen, then Settings, then Stop emails."}}');
    await tap();
    expect(said()).toBe('That link does not work. Open Lumen, then Settings, then Stop emails.');
    expect(key()).toBeNull();
  });

  it.each([['', '/api'], ['#t=v1.abc.sig', null]] as const)('with nothing to send (%s, %s) there is nothing to tap', async (hash, apiBase) => {
    await open(hash, apiBase);
    expect(said()).toContain('That link does not work');
    expect(key()).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });

  it('with no internet the tap can be made again', async () => {
    await open('#t=v1.abc.sig');
    fetched.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await tap();
    expect(said()).not.toBe('');
    answer(200, '{"ok":true}');
    await tap();
    expect(said()).toContain('no more emails');
  });

  it('a page that is not our API’s (a Wi-Fi sign-in) is not "stopped"', async () => {
    await open('#t=v1.abc.sig');
    answer(200, '<html>Please sign in to the Wi-Fi</html>');
    await tap();
    expect(said()).toBe('That did not work. Try again in a moment.');
    expect(key()).not.toBeNull();
  });
});
