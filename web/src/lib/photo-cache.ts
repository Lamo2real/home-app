/**
 * Photographs kept on this device (docs/LOOK.md "Photographs"): they show somebody's own home, so they stay in this
 * browser, are never sent or logged, and are forgotten at sign-out and when somebody else signs in (lib/account.ts).
 */
export const PHOTO_DB = 'lumen-photos';
const STORE = 'photos';
/** Never more than this on the device; the ones not looked at for longest go first. */
export const PHOTO_BYTES = 30 * 1024 * 1024;

type Row = { key: string; data: ArrayBuffer; size: number; at: number };

/** Which photographs to delete to stay under `max`. */
export function toDrop(rows: readonly Pick<Row, 'key' | 'size' | 'at'>[], max = PHOTO_BYTES): string[] {
  let sum = rows.reduce((a, r) => a + r.size, 0);
  const out: string[] = [];
  for (const r of [...rows].sort((a, b) => a.at - b.at)) { if (sum <= max) break; sum -= r.size; out.push(r.key); }
  return out;
}

function open(): Promise<IDBDatabase | null> {
  return new Promise((ok) => {
    try {
      const q = indexedDB.open(PHOTO_DB, 1);
      q.onupgradeneeded = () => { q.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('at', 'at'); };
      q.onsuccess = () => ok(q.result);
      q.onerror = q.onblocked = () => ok(null);
    } catch { ok(null); } // private windows and old browsers: kept in memory only
  });
}
/** One short visit to the store; null when this browser keeps nothing. */
async function visit<T>(mode: IDBTransactionMode, go: (s: IDBObjectStore) => IDBRequest<T> | null): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  try {
    return await new Promise<T | null>((ok) => {
      let q: IDBRequest<T> | null = null;
      const t = db.transaction(STORE, mode);
      t.oncomplete = () => ok(q?.result ?? null);
      t.onerror = t.onabort = () => ok(null);
      q = go(t.objectStore(STORE));
    });
  } catch { return null; } finally { db.close(); }
}

/** Goes up when everything is forgotten: a photograph on its way in by then is not kept. */
let life = 0;

/** Deletes every photograph from this device. */
export function forgetKept(): void {
  life++;
  try { indexedDB.deleteDatabase(PHOTO_DB); } catch { /* nothing is kept there */ }
}

export async function readPhoto(key: string): Promise<Blob | null> {
  const mine = life;
  const r = (await visit<Row>('readonly', (s) => s.get(key))) ?? null;
  if (!r?.data || life !== mine) return null;
  void visit('readwrite', (s) => s.put({ ...r, at: Date.now() }));
  return new Blob([r.data], { type: 'image/jpeg' });
}

/** Adding up what is kept means reading all of it: once a visit, and then after this many more. */
const COUNT_EVERY = 40;
let kept = 0;

export async function keepPhoto(key: string, photo: Blob): Promise<void> {
  let data: ArrayBuffer;
  const mine = life;
  try { data = await photo.arrayBuffer(); } catch { return; } // it shows now; it is only not there next time
  if (life !== mine) return;
  await visit('readwrite', (s) => s.put({ key, data, size: data.byteLength, at: Date.now() } satisfies Row));
  if (kept++ % COUNT_EVERY) return;
  const rows = await visit<Row[]>('readonly', (s) => s.getAll());
  const old = rows ? toDrop(rows) : [];
  if (old.length) await visit('readwrite', (s) => { old.forEach((k) => s.delete(k)); return null; });
}
