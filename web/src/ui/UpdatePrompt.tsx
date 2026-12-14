import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { dialogOpenNow, focusIsFree, planGestureActive, typingNow, useClear, walkingNow } from '../lib/activity';
import { mayInterrupt } from '../lib/nudge';
import { applyUpdate, snoozeUpdate, useUpdate } from '../lib/update';
import { useAppStore } from './context';

/**
 * "A new version of Lumen is ready." (docs/UPDATES.md). Waits while a Plan gesture or drawing, typing in
 * a field, a layout save or a dialog is in progress, and while the Plan page is open (it would cover the
 * Plan's sheet and inspector). Focus goes to Update now only when nothing else has focus, so a key meant
 * for the page never presses it. Escape means Later only while focus is in the pop-up.
 */
export function UpdatePrompt({ hold = false }: { hold?: boolean }) {
  const store = useAppStore();
  const { available } = useUpdate();
  const [shown, setShown] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  const now = useRef<HTMLButtonElement>(null);
  const check = useCallback(() => mayInterrupt({
    signingIn: false, homeLoaded: true, planGesture: planGestureActive(),
    savePending: store.layoutSavePending(), dialogOpen: dialogOpenNow(), typing: typingNow(), walking: walkingNow(),
  }, { waitForSave: true }), [store]);
  const clear = useClear(check, available && !shown && !hold);

  useEffect(() => {
    if (!available) setShown(false);
    else if (clear && !hold) setShown(true);
  }, [available, clear, hold]);

  const visible = shown && available && !hold;

  useEffect(() => {
    if (!visible) return;
    if (focusIsFree()) now.current?.focus({ preventScroll: true });
    const el = pop.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'Escape' || e.key === 'Esc') && !e.defaultPrevented && !dialogOpenNow()) { e.preventDefault(); snoozeUpdate(); }
    };
    // On the pop-up itself: an Escape the Plan or a field uses never counts as Later.
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [visible]);

  if (!visible) return null;
  return (
    <div ref={pop} className="update-pop glass" role="status" aria-live="polite" data-testid="update-pop">
      <span className="update-icon" aria-hidden="true"><RefreshCw size={20} /></span>
      <p className="update-text"><strong>A new version of Lumen is ready.</strong></p>
      <div className="update-actions">
        <button ref={now} className="btn primary update-now" onClick={() => { applyUpdate(); }}>Update now</button>
        <button className="btn ghost update-later" onClick={() => snoozeUpdate()}>Later</button>
      </div>
    </div>
  );
}
