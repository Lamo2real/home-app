/**
 * Moves the picture of the home out from under an open panel (docs/LOOK.md "The home makes room"). The sums are
 * lib/make-room.ts; this measures the panel and plays the step: 380 ms, at once with Reduce motion, then nothing runs.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Anchor, House } from '../../engine';
import { between, keepInSight, makeRoom, sameMove, STAY, unmoved, type Move, type Rect } from '../../lib/make-room';
import { matchesNow, PHONE_QUERY } from '../media';

const MS = 380;
/** The app's glide curve, close enough in plain numbers (cubic-bezier(0.32, 0.72, 0, 1)). */
const ease = (t: number) => 1 - Math.pow(1 - t, 3.4);

/** `lamp`: the lamp whose panel is open ('' when it isn't on the plan), `lampRoom` the room it is in; `room`: the room whose plate is open. */
export function useHomeMakesRoom(
  house: RefObject<House | null>, host: RefObject<HTMLElement | null>, anchors: RefObject<Record<string, Anchor>>,
  want: { on: boolean; lamp: string | null; lampRoom: string | null; room: string | null; view: string },
): void {
  const at = useRef<Move>(STAY);
  const raf = useRef(0);
  const { on, lamp, lampRoom, room, view } = want;
  // Before the next picture is drawn: with Reduce motion the home is never seen in its old place first.
  useLayoutEffect(() => {
    const h = house.current, box = host.current;
    if (!h?.ui || !box) return;
    const goal = (): Move => {
      if (!on || (lamp === null && !room)) return STAY;
      const w = box.clientWidth, hh = box.clientHeight, stage = box.parentElement;
      // Where they will stand, not where they are on their way in: offsets leave a sliding panel's movement out.
      const place = (sel: string) => { const e = stage?.querySelector<HTMLElement>(sel); return e?.offsetHeight ? { l: e.offsetLeft, t: e.offsetTop, b: e.offsetTop + e.offsetHeight } : null; };
      const panel = place('.inspector');
      if (!panel || !w || !hh) return STAY;
      // On a phone it is a sheet below the home; on a very small one held sideways it stands beside it, as on a computer.
      const phone = matchesNow(PHONE_QUERY) && panel.l < w * 0.3;
      const bar = place('.topbar'), shelf = phone ? null : place('.scenebar-wrap');
      const top = bar ? bar.b + 8 : 16;
      const free: Rect = phone
        ? { l: 8, t: top, r: w - 8, b: panel.t - 8 }
        : { l: 16, t: room ? top : 0, r: panel.l - 16, b: room && shelf ? shelf.t - 8 : hh };
      if (room) {
        const shape = h.ui.roomBox(room);
        return shape ? makeRoom(shape, free, w, hh, 0.5) : STAY;
      }
      // Over a phone's sheet there is no place for a whole home: the room of the lamp fills it, so what the panel does can be seen.
      const own = phone && lamp && lampRoom ? h.ui.roomBox(lampRoom) : null, home = own ?? h.ui.homeBox();
      const m = home ? makeRoom(home, free, w, hh, phone ? 0.8 : undefined, own ? 1.7 : 1) : STAY;
      // And the lamp that was pressed always stays in sight.
      const a = phone && lamp ? anchors.current?.[lamp] : null;
      return a ? keepInSight(m, unmoved(a, h.ui.moved ?? STAY, w, hh), free, w, hh, 44) : m;
    };
    const play = (to: Move) => {
      cancelAnimationFrame(raf.current);
      const from = h.ui.moved ?? at.current;
      if (sameMove(from, to)) { at.current = to; if (h.ui.moved && sameMove(to, STAY)) h.ui.move(null); return; }
      if (!on || matchesNow('(prefers-reduced-motion: reduce)')) { at.current = to; h.ui.move(sameMove(to, STAY) ? null : to); return; }
      const t0 = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - t0) / MS);
        at.current = between(from, to, ease(t));
        h.ui.move(t >= 1 && sameMove(to, STAY) ? null : t >= 1 ? to : at.current);
        if (t < 1) raf.current = requestAnimationFrame(step);
      };
      raf.current = requestAnimationFrame(step);
    };
    play(goal());
    if (!on) return () => cancelAnimationFrame(raf.current);
    // Another size of window, or the panel grew: measured again.
    const panel = box.parentElement?.querySelector('.inspector');
    let first = true;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (first) { first = false; return; } play(goal()); });
    ro?.observe(box);
    if (panel) ro?.observe(panel);
    return () => { ro?.disconnect(); cancelAnimationFrame(raf.current); };
  }, [house, host, anchors, on, lamp, lampRoom, room, view]);
}
