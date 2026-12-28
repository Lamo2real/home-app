/**
 * What the owner is in the middle of, so pop-ups (the update pop-up, the welcome card) never interrupt:
 * a Plan gesture or an unfinished Plan drawing, typing in a field, a pending layout save, an open dialog,
 * walking inside a room (docs/WALK.md).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';

let gesture = false;
let drawing = false;
let walking = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

/** The Plan reports a press-drag-release here (PlanCanvas onGesture). */
export function setPlanGesture(on: boolean): void {
  if (gesture === on) return;
  gesture = on;
  tell();
}

/** The Plan reports an unfinished drawing here (a wall or a room being placed click by click). */
export function setPlanDraft(on: boolean): void {
  if (drawing === on) return;
  drawing = on;
  tell();
}

/** The 3D view reports walking inside a room here (Stage, on the engine's walk event). */
export function setWalkActive(on: boolean): void {
  if (walking === on) return;
  walking = on;
  tell();
}

/**
 * Home's opening plays (docs/BUILDING.md "Opening Home"): like walking, nothing pops up over it. ui/HomeShow.tsx
 * reports it here.
 */
let opening = false;
export function setOpeningActive(on: boolean): void {
  if (opening === on) return;
  opening = on;
  tell();
}

/** Home asks something in the place where the welcome card would stand (ui/StreetOffer.tsx): the card waits. */
let question = false;
export function setQuestionUp(on: boolean): void {
  if (question === on) return;
  question = on;
  tell();
}
export function useQuestionUp(): boolean {
  return useSyncExternalStore(subscribeActivity, () => question, () => false);
}

/** Walking inside a room, or Home's opening playing: a card over the view would block the room and the keys. */
export function walkingNow(): boolean {
  return walking || opening;
}

/** Re-renders while walking starts and stops. */
export function useWalkingNow(): boolean {
  return useSyncExternalStore(subscribeActivity, walkingNow, () => false);
}

/** A press-drag in the Plan, or a drawing made of several clicks that isn't finished yet. */
export function planGestureActive(): boolean {
  return gesture || drawing;
}

/** Focus is in a text field, number field, list box or editable text: the owner is typing. */
export function typingNow(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el || el === document.body) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = (el as HTMLInputElement).type;
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(type);
}

/** Nothing has focus (the page itself): moving focus to a pop-up takes nothing away from the owner. */
export function focusIsFree(): boolean {
  const el = document.activeElement;
  return !el || el === document.body || el === document.documentElement;
}

export function subscribeActivity(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** A modal dialog is open anywhere on the page (confirm dialogs, the Plan's alert dialog). */
export function dialogOpenNow(): boolean {
  return !!document.querySelector('[aria-modal="true"], [role="alertdialog"], dialog[open]');
}

/**
 * Re-reads `check` whenever an edit starts or ends and every half second, so a pop-up appears as soon as
 * the coast is clear.
 */
export function useClear(check: () => boolean, active = true): boolean {
  const [clear, setClear] = useState(() => (active ? check() : false));
  useEffect(() => {
    if (!active) { setClear(false); return; }
    const read = () => setClear(check());
    read();
    const off = subscribeActivity(read);
    const t = setInterval(read, 500);
    return () => { off(); clearInterval(t); };
  }, [check, active]);
  return clear;
}

/** What may be going on that a pop-up must not interrupt. */
export type Activity = {
  signingIn: boolean; homeLoaded: boolean; planGesture: boolean; savePending: boolean; dialogOpen: boolean;
  /** Typing in a field: a pop-up that takes focus could turn the next Enter into its button. */
  typing?: boolean;
  /** Walking inside a room (docs/WALK.md): the card waits until the owner leaves. */
  walking?: boolean;
};

/** A card or pop-up may appear only over a loaded home with no edit, save or dialog in progress. */
export function mayInterrupt(a: Activity, opts: { needsHome?: boolean; waitForSave?: boolean } = {}): boolean {
  if (a.signingIn || a.planGesture || a.dialogOpen || a.typing || a.walking) return false;
  if (opts.needsHome && !a.homeLoaded) return false;
  if (opts.waitForSave && a.savePending) return false;
  return true;
}
