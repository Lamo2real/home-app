/**
 * Home moves like the owner's video (docs/BUILDING.md "Opening Home", docs/TOUR.md "Rooms on Home"). Two parts, both
 * on the engine's tour (`house.tour`, CONTRACT v1.18) and the tour's own HUD and card (ui/Tour.tsx), nothing copied:
 *
 * - `HomeIntro`: once per app launch, the building settles, the camera flies in to the plan under the soft blue wash,
 *   the walls rise and the home fills in, ending on Home's own view. A tap, a click or any key skips to the end; Reduce
 *   motion cuts to it.
 * - `RoomShow`: a room tapped on Home is flown into the tour's way (that room real, the rest blueprint), with the left
 *   HUD and the right card, and the room's lamps one tap away along the bottom: a tap switches a lamp at once, it never
 *   waits for a move. Back (Esc, the X) flies out to the whole home.
 *
 * The beats and rules are lib/home-show.ts; this file only plays them. Idle: 0 frames (the engine draws only moves).
 */
import { ChevronLeft, ChevronRight, Footprints, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import type { House, Quality, TourEvent, TourInsets, TourShot } from '../engine';
import { setOpeningActive } from '../lib/activity';
import { beatLimit, introBeats, markIntroPlayed, neighbourRoom, roomLampIds, skipsIntro, type IntroBeat } from '../lib/home-show';
import { stepCounter, tourFacts } from '../lib/tour';
import { DOCK_CHART, isWide, sameShot, stepView, swipeAction, wideSizes } from '../lib/tour-play';
import { flightFrames, moveMs } from '../lib/tour-shots';
import { WALK } from '../lib/walk';
import { useApp, useAppStore, viewLight } from './context';
import { useMediaQuery } from './media';
import { Hud, RoomCard } from './Tour';

const REDUCED = '(prefers-reduced-motion: reduce)';
const OUT_MS = 160;
const IN_DELAY_MS = 120;
const NO_INSETS: TourInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/** The blue wash and soft blur over one flight (lib/tour-shots.ts flightFrames), played on layers that stay mounted. */
function useWash() {
  const wash = useRef<HTMLDivElement>(null);
  const blur = useRef<HTMLDivElement>(null);
  const play = (ms: number) => {
    const f = flightFrames();
    wash.current?.animate?.(f.wash, { duration: ms, fill: 'both', easing: 'linear' });
    blur.current?.animate?.(f.blur, { duration: ms, fill: 'both', easing: 'linear' });
  };
  return { wash, blur, play };
}

// ---------- the opening ----------

export function HomeIntro({ house, quality, onDone }: { house: House; quality: Quality; onDone: () => void }) {
  const reduced = useMediaQuery(REDUCED);
  const coarse = useMediaQuery('(pointer: coarse)');
  const { wash, blur, play } = useWash();
  const done = useRef(false);
  /** Skips to the end (a tap or click on the view; keys are caught in the effect). */
  const skip = useRef<() => void>(() => {});
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    done.current = false; // `npm run dev` runs this twice (StrictMode): the second time it starts afresh
    markIntroPlayed();
    setOpeningActive(true);
    const fromBuilding = house.view === 'building';
    const beats = introBeats({ building: fromBuilding, reduced });
    let i = -1;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let wanted: TourShot | null = null;
    let started = false;
    const finish = () => {
      if (done.current) return;
      done.current = true;
      if (timer) clearTimeout(timer);
      off();
      // The end of the opening, or a skip: Home's own view, the home real (end() lands there: endAt 'home').
      if (!started && (fromBuilding || reduced)) { house.tour.start(NO_INSETS, { fill: false, endAt: 'home' }); started = true; }
      if (started) house.tour.end();
      setOpeningActive(false);
      doneRef.current();
    };
    const next = () => {
      if (done.current) return;
      if (timer) { clearTimeout(timer); timer = null; }
      i += 1;
      const b: IntroBeat | undefined = beats[i];
      if (!b) { finish(); return; }
      if (b.kind === 'settle') {
        const ms = house.settleOutside(b.ms);
        timer = setTimeout(next, ms);
        return;
      }
      if (b.kind === 'hold') { timer = setTimeout(next, b.ms); return; }
      if (!started) {
        house.tour.start(NO_INSETS, { from: fromBuilding ? 'building' : undefined, fill: false, endAt: 'home' });
        started = true;
      }
      wanted = b.shot;
      house.tour.show(b.shot, { instant: b.instant });
      if (b.wash > 0) play(b.wash);
      // A safety net: the opening goes on even if no 'still' comes (a hidden tab draws nothing).
      timer = setTimeout(next, beatLimit(b));
    };
    const off = house.on('tour', (e: TourEvent) => {
      if (e.phase === 'still' && sameShot(e.shot, wanted)) { wanted = null; next(); }
    });
    // Skip: any key (but a modifier alone), a tap or a click anywhere on the view.
    const onKey = (e: KeyboardEvent) => { if (skipsIntro(e.key)) { e.preventDefault(); e.stopPropagation(); finish(); } };
    window.addEventListener('keydown', onKey, true);
    skip.current = finish;
    next();
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (!done.current) {
        done.current = true;
        if (timer) clearTimeout(timer);
        off();
        if (started) house.tour.end();
        setOpeningActive(false);
      }
    };
    // Once per mount: the opening plays once per launch.
  }, []);

  return (
    <div className="home-intro" data-reduced={reduced || undefined}
      onPointerDown={(e) => { e.preventDefault(); skip.current(); }}>
      <div className="tour-flight" aria-hidden="true">
        {quality === 'high' && <div ref={blur} className="tour-blur" />}
        <div ref={wash} className="tour-wash" />
      </div>
      <p className="caps home-intro-skip">{coarse ? 'Tap to skip' : 'Click or press a key to skip'}</p>
    </div>
  );
}

// ---------- a room on Home ----------

/**
 * `roomId`: the room focused on Home (null: none, the view flies back to the whole home and the tour ends). Mounted
 * while a room may be shown this way; unmounting ends it at once (walking, arranging, another tab).
 */
export function RoomShow({ house, quality, roomId, walkRef, onWalk }: {
  house: House; quality: Quality; roomId: string | null;
  /** Its Walk in button: leaving the walk puts the keyboard back on it. */
  walkRef: RefObject<HTMLButtonElement | null>;
  /** `by`: the pointer type of the press; `at`: the second tap of a double tap, on the room itself. */
  onWalk: (roomId: string, by: string, at?: { clientX: number; clientY: number }) => void;
}) {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const home = useApp((s) => s.home);
  const pending = useApp((s) => s.pending);
  const failedLights = useApp((s) => s.failed);
  const now = useApp((s) => s.now);
  const reduced = useMediaQuery(REDUCED);
  const { wash, blur, play } = useWash();
  const rootRef = useRef<HTMLDivElement>(null);
  const hudRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const ctlRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const on = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    on();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(on);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  // The view's own size, not the window's: on a computer the sidebar stays.
  const wide = isWide(box.w || window.innerWidth, box.h || window.innerHeight);
  const sizes = wideSizes(box.w || window.innerWidth);
  const chart = wide ? { w: sizes.chart, h: 112, ring: 136 } : { ...DOCK_CHART, ring: DOCK_CHART.h };
  const facts = useMemo(() => tourFacts(layout, home, { now: new Date(now), pending }), [layout, home, pending, now]);

  /** The room shown now (its shot asked for): undefined before the tour starts, null while it flies back out. */
  const running = useRef<string | null | undefined>(undefined);
  /** When this view opened over the home, ms: by a tap on a room, perhaps the first of two. */
  const openedAt = useRef(-Infinity);
  /** The tour runs for this view (a render follows when it starts and ends). */
  const [active, setActive] = useState(false);
  const stop = () => { running.current = undefined; house.tour.end(); setActive(false); };
  const [shown, setShown] = useState<{ id: string | null; vis: 'in' | 'out' | 'wait' }>({ id: null, vis: 'out' });
  const wanted = useRef<TourShot | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => { const t = setTimeout(fn, ms); timers.current.push(t); };
  const clearLater = () => { timers.current.forEach(clearTimeout); timers.current = []; };

  const insets = (): TourInsets => {
    const root = rootRef.current?.getBoundingClientRect();
    const hud = hudRef.current?.getBoundingClientRect();
    const side = sideRef.current?.getBoundingClientRect();
    const top = topRef.current?.getBoundingClientRect();
    const ctl = ctlRef.current?.getBoundingClientRect();
    if (!root || !hud || !side || !ctl || !top) return NO_INSETS;
    const r = (n: number) => Math.max(0, Math.round(n));
    if (isWide(root.width, root.height)) {
      return { top: r(top.bottom - root.top), left: r(hud.right - root.left), right: r(root.right - side.left), bottom: r(root.bottom - ctl.top) };
    }
    const card = sideRef.current?.firstElementChild?.getBoundingClientRect();
    const dockTop = card && card.height > 0 ? Math.min(side.top, card.top) : side.top;
    return { top: r(hud.bottom - root.top), left: 0, right: 0, bottom: r(root.bottom - Math.min(dockTop, ctl.top)) };
  };

  // Start, move between rooms, fly back out, end: lib/home-show.ts showAction, played here.
  useEffect(() => {
    const go = (id: string) => {
      clearLater();
      const shot: TourShot = { kind: 'room', roomId: id };
      const first = running.current === undefined;
      running.current = id;
      setShown((s) => ({ id: s.id, vis: 'out' }));
      later(() => {
        setShown({ id, vis: 'wait' });
        wanted.current = shot;
        house.tour.show(shot, { instant: reduced });
        if (!reduced) play(moveMs('room'));
        later(() => setShown((s) => (s.id === id && s.vis === 'wait' ? { id, vis: 'in' } : s)), (reduced ? 0 : moveMs('room')) + 1500);
      }, first || reduced ? 0 : OUT_MS);
    };
    if (roomId) {
      if (running.current === undefined) {
        openedAt.current = performance.now();
        house.tour.start(insets(), { fill: false, endAt: 'home' });
        setActive(true);
      }
      if (running.current !== roomId) go(roomId);
      return;
    }
    if (running.current) {
      // Back to the whole home: the words leave, the camera flies out as every room fills in, then the tour ends.
      clearLater();
      running.current = null;
      setShown({ id: null, vis: 'out' });
      wanted.current = { kind: 'home' };
      house.tour.show({ kind: 'home' }, { instant: reduced });
      if (!reduced) play(moveMs('home'));
      later(() => { if (running.current === null) stop(); }, (reduced ? 0 : moveMs('home') + 800) + 1500);
    }
    // insets are read from the DOM each time.
  }, [roomId, house]);

  // Unmounted (walking, arranging, another tab): the tour ends at once.
  useEffect(() => () => {
    clearLater();
    if (running.current !== undefined) { running.current = undefined; house.tour.end(); }
  }, [house]);

  // Landing brings the words in; the fly-out back to the whole home ends the tour.
  useEffect(() => house.on('tour', (e: TourEvent) => {
    if (!sameShot(e.shot, wanted.current)) return;
    if (e.shot.kind === 'room' && (e.phase === 'filling' || e.phase === 'still')) {
      const id = e.shot.roomId;
      later(() => setShown((s) => (s.id === id && s.vis === 'wait' ? { id, vis: 'in' } : s)), reduced ? 0 : IN_DELAY_MS);
    }
    if (e.shot.kind === 'home' && e.phase === 'still' && running.current === null) {
      clearLater();
      stop();
    }
  }), [house, reduced]);

  // The space the words take, and the boxes the blueprint fades from, measured as each room's words are laid out.
  useLayoutEffect(() => {
    if (running.current === undefined || !house.tour.running) return;
    const root = rootRef.current?.getBoundingClientRect();
    if (!root) return;
    const els = [hudRef.current?.querySelector('.tour-hud'), sideRef.current?.firstElementChild, ctlRef.current?.querySelector('.tour-buttons'), topRef.current];
    const rects = els.flatMap((e) => {
      const b = e?.getBoundingClientRect();
      return b && b.width > 0 && b.height > 0 ? [{ x: b.left - root.left, y: b.top - root.top, w: b.width, h: b.height }] : [];
    });
    house.tour.setMask(rects.length ? rects : null);
    house.tour.start(insets());
  }, [shown.id, shown.vis, wide, box.w, box.h, active]);

  // Keys: Esc back to the whole home (a lamp's sheet closes first), ← and → the room before and after.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !roomId) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === 'Escape') { if (!store.get().selection) store.setFocusRoom(null); return; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const n = neighbourRoom(store.get().layout, roomId, e.key === 'ArrowRight' ? 1 : -1);
        if (n) { e.preventDefault(); store.setFocusRoom(n); }
      }
    };
    // Capture: before a lamp sheet's own Esc closes it, so one Esc does one thing.
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [roomId, store]);

  const down = useRef<{ x: number; y: number; id: number } | null>(null);
  const onDown = (e: RPointerEvent) => { if (e.isPrimary) down.current = { x: e.clientX, y: e.clientY, id: e.pointerId }; };
  const onUp = (e: RPointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!d || d.id !== e.pointerId || !roomId) return;
    // The second tap of a double tap: the first one opened this view over the room, this one walks in (docs/WALK.md "Getting in").
    if (e.timeStamp - openedAt.current < WALK.doubleMs && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && !(e.target as Element).closest('button')) {
      onWalk(roomId, e.pointerType, { clientX: e.clientX, clientY: e.clientY });
      return;
    }
    const a = swipeAction(e.clientX - d.x, e.clientY - d.y);
    const n = a ? neighbourRoom(layout, roomId, a === 'next' ? 1 : -1) : null;
    if (n) store.setFocusRoom(n);
  };

  const step = shown.id ? facts.steps.find((s) => s.kind === 'room' && s.room.id === shown.id) : undefined;
  const view = step ? stepView(facts, step.n) : null;
  const vis = shown.vis === 'in' ? 'in' : 'out';
  const showing = active || !!roomId;
  const lampRoom = roomId ?? null;
  const lampIds = useMemo(() => (lampRoom ? roomLampIds(layout, home, lampRoom) : []), [layout, home, lampRoom]);
  const lights = { home, pending, failed: failedLights };
  const name = roomId ? layout.rooms.find((r) => r.id === roomId)?.name ?? 'this room' : '';

  if (!showing) return null;
  return (
    <div ref={rootRef} className="tour room-show" data-wide={wide || undefined} data-reduced={reduced || undefined}
      style={{ ['--tour-g' as string]: `${sizes.gutter}px`, ['--tour-hud' as string]: `${sizes.hud}px`, ['--tour-card' as string]: `${sizes.card}px`, ['--dock-h' as string]: '184px' } as CSSProperties}
      onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { down.current = null; }}>
      {!reduced && (
        <div className="tour-flight" aria-hidden="true">
          {quality === 'high' && <div ref={blur} className="tour-blur" />}
          <div ref={wash} className="tour-wash" />
        </div>
      )}
      <div className="tour-shade" data-shade={vis} aria-hidden="true" />
      <p className="sr-only" aria-live="polite">{vis === 'in' && view ? `${view.title}, ${view.rows.map((r) => `${r.label} ${r.value}`).join(', ')}` : ''}</p>

      <div className="tour-hud-slot" ref={hudRef}>
        {view && <Hud view={view} vis={vis} walls={false} barRef={{ current: null }} pctRef={{ current: null }} />}
      </div>
      <div className="tour-side" ref={sideRef}>
        {view?.kind === 'room' && <RoomCard key={view.n} view={view} vis={vis} chart={chart} reduced={reduced} />}
      </div>

      <div className="tour-top" ref={topRef}>
        {view && <p className="caps tour-counter num" aria-hidden="true">{stepCounter(view.n, facts.total)}</p>}
        {roomId && (
          <button ref={walkRef} className="chip glass labelled room-show-walk" onClick={(e) => onWalk(roomId, (e.nativeEvent as PointerEvent).pointerType ?? '')} aria-label={`Walk around ${name}`} title={`Walk around ${name}`}>
            <Footprints size={16} strokeWidth={1.8} /><span className="chip-text">Walk in</span>
          </button>
        )}
        <button className="tour-btn" onClick={() => store.setFocusRoom(null)} aria-label="Back to the whole home" title="Back to the whole home (Esc)">
          <X size={20} strokeWidth={1.6} />
        </button>
      </div>

      <div className="tour-controls room-show-controls" ref={ctlRef}>
        <div className="tour-buttons">
          <button className="tour-btn" disabled={!roomId} onClick={() => { const n = roomId && neighbourRoom(layout, roomId, -1); if (n) store.setFocusRoom(n); }}
            aria-label="Previous room" title="Previous room (←)"><ChevronLeft size={22} strokeWidth={1.6} /></button>
          {lampIds.length > 0 && (
            <ul className="room-lamps" aria-label={`Lamps in ${name}`}>
              {lampIds.map((id) => {
                const v = viewLight(lights, id);
                if (!v) return null;
                const on = v.shown.on && v.light.reachable;
                return (
                  <li key={id}>
                    <button className="room-lamp" aria-pressed={on} disabled={!v.light.reachable} data-state={v.state}
                      style={{ ['--light' as string]: on ? v.color : 'transparent' }}
                      onClick={(e) => { e.stopPropagation(); store.toggleLight(id); }}
                      aria-label={`${v.light.name}: ${!v.light.reachable ? 'not reachable' : on ? `on, ${Math.round(v.shown.brightness)} %. Turn off` : 'off. Turn on'}`}>
                      <span className="room-lamp-dot" aria-hidden="true" />
                      <span className="room-lamp-name">{v.light.name}</span>
                      <span className="room-lamp-state num" aria-hidden="true">{!v.light.reachable ? 'Away' : on ? `${Math.round(v.shown.brightness)} %` : 'Off'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <button className="tour-btn" disabled={!roomId} onClick={() => { const n = roomId && neighbourRoom(layout, roomId, 1); if (n) store.setFocusRoom(n); }}
            aria-label="Next room" title="Next room (→)"><ChevronRight size={22} strokeWidth={1.6} /></button>
        </div>
      </div>
    </div>
  );
}
