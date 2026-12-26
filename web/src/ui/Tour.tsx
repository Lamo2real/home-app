/**
 * The home tour screen at /tour (docs/TOUR.md, drawing UI-TOUR-001): the left HUD, the right card (the rooms legend
 * on the plan), STEP n / N and Close, and Previous, Pause and Next with the step marks, over the 3D view. It drives
 * the engine shot by shot (`house.tour`, CONTRACT v1.18) and never changes a lamp.
 *
 * Thin on purpose: the clock, the keys, the swipe and what each step says are lib/tour-play.ts; every number is
 * lib/tour.ts. Motion (docs/TOUR.md "Motion"): the HUD and card leave in 160 ms before a flight and come in 120 ms
 * after the room starts to fill, by opacity and blur only; numbers count up 900 ms; charts draw in 700 ms; a light blue wash (and on
 * high quality a 2.5 px blur) shows round each flight's top speed only. All of it is DOM, CSS and Web Animations: while
 * a step is read the engine draws 0 frames. Reduce motion: instant cuts, nothing counts or draws in, no wash.
 */
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Anchor, House, Quality, TourEvent, TourInsets, TourShot } from '../engine';
import { leaveTour } from '../lib/home-history';
import { playSound } from '../lib/sound';
import { WALL_DEFAULTS } from '../lib/layout-edit';
import { fmtArea, fmtMetres, insetPolygon, labelsThatFit, placeLabel, spokenStep, stepLabel, stepCounter, tourFacts, type BigNumber, type TourFacts, type TourStat } from '../lib/tour';
import {
  DOCK_CARD_H, dockHeight, goTo, LEGEND_FOUR_MIN, SIDE_NARROW, keyAction, landed, markAt, next, playing, previous, restart, sameShot, setHidden, settle, sideSizes,
  shotFor, sideBySide, startPlay, stepView, swipeAction, textScale, togglePause, tourLayout, wakeIn, wideSizes, DOCK_CHART, type PlayState, type StepView,
} from '../lib/tour-play';
import { flightFrames, moveMs, shotMs } from '../lib/tour-shots';
import { navigate, useApp, useAppStore } from './context';
import { useMediaQuery } from './media';
import { HomeRing, TourChart } from './tour-charts';

/** What the 3D view gives the tour (Stage reports it to Shell). */
export type TourEngine = { house: House | null; failed: boolean; quality: Quality };

const REDUCED = '(prefers-reduced-motion: reduce)';
/** HUD and card out before a flight, and in after landing (docs/TOUR.md "Motion"). */
const OUT_MS = 160;
const IN_DELAY_MS = 120;

const clockNow = () => performance.now();

export function useWindowSize() {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

/** The least height of the card worth showing under the words, px. */
const CARD_LEAST = 120;

/** How large the owner's letters are, and the layout that follows (lib/tour-play.ts `tourLayout`). */
function roomFor(w: number, h: number) {
  const scale = textScale(parseFloat(getComputedStyle(document.documentElement).fontSize), w);
  return { scale, kind: tourLayout(w, h, scale) };
}

export function Tour({ house, failed, quality }: TourEngine) {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const home = useApp((s) => s.home);
  const pending = useApp((s) => s.pending);
  const now = useApp((s) => s.now);
  const reduced = useMediaQuery(REDUCED);
  const { w, h } = useWindowSize();
  const { scale, kind } = roomFor(w, h);
  const wide = kind === 'wide', side = kind === 'side', narrow = side && w / scale < SIDE_NARROW;
  const full = wideSizes(w / scale);
  const sizes = side ? sideSizes(scale, w) : { gutter: full.gutter * scale, hud: full.hud * scale, card: full.card * scale };
  // The whole-home ring takes a taller box on a computer: one strong chart (docs/TOUR.md "The whole-home card").
  const chart = wide ? { w: full.chart, h: 112, ring: 136 } : { ...DOCK_CHART, ring: DOCK_CHART.h };
  // The charts are drawings: they grow whole with their card's letters. Docked with large letters the chart stands under
  // the number, as large as the card has room for (its 12 px from each side, 16 inside and 1 of line).
  const stack = kind === 'tight' && scale > 1;
  // A phone on its side with large letters: the words on the left half, the card on the right (styles/tour.css "pair").
  const pair = stack && sideBySide(w, h);
  const grown = wide || side ? scale : stack ? Math.max(1, Math.min(scale, (pair ? (w - 24) / 2 - 42 : Math.min(w - 24, 560) - 34) / DOCK_CHART.w)) : 1;
  const facts = useMemo(() => tourFacts(layout, home, { now: new Date(now), pending }), [layout, home, pending, now]);
  const can = facts.steps.length > 0;
  const blocked = failed || (!!house && !can);

  const [play, setPlay] = useState<PlayState>(() => startPlay(facts.total, clockNow(), reduced));
  /** Bumped by Play again, so the plan is shown afresh. */
  const [round, setRound] = useState(0);
  const act = (fn: (s: PlayState, t: number) => PlayState) => setPlay((s) => fn(s, clockNow()));
  useEffect(() => { setPlay((s) => (s.last === facts.total && s.reduced === reduced ? s : { ...settle(s, clockNow()), last: facts.total, reduced, step: Math.min(s.step, facts.total) })); }, [facts.total, reduced]);

  // The clock: one timer for the next change, none while paused, held or hidden past it.
  useEffect(() => {
    const ms = wakeIn(play, clockNow());
    if (ms === null) return;
    const t = setTimeout(() => setPlay((s) => settle(s, clockNow())), ms + 4);
    return () => clearTimeout(t);
  }, [play]);
  useEffect(() => {
    const on = () => setPlay((s) => setHidden(s, document.visibilityState === 'hidden', clockNow()));
    on();
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  // ----- the engine -----
  const rootRef = useRef<HTMLDivElement>(null);
  const hudRef = useRef<HTMLDivElement>(null);
  const sideRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const ctlRef = useRef<HTMLDivElement>(null);
  const started = !!house && can && !failed;

  /** The space the HUD, the card and the controls take, measured from their slots (fixed sizes in CSS). */
  const insets = (): TourInsets => {
    const root = rootRef.current?.getBoundingClientRect();
    const hud = hudRef.current?.getBoundingClientRect();
    const side = sideRef.current?.getBoundingClientRect();
    const top = topRef.current?.getBoundingClientRect();
    const ctl = ctlRef.current?.getBoundingClientRect();
    if (!root || !hud || !side || !ctl || !top) return { top: 0, right: 0, bottom: 0, left: 0 };
    const r = (n: number) => Math.max(0, Math.round(n));
    const { kind, scale } = roomFor(window.innerWidth, window.innerHeight);
    // Beside the words and the card the home has the whole height, down to the keys.
    if (kind === 'side') return { top: 8, left: r(hud.right - root.left + 8 * scale), right: r(root.right - side.left), bottom: r(root.bottom - ctl.top) };
    if (kind === 'wide') {
      return {
        top: r(top.bottom - root.top), left: r(hud.right - root.left), right: r(root.right - side.left), bottom: r(root.bottom - ctl.top),
        planLeft: r(Math.min(hud.right, hud.left + PLAN_HUD_WORDS * scale) - root.left),
      };
    }
    // Two halves of words and card: no room is left between them, so the home is drawn behind both, above the keys.
    if (kind === 'tight' && scale > 1 && sideBySide(window.innerWidth, window.innerHeight)) return { top: 8, left: 0, right: 0, bottom: r(root.bottom - ctl.top) };
    // A phone: the dock, or a card taller than it (the whole home's, or any card at a large text size).
    const card = sideRef.current?.firstElementChild?.getBoundingClientRect();
    // A wide dock's list of rooms is two lines, lower than the card's place: the plan may come down to it.
    const low = window.innerWidth >= LEGEND_FOUR_MIN && kind === 'dock' && sideRef.current?.firstElementChild?.classList.contains('tour-legend');
    // Tight, the card scrolls inside its slot (below), so what shows of it starts no higher than the slot.
    const dockTop = card && card.height > 0 ? (kind === 'tight' ? Math.max(side.top, card.top) : low ? card.top : Math.min(side.top, card.top)) : side.top;
    const words = kind === 'tight' ? hudRef.current?.firstElementChild?.getBoundingClientRect().bottom ?? 0 : 0;
    return { top: r(Math.max(hud.bottom, words) - root.top), left: 0, right: 0, bottom: r(root.bottom - dockTop + (kind === 'tight' ? 16 * scale : 0)) }; // room for a larger "10.40 m"
  };

  useLayoutEffect(() => {
    if (!started) return;
    store.select(null);
    if (store.get().editMode) store.setEditMode(false);
    house.tour.start(insets());
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => house.tour.start(insets()));
    if (rootRef.current) ro?.observe(rootRef.current);
    return () => { ro?.disconnect(); house.tour.end(); };
    // Insets are read from the DOM each time.
  }, [started, house]);

  useEffect(() => {
    if (!blocked) return;
    playSound('error');
  }, [blocked]);

  // ----- the shot and the content -----
  /** The step whose words are on screen, and whether they are in, leaving, or waiting for the camera to land. */
  const [shown, setShown] = useState<{ n: number; vis: 'in' | 'out' | 'wait' }>({ n: -1, vis: 'out' });
  const wanted = useRef<TourShot | null>(null);
  /** The step whose shot was asked for last. */
  const wantedN = useRef(-1);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  /** The flight's wash and blur layers stay on screen; each flight plays its keyframes on them (nothing mounts). */
  const washRef = useRef<HTMLDivElement>(null);
  /** The phone's insets as last sent (top and bottom), so a step only frames the shot again when they change. */
  const lastInsets = useRef('');
  const blurRef = useRef<HTMLDivElement>(null);
  const flight = (ms: number) => {
    const f = flightFrames();
    washRef.current?.animate?.(f.wash, { duration: ms, fill: 'both', easing: 'linear' });
    blurRef.current?.animate?.(f.blur, { duration: ms, fill: 'both', easing: 'linear' });
  };
  const [planStill, setPlanStill] = useState(false);
  const landTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  const comeIn = (n: number, delay: number) => {
    if (landTimer.current) clearTimeout(landTimer.current);
    landTimer.current = setTimeout(() => {
      landTimer.current = null;
      setShown((s) => (s.n === n && s.vis === 'wait' ? { n, vis: 'in' } : s));
    }, delay);
  };
  /** The camera is still: the step's reading time starts (lib/tour-play.ts `landed`). */
  const land = (shot: TourShot) => setPlay((s) => (sameShot(shot, shotFor(factsRef.current, s.step, s.beat)) ? landed(s, clockNow()) : s));
  const factsRef = useRef(facts);
  factsRef.current = facts;
  const netTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyNet = (n: number, ms: number) => {
    if (netTimer.current) clearTimeout(netTimer.current);
    netTimer.current = setTimeout(() => { netTimer.current = null; if (wanted.current) land(wanted.current); comeIn(n, 0); }, ms);
  };

  const shotKey = `${play.step}|${play.beat}|${round}`;
  /** On the flat plan, Next raises the walls; everywhere else it goes to the next room. */
  const nextLabel = play.step === 0 && play.beat === 'plan' ? 'Raise the walls' : play.step >= facts.total ? 'End of the tour' : 'Next room';
  useEffect(() => {
    if (!started) return;
    const shot = shotFor(facts, play.step, play.beat);
    if (!shot) return;
    const n = play.step;
    const go = () => {
      wanted.current = shot;
      wantedN.current = n;
      setPlanStill(false);
      house.tour.show(shot, { instant: reducedRef.current });
      if (!reducedRef.current && (shot.kind === 'room' || shot.kind === 'whole')) flight(moveMs(shot.kind));
      // A safety net: the words come in and the clock runs even if no 'tour' event arrives.
      safetyNet(n, (reducedRef.current ? 0 : shotMs(shot.kind)) + 1500);
    };
    // The walls rising is the same step: the words stay.
    if (shownRef.current.n === n && shownRef.current.vis !== 'out') { go(); return; }
    const first = shownRef.current.n < 0;
    setShown((s) => ({ n: s.n, vis: 'out' }));
    const t = setTimeout(() => { setShown({ n, vis: 'wait' }); go(); }, reducedRef.current || first ? 0 : OUT_MS);
    return () => clearTimeout(t);
    // facts change every minute (the sun clock) and when lamps change: the shot only follows the step.
  }, [shotKey, started]);
  useEffect(() => () => {
    if (landTimer.current) clearTimeout(landTimer.current);
    if (netTimer.current) clearTimeout(netTimer.current);
  }, []);

  // Docked with large letters or hardly any height, the card's slot starts where the words end, and a card higher than
  // what is left scrolls in it: it lies over the words only where less than CARD_LEAST is left under them (a phone on its
  // side), and then starts under the close key (styles/tour.css "tight"). Before the insets are read.
  useLayoutEffect(() => {
    const slot = sideRef.current;
    if (!slot) return;
    slot.scrollTop = 0;
    if (hudRef.current) hudRef.current.scrollTop = 0;
    const words = hudRef.current?.querySelector('.tour-hud');
    if (kind !== 'tight' || pair || !words) { slot.style.top = ''; return; }
    const under = (e: Element) => `${Math.round(e.getBoundingClientRect().bottom - rootRef.current!.getBoundingClientRect().top) + 8}px`;
    const put = () => {
      slot.style.top = under(words);
      // A card cut to a strip, or to nothing, reads as nothing and hides its two keys. (8: the slot's own padding.)
      if (slot.clientHeight - 8 < CARD_LEAST) slot.style.top = under(topRef.current!);
    };
    put();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(put);
    ro?.observe(words);
    return () => ro?.disconnect();
  }, [kind, pair, shown.n, w, h]);

  // The blueprint fades only round the words, the card and the buttons (house.tour.setMask): measured each time a step's
  // words are laid out, so the mask follows each card's own size and the rest of the screen keeps its blueprint.
  useLayoutEffect(() => {
    if (!started || !house) return;
    const root = rootRef.current?.getBoundingClientRect();
    if (!root) return;
    const els = [
      hudRef.current?.querySelector('.tour-hud'), sideRef.current?.firstElementChild, ctlRef.current?.querySelector('.tour-buttons'),
      ctlRef.current?.querySelector('.tour-marks'), topRef.current, rootRef.current?.querySelector('.tour-eyebrow'),
    ];
    const rects = els.flatMap((e) => {
      const b = e?.getBoundingClientRect();
      return b && b.width > 0 && b.height > 0 ? [{ x: b.left - root.left, y: b.top - root.top, w: b.width, h: b.height }] : [];
    });
    house.tour.setMask?.(rects.length ? rects : null);
    // On a phone a card taller than the dock moves the free space's bottom up: the shot is framed again above it.
    if (!wide) {
      const ins = insets();
      const key = `${ins.top},${ins.bottom}`;
      if (key !== lastInsets.current) { lastInsets.current = key; house.tour.start(ins); }
    }
  }, [started, house, shown.n, shown.vis, wide, sizes.card, sizes.hud]);

  // Engine events: landing brings the words in; the rise fills the Walls up bar; the plan's anchors place the labels.
  const barRef = useRef<HTMLSpanElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const anchorsRef = useRef<Record<string, Anchor>>({});
  const [anchors, setAnchors] = useState<Record<string, Anchor> | null>(null);
  const planStillRef = useRef(false);
  planStillRef.current = planStill;
  useEffect(() => {
    if (!started) return;
    const setBar = (p: number) => {
      if (barRef.current) barRef.current.style.transform = `scaleX(${p.toFixed(3)})`;
      if (pctRef.current) pctRef.current.textContent = `${Math.round(p * 100)} %`;
    };
    const offTour = house.on('tour', (e: TourEvent) => {
      if (e.shot.kind === 'rise') setBar(e.phase === 'still' ? 1 : e.progress);
      if (e.shot.kind === 'plan' && e.phase === 'moving') setBar(0);
      if (!sameShot(e.shot, wanted.current)) return;
      // comeIn checks the state itself: an event can come before React has drawn the 'wait'.
      if (e.phase === 'filling' || e.phase === 'still') comeIn(wantedN.current, reducedRef.current ? 0 : IN_DELAY_MS);
      if (e.phase === 'still') {
        if (netTimer.current) { clearTimeout(netTimer.current); netTimer.current = null; }
        land(e.shot);
      }
      if (e.shot.kind === 'plan' && e.phase === 'still') { setPlanStill(true); setAnchors({ ...anchorsRef.current }); }
    });
    const offAnchors = house.on('anchors', (a) => { anchorsRef.current = a; if (planStillRef.current) setAnchors(a); });
    return () => { offTour(); offAnchors(); };
  }, [started, house]);

  // ----- input -----
  const leave = () => leaveTour(navigate); // back to Home, the way you came
  const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  onKeyRef.current = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const a = keyAction(e.key, facts.total);
    if (!a) return;
    if (a === 'leave') { e.preventDefault(); leave(); return; }
    if (!started) return;
    // Space and Enter on a focused button press that button, as everywhere.
    const onButton = (e.target as Element | null)?.closest?.('button');
    if (a === 'toggle' && onButton) return;
    e.preventDefault();
    if (a === 'next') act(next);
    else if (a === 'previous') act(previous);
    else if (a === 'toggle') act(togglePause);
    else if (a === 'first') act((s, t) => goTo(s, 0, t));
    else if (a === 'last') act((s, t) => goTo(s, s.last, t));
    else act((s, t) => goTo(s, a.go, t));
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const down = useRef<{ x: number; y: number; id: number } | null>(null);
  const onDown = (e: RPointerEvent) => { if (e.isPrimary) down.current = { x: e.clientX, y: e.clientY, id: e.pointerId }; };
  const onUp = (e: RPointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!d || d.id !== e.pointerId || !started) return;
    const a = swipeAction(e.clientX - d.x, e.clientY - d.y);
    if (a === 'next') act(next);
    else if (a === 'previous') act(previous);
  };

  // ----- what is on screen -----
  const view = shown.n >= 0 ? stepView(facts, shown.n) : null;
  const vis = shown.vis === 'in' ? 'in' : 'out';
  const spoken = shown.vis === 'in' ? spokenStep(facts, shown.n) : '';
  const rooms = facts.rooms.length;
  const mark = markAt(play, clockNow());
  const runs = playing(play, clockNow());
  const showDims = view?.kind === 'plan' && play.step === 0 && play.beat === 'plan' && planStill && vis === 'in';

  if (blocked) {
    return (
      <div className="tour tour-blocked" role="alert">
        <div className="tour-notice card">
          <h1 className="card-title">The tour can’t start</h1>
          <p>{failed ? 'The tour needs the 3D view, and this browser can’t show it.' : 'Draw your rooms on the Plan first. Then the tour can show them.'}</p>
          <button className="btn primary" onClick={leave}>Back to Home</button>
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="tour" data-wide={wide || undefined} data-side={side ? (narrow ? 'narrow' : true) : undefined} data-four={(kind === 'dock' && w >= LEGEND_FOUR_MIN) || undefined} data-tight={kind === 'tight' || undefined} data-stack={stack || undefined} data-pair={pair || undefined} data-reduced={reduced || undefined}
      data-plan={(play.step === 0 && play.beat === 'plan') || undefined}
      style={{
        ['--dock-h' as string]: `${dockHeight(rooms)}px`, ['--dock-card-h' as string]: `${DOCK_CARD_H}px`, ['--tour-g' as string]: `${sizes.gutter}px`,
        ['--tour-hud' as string]: `${sizes.hud}px`, ['--tour-card' as string]: `${sizes.card}px`, ['--grown' as string]: grown,
      }}
      onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { down.current = null; }}>
      {!reduced && (
        <div className="tour-flight" aria-hidden="true">
          {quality === 'high' && <div ref={blurRef} className="tour-blur" />}
          <div ref={washRef} className="tour-wash" />
        </div>
      )}

      {showDims && anchors && <PlanMarks anchors={anchors} facts={facts} scale={scale} />}

      <div className="tour-shade" data-shade={vis} aria-hidden="true" />
      <p className="sr-only" aria-live="polite">{spoken}</p>

      <div className="tour-hud-slot" ref={hudRef}>
        {view && <Hud view={view} vis={vis} walls={view.kind === 'plan'} barRef={barRef} pctRef={pctRef} />}
      </div>

      <div className="tour-side" ref={sideRef}>
        {view?.kind === 'plan' && (
          <section className="tour-legend" data-vis={vis} aria-label="Rooms">
            <h2 className="caps tour-legend-head">Rooms</h2>
            <ul>
              {view.legend.map((row) => (
                <li key={row.roomId}>
                  <button className="tour-legend-row" style={{ ['--room' as string]: row.accent }}
                    onClick={() => act((s, t) => goTo(s, row.step, t))} aria-label={`Go to ${row.name}, ${row.area}`}>
                    <span className="room-dot" aria-hidden="true" />
                    <span className="caps tour-legend-index">{row.label}</span>
                    <span className="tour-legend-name">{row.name}</span>
                    <span className="tour-legend-area num">{row.area}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {view?.kind === 'room' && <RoomCard key={view.n} view={view} vis={vis} chart={chart} reduced={reduced} />}
        {view?.kind === 'whole' && (
          <WholeCard key={`${view.n}|${round}`} view={view} vis={vis} chart={narrow ? { ...chart, w: chart.ring } : chart} reduced={reduced}
            onAgain={() => { setPlay((s) => restart(s, clockNow())); setRound((r) => r + 1); }} onDone={leave} />
        )}
      </div>

      {wide && (
        <p className="caps tour-eyebrow" aria-hidden="true">
          <span className="tour-eyebrow-mark" />Your home · {rooms} {rooms === 1 ? 'room' : 'rooms'} · {fmtArea(facts.area)}
        </p>
      )}

      <div className="tour-top" ref={topRef}>
        <p className="caps tour-counter num" aria-hidden="true">{stepCounter(play.step, facts.total)}</p>
        <button className="tour-btn" onClick={leave} aria-label="Leave the tour" title="Leave the tour (Esc)"><X size={20} strokeWidth={1.6} /></button>
      </div>

      <div className="tour-controls" ref={ctlRef}>
        <div className="tour-marks" aria-hidden="true">
          {facts.steps.map((s) => (
            <span key={s.n} className="tour-mark" data-state={s.n < play.step ? 'done' : s.n === play.step ? 'now' : 'next'}>
              {s.n === play.step && Number.isFinite(mark.total) && (
                <span key={`${play.step}|${play.beat}|${play.at}|${play.ran}|${round}`} className="tour-mark-fill"
                  data-run={runs || undefined}
                  style={{ animationDuration: `${mark.total}ms`, animationDelay: `${-mark.done}ms` }} />
              )}
            </span>
          ))}
        </div>
        <div className="tour-buttons">
          <button className="tour-btn" onClick={() => act(previous)} disabled={play.step === 0} aria-label="Previous room" title="Previous room (←)">
            <ChevronLeft size={22} strokeWidth={1.6} />
          </button>
          <button className="tour-btn" onClick={() => act(togglePause)} aria-label={play.paused ? 'Play' : 'Pause'} title={play.paused ? 'Play (Space)' : 'Pause (Space)'}
            disabled={!Number.isFinite(mark.total) && !play.paused}>
            {play.paused ? <Play size={18} strokeWidth={1.6} /> : <Pause size={18} strokeWidth={1.6} />}
          </button>
          <button className="tour-btn" onClick={() => act(next)} disabled={play.step >= facts.total} aria-label={nextLabel} title={`${nextLabel} (→)`}>
            <ChevronRight size={22} strokeWidth={1.6} />
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- the HUD ----------

/** On the plan step the HUD's words ("00 / 08", "Floor plan", three stats and the Walls up bar, 220 px) end this far
 *  from its left edge, px: the flat plan may come up to there (TourInsets `planLeft`). */
const PLAN_HUD_WORDS = 250;

/** The HUD's stats (area, size, facing) are facts: they show at their final values as they fade in. Only the card's
 *  big number counts up (docs/TOUR.md "Motion"). */
function Rows({ rows }: { rows: TourStat[] }) {
  return (
    <dl className="tour-rows">
      {rows.map((r) => (
        <div className="stat" key={r.label}>
          <dt className="stat-label">{r.label}</dt>
          <dd className="stat-value num">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Hud({ view, vis, walls, barRef, pctRef }: {
  view: StepView; vis: 'in' | 'out'; walls: boolean;
  barRef: React.RefObject<HTMLSpanElement | null>; pctRef: React.RefObject<HTMLSpanElement | null>;
}) {
  return (
    <div className="tour-hud" data-vis={vis} style={view.accent ? { ['--room' as string]: view.accent } : undefined}>
      <p className="tour-numeral" aria-hidden="true">
        <span className="numeral">{view.numeral}</span><span className="tour-of num">{view.of}</span>
      </p>
      <h1 className="display-title tour-title">{view.title}</h1>
      <p className="caps tour-caps">{view.caps}</p>
      <Rows key={view.n} rows={view.rows} />
      {walls && (
        <div className="tour-walls" aria-hidden="true">
          <div className="tour-walls-head"><span className="stat-label">Walls up</span><span className="stat-value num" ref={pctRef}>0 %</span></div>
          <div className="tour-walls-bar"><span ref={barRef} /></div>
        </div>
      )}
    </div>
  );
}

// ---------- the cards ----------

export type ChartSize = { w: number; h: number; ring: number };

export function RoomCard({ view, vis, chart, reduced }: { view: Extract<StepView, { kind: 'room' }>; vis: 'in' | 'out'; chart: ChartSize; reduced: boolean }) {
  const c = view.card;
  const accent = view.accent!;
  return (
    <section className="tour-card card bracket" data-vis={vis} data-bracket={vis === 'in' ? 'on' : 'off'} data-kind={c.kind}
      aria-label={c.title} style={{ ['--br' as string]: accent, ['--bar' as string]: accent, ['--room' as string]: accent }}>
      <header className="card-head"><h2 className="card-title">{c.title}</h2><span className="caps card-tag">{c.tag}</span></header>
      <div className="tour-card-main">
        <div className="tour-big">
          <p className="metric"><Count big={c.big} reduced={reduced} run={vis === 'in'} />{c.big.unit && <span className="metric-unit">{c.big.unit}</span>}</p>
          <p className="tour-caption">{c.caption}</p>
        </div>
        <div className="tour-chart" data-draw={vis === 'in' || undefined}>
          <TourChart chart={c.chart} accent={accent} w={chart.w} h={chart.h} />
        </div>
      </div>
      <Stats stats={c.stats} />
    </section>
  );
}

function WholeCard({ view, vis, chart, reduced, onAgain, onDone }: {
  view: Extract<StepView, { kind: 'whole' }>; vis: 'in' | 'out'; chart: ChartSize; reduced: boolean; onAgain: () => void; onDone: () => void;
}) {
  const c = view.home;
  return (
    <section className="tour-card tour-whole card bracket" data-vis={vis} data-bracket={vis === 'in' ? 'on' : 'off'} aria-label="Your whole home">
      <header className="card-head"><h2 className="card-title">Lamps</h2><span className="caps card-tag">{c.tag}</span></header>
      <div className="tour-card-main">
        <div className="tour-big">
          <p className="metric"><Count big={c.big} reduced={reduced} run={vis === 'in'} /><span className="metric-unit">/ {c.of}</span></p>
          <p className="tour-caption">{c.caption}</p>
        </div>
        <div className="tour-chart" data-draw={vis === 'in' || undefined}>
          <HomeRing ring={c.ring} w={chart.w} h={chart.ring} />
        </div>
      </div>
      {/* Which arc is which room: a key on a computer, one plain line on a phone. */}
      {c.key.length > 0 && (
        <ul className="tour-ring-key" aria-label="Lamps by room">
          {c.key.map((k) => (
            <li key={k.roomId ?? 'rest'} style={{ ['--room' as string]: k.accent ?? 'var(--text-3)' }}>
              <span className="dot" aria-hidden="true" /><span className="tour-key-name">{k.name}</span><span className="num tour-key-on">{k.text}</span>
            </li>
          ))}
        </ul>
      )}
      {c.most && <p className="tour-ring-most">{c.most}</p>}
      <Stats stats={c.stats} />
      <div className="tour-end">
        <button className="btn" onClick={onAgain}>Play again</button>
        <button className="btn primary" onClick={onDone}>Done</button>
      </div>
    </section>
  );
}

function Stats({ stats }: { stats: TourStat[] }) {
  return (
    <dl className="tour-stats">
      {stats.map((s) => (
        <div className="stat" key={s.label}>
          <dt className="stat-label">{s.label}</dt>
          <dd className="stat-value">
            {s.swatch && <span className="tour-swatch" style={{ background: s.swatch }} aria-hidden="true" />}
            {s.value}
            {s.note && <span className="tour-note">{s.note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A number that counts up from 0 (or its scale's start, `big.from`: 2000 K for warmth) in 900 ms (easeOut cubic)
 * when its words come in. It writes its own text each frame (no React render per frame); the final value is what a
 * screen reader gets, from the live region.
 */
function Count({ big, reduced, run }: { big: BigNumber; reduced: boolean; run: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const done = useRef(false);
  const from = Math.min(big.from ?? 0, big.value ?? 0);
  const start = from.toFixed(big.decimals);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (big.value === null || reduced || done.current) { el.textContent = big.text; return; }
    if (!run) { el.textContent = start; return; }
    done.current = true;
    const target = big.value;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 900);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = k >= 1 ? big.text : (from + (target - from) * e).toFixed(big.decimals);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); el.textContent = big.text; };
  }, [big.value, big.text, big.decimals, from, start, reduced, run]);
  return <span ref={ref} className="tour-count" aria-hidden="true">{reduced || big.value === null ? big.text : start}</span>;
}

// ---------- the plan's dimension lines and room labels ----------

/** Room labels keep this far inside the room's walls on the plan, px. */
const LABEL_INSET = 8;
/** A plan label's size, px, from its words: a name over an area, both of 13 px, on a dark plate (`.tour-room-label` in tour.css). */
const nameWide = (name: string, k: number) => name.length * 7.5 * k + 8;
const areaWide = (area: string, k: number) => area.length * 6.7 * k + 8;
const lines = (n: 1 | 2, k: number) => 15.6 * n * k + n + 5;
const labelSize = (name: string, area: string, k: number) => ({ w: Math.max(nameWide(name, k), areaWide(area, k)), h: lines(2, k) });

/**
 * The home's width along the bottom and depth along the left (docs/TOUR.md "00 Floor plan"), drawn in HTML over the
 * canvas at the engine's tour:nw/ne/se/sw anchors so they stay crisp, and each room's name and area at its anchor.
 */
function PlanMarks({ anchors, facts, scale }: { anchors: Record<string, Anchor>; facts: TourFacts; scale: number }) {
  const nw = anchors['tour:nw'], ne = anchors['tour:ne'], se = anchors['tour:se'], sw = anchors['tour:sw'];
  const OFF = 28;
  let dims: React.ReactNode = null;
  // Only when all four corners are real points on screen (never NaN into an SVG attribute).
  const corners = !!nw && !!ne && !!se && !!sw && [nw, ne, se, sw].every((a) => a.visible && Number.isFinite(a.x) && Number.isFinite(a.y));
  if (corners && nw && ne && se && sw) {
    const cx = (nw.x + ne.x + se.x + sw.x) / 4, cy = (nw.y + ne.y + se.y + sw.y) / 4;
    const side = (a: Anchor, b: Anchor) => {
      const mx = (a.x + b.x) / 2 - cx, my = (a.y + b.y) / 2 - cy;
      const len = Math.hypot(mx, my) || 1;
      const ox = (mx / len) * OFF, oy = (my / len) * OFF;
      return { a: [a.x + ox, a.y + oy], b: [b.x + ox, b.y + oy], o: [ox / OFF, oy / OFF], from: [a, b] } as const;
    };
    const bottom = side(sw, se);
    const left = side(nw, sw);
    const line = (s: ReturnType<typeof side>, label: string, key: string) => {
      const [ax, ay] = s.a, [bx, by] = s.b, [ux, uy] = s.o;
      const angle = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
      const upright = angle > 90 || angle < -90 ? angle + 180 : angle;
      const tx = (ax + bx) / 2 + ux * 14 * scale, ty = (ay + by) / 2 + uy * 14 * scale;
      return (
        <g key={key}>
          {s.from.map((p, i) => <line key={i} className="tour-ext" x1={p.x + ux * 6} y1={p.y + uy * 6} x2={p.x + ux * (OFF + 6)} y2={p.y + uy * (OFF + 6)} />)}
          <line className="tour-dim" x1={ax} y1={ay} x2={bx} y2={by} />
          <text className="tour-dim-text" x={tx} y={ty} textAnchor="middle" dominantBaseline="middle" transform={`rotate(${upright.toFixed(1)} ${tx} ${ty})`}>{label}</text>
        </g>
      );
    };
    dims = (
      <svg className="tour-dims" aria-hidden="true">
        {line(bottom, fmtMetres(facts.home.width), 'w')}
        {line(left, fmtMetres(facts.home.depth), 'd')}
      </svg>
    );
  }
  // On the plan (straight above, its up the screen's up) a plan point lands between the home box's four corners.
  const toScreen = corners && nw && ne && sw && facts.home.width > 0 && facts.home.depth > 0
    ? ([x, z]: readonly [number, number]): [number, number] => {
      const u = (x - facts.home.minX) / facts.home.width, v = (z - facts.home.minZ) / facts.home.depth;
      return [nw.x + u * (ne.x - nw.x) + v * (sw.x - nw.x), nw.y + u * (ne.y - nw.y) + v * (sw.y - nw.y)];
    }
    : null;
  // Half a wall's thickness on screen: the room's outline runs down the middle of its walls.
  const wallPx = corners && nw && ne && facts.home.width > 0 ? (Math.hypot(ne.x - nw.x, ne.y - nw.y) / facts.home.width) * (WALL_DEFAULTS.thickness / 2) : 0;
  // Each label sits 8 px inside its room's walls, nudged along from its anchor if it has to be, or shows only the area;
  // one whose box would overlap one already placed is left out (the legend still lists the room).
  const placed = facts.rooms.map((r) => {
    const a = anchors[`room:${r.room.id}`];
    if (!a?.visible) return null;
    const area = `${r.area.toFixed(1)} m²`;
    const box = { x: a.x, y: a.y, ...labelSize(r.room.name, area, scale) };
    if (!toScreen) return { ...box, name: true, show: 'both' as const };
    // Never a bare number: when the name and area don't both fit, the name alone, else the room's index (its legend
    // number, in its accent) with the area.
    const alts = [{ w: nameWide(r.room.name, scale), h: lines(1, scale) }, { w: areaWide(`${stepLabel(r.index)} ${area}`, scale), h: lines(1, scale) }];
    const p = placeLabel(box, r.room.polygon.map(toScreen), alts, LABEL_INSET + wallPx, 48, LABEL_INSET / 2 + wallPx);
    if (!p) return null;
    const show = p.name ? 'both' as const : p.alt === 0 ? 'name' as const : 'index' as const;
    return { ...p, show, w: p.name ? box.w : alts[p.alt ?? 0]!.w, h: p.name ? box.h : lines(1, scale) };
  });
  const fits = labelsThatFit(placed.map((p) => p ?? { x: -1e6, y: -1e6, w: 0, h: 0 }));
  // Each room in its own accent, as its dot in the legend: a faint tint and a thin edge just inside its walls.
  const tints = toScreen && (
    <svg className="tour-tints" aria-hidden="true">
      {facts.rooms.map((r) => {
        const pts = insetPolygon(r.room.polygon.map(toScreen), wallPx + 1.5);
        if (pts.length < 3 || !pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) return null;
        return <polygon key={r.room.id} className="tour-tint" style={{ ['--room' as string]: r.accent }} points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} />;
      })}
    </svg>
  );
  return (
    <div className="tour-plan-marks" aria-hidden="true">
      {tints}
      {dims}
      {facts.rooms.map((r, i) => {
        const a = placed[i];
        if (!a || !fits[i]) return null;
        return (
          <span key={r.room.id} className="tour-room-label" style={{ transform: `translate3d(${a.x.toFixed(1)}px, ${a.y.toFixed(1)}px, 0) translate(-50%, -50%)` }}>
            {a.show !== 'index' && <span className="tour-room-name">{r.room.name}</span>}
            {a.show === 'index' && <span className="tour-room-area num"><span className="tour-room-index" style={{ color: r.accent }}>{stepLabel(r.index)}</span> {r.area.toFixed(1)} m²</span>}
            {a.show === 'both' && <span className="tour-room-area num">{r.area.toFixed(1)} m²</span>}
          </span>
        );
      })}
    </div>
  );
}
