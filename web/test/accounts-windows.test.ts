// Several windows, one sign-in (docs/PEOPLE.md "On a shared device"): a window never becomes somebody else, and nothing of a
// home stays on the device or is read by the wrong one.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Auth } from '../src/auth/auth';
import { ACCOUNT_KEY, noteAccount } from '../src/lib/account';
import { importsForDemo, keepBackup, keepLocalUnderlay, loadUnderlay, useImportState } from '../src/lib/import-store';
import { createImportApi, waitForJob, type ApiCaller } from '../src/lib/layoutImport';
import { renameLayout } from '../src/lib/layout-edit';
import { sayStreetYes } from '../src/lib/street-yes';
import { networkError } from '../src/providers/types';
import { Store } from '../src/state/store';
import { fakeIndexedDB } from './fake-idb';
import { FakeHue, hueHome, memoryStorage } from './fake-provider';
import { storedDemo, twoRooms } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let disk: ReturnType<typeof memoryStorage>;
beforeEach(() => {
  vi.useFakeTimers();
  disk = memoryStorage();
  vi.stubGlobal('localStorage', disk);
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('location', { assign: vi.fn() });
  URL.createObjectURL = () => 'blob:picture'; // jsdom has neither
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => { importsForDemo(false); vi.useRealTimers(); vi.unstubAllGlobals(); });

const jwt = (claims: object) => `x.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.y`;
const who = (access: string) => (JSON.parse(atob(access.split('.')[1]!)) as { sub: string }).sub;

/** A pretend user pool: `ann@example.com` is `ann`. A renewal sends no new refresh token (infra/auth.tf: no rotation). */
function cognito() {
  const revoked = new Set<string>(), calls: { target: string; token?: string }[] = [];
  let n = 0;
  const pool = { calls, revoked, hold: null as Promise<void> | null };
  const fetcher = (async (_url: unknown, init: RequestInit) => {
    const target = String((init.headers as Record<string, string>)['X-Amz-Target']).split('.').pop()!;
    const body = JSON.parse(String(init.body));
    const token: string | undefined = body.AuthParameters?.REFRESH_TOKEN ?? body.Token;
    calls.push({ target, token });
    if (target === 'RevokeToken') { revoked.add(body.Token); return new Response('{}'); }
    await pool.hold;
    if (token && revoked.has(token)) return new Response(JSON.stringify({ __type: 'NotAuthorizedException' }), { status: 400 });
    const sub = token ? token.split('-')[0]! : String(body.AuthParameters.USERNAME).split('@')[0]!;
    return new Response(JSON.stringify({ AuthenticationResult: {
      AccessToken: jwt({ sub }), ExpiresIn: 900, IdToken: jwt({ email: `${sub}@example.com` }), ...(token ? {} : { RefreshToken: `${sub}-${++n}` }),
    } }));
  }) as typeof fetch;
  return Object.assign(pool, { fetcher });
}
/** One window: its own Auth on the shared storage. */
function window_(pool: ReturnType<typeof cognito>) {
  const auth = new Auth({ clientId: 'c' }, 'eu-north-1', pool.fetcher);
  auth.onMoved = vi.fn();
  return auth;
}
async function signedIn(pool: ReturnType<typeof cognito>, name: string) {
  const auth = window_(pool);
  await auth.signIn(`${name}@example.com`, 'pw');
  return auth;
}
const kept = () => JSON.parse(disk.map.get('lumen.auth') ?? '{}') as { refreshToken?: string; email?: string };
const unsent = () => [...disk.map.keys()].filter((k) => k.startsWith('lumen.unsent.'));
/** What the Plan and Settings are given now. */
function importState() {
  let state!: ReturnType<typeof useImportState>;
  const root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(() => { state = useImportState(); return null; })));
  act(() => root.unmount());
  return state;
}
const later = () => vi.advanceTimersByTimeAsync(16 * 60_000);

describe('two windows on one device', () => {
  it('Ann’s window never becomes Ben’s: no token of his, nothing written, nothing of his forgotten', async () => {
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    await signedIn(pool, 'ben');
    disk.setItem('lumen.unsent.ben', 'ben’s change');
    const ben = kept();
    await later();
    expect(await ann.accessToken()).toBeNull();
    expect(pool.calls.filter((c) => c.target === 'InitiateAuth' && c.token)).toEqual([]);
    expect([kept(), disk.map.get(ACCOUNT_KEY), unsent()]).toEqual([ben, 'ben', ['lumen.unsent.ben']]);
    expect(ann.hasSession).toBe(false);
    expect(ann.onMoved).toHaveBeenCalledTimes(1);
    expect(await ann.accessToken()).toBeNull();
    expect(ann.onMoved).toHaveBeenCalledTimes(1);
  });

  it('a renewal on its way while Ben signs in writes nothing', async () => {
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    await later();
    let go!: () => void;
    pool.hold = new Promise((r) => { go = r; });
    const asked = ann.accessToken();
    pool.hold = null;
    await signedIn(pool, 'ben');
    const ben = kept();
    go();
    expect(await asked).toBeNull();
    expect([kept(), disk.map.get(ACCOUNT_KEY)]).toEqual([ben, 'ben']);
  });

  it('a renewal keeps the token that was sent and leaves the account alone', async () => {
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    const before = kept();
    await later();
    expect(who((await ann.accessToken())!)).toBe('ann');
    expect(kept()).toEqual(before);
    expect(ann.switched).toBe(false);
  });

  it('a sign-out in one window stops the others at once, and the next person is not thrown out', async () => {
    const pool = cognito();
    const first = await signedIn(pool, 'ann');
    const other = window_(pool);
    await other.accessToken();
    const stop = other.watch();
    first.signOut();
    window.dispatchEvent(new Event('storage'));
    expect(other.onMoved).toHaveBeenCalledTimes(1);
    stop();
    expect(await other.accessToken(), 'its token is still good for minutes, and is not used').toBeNull();
    await signedIn(pool, 'ben');
    const ben = kept();
    await later();
    await other.accessToken();
    other.clear({ keepEmail: true });
    expect(kept()).toEqual(ben);
  });

  it('a refused renewal only ends the session that was refused', async () => {
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    pool.revoked.add(kept().refreshToken!);
    await later();
    expect(await ann.accessToken()).toBeNull();
    expect(kept()).toEqual({ email: 'ann@example.com' });
    expect(ann.onMoved).not.toHaveBeenCalled();
  });

  it('the same person signing in again elsewhere is followed, not thrown out', async () => {
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    await signedIn(pool, 'ann');
    expect(who((await ann.accessToken())!)).toBe('ann');
    expect(pool.calls.at(-1)!.token).toBe(kept().refreshToken);
    expect(ann.onMoved).not.toHaveBeenCalled();
  });

  it('ending a session (an invite for somebody else) revokes it', async () => {
    const pool = cognito();
    await signedIn(pool, 'ann');
    const token = kept().refreshToken!;
    window_(pool).end();
    expect([...pool.revoked]).toEqual([token]);
    expect(disk.map.has('lumen.auth')).toBe(false);
  });

  it('an old window keeps no floor plan on the device after the sign-out', async () => {
    const pool = cognito();
    const first = await signedIn(pool, 'ann');
    const other = window_(pool);
    const p = new FakeHue();
    p.home = hueHome([]);
    p.stored = storedDemo(null);
    p.me = async () => ({ user: { sub: 'ann' }, hue: { linked: true, clientConfigured: true } });
    const store = new Store(p, { stillHere: () => other.follow() });
    store.setVisible(false);
    await store.boot();
    await vi.advanceTimersByTimeAsync(900);
    p.onSave = async () => { throw networkError(); };
    store.editLayout((l) => renameLayout(l, 'BEFORE'));
    await vi.advanceTimersByTimeAsync(900);
    expect(unsent()).toEqual(['lumen.unsent.ann']);
    first.signOut();
    store.editLayout((l) => renameLayout(l, 'AFTER'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(unsent()).toEqual([]);
  });
});

describe('a session that ran out, which is no sign-out', () => {
  it('seen by another window first: a change not sent yet is still kept on the device, and nothing starts again', async () => {
    const pool = cognito();
    const first = await signedIn(pool, 'ann');
    const other = window_(pool);
    const p = new FakeHue();
    p.home = hueHome([]);
    p.stored = storedDemo(null);
    p.me = async () => ({ user: { sub: 'ann' }, hue: { linked: true, clientConfigured: true } });
    const store = new Store(p, { stillHere: () => other.follow() });
    other.onMoved = vi.fn(() => store.signedOut()); // as main.tsx does, before it loads the page again
    store.setVisible(false);
    await store.boot();
    await later();
    p.onSave = async () => { throw networkError(); };
    store.editLayout((l) => renameLayout(l, 'NOT SENT YET'));
    pool.revoked.add(kept().refreshToken!);
    expect(await first.accessToken()).toBeNull();
    other.follow(); // the storage event
    await vi.advanceTimersByTimeAsync(900);
    expect(unsent()).toEqual(['lumen.unsent.ann']);
    expect(other.onMoved).not.toHaveBeenCalled();
    expect(await other.accessToken(), 'it finds out from its own renewal').toBeNull();
    expect(kept()).toEqual({ email: 'ann@example.com' });
  });

  it('then somebody else signs in here, already noted by another window: this one still starts again', async () => {
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    pool.revoked.add(kept().refreshToken!);
    await later();
    expect(await ann.accessToken()).toBeNull();
    await signedIn(pool, 'ben');
    await ann.signIn('ben@example.com', 'pw'); // its memory may still hold Ann's picture and old layout
    expect(ann.switched).toBe(true);
  });

  it('the same person signing in again is not somebody else', async () => {
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    pool.revoked.add(kept().refreshToken!);
    await later();
    await ann.accessToken();
    await signedIn(pool, 'ann');
    await ann.signIn('ann@example.com', 'pw');
    expect(ann.switched).toBe(false);
  });
});

describe('after sign-out', () => {
  it('the window that signed out keeps no floor plan either, when the page is left with a change still waiting', async () => {
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    const p = new FakeHue();
    p.home = hueHome([]);
    p.stored = storedDemo(null);
    p.me = async () => ({ user: { sub: 'ann' }, hue: { linked: true, clientConfigured: true } });
    const store = new Store(p, { stillHere: () => ann.follow() });
    store.setVisible(false);
    await store.boot();
    await vi.advanceTimersByTimeAsync(900);
    store.editLayout((l) => renameLayout(l, 'WHILE SIGNING OUT'));
    ann.signOut();
    store.setVisible(false); // the browser says "hidden" as it loads the page again
    expect(unsent()).toEqual([]);
  });

  it('nothing about the home is left, and the demo offers no old layout of anybody’s', async () => {
    const db = fakeIndexedDB();
    vi.stubGlobal('indexedDB', db);
    const pool = cognito();
    const ann = await signedIn(pool, 'ann');
    keepBackup({ ...twoRooms(), name: 'ANN SECRET PLAN', site: { lat: 1, lon: 2, northDeg: 0 } });
    sayStreetYes('way/1');
    disk.setItem('lumen.demo.layout', 'x');
    disk.setItem('lumen.sound', 'keep');
    disk.setItem('lumen.sky', 'live');
    sessionStorage.setItem('lumen.import.scan', 's_1');
    await keepLocalUnderlay({ blob: new Blob(['p']), widthPx: 1, heightPx: 1, cmPerPx: 1 });
    expect(db.dbs.has('lumen-import')).toBe(true);
    ann.signOut();
    expect([...disk.map.keys()].sort()).toEqual([ACCOUNT_KEY, 'lumen.sky', 'lumen.sound']);
    expect(sessionStorage.getItem('lumen.import.scan')).toBeNull();
    expect(db.dbs.has('lumen-import')).toBe(false);
  });

  it('somebody else signing in without a sign-out leaves no copy of the place', () => {
    const db = fakeIndexedDB();
    vi.stubGlobal('indexedDB', db);
    noteAccount('ann');
    db.open('lumen-place');
    noteAccount('ben');
    expect(db.dbs.has('lumen-place')).toBe(false);
  });

  it('the demo keeps its picture and old layout apart from a signed-in home’s', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    keepBackup({ ...twoRooms(), name: 'ANN SECRET PLAN' });
    await keepLocalUnderlay({ blob: new Blob(['p']), widthPx: 1, heightPx: 1, cmPerPx: 1 });
    importsForDemo(true);
    await loadUnderlay(null);
    expect([importState().backup, importState().image]).toEqual([null, null]);
    keepBackup({ ...twoRooms(), name: 'DEMO PLAN' });
    importsForDemo(false);
    expect(importState().backup!.layout.name).toBe('ANN SECRET PLAN');
  });
});

describe('the picture kept on the device', () => {
  const picture = { blob: new Blob(['p']), widthPx: 1, heightPx: 1, cmPerPx: 1 };

  it('the connection is closed after each use, so the delete for the next person is not held up', async () => {
    const db = fakeIndexedDB();
    let open = 0;
    vi.stubGlobal('indexedDB', { ...db, open: (name: string) => {
      const req = db.open(name) as { result: { close: () => void } };
      open++;
      req.result.close = () => { open--; };
      return req;
    } });
    await keepLocalUnderlay(picture);
    expect(open).toBe(0);
  });

  it('somebody else’s is never shown, even when the delete was lost', async () => {
    const db = fakeIndexedDB();
    vi.stubGlobal('indexedDB', db);
    noteAccount('ann');
    importsForDemo(false);
    await keepLocalUnderlay(picture);
    disk.setItem(ACCOUNT_KEY, 'ben'); // as if Ben signed in and the browser lost the delete
    importsForDemo(false); // the page starts again: nothing in memory
    await loadUnderlay(null);
    expect(importState().image).toBeNull();
  });
});

describe('a floor plan read and a page that is not our API', () => {
  it('is asked again, not thrown away', async () => {
    const job = (status: string) => ({ job: { id: 'j', status, result: null, error: null } });
    const answers: unknown[] = [job('running'), null, { ok: true }, job('done')];
    const api = createImportApi({ request: (async () => answers.shift()) as ApiCaller['request'] });
    const read = waitForJob(api, job('queued').job as never, { everyMs: 1 });
    const outcome = read.then((j) => j.status, (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(50);
    expect(await outcome).toBe('done');
  });
});
