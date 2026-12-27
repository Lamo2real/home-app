/** The emails tick (docs/SIGNUP.md "The gate"): the one screen an account without the tick sees. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../../shared/contract';
import { CONSENT_VERSION, CONSENT_WORDING, needsTick } from '../src/lib/consent';
import { ProviderError } from '../src/providers/types';
import { ConsentGate } from '../src/ui/ConsentGate';
import { memoryStorage } from './fake-provider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let box: HTMLElement;
const request = vi.fn();
const onTicked = vi.fn();
const onSignOut = vi.fn();
const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
const tick = () => box.querySelector<HTMLInputElement>('input[type=checkbox]')!;
const press = (el: HTMLElement) => act(async () => { el.click(); });

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  for (const f of [request, onTicked, onSignOut]) f.mockReset();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => root.render(createElement(ConsentGate, { api: { request }, email: 'me@example.com', onTicked, onSignOut })));
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe('who sees it', () => {
  const me = (subscribed: boolean): MeResponse => ({
    user: { sub: 'u' }, hue: { linked: false, clientConfigured: true }, consent: { subscribed, exempt: false, version: null, at: null, how: null },
  });
  it('only an account the API says has not ticked', () => {
    expect(needsTick(me(false))).toBe(true);
    expect(needsTick(me(true))).toBe(false);
    expect(needsTick({ user: { sub: 'u' }, hue: { linked: false, clientConfigured: true } })).toBe(false);
    expect(needsTick(null)).toBe(false);
  });
});

describe('the gate', () => {
  it('shows the exact words, never ticked for the person, and asks for the tick before anything is sent', async () => {
    expect(tick().checked).toBe(false);
    expect(tick().closest('label')!.textContent).toBe(CONSENT_WORDING);
    await press(button('Start'));
    expect(box.querySelector('[role=alert]')!.textContent).toBe('Tick the box first. Then press Start.');
    expect(request).not.toHaveBeenCalled();
  });

  it('sends the tick with the version of the words shown, then starts', async () => {
    request.mockResolvedValue({});
    await press(tick());
    await press(button('Start'));
    expect(request).toHaveBeenCalledWith('PUT', '/consent', { subscribed: true, version: CONSENT_VERSION, how: 'retick' }, expect.anything());
    expect(onTicked).toHaveBeenCalledTimes(1);
  });

  it('keeps the tick when the internet is gone, so Start can be pressed again', async () => {
    request.mockRejectedValueOnce(new ProviderError('network', 'No connection. Check your internet and try again.')).mockResolvedValueOnce({});
    await press(tick());
    await press(button('Start'));
    expect(box.querySelector('[role=alert]')!.textContent).toContain('No connection');
    expect(tick().checked).toBe(true);
    await press(button('Start'));
    expect(onTicked).toHaveBeenCalledTimes(1);
  });

  it('newer words on the server: an old page can’t be ticked, only loaded again', async () => {
    request.mockRejectedValue(new ProviderError('consent_version', 'The words changed.', 409));
    await press(tick());
    await press(button('Start'));
    expect(tick()).toBeNull();
    expect(button('Show the new words')).toBeTruthy();
    expect(onTicked).not.toHaveBeenCalled();
  });

  it('deletes the account only after asking, and signs out', async () => {
    localStorage.setItem('lumen.account', 'u');
    localStorage.setItem('lumen.import.backup', 'plan');
    request.mockResolvedValue({ ok: true });
    await press(button('Delete my account'));
    expect(request).not.toHaveBeenCalled();
    await press(button('Keep my account'));
    expect(document.querySelector('[role=alertdialog]')).toBeNull();
    await press(button('Delete my account'));
    await press(button('Yes, delete my account'));
    expect(request).toHaveBeenCalledWith('DELETE', '/account', undefined, expect.anything());
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('lumen.import.backup')).toBeNull();
  });

  it('a delete refused as "signed out" is not shown as done: it says to ask', async () => {
    request.mockRejectedValue(new ProviderError('signed_out', 'This account is turned off.', 401));
    await press(button('Delete my account'));
    await press(button('Yes, delete my account'));
    expect(document.querySelector('[role=alertdialog]')!.textContent).toContain('could not check');
    expect(onSignOut).not.toHaveBeenCalled();
  });

  it('lets the wrong person sign out', async () => {
    await press(button('Sign out'));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });
});
