/**
 * The home's place pack in the browser (docs/PLACE.md "On the device"): what the real building and the street around it
 * look like. It is asked for once the home shows, kept on this device for next time, and forgotten on sign-out or when
 * somebody else signs in. Nothing waits for it, and without it everything looks as before.
 */
import type { MeResponse, Place, PlaceData, PlaceResponse, PlaceSpec, PlaceUploads } from '../../../shared/contract';
import { hasCode, networkError, ProviderError, type Provider } from '../providers/types';
import type { ApiCaller } from './layoutImport';
import type { PlaceParcel } from './place-file';
import { API_TIMEOUT_MS, isTimeout, timed, TIMEOUT_TEXT } from './timeout';

/** `house` and `street` are as the owner gave them: check them before use. `files`: the names `picture` knows. */
export type PlacePack = { id: string; savedAt: string; bytes: number; house: PlaceSpec | null; street: PlaceSpec | null; files: string[] };
/** 'off': this person has no place to keep (the demo, or a home that is somebody else's). 'failed': it could not be asked for. */
export type PlaceStatus = 'off' | 'loading' | 'ready' | 'failed';
export type PlaceState = { place: PlacePack | null; placeStatus: PlaceStatus };
/** Where sending a pack is: the files sent and how much of it all that is (0..1), or the API looking at them. */
export type PlaceStep = { sent: number; of: number; part: number } | 'checking';

/** One file to or from S3: 10 MB on a slow line. */
const FILE_TIMEOUT_MS = 5 * 60_000;
/** Links last 15 minutes (CONTRACT.md v1.22): new ones are asked for a little before. */
const LINKS_MS = 10 * 60_000;
const AGAIN_MS = 1000;

const typeOf = (name: string) => (/\.webp$/i.test(name) ? 'image/webp' : 'image/jpeg');
const callerOf = (p: Provider): ApiCaller | null =>
  p.kind !== 'demo' && typeof (p as Partial<ApiCaller>).request === 'function' ? p as unknown as ApiCaller : null;
/** Stopped by either one. A browser that can't join two signals lets the request that is running finish. */
const either = (limit: AbortSignal, stop?: AbortSignal) => (stop && AbortSignal.any?.([limit, stop])) || limit;

/**
 * Somebody who shares the first home (`household`): the API would refuse them, so it isn't asked. Only they and the owner
 * are `exempt` from the emails; an API that doesn't say so is asked, and its answer counts.
 */
const isGuest = (me: MeResponse | null) => me?.consent?.exempt === true && me.user.owner === false;

export class PlaceKeeper {
  private pack: PlacePack | null = null;
  /** Goes up when an answer still on its way must not land any more. */
  private turn = 0;
  private links: { id: string; at: number; place: Promise<Place | null> } | null = null;
  private urls = new Map<string, Promise<string | null>>();
  private api: ApiCaller | null;

  /** `me`: the person signed in now, or null. `show`: puts it in the app's state. */
  constructor(provider: Provider, private me: () => MeResponse | null, private show: (s: Partial<PlaceState>) => void) {
    this.api = callerOf(provider);
  }

  /** Where it stands before anything is asked. */
  get start(): PlaceState { return { place: null, placeStatus: this.api ? 'loading' : 'off' }; }

  private who() { return this.me()?.user.sub ?? null; }

  /** This device's copy at once, then what the API has now. */
  async load(): Promise<void> {
    const who = this.who();
    if (!this.api || !who) return;
    const turn = ++this.turn;
    if (isGuest(this.me())) { this.put(null, 'off'); await forgetKept(); return; }
    const late = () => turn !== this.turn || who !== this.who();
    if (!this.pack) {
      const kept = await readKept(who);
      if (late()) return;
      if (kept) this.put(kept, 'loading');
    }
    try {
      const { place } = await this.ask<PlaceResponse>('GET');
      if (late()) return;
      if (!place) { this.put(null, 'ready'); await forgetKept(); return; }
      this.links = { id: place.id, at: Date.now(), place: Promise.resolve(place) };
      if (place.id === this.pack?.id) { this.show({ placeStatus: 'ready' }); return; }
      const json = await download(place.dataUrl);
      if (late()) return;
      this.put(packOf(place, parse(json)), 'ready');
      await keep(who, place, json);
    } catch (e) {
      if (late()) return;
      // Not this person's to see (any more), or an API that doesn't know places: nothing stays here.
      if (hasCode(e, 'not_owner') || (e as Partial<ProviderError>).status === 404) { this.put(null, 'off'); await forgetKept(); return; }
      this.show({ placeStatus: 'failed' });
    }
  }

  /**
   * Sends a pack and makes it the home's one. `signal` stops the sending; once the API has everything it can't be
   * stopped, so what the app shows is what is kept. Throws when it did not work: then the pack from before is still there.
   */
  async add(parcel: PlaceParcel, onStep: (s: PlaceStep) => void, signal: AbortSignal): Promise<void> {
    const who = this.who();
    if (!who) throw networkError();
    const up = await this.ask<PlaceUploads>('POST', '/uploads', {
      dataBytes: parcel.json.length, files: parcel.pictures.map((p) => ({ name: p.name, bytes: p.bytes.length })),
    }, signal);
    const todo = [
      { url: up.dataUrl, type: 'application/json', bytes: parcel.json },
      ...parcel.pictures.map((p, i) => ({ url: up.files[i]!.url, type: typeOf(p.name), bytes: p.bytes })),
    ];
    const size = todo.reduce((sum, f) => sum + f.bytes.length, 0);
    let before = 0;
    for (const [sent, file] of todo.entries()) {
      signal.throwIfAborted();
      const tell = (bytes: number) => onStep({ sent, of: todo.length, part: (before + bytes) / size });
      tell(0);
      await send(file, signal, tell);
      before += file.bytes.length;
    }
    signal.throwIfAborted();
    onStep('checking');
    const { place } = await this.finish(up.id);
    if (who !== this.who() || !place) return;
    this.turn++; // a load that began before this has the old one
    this.links = { id: place.id, at: Date.now(), place: Promise.resolve(place) };
    this.put(packOf(place, parcel.data), 'ready');
    await keep(who, place, parcel.json, parcel.pictures);
  }

  /** Asking again is safe: the same upload gives the same pack. So one lost answer is not a failed upload. */
  private async finish(id: string): Promise<PlaceResponse> {
    for (let again = 2; ; again--) {
      try { return await this.ask<PlaceResponse>('PUT', '', { id }); } catch (e) {
        if (!again || !(hasCode(e, 'place_busy') || hasCode(e, 'network') || isTimeout(e))) throw e;
        await new Promise((r) => { setTimeout(r, AGAIN_MS); });
      }
    }
  }

  async remove(): Promise<void> {
    await this.ask('DELETE');
    if (!this.who()) return;
    this.turn++;
    this.put(null, 'ready');
    await forgetKept();
  }

  /**
   * A picture of the pack as a `blob:` link, or null when it can't be had now. This device's copy, else fetched once.
   * The link works until the pack changes.
   */
  picture(name: string): Promise<string | null> {
    const id = this.pack?.id;
    if (!id) return Promise.resolve(null);
    const have = this.urls.get(name);
    if (have) return have;
    const url = this.open(id, name).catch(() => null).then((u) => {
      if (!u && this.urls.get(name) === url) this.urls.delete(name); // the next ask tries again
      return u;
    });
    this.urls.set(name, url);
    return url;
  }

  private async open(id: string, name: string): Promise<string | null> {
    let bytes = await device<Uint8Array>('readonly', (s) => s.get(`${id}/${name}`));
    if (!bytes) {
      const link = (await this.fresh(id))?.files.find((f) => f.name === name)?.url;
      if (!link) return null;
      bytes = await download(link);
      if (this.pack?.id === id) void device('readwrite', (s) => s.put(bytes, `${id}/${name}`));
    }
    return this.pack?.id === id ? URL.createObjectURL(new Blob([bytes as BlobPart], { type: typeOf(name) })) : null;
  }

  /** The pack with links that still work, or null when it is not the home's pack any more. */
  private fresh(id: string): Promise<Place | null> {
    if (this.links?.id !== id || Date.now() - this.links.at > LINKS_MS) {
      const asked = { id, at: Date.now(), place: this.ask<PlaceResponse>('GET').then((r) => (r.place?.id === id ? r.place : null)) };
      asked.place.catch(() => { if (this.links === asked) this.links = null; });
      this.links = asked;
    }
    return this.links.place;
  }

  /**
   * Signing out: nothing of the place stays in the app or on this device. A disk that is slow to answer doesn't hold up
   * the sign-out: the next start, signed out, clears the copy again.
   */
  async forget(): Promise<void> {
    this.turn++;
    this.put(null, this.start.placeStatus);
    await Promise.race([forgetKept(), new Promise((r) => { setTimeout(r, AGAIN_MS); })]);
  }

  private put(pack: PlacePack | null, placeStatus: PlaceStatus) {
    if (pack?.id !== this.pack?.id) {
      for (const made of this.urls.values()) void made.then((u) => { if (u) URL.revokeObjectURL(u); });
      this.urls.clear();
      if (this.links?.id !== pack?.id) this.links = null;
    }
    this.pack = pack;
    this.show({ place: pack, placeStatus });
  }

  private ask<T>(method: string, path = '', body?: unknown, stop?: AbortSignal): Promise<T> {
    return timed(API_TIMEOUT_MS, (limit) => this.api!.request<T>(method, `/place${path}`, body, { signal: either(limit, stop) }));
  }
}

const parse = (json: Uint8Array) => JSON.parse(new TextDecoder().decode(json)) as PlaceData;
const packOf = ({ id, savedAt, bytes }: Pick<Place, 'id' | 'savedAt' | 'bytes'>, data: PlaceData): PlacePack =>
  ({ id, savedAt, bytes, house: data.house ?? null, street: data.street ?? null, files: data.files });

// ---------- S3 ----------

/**
 * Sent as bytes, not a Blob: the size is part of the link, and every browser sends bytes as they are. The old kind of
 * request, because `fetch` can't say how far it is.
 */
function send(f: { url: string; type: string; bytes: Uint8Array }, stop: AbortSignal, onBytes: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', f.url);
    x.setRequestHeader('Content-Type', f.type);
    x.timeout = FILE_TIMEOUT_MS;
    x.upload.onprogress = (e) => onBytes(e.loaded);
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new ProviderError('upload_failed', 'A file did not arrive. Try again.', x.status)));
    x.onerror = () => reject(networkError());
    x.ontimeout = () => reject(new ProviderError('timeout', TIMEOUT_TEXT));
    x.onabort = () => reject(stop.reason);
    stop.addEventListener('abort', () => x.abort(), { once: true });
    x.send(f.bytes as XMLHttpRequestBodyInit);
  });
}

function download(url: string): Promise<Uint8Array> {
  return timed(FILE_TIMEOUT_MS, async (signal) => {
    const res = await fetch(url, { signal }).catch(() => { throw networkError(); });
    if (!res.ok) throw new ProviderError('place_gone', 'A file of your place could not be opened.');
    return new Uint8Array(await res.arrayBuffer());
  });
}

// ---------- this device's copy ----------

export const PLACE_DB = 'lumen-place';
const STORE = 'files', PACK = 'pack';
/** Bytes, not Blobs: some browsers lose a kept Blob. */
type Kept = Pick<Place, 'id' | 'savedAt' | 'bytes'> & { who: string; json: Uint8Array };

/** One go at the copy. Null when there is nothing, or when the browser keeps nothing (private mode, full, turned off). */
function device<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T | null> {
  return new Promise((resolve) => {
    const nothing = () => resolve(null);
    try {
      const open = indexedDB.open(PLACE_DB, 1);
      open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
      open.onerror = nothing;
      open.onsuccess = () => {
        const db = open.result;
        try {
          const t = db.transaction(STORE, mode);
          const req = run(t.objectStore(STORE));
          t.oncomplete = () => resolve((req.result as T | undefined) ?? null);
          t.onabort = nothing;
        } catch { nothing(); }
        db.close(); // once the transaction is done
      };
    } catch { nothing(); }
  });
}

/** The copy, if it is this person's. Somebody else's is forgotten. */
async function readKept(who: string): Promise<PlacePack | null> {
  const kept = await device<Kept>('readonly', (s) => s.get(PACK));
  if (!kept) return null;
  try { if (kept.who === who) return packOf(kept, parse(kept.json)); } catch { /* broken: forget it */ }
  await forgetKept();
  return null;
}

/** Puts a pack in place of the one before, with the pictures already here. */
const keep = (who: string, { id, savedAt, bytes }: Place, json: Uint8Array, pictures: PlaceParcel['pictures'] = []) => device('readwrite', (s) => {
  s.clear();
  for (const p of pictures) s.put(p.bytes, `${id}/${p.name}`);
  return s.put({ who, id, savedAt, bytes, json } satisfies Kept, PACK);
});

const forgetKept = () => device('readwrite', (s) => s.clear());
