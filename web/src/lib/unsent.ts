/**
 * A floor plan change the server does not have yet (docs/LAYOUT-EDITOR.md "Saving"): kept on this device, under the
 * account's own key, until it is saved, so closing Lumen without internet loses nothing. A second window with a change
 * of its own takes a key of its own. All of it goes when the owner signs out or somebody else signs in (lib/account.ts).
 */
import type { HomeLayout } from '../../../shared/contract';
import { localStore, readItem, writeItem } from './storage';

export type Unsent = {
  /** The server's copy these changes were made on. */
  base: HomeLayout | null;
  layout: HomeLayout;
  /** `print` of every copy sent without an answer: the server may hold one of them after all. */
  tried: string[];
  /** Some of those copies themselves: what another device changed on top of one is told from what it did before. */
  copies: HomeLayout[];
  /** For each of `copies`, what in it can't show that it arrived (Store `landed`). */
  spent?: string[][];
};

/** Where one window's copy is, and exactly what was written there. */
export type Kept = { key: string; text: string };

const PREFIX = 'lumen.unsent.';
const keyFor = (sub: string) => `${PREFIX}${sub}`;

const isLayout = (v: unknown): v is HomeLayout => {
  const l = v as Partial<HomeLayout> | null;
  return !!l && typeof l === 'object' && typeof l.version === 'number' && typeof l.name === 'string'
    && [l.rooms, l.walls, l.furniture, l.fixtures].every(Array.isArray);
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function allKeys(): string[] {
  try {
    const s = localStore();
    return s ? Array.from({ length: s.length }, (_, i) => s.key(i)).filter((k): k is string => !!k?.startsWith(PREFIX)) : [];
  } catch { return []; }
}

/** What was kept for this account, one entry for each window that had a change. Empty when nothing can be read. */
export function readUnsent(sub: string): (Unsent & { kept: Kept })[] {
  const main = keyFor(sub);
  return allKeys().filter((k) => k === main || k.startsWith(`${main}#`)).sort().flatMap((key) => {
    try {
      const text = readItem(key) ?? 'null';
      const v = JSON.parse(text) as Partial<Unsent> | null;
      if (!v || !isLayout(v.layout)) return [];
      return [{
        base: isLayout(v.base) ? v.base : null, layout: v.layout,
        tried: strings(v.tried),
        copies: Array.isArray(v.copies) ? v.copies.filter(isLayout) : [],
        spent: Array.isArray(v.copies) ? v.copies.flatMap((c, i) => (isLayout(c) ? [strings(v.spent?.[i])] : [])) : [],
        kept: { key, text },
      }];
    } catch { return []; }
  });
}

/**
 * Keeps it, over `mine` (what this window wrote before) if that is still there, never over another window's copy.
 * Null when the browser would not take it (storage full or off): then nothing old stays in its place either, for an
 * old copy would come back over what was saved since. With no internet nothing can be saved, so the old one stays
 * (`offline`, and `mine` is given back): it is all there would be if Lumen were closed now.
 */
export function keepUnsent(sub: string, unsent: Unsent, mine: Kept | null, offline = false): Kept | null {
  const own = mine && readItem(mine.key) === mine.text ? mine.key : null;
  const key = own ?? (readItem(keyFor(sub)) === null ? keyFor(sub) : `${keyFor(sub)}#${Math.random().toString(36).slice(2, 8)}`);
  // The copies sent are the first to go when there is little room.
  for (const u of [unsent, { ...unsent, copies: [] }]) {
    const text = JSON.stringify(u);
    writeItem(key, text);
    if (readItem(key) === text) return { key, text };
  }
  if (offline && own) return mine;
  writeItem(key, null);
  return null;
}

/** Saved. Only what this window wrote goes: another window may have kept something newer. */
export function dropUnsent(kept: Kept): void {
  if (readItem(kept.key) === kept.text) writeItem(kept.key, null);
}

/** Nothing stays on this device, whoever's it is. */
export function forgetUnsent(): void {
  allKeys().forEach((k) => writeItem(k, null));
}
