/**
 * What the layout import leaves behind on this device (docs/LAYOUT-IMPORT.md, step 2):
 * - the plan image as a faint underlay in the Plan editor, with an on/off toggle and an opacity;
 * - the layout the home had before "Use this layout", so "Undo / go back to my old layout" works
 *   even after the undo history is gone (a reload).
 *
 * Signed in, the underlay itself lives in S3 (`GET /api/import` hands out a fresh link); in the demo,
 * or until the API has a copy, it is kept in this browser (IndexedDB). Prefs are per device.
 */
import { useSyncExternalStore } from 'react';
import type { HomeLayout } from '../../../shared/contract';
import type { ImportApi } from './layoutImport';

export type UnderlayImage = { src: string; widthPx: number; heightPx: number; cmPerPx: number };
/**
 * `offset`: where the picture's top-left corner sits on the plan, metres [x, y]. A picture read by the
 * AI is at [0, 0] (the walls it found are measured from that corner); a picture to trace starts centred
 * on the home already drawn, and the owner moves it with exact cm fields.
 */
export type UnderlayPrefs = { visible: boolean; opacity: number; offset: [number, number] };

export const PREFS_KEY = 'lumen.underlay';
export const BACKUP_KEY = 'lumen.import.backup';
export const DEFAULT_PREFS: UnderlayPrefs = { visible: true, opacity: 35, offset: [0, 0] };
/** The picture may move as far as the plan reaches (LIMITS.coord, metres). */
export const OFFSET_LIMIT = 200;

type State = { image: UnderlayImage | null; prefs: UnderlayPrefs; backup: { layout: HomeLayout; savedAt: number } | null };

const clampOpacity = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(5, Math.round(v))) : DEFAULT_PREFS.opacity);
const coord = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(OFFSET_LIMIT, Math.max(-OFFSET_LIMIT, Math.round(v * 100) / 100)) : 0);
const cleanOffset = (v: unknown): [number, number] => (Array.isArray(v) && v.length === 2 ? [coord(v[0]), coord(v[1])] : [0, 0]);

function readPrefs(): UnderlayPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<UnderlayPrefs> | null;
    return { visible: v?.visible !== false, opacity: clampOpacity(v?.opacity), offset: cleanOffset(v?.offset) };
  } catch { return { ...DEFAULT_PREFS }; }
}

/**
 * Where a picture to trace starts: centred on the walls already drawn, so it can be lined up with them
 * (nothing drawn: its corner at the plan's origin). Metres, whole cm.
 */
export function centredOffset(walls: readonly { a: readonly number[]; b: readonly number[] }[], img: { widthPx: number; heightPx: number; cmPerPx: number }): [number, number] {
  if (!walls.length) return [0, 0];
  const xs = walls.flatMap((w) => [w.a[0]!, w.b[0]!]), ys = walls.flatMap((w) => [w.a[1]!, w.b[1]!]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const w = (img.widthPx * img.cmPerPx) / 100, h = (img.heightPx * img.cmPerPx) / 100;
  return cleanOffset([cx - w / 2, cy - h / 2]);
}

function readBackup(): State['backup'] {
  try {
    const v = JSON.parse(localStorage.getItem(BACKUP_KEY) ?? 'null') as State['backup'];
    return v && v.layout && Array.isArray(v.layout.walls) ? v : null;
  } catch { return null; }
}

let state: State = { image: null, prefs: readPrefs(), backup: readBackup() };
const subs = new Set<() => void>();
const set = (patch: Partial<State>) => { state = { ...state, ...patch }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const getImportState = () => state;
export function useImportState(): State { return useSyncExternalStore(subscribe, getImportState, getImportState); }

// ---------- prefs ----------

export function setUnderlayPrefs(patch: Partial<UnderlayPrefs>) {
  const prefs = {
    ...state.prefs, ...patch,
    opacity: clampOpacity(patch.opacity ?? state.prefs.opacity),
    offset: cleanOffset(patch.offset ?? state.prefs.offset),
  };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode: this visit only */ }
  set({ prefs });
}

// ---------- the image ----------

const DB = 'lumen-import';
const STORE = 'files';
const KEY = 'underlay';

function db(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const req = fn(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

type Saved = { blob: Blob; widthPx: number; heightPx: number; cmPerPx: number };
let objectUrl: string | null = null;
const showBlob = (s: Saved) => {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = URL.createObjectURL(s.blob);
  set({ image: { src: objectUrl, widthPx: s.widthPx, heightPx: s.heightPx, cmPerPx: s.cmPerPx } });
};

/** Keeps the plan image on this device and shows it under the Plan right away. */
export async function keepLocalUnderlay(saved: Saved): Promise<void> {
  showBlob(saved);
  await idb('readwrite', (s) => s.put(saved, KEY));
}

/**
 * Loads the underlay: the API's (a fresh link) when signed in and it has one, else this device's copy.
 * Never throws: no underlay is a fine answer.
 */
export async function loadUnderlay(api: ImportApi | null): Promise<void> {
  if (api) {
    try {
      const u = (await api.info()).underlay;
      if (u) { set({ image: { src: u.url, widthPx: u.widthPx, heightPx: u.heightPx, cmPerPx: u.cmPerPx } }); return; }
    } catch { /* offline: fall back to this device's copy */ }
  }
  if (state.image) return;
  const saved = await idb<Saved | undefined>('readonly', (s) => s.get(KEY));
  if (saved?.blob) showBlob(saved);
}

/** Removes the underlay here and, signed in, from S3. */
export async function removeUnderlay(api: ImportApi | null): Promise<void> {
  if (api) await api.deleteUnderlay();
  await idb('readwrite', (s) => s.delete(KEY));
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
  set({ image: null });
}

// ---------- the old layout ----------

/** Keeps the layout the home had before an import ("Undo / go back to my old layout"). */
export function keepBackup(layout: HomeLayout) {
  const backup = { layout: structuredClone(layout), savedAt: Date.now() };
  try { localStorage.setItem(BACKUP_KEY, JSON.stringify(backup)); } catch { /* too big or private mode: undo history still has it */ }
  set({ backup });
}

export function forgetBackup() {
  try { localStorage.removeItem(BACKUP_KEY); } catch { /* nothing kept */ }
  set({ backup: null });
}

/** For tests. */
export function resetImportStateForTests() {
  state = { image: null, prefs: readPrefs(), backup: readBackup() };
  subs.forEach((f) => f());
}
