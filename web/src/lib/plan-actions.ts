/**
 * What can be done to what is picked on the Plan, in plain words: the small bar that floats next to the
 * selection, the menu behind its "More" (and a right-click), and the keys sheet. Pure, so the lists and
 * the bar's place are tested without a browser (docs/LAYOUT-EDITOR.md "The bar, the menu and the keys").
 */
import type { HomeLayout } from '../../../shared/contract';
import type { ElementRef } from './layout-edit';
import type { AlignMode } from './multi';
import { canGroup, canReorder, inAnyGroup, isLocked } from './arrange';

export type ActionId =
  | 'turn' | 'rename' | 'duplicate' | 'delete' | 'copy' | 'cut' | 'paste' | 'similar' | 'pick-more'
  | 'line-up' | `align-${AlignMode}` | 'spread-x' | 'spread-y'
  | 'select-all' | 'fit' | 'keys' | 'more'
  | 'lock' | 'unlock' | 'group' | 'ungroup' | 'front' | 'back';

export interface PlanAction {
  id: ActionId;
  label: string;
  /** The key that does the same, as the keys sheet writes it. */
  keys?: string;
  danger?: boolean;
  disabled?: boolean;
}

/** A row in the menu: an action, a line between groups, or a small heading. */
export type MenuRow = PlanAction | { sep: true } | { heading: string };

const ALIGN_WORDS: Record<AlignMode, string> = {
  left: 'Left edges', centre: 'Centres, side to side', right: 'Right edges',
  top: 'Top edges', middle: 'Middles, up and down', bottom: 'Bottom edges',
};
export const ALIGN_MODES: AlignMode[] = ['left', 'centre', 'right', 'top', 'middle', 'bottom'];

/** Whether one quarter turn makes sense: furniture, and the lamps drawn as a line (strips, tracks). */
export function canTurn(l: HomeLayout, ref: ElementRef | null): boolean {
  if (!ref) return false;
  if (ref.type === 'furniture') return l.furniture.some((f) => f.id === ref.id);
  if (ref.type === 'fixture') {
    const f = l.fixtures.find((x) => x.id === ref.id);
    return !!f && (f.kind === 'strip' || f.kind === 'track');
  }
  return false;
}

/** Turned a quarter to the right (clockwise on the plan), in (-180, 180]. */
export function quarterTurn(degrees: number | undefined): number {
  const d = ((degrees ?? 0) - 90) % 360;
  const n = d <= -180 ? d + 360 : d > 180 ? d - 360 : d;
  return Math.round(n * 1e6) / 1e6 || 0;
}

/**
 * The bar next to the selection: at most four actions and "More". Many picked: line up, duplicate,
 * delete. One thing: turn (when it turns), duplicate (not a door or window), delete.
 */
export function barActions(l: HomeLayout, sel: ElementRef | null, group: ElementRef[]): PlanAction[] {
  const more: PlanAction = { id: 'more', label: 'More' };
  const picked = group.length > 1 ? group : sel ? [sel] : [];
  // All locked: the one thing to do is unlock (More has the rest).
  if (picked.length && picked.every((r) => isLocked(l, r))) return [{ id: 'unlock', label: 'Unlock' }, more];
  if (group.length > 1) {
    return [
      { id: 'line-up', label: 'Line up' },
      { id: 'duplicate', label: 'Copy' },
      { id: 'delete', label: 'Delete', danger: true },
      more,
    ];
  }
  if (!sel) return [];
  const out: PlanAction[] = [];
  if (canTurn(l, sel)) out.push({ id: 'turn', label: 'Turn' });
  if (sel.type === 'room') out.push({ id: 'rename', label: 'Name' });
  if (sel.type !== 'opening') out.push({ id: 'duplicate', label: 'Copy' });
  out.push({ id: 'delete', label: 'Delete', danger: true });
  out.push(more);
  return out;
}

/** The rows of "Line up" alone: what the bar's Line up button opens. */
export function arrangeRows(count: number): MenuRow[] {
  return [
    { heading: 'Line these up' },
    ...ALIGN_MODES.map((m): PlanAction => ({ id: `align-${m}`, label: ALIGN_WORDS[m], disabled: count < 2 })),
    { heading: 'Space these evenly' },
    { id: 'spread-x', label: 'Across', disabled: count < 3 },
    { id: 'spread-y', label: 'Up and down', disabled: count < 3 },
  ];
}

/**
 * The menu behind "More", or a right-click. On something: what the bar has and the rest. On open floor:
 * paste, pick everything, show the whole plan. The keys sheet is always last.
 */
export function menuRows(l: HomeLayout, sel: ElementRef | null, group: ElementRef[], canPaste: boolean): MenuRow[] {
  const rows: MenuRow[] = [];
  const many = group.length > 1;
  const paste: PlanAction = { id: 'paste', label: 'Paste', keys: '⌘V', disabled: !canPaste };
  const picked = many ? group : sel ? [sel] : [];
  const locked = picked.some((r) => isLocked(l, r));
  /** Lock, groups and order: the rows that change how things are kept, not where they are. */
  const keep: MenuRow[] = [];
  if (picked.length) keep.push(locked ? { id: 'unlock', label: many ? 'Unlock them' : 'Unlock' } : { id: 'lock', label: many ? 'Lock them' : 'Lock it', keys: 'L' });
  if (many && canGroup(group)) keep.push({ id: 'group', label: 'Group these', keys: '⌘G' });
  if (inAnyGroup(l, picked)) keep.push({ id: 'ungroup', label: 'Ungroup', keys: '⇧⌘G' });
  if (canReorder(picked)) keep.push({ id: 'front', label: 'To the front' }, { id: 'back', label: 'To the back' });
  if (many) {
    rows.push(...arrangeRows(group.length), { sep: true });
    rows.push(
      { id: 'duplicate', label: 'Make a copy', keys: '⌘D' },
      { id: 'copy', label: 'Copy to paste later', keys: '⌘C' },
      { id: 'cut', label: 'Cut to paste later', keys: '⌘X' },
      paste,
      { sep: true },
      ...keep,
      { sep: true },
      { id: 'delete', label: `Delete these ${group.length}`, keys: '⌫', danger: true },
    );
  } else if (sel) {
    if (canTurn(l, sel)) rows.push({ id: 'turn', label: 'Turn a quarter', keys: 'R' });
    if (sel.type === 'room') rows.push({ id: 'rename', label: 'Change the name' });
    if (sel.type !== 'opening') rows.push({ id: 'duplicate', label: 'Make a copy', keys: '⌘D' });
    if (sel.type !== 'opening') rows.push({ id: 'copy', label: 'Copy to paste later', keys: '⌘C' }, { id: 'cut', label: 'Cut to paste later', keys: '⌘X' });
    rows.push(paste, { sep: true });
    if (sel.type !== 'opening') rows.push({ id: 'similar', label: 'Pick all like this' });
    rows.push({ id: 'pick-more', label: 'Pick more', keys: '⇧ click' }, { sep: true });
    rows.push(...keep, { sep: true });
    rows.push({ id: 'delete', label: 'Delete', keys: '⌫', danger: true, disabled: locked });
  } else {
    rows.push(paste, { id: 'select-all', label: 'Pick everything', keys: '⌘A' }, { id: 'fit', label: 'Show the whole plan' });
  }
  rows.push({ sep: true }, { id: 'keys', label: 'Keys', keys: '?' });
  return rows;
}

/** Every key the Plan answers, in plain words, grouped for the sheet. */
export const SHORTCUTS: { title: string; rows: { keys: string[]; does: string }[] }[] = [
  {
    title: 'Pick',
    rows: [
      { keys: ['Click'], does: 'Pick one thing. Click again on the same spot for the one under it.' },
      { keys: ['⇧', 'Click'], does: 'Add it to what is picked, or take it away.' },
      { keys: ['Drag on the floor'], does: 'Draw a box: everything inside it is picked.' },
      { keys: ['⌘', 'A'], does: 'Pick everything.' },
      { keys: ['Esc'], does: 'Let go, or stop drawing.' },
    ],
  },
  {
    title: 'Change',
    rows: [
      { keys: ['←', '↑', '→', '↓'], does: 'Move it 1 cm. With ⇧, 10 cm.' },
      { keys: ['R'], does: 'Turn it a quarter.' },
      { keys: ['Double-click a room'], does: 'Type its name right there.' },
      { keys: ['⌘', 'D'], does: 'Make a copy.' },
      { keys: ['⌘', 'C'], does: 'Copy, to paste later.' },
      { keys: ['⌘', 'X'], does: 'Cut, to paste later.' },
      { keys: ['⌘', 'V'], does: 'Paste.' },
      { keys: ['⌫'], does: 'Delete.' },
      { keys: ['L'], does: 'Lock it, so it cannot be moved or deleted. L again unlocks it.' },
      { keys: ['⌘', 'G'], does: 'Group what is picked, so it moves together.' },
      { keys: ['⌘', '⇧', 'G'], does: 'Ungroup.' },
      { keys: ['⌘', 'Z'], does: 'Undo.' },
      { keys: ['⌘', '⇧', 'Z'], does: 'Redo.' },
    ],
  },
  {
    title: 'Move around',
    rows: [
      { keys: ['Scroll'], does: 'Move the plan. Pinch, or ⌘ and scroll, to zoom.' },
      { keys: ['Alt', 'Drag'], does: 'Drag freely, without sticking to walls and corners.' },
      { keys: ['?'], does: 'Show these keys.' },
    ],
  },
];

export type Rect = { l: number; t: number; r: number; b: number };

const overlaps = (a: Rect, b: Rect) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

/**
 * Where the bar goes: centred over the selection's screen box with a small gap, or under it when there
 * is no room above, kept inside the canvas and off what already floats there (the tool bar, the sheet).
 * Returns the bar's top-left corner, and `clear: false` when no spot near it is free (the bar then hides).
 */
export function placeBar(box: Rect, canvas: { w: number; h: number }, bar: { w: number; h: number }, cover: Rect[] = [], gap = 10): { x: number; y: number; below: boolean; clear: boolean } {
  const edge = 8;
  const cx = (box.l + box.r) / 2;
  const x = Math.min(Math.max(cx - bar.w / 2, edge), Math.max(edge, canvas.w - bar.w - edge));
  const fits = (y: number) => {
    const r: Rect = { l: x, t: y, r: x + bar.w, b: y + bar.h };
    return y >= edge && y + bar.h <= canvas.h - edge && !cover.some((c) => overlaps(r, c));
  };
  const above = box.t - gap - bar.h;
  const under = box.b + gap;
  if (fits(above)) return { x, y: above, below: false, clear: true };
  if (fits(under)) return { x, y: under, below: true, clear: true };
  // Picked things fill the plan (Pick everything on a big screen): sit inside the box, at the first clear
  // spot down from its top, so the bar still shows.
  for (let y = Math.max(box.t, edge) + gap; y + bar.h <= Math.min(box.b, canvas.h - edge); y += 8) {
    if (fits(y)) return { x, y, below: true, clear: true };
  }
  // Neither is clear: keep it in the canvas, above when the selection is low, else below.
  const y = Math.min(Math.max(box.t > canvas.h / 2 ? above : under, edge), Math.max(edge, canvas.h - bar.h - edge));
  return { x, y, below: y > box.t, clear: false };
}
