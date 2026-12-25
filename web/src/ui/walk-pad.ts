/**
 * Asks the browser what a game controller does while you walk (docs/WALK.md "A game controller"); lib/walk-pad.ts says
 * what that means. Looked at a few times a second while nothing is pressed, and every frame while something is.
 */
import { newPress } from '../lib/sound';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { House } from '../engine';
import { PAD, PAD_AT_REST, padIn, readPad, type PadPress } from '../lib/walk-pad';

/** Walks and looks with the pad, and hands on what is pressed. True while a pad is there. */
export function useWalkPad(house: House | null, press: (p: PadPress) => void): boolean {
  const [there, setThere] = useState(false), latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    if (!house || typeof navigator.getGamepads !== 'function') return;
    let was = PAD_AT_REST, still = true, timer = 0, raf = 0;
    const look = () => {
      timer = raf = 0;
      let pad = null;
      try { pad = padIn(navigator.getGamepads()); } catch { /* not allowed here */ }
      setThere(!!pad);
      if (!pad) { if (!still) house.walkInput({ forward: 0, right: 0 }); was = PAD_AT_REST; still = true; return; } // it says so when one comes
      const now = readPad(pad, was);
      was = now.was;
      // Only while it is used: the keys, the mouse and the phone's stick stay as they are.
      if (!now.idle || !still) house.walkInput(now.input);
      still = now.idle;
      now.presses.forEach((p) => { newPress(); latest.current(p); });
      if (now.idle) timer = window.setTimeout(look, PAD.every); else raf = requestAnimationFrame(look);
    };
    const wake = () => { if (!timer && !raf) look(); };
    wake();
    window.addEventListener('gamepadconnected', wake);
    return () => {
      window.removeEventListener('gamepadconnected', wake);
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      if (!still) house.walkInput({ forward: 0, right: 0 });
    };
  }, [house]);
  return there;
}

/** The scene before or after the one the pad is on, in the scene bar: it gets the focus, and `use` presses it. */
export function scenesByPad(p: 'before' | 'after' | 'use' | 'off'): boolean {
  const all = [...document.querySelectorAll<HTMLButtonElement>('.scenebar .scene-chip')], at = all.findIndex((b) => b === document.activeElement && b.dataset.pad === 'true');
  if (p === 'use') { if (at >= 0) all[at]!.click(); return at >= 0; }
  all.forEach((b) => { delete b.dataset.pad; });
  if (p === 'off') { all[at]?.blur(); return at >= 0; }
  // On a phone held upright the scenes are folded into one button: that opens first, and then the scene has the focus.
  const folded = all.length ? null : document.querySelector<HTMLButtonElement>('.walk-scenes[aria-expanded="false"]');
  if (folded) { flushSync(() => folded.click()); return !!document.querySelector('.scenebar .scene-chip') && scenesByPad(p); }
  const first = all.findIndex((b) => b.getAttribute('aria-pressed') === 'true'), from = at >= 0 ? at : first;
  const next = all[(from + (p === 'after' ? 1 : -1) + all.length) % all.length];
  if (!next) return false;
  next.dataset.pad = 'true';
  next.focus({ preventScroll: true });
  next.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  return true;
}
