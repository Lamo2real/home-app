/**
 * The place pack in the store (docs/PLACE.md "On the device"): a made-up place, with the API and S3 faked. jsdom has no
 * IndexedDB, so these also say what happens in a browser that keeps nothing; e2e/place.spec.ts covers the device's copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Place, PlaceData } from '../../shared/contract';
import type { PlaceStep } from '../src/lib/place';
import type { PlaceParcel } from '../src/lib/place-file';
import { ProviderError } from '../src/providers/types';
import { deferred, FakeHue } from './fake-provider';
import { bootStore, storedDemo } from './helpers';

const HOUSE = { version: 1, floors: 3 };
const bytes = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const flush = () => new Promise((r) => { setTimeout(r, 0); });

/** The API's four place routes and the bucket behind the links, in memory. */
class Cloud extends FakeHue {
  override stored = storedDemo(null);
  bucket = new Map<string, Uint8Array>();
  kept: { id: string; data: PlaceData } | null = null;
  asked: string[] = [];
  /** Answers one request instead of the cloud, once. */
  instead: ((method: string, path: string) => Promise<unknown> | null)[] = [];
  /** The next file to the bucket or from it fails. */
  lost = 0;
  n = 0;

  seed(data: PlaceData) {
    const id = `l_${++this.n}`;
    this.kept = { id, data };
    this.bucket.set(`https://s3.test/${id}/data.json`, bytes(data));
    for (const f of data.files) this.bucket.set(`https://s3.test/${id}/${f}`, bytes(`picture ${f}`));
    return id;
  }

  private out() {
    const { kept } = this, url = (f: string) => `https://s3.test/${kept!.id}/${f}`;
    const place: Place | null = kept && {
      id: kept.id, savedAt: '2026-12-23T10:00:00.000Z', bytes: 1000, dataUrl: url('data.json'), dataBytes: 500,
      files: kept.data.files.map((name) => ({ name, url: url(name), bytes: 10, widthPx: 1, heightPx: 1 })),
    };
    return { place, expiresAt: '2026-12-23T10:15:00.000Z' };
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    this.asked.push(`${method} ${path}`);
    const other = this.instead.shift()?.(method, path);
    if (other) return await other as T;
    if (method === 'POST') {
      const { files } = body as { files: { name: string }[] };
      return { id: 'u_1', dataUrl: 'https://s3.test/up/data.json', files: files.map(({ name }) => ({ name, url: `https://s3.test/up/${name}` })), expiresAt: '' } as T;
    }
    if (method === 'PUT') this.seed(JSON.parse(new TextDecoder().decode(this.bucket.get('https://s3.test/up/data.json'))) as PlaceData);
    if (method === 'DELETE') { this.kept = null; return { deleted: 2 } as T; }
    return this.out() as T;
  }

  fetch = async (url: string) => {
    this.asked.push(`GET ${url}`);
    if (this.lost) { this.lost--; throw new TypeError('Failed to fetch'); }
    const file = this.bucket.get(url);
    return file ? new Response(file as BodyInit) : new Response(null, { status: 403 });
  };

  /** What sends a file: half of it is on its way, then all of it. */
  sender = (cloud: Cloud) => class {
    status = 0;
    upload: { onprogress?: (e: { loaded: number }) => void } = {};
    onload = () => {}; onerror = () => {}; onabort = () => {};
    private put = ''; private type = ''; private stopped = false;
    open(method: string, url: string) { this.put = `${method} ${url}`; }
    setRequestHeader(_: string, value: string) { this.type = value; }
    abort() { this.stopped = true; this.onabort(); }
    async send(body: Uint8Array) {
      cloud.asked.push(`${this.put} ${this.type}`);
      await flush();
      this.upload.onprogress?.({ loaded: body.length / 2 });
      if (this.stopped) return;
      if (cloud.lost) { cloud.lost--; this.onerror(); return; }
      cloud.bucket.set(this.put.slice(4), body);
      this.status = 200;
      this.onload();
    }
  };
}

const no = (code: string, status: number, message = 'No.') => () => Promise.reject(new ProviderError(code, message, status));
const parcel = (files: string[], house: object = HOUSE): PlaceParcel => {
  const data: PlaceData = { v: 1, house: house as PlaceData['house'], files };
  return { data, json: bytes(data), pictures: files.map((name) => ({ name, bytes: bytes(`picture ${name}`) })), left: [] };
};
const going = () => new AbortController().signal;

let cloud: Cloud;
let made: string[], gone: string[];
beforeEach(() => {
  cloud = new Cloud();
  made = []; gone = [];
  vi.stubGlobal('fetch', cloud.fetch);
  vi.stubGlobal('XMLHttpRequest', cloud.sender(cloud));
  URL.createObjectURL = (b) => { made.push((b as Blob).type); return `blob:${made.length}`; };
  URL.revokeObjectURL = (u) => { gone.push(u); };
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

/** A booted store whose first look at the place is over. */
async function booted() {
  const s = await bootStore(cloud);
  await vi.waitFor(() => expect(s.get().placeStatus).not.toBe('loading'));
  return s;
}

describe('the place pack', () => {
  it('comes after the home shows, and the home never waits for it', async () => {
    cloud.seed({ v: 1, house: HOUSE, files: ['a.jpg'] });
    const answer = deferred<unknown>();
    cloud.instead = [() => answer.promise];
    const s = await bootStore(cloud);
    expect(s.get()).toMatchObject({ status: 'ready', place: null, placeStatus: 'loading' });
    cloud.instead = [];
    answer.resolve(await cloud.request('GET', '/place'));
    await vi.waitFor(() => expect(s.get().placeStatus).toBe('ready'));
    expect(s.get().place).toEqual({ id: 'l_1', savedAt: '2026-12-23T10:00:00.000Z', bytes: 1000, house: HOUSE, street: null, files: ['a.jpg'] });
    expect(cloud.asked).not.toContain('GET https://s3.test/l_1/a.jpg'); // a picture only when it is needed
  });

  it.each<[string, () => Promise<unknown>, string]>([
    ['nobody added one', async () => ({ place: null, expiresAt: '' }), 'ready'],
    ['the home is somebody else’s', no('not_owner', 403), 'off'],
    ['the API doesn’t know places yet', no('http_404', 404), 'off'],
    ['there is no connection', no('network', 0), 'failed'],
    ['the API is broken', no('internal_error', 500), 'failed'],
  ])('when %s, the app goes on without', async (_, answer, placeStatus) => {
    cloud.instead = [answer];
    const s = await booted();
    expect(s.get()).toMatchObject({ status: 'ready', message: null, place: null, placeStatus });
  });

  it.each([
    ['shares the home: nothing is asked', false, true, 'off', 0],
    ['owns the first home', true, true, 'ready', 1],
    ['has their own home', false, false, 'ready', 1],
  ])('somebody who %s', async (_, owner, exempt, placeStatus, asks) => {
    const me = await cloud.me();
    cloud.me = async () => ({ ...me, user: { ...me.user, owner }, consent: { subscribed: true, exempt, version: null, at: null, how: null } });
    const s = await booted();
    expect(s.get()).toMatchObject({ status: 'ready', place: null, placeStatus });
    expect(cloud.asked).toHaveLength(asks);
  });

  it('a file that can’t be fetched is no reason to forget the place', async () => {
    const id = cloud.seed({ v: 1, house: HOUSE, files: [] });
    cloud.bucket.delete(`https://s3.test/${id}/data.json`);
    const s = await booted();
    expect(s.get().placeStatus).toBe('failed');
    cloud.seed({ v: 1, house: HOUSE, files: [] });
    await s.loadPlace();
    expect(s.get()).toMatchObject({ placeStatus: 'ready', place: { id: 'l_2' } });
  });

  it('the demo has none and asks nothing', async () => {
    const s = await bootStore(new FakeHue());
    await s.loadPlace();
    expect(s.get()).toMatchObject({ place: null, placeStatus: 'off' });
  });
});

describe('adding a place', () => {
  it('sends every file, each as what it is, then shows it without fetching it again', async () => {
    cloud.seed({ v: 1, house: { old: true }, files: [] });
    const s = await booted();
    cloud.asked = [];
    const steps: PlaceStep[] = [], p = parcel(['a.jpg', 'b.WEBP']);
    await s.addPlace(p, (x) => steps.push(x), going());
    expect(cloud.asked).toEqual([
      'POST /place/uploads', 'PUT https://s3.test/up/data.json application/json', 'PUT https://s3.test/up/a.jpg image/jpeg',
      'PUT https://s3.test/up/b.WEBP image/webp', 'PUT /place',
    ]);
    const one = p.json.length, two = one + p.pictures[0]!.bytes.length, all = two + p.pictures[1]!.bytes.length;
    expect(steps).toEqual([
      { sent: 0, of: 3, part: 0 }, { sent: 0, of: 3, part: one / 2 / all }, { sent: 1, of: 3, part: one / all }, { sent: 1, of: 3, part: (one + two) / 2 / all },
      { sent: 2, of: 3, part: two / all }, { sent: 2, of: 3, part: (two + all) / 2 / all }, 'checking',
    ]);
    expect(s.get()).toMatchObject({ placeStatus: 'ready', place: { id: 'l_2', house: HOUSE, files: ['a.jpg', 'b.WEBP'] } });
  });

  it('asks again when the last answer is lost or another device was busy, and only then', async () => {
    const s = await booted();
    vi.useFakeTimers();
    cloud.instead = [() => null, no('network', 0), no('place_busy', 409)];
    const added = s.addPlace(parcel([]), () => {}, going());
    await vi.advanceTimersByTimeAsync(5000);
    await added;
    expect(s.get().place?.house).toEqual(HOUSE);
    vi.useRealTimers();
    cloud.instead = [() => null, no('place_picture', 400, 'Lumen can’t use the picture a.jpg.')];
    cloud.asked = [];
    await expect(s.addPlace(parcel(['a.jpg']), () => {}, going())).rejects.toThrow('a.jpg');
    expect(cloud.asked.filter((x) => x === 'PUT /place')).toHaveLength(1);
  });

  it('keeps the place from before when it goes wrong or is stopped', async () => {
    const id = cloud.seed({ v: 1, house: { old: true }, files: [] });
    const s = await booted();
    cloud.lost = 1;
    await expect(s.addPlace(parcel(['a.jpg']), () => {}, going())).rejects.toMatchObject({ code: 'network' });
    const stop = new AbortController();
    cloud.asked = [];
    await expect(s.addPlace(parcel(['a.jpg', 'b.jpg']), (x) => { if (x !== 'checking' && x.sent === 1) stop.abort(); }, stop.signal)).rejects.toBeTruthy();
    expect(cloud.asked).not.toContain('PUT /place');
    expect(cloud.asked).not.toContain('PUT https://s3.test/up/b.jpg image/jpeg');
    expect(s.get().place?.id).toBe(id);
  });

  it('a look that began before it does not bring the old place back', async () => {
    cloud.seed({ v: 1, house: { old: true }, files: [] });
    const s = await booted();
    const old = await cloud.request('GET', '/place'), late = deferred<unknown>();
    cloud.instead = [() => late.promise];
    const looking = s.loadPlace();
    await flush();
    await s.addPlace(parcel([]), () => {}, going());
    late.resolve(old);
    await looking;
    expect(s.get().place?.house).toEqual(HOUSE);
  });

  it('removing it takes it off the screen only once it is really gone', async () => {
    cloud.seed({ v: 1, house: HOUSE, files: [] });
    const s = await booted();
    cloud.instead = [no('place_not_removed', 500, 'Some of it could not be removed. Try again.')];
    await expect(s.removePlace()).rejects.toThrow('Try again');
    expect(s.get().place).not.toBeNull();
    await s.removePlace();
    expect(s.get()).toMatchObject({ place: null, placeStatus: 'ready' });
  });
});

describe('a picture of the place', () => {
  it('is fetched once, and its link ends when the place changes', async () => {
    cloud.seed({ v: 1, house: HOUSE, files: ['a.jpg', 'b.webp'] });
    const s = await booted();
    cloud.asked = [];
    expect(await Promise.all([s.placePicture('a.jpg'), s.placePicture('a.jpg'), s.placePicture('b.webp')])).toEqual(['blob:1', 'blob:1', 'blob:2']);
    expect(await s.placePicture('a.jpg')).toBe('blob:1');
    expect(await s.placePicture('../a.jpg')).toBeNull();
    expect(made).toEqual(['image/jpeg', 'image/webp']);
    expect(cloud.asked).toEqual(['GET https://s3.test/l_1/a.jpg', 'GET https://s3.test/l_1/b.webp']); // with the links it has
    await s.removePlace();
    await flush();
    expect(gone).toEqual(['blob:1', 'blob:2']);
    expect(await s.placePicture('a.jpg')).toBeNull();
  });

  it('is asked for again after a failure, and with new links when the old ones are too old', async () => {
    cloud.seed({ v: 1, house: HOUSE, files: ['a.jpg'] });
    const s = await booted();
    cloud.lost = 1;
    expect(await s.placePicture('a.jpg')).toBeNull();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
    cloud.asked = [];
    expect(await s.placePicture('a.jpg')).toBe('blob:1');
    expect(cloud.asked).toEqual(['GET /place', 'GET https://s3.test/l_1/a.jpg']);
    vi.restoreAllMocks();
  });
});

describe('signing out', () => {
  it('forgets the place, and nothing on its way lands after it', async () => {
    cloud.seed({ v: 1, house: HOUSE, files: ['a.jpg'] });
    const s = await booted();
    const link = await s.placePicture('a.jpg');
    const answer = deferred<unknown>(), old = await cloud.request('GET', '/place');
    cloud.instead = [() => answer.promise];
    const looking = s.loadPlace();
    s.signedOut();
    expect(s.get()).toMatchObject({ status: 'signed_out', place: null, placeStatus: 'loading' });
    answer.resolve(old);
    await looking;
    expect(s.get().place).toBeNull();
    expect(gone).toEqual([link]);
    await s.loadPlace();
    expect(s.get().place).toBeNull();
  });

  it('also when the session ended by itself in the middle of adding one', async () => {
    const s = await booted();
    const added = s.addPlace(parcel([]), (x) => { if (x === 'checking') s.signedOut(); }, going());
    await added;
    expect(s.get()).toMatchObject({ status: 'signed_out', place: null });
  });
});
