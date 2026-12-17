/** Settings → People (docs/PEOPLE.md): the logic, the invite link, the shared device and the screen. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Person } from '../../shared/contract';
import { Auth } from '../src/auth/auth';
import { noteAccount } from '../src/lib/account';
import { readInvite } from '../src/lib/invite';
import { checkPerson, deleteWords, homeWords, peopleErrorText, sortPeople, withPerson } from '../src/lib/people';
import { DemoProvider } from '../src/providers/demo';
import { ProviderError } from '../src/providers/types';
import { StoreContext } from '../src/ui/context';
import { PeopleScreen } from '../src/ui/settings/People';
import { memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const person = (id: string, extra: Partial<Person> = {}): Person =>
  ({ id, name: id, email: `${id}@example.com`, status: 'active', role: 'member', you: false, createdAt: null, ...extra });

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
});
afterEach(() => vi.unstubAllGlobals());

describe('people logic', () => {
  it('checks a name and an email in plain words', () => {
    expect(checkPerson('Sam', ' Sam@Example.com ')).toBeNull();
    expect(checkPerson('  ', 'sam@example.com')).toBe('Type their name.');
    expect(checkPerson('<b>', 'sam@example.com')).toContain('shorter name');
    for (const bad of ['sam', 'sam@x', 'a b@x.com', '"a"@x.com']) expect(checkPerson('Sam', bad)).toContain('email');
  });

  it('keeps the owner first, then by name, and replaces by id', () => {
    const list = sortPeople([person('zed'), person('amy'), person('me', { role: 'owner' })]);
    expect(list.map((p) => p.id)).toEqual(['me', 'amy', 'zed']);
    expect(withPerson(list, person('zed', { name: 'Ann' })).map((p) => p.name)).toEqual(['me', 'amy', 'Ann']);
  });

  it('says what deleting does for each kind of home', () => {
    expect(deleteWords(person('s'))).toContain('Their home, their photos');
    expect(deleteWords(person('a', { role: 'household' }))).toContain('Your home and photos stay');
    expect(homeWords(person('me', { role: 'owner', you: true }))).toBe('You · the owner');
  });

  it('turns API errors into plain words', () => {
    expect(peopleErrorText(new ProviderError('email_taken', 'x', 409))).toBe('Someone already uses that email.');
    expect(peopleErrorText(new Error('boom'))).toBe('That didn’t work. Try again.');
  });
});

describe('the invite link', () => {
  it('reads the email after the # and nothing else', () => {
    expect(readInvite('?invite=1', '#email=sam%2Ba%40example.com')).toBe('sam+a@example.com');
    expect(readInvite('?invite=1', '#email=not-an-email')).toBeNull();
    expect(readInvite('?invite=1', '')).toBeNull();
    expect(readInvite('', '#email=sam%40example.com')).toBeNull();
  });
});

describe('a shared device', () => {
  it('forgets one person’s things when somebody else signs in', () => {
    expect(noteAccount('a')).toBe(false); // the first time: nothing to forget
    localStorage.setItem('lumen.import.backup', 'x');
    localStorage.setItem('lumen.sound', 'keep');
    expect(noteAccount('a')).toBe(false);
    expect(localStorage.getItem('lumen.import.backup')).toBe('x');
    expect(noteAccount('b')).toBe(true);
    expect(localStorage.getItem('lumen.import.backup')).toBeNull();
    expect(localStorage.getItem('lumen.sound')).toBe('keep');
  });

  it.each([
    ['Temporary password has expired and must be reset by an administrator.', 'TempPasswordExpired'],
    ['User is disabled.', 'UserDisabled'],
    ['Incorrect username or password.', 'NotAuthorizedException'],
  ])('sign-in says what is wrong: %s', async (message, code) => {
    const fetcher = (async () => new Response(JSON.stringify({ __type: 'NotAuthorizedException', message }), { status: 400 })) as typeof fetch;
    await expect(new Auth({ clientId: 'c' }, 'eu-north-1', fetcher).signIn('a@b.co', 'pw')).rejects.toMatchObject({ code });
  });
});

describe('the People screen', () => {
  let root: Root | null = null;
  let el: HTMLElement;
  let api: DemoProvider;

  /** The demo answers on a timer; effects run when an act ends, so wait in an act of its own. */
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  const press = async (name: string | RegExp) => {
    const b = [...document.querySelectorAll('button')].find((x) => (typeof name === 'string' ? x.textContent!.trim() === name : name.test(x.textContent!)));
    if (!b) throw new Error(`no button ${name}`);
    await act(async () => { b.click(); });
    await settle();
  };
  const type = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const row = (id: string) => el.querySelector<HTMLElement>(`[data-person="${id}"]`);

  beforeEach(async () => {
    api = new DemoProvider([0, 0]);
    const store = await bootStore(api);
    el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => {
      root!.render(createElement(StoreContext.Provider, { value: store }, createElement(PeopleScreen)));
    });
    await settle();
  });
  afterEach(() => { act(() => root?.unmount()); el.remove(); });

  it('lists everyone with a status in words', () => {
    expect([...el.querySelectorAll('[data-person]')].map((li) => li.getAttribute('data-person'))).toEqual(['demo', 'demo-alex', 'demo-sam']);
    expect(row('demo-sam')!.textContent).toContain('Invited');
  });

  it('adds a person, and refuses an email already in use', async () => {
    await press('Add a person');
    const [name, email] = [...el.querySelectorAll('input')];
    await type(name!, 'Kim');
    await type(email!, 'sam@example.com');
    await press('Send invite');
    expect(el.textContent).toContain('Someone already uses that email.');
    await type(email!, 'kim@example.com');
    await press('Send invite');
    expect(el.textContent).toContain('Kim is added.');
    expect(el.querySelectorAll('[data-person]')).toHaveLength(4);
  });

  it('turns someone off at once, and Undo turns them on again', async () => {
    await press(/alex@example.com/);
    await press('Turn off');
    expect(row('demo-alex')!.dataset.status).toBe('off');
    await press('Undo');
    expect(row('demo-alex')!.dataset.status).toBe('active');
  });

  it('puts the old value back when the server says no', async () => {
    api.setPersonActive = async () => { throw new ProviderError('too_busy', 'x', 429); };
    await press(/alex@example.com/);
    await press('Turn off');
    expect(row('demo-alex')!.dataset.status).toBe('active');
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Too many tries');
  });

  it('asks before deleting', async () => {
    await press(/sam@example.com/);
    await press('Delete…');
    expect(document.body.textContent).toContain('Delete Sam?');
    await press('Keep');
    expect(row('demo-sam')).not.toBeNull();
    await press('Delete…');
    await press('Yes, delete them');
    expect(row('demo-sam')).toBeNull();
  });

  it('offers the owner no way to turn off or delete themself', async () => {
    await press(/you@example.com/);
    expect(row('demo')!.textContent).not.toContain('Turn off');
    expect(row('demo')!.textContent).not.toContain('Delete');
  });
});
