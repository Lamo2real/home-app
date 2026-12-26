/**
 * First-use tips on the Plan: one short sentence the first time something new shows, said once and
 * kept as seen on this device (docs/LAYOUT-EDITOR.md "First-use tips"). Each tool also has its own line
 * while it is on (the drawing note); these cover picking, the bar and picking many.
 */
import type { ActionId } from './plan-actions';

export type HintId = 'plan' | 'bar' | 'many';

export const HINT_KEY = 'lumen.plan.hints';

/** What the words may name: the buttons that float next to what is picked, and whether the phone's sheet is down. */
export type OnScreen = { bar: readonly ActionId[]; closed: boolean };

/** What the bar's buttons do, in the order the bar has them. */
const DOES: Partial<Record<ActionId, string>> = { turn: 'turn it', rename: 'name it', duplicate: 'copy it', delete: 'delete it', unlock: 'unlock it' };

/** The words, for a finger or a mouse. They name only what is on the screen. */
export function hintText(id: HintId, touch: boolean, on: OnScreen = { bar: [], closed: false }): string {
  const tap = touch ? 'Tap' : 'Click';
  switch (id) {
    case 'plan': return touch
      ? 'Tap a thing to pick it, then drag it to move it. Two fingers move and zoom the plan.'
      : 'Click a thing to pick it, then drag it to move it. Drag on the floor to pick many at once.';
    case 'bar': {
      const does = on.bar.flatMap((a) => DOES[a] ?? []);
      if (!does.length) return on.closed ? `${tap} here to see all you can do with it.` : 'All you can do with it is right here.';
      const last = does.pop()!;
      return `The buttons next to it ${does.length ? `${does.join(', ')} or ${last}` : last}.${on.bar.includes('more') ? ' More has the rest.' : ''}`;
    }
    case 'many': return `Drag any of them to move them all. ${on.closed && !on.bar.includes('line-up') ? `${tap} here to line them up.` : 'Line up puts them in a neat row.'}`;
  }
}

/** Which tip to show now, if any: the newest thing on screen that has not been seen yet. */
export function nextHint(seen: ReadonlySet<HintId>, s: { tool: string; picked: boolean; many: boolean; drawing: boolean }): HintId | null {
  if (s.tool !== 'select' || s.drawing) return null;
  if (s.many) return seen.has('many') ? null : 'many';
  if (s.picked) return seen.has('bar') ? null : 'bar';
  return seen.has('plan') ? null : 'plan';
}

/**
 * Tips that count as seen once the owner has moved past them: picking a thing means they found out how
 * (the "plan" tip), and so on. Returns the new set, or the same one when nothing changed.
 */
export function markPassed(seen: ReadonlySet<HintId>, s: { picked: boolean; many: boolean }): ReadonlySet<HintId> {
  const add: HintId[] = [];
  if ((s.picked || s.many) && !seen.has('plan')) add.push('plan');
  if (s.many && !seen.has('bar')) add.push('bar');
  return add.length ? new Set([...seen, ...add]) : seen;
}

const ALL: HintId[] = ['plan', 'bar', 'many'];

export function loadSeen(): Set<HintId> {
  try {
    const raw = JSON.parse(localStorage.getItem(HINT_KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x): x is HintId => ALL.includes(x as HintId)) : []);
  } catch {
    return new Set();
  }
}

export function saveSeen(seen: ReadonlySet<HintId>) {
  try { localStorage.setItem(HINT_KEY, JSON.stringify([...seen])); } catch { /* private mode: shown again next time */ }
}
