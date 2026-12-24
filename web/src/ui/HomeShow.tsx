/**
 * Home's opening (docs/BUILDING.md "Opening Home", docs/LOOK.md "The opening"): once per app launch the building
 * settles, then the camera flies in to the home. A tap, a click or any key skips to the end; Reduce motion cuts to it.
 * The rules are lib/home-show.ts; the engine does the moving.
 */
import { useLayoutEffect, useRef } from 'react';
import type { House, Quality } from '../engine';
import { setOpeningActive } from '../lib/activity';
import { introBeats, markIntroPlayed, skipsIntro } from '../lib/home-show';
import { useMediaQuery } from './media';

export function HomeIntro({ house, onDone }: { house: House; quality?: Quality; onDone: () => void }) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const coarse = useMediaQuery('(pointer: coarse)');
  /** Skips to the end (a tap or click on the view; keys are caught in the effect). */
  const skip = useRef<() => void>(() => {});
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  // In the same step as it shows: on a slow device a key pressed in its first moment came before anyone listened.
  useLayoutEffect(() => {
    markIntroPlayed();
    setOpeningActive(true);
    const outside = house.view === 'building';
    const beats = introBeats({ building: outside, reduced });
    let i = -1, over = false, landed = !outside;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { over = true; clearTimeout(timer); setOpeningActive(false); };
    const finish = () => {
      if (over) return;
      stop();
      // Cut short: straight to Home's own view, in one step. Nothing of the tour is drawn: it ends before a frame.
      if (!landed) { house.tour.start({ top: 0, right: 0, bottom: 0, left: 0 }, { fill: false, endAt: 'home' }); house.tour.end(); }
      doneRef.current();
    };
    const next = () => {
      if (over) return;
      i += 1;
      const b = beats[i];
      if (!b) { landed = beats.length > 0; finish(); return; }
      if (b.kind === 'settle') { timer = setTimeout(next, house.settleOutside(b.ms)); return; }
      house.goInside();
      timer = setTimeout(next, b.ms);
    };
    // Skip: any key (but a modifier alone), a tap or a click anywhere on the view.
    const onKey = (e: KeyboardEvent) => { if (skipsIntro(e.key)) { e.preventDefault(); e.stopPropagation(); finish(); } };
    window.addEventListener('keydown', onKey, true);
    skip.current = finish;
    next();
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (!over) stop();
    };
    // Once per mount: the opening plays once per launch.
  }, []);

  return (
    <div className="home-intro" data-reduced={reduced || undefined} onPointerDown={(e) => { e.preventDefault(); skip.current(); }}>
      <p className="home-intro-skip plate near">{coarse ? 'Tap to skip' : 'Click or press a key to skip'}</p>
    </div>
  );
}
