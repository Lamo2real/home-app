/**
 * A floor plan change the server does not have yet (docs/LAYOUT-EDITOR.md "Saving"): kept on this device, under the
 * account's own key, until it is saved, so closing Lumen without internet loses nothing. It goes when the owner signs
 * out or somebody else signs in (lib/account.ts).
 */
import type { HomeLayout } from '../../../shared/contract';
import { localStore, readItem, writeItem } from './storage';

export type Unsent = {
  /** The server's copy these changes were made on. */
  base: HomeLayout | null;
  layout: HomeLayout;
  /** `print` of every copy sent without an answer: the server may hold one of them after all. */
  tried: string[];
};

const PREFIX = 'lumen.unsent.';
const keyFor = (sub: string) => `${PREFIX}${sub}`;

const isLayout = (v: unknown): v is HomeLayout => {
  const l = v as Partial<HomeLayout> | null;
  return !!l && typeof l === 'object' && typeof l.version === 'number' && typeof l.name === 'string'
    && [l.rooms, l.walls, l.furniture, l.fixtures].every(Array.isArray);
};

/** What was kept for this account, or null when there is nothing (or nothing that can be read). */
export function readUnsent(sub: string): Unsent | null {
  try {
    const v = JSON.parse(readItem(keyFor(sub)) ?? 'null') as Partial<Unsent> | null;
    if (!v || !isLayout(v.layout)) return null;
    return {
      base: isLayout(v.base) ? v.base : null, layout: v.layout,
      tried: Array.isArray(v.tried) ? v.tried.filter((x): x is string => typeof x === 'string') : [],
    };
  } catch { return null; }
}

/** Keeps it, and gives back exactly what was written (for `dropUnsent`). */
export function keepUnsent(sub: string, unsent: Unsent): string {
  const text = JSON.stringify(unsent);
  writeItem(keyFor(sub), text);
  return text;
}

/** Saved. Only what this window wrote goes: another window may have kept something newer. */
export function dropUnsent(sub: string, text: string): void {
  if (readItem(keyFor(sub)) === text) writeItem(keyFor(sub), null);
}

/** Nothing stays on this device, whoever's it is. */
export function forgetUnsent(): void {
  try {
    const s = localStore();
    if (!s) return;
    Array.from({ length: s.length }, (_, i) => s.key(i)).forEach((k) => { if (k?.startsWith(PREFIX)) s.removeItem(k); });
  } catch { /* storage is off: nothing is kept there */ }
}
