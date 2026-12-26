/**
 * The home tour's autoplay, step content and layout sizes (docs/TOUR.md "Controls", "What the owner sees",
 * "Phone (390 wide) and computer layouts"). Pure, so vitest covers it: no React, no clock of its own (the caller
 * passes `now`, in ms of any one clock).
 *
 * - The play clock: which step and beat the tour is on, how long it has been read, and when it moves on. Step 0 has
 *   two beats, the plan and the walls rising; every other step has one. The clock counts only once the camera has
 *   landed (`landed`), so a slow device never moves on before a step was seen: the plan is read 3.5 s, the walls
 *   go on as soon as they are up, a room is read 5 s after its 2.0 s flight and 0.8 s fill. Pause (the owner's),
 *   a 10 s hold after any swipe, key or button, and a hidden tab stop it too. Reduce motion reads each step 6 s and
 *   skips the rise.
 * - Which engine shot a beat shows.
 * - What the HUD and the card say on each step, from `tourFacts` (lib/tour.ts).
 * - Which layout the tour takes at a window size, and how tall the phone's dock is.
 */
import type { TourShot } from './tour-shots';
import {
  homeCard, roomCards, homeRows, planLegend, planRows, roomRows, stepLabel,
  type HomeCard, type LegendRow, type TourCard, type TourFacts, type TourFormat, type TourStat,
} from './tour';

// ---------- the play clock (docs/TOUR.md "Controls") ----------

/** How long each beat is read once the camera has landed, ms (docs/TOUR.md "Controls"). */
export const PLAY_MS = {
  /** The plan, before the walls rise. */
  plan: 3500,
  /** The walls: on to the first room as soon as they are up (the rise itself is the engine's 2.4 s move). */
  rise: 0,
  /** A room, after its flight (2.0 s) and fill-in (0.8 s). */
  room: 5000,
  /** Reduce motion: every step holds this long, the plan included. */
  reduced: 6000,
  /** Any swipe, key or button pauses autoplay this long, then it carries on. */
  hold: 10_000,
} as const;

/** Step 0 shows the plan, then the walls rise; every other step has one beat. */
export type Beat = 'plan' | 'rise' | 'main';

export interface PlayState {
  /** 0 = the plan … last = the whole home. */
  step: number;
  beat: Beat;
  /** The last step's number (N = rooms + 1). */
  last: number;
  /** ms this beat has run. */
  ran: number;
  /** When `ran` was last brought up to date. */
  at: number;
  /** The owner pressed Pause. */
  paused: boolean;
  /** Paused by a swipe, key or button until this time; 0 for none. */
  holdUntil: number;
  /** The tab is hidden. */
  hidden: boolean;
  /** The camera is still on its way to this beat's shot: nothing counts until it lands. */
  moving: boolean;
  /** Reduce motion is on. */
  reduced: boolean;
}

export function startPlay(last: number, now: number, reduced = false): PlayState {
  return { step: 0, beat: 'plan', last: Math.max(0, last), ran: 0, at: now, paused: false, holdUntil: 0, hidden: false, moving: true, reduced };
}

/** How long a beat holds before the tour moves on; Infinity on the whole home (nothing loops). */
export function beatMs(s: Pick<PlayState, 'step' | 'beat' | 'last' | 'reduced'>): number {
  if (s.step >= s.last && s.step > 0) return Infinity;
  if (s.reduced) return PLAY_MS.reduced;
  if (s.beat === 'plan') return PLAY_MS.plan;
  if (s.beat === 'rise') return PLAY_MS.rise;
  return PLAY_MS.room;
}

/** A step's reading time, for its step mark: step 0 is the plan's (the rise moves on when the walls are up). */
export function stepMs(step: number, last: number, reduced: boolean): number {
  if (step >= last && step > 0) return Infinity;
  if (reduced) return PLAY_MS.reduced;
  return step === 0 ? PLAY_MS.plan + PLAY_MS.rise : PLAY_MS.room;
}

/** Whether the clock runs at `now`. */
export function playing(s: PlayState, now: number): boolean {
  return !s.paused && !s.hidden && !s.moving && now >= s.holdUntil && Number.isFinite(beatMs(s));
}

/** The beat after this one, or null on the last step. */
function nextBeat(s: PlayState): Pick<PlayState, 'step' | 'beat'> | null {
  if (s.step === 0 && s.beat === 'plan' && !s.reduced) return { step: 0, beat: 'rise' };
  if (s.step >= s.last) return null;
  return { step: s.step + 1, beat: 'main' };
}

/**
 * The clock brought up to `now`: the time that ran (none while paused or hidden, none before a hold ends) is added,
 * and a beat that ran out moves on to the next one, which starts from 0 (so a late timer never skips a step).
 */
export function settle(s: PlayState, now: number): PlayState {
  const run = !s.paused && !s.hidden && !s.moving ? Math.max(0, now - Math.max(s.at, s.holdUntil)) : 0;
  const st: PlayState = { ...s, ran: s.ran + run, at: Math.max(s.at, now) };
  if (st.holdUntil && now >= st.holdUntil) st.holdUntil = 0;
  // A beat moves on only while the clock runs (a 0 ms beat, the walls, waits for Play or the end of a hold).
  if (!st.moving && !st.paused && !st.hidden && !st.holdUntil && st.ran >= beatMs(st)) {
    const nx = nextBeat(st);
    if (nx) return { ...st, ...nx, ran: 0, moving: true };
    st.ran = beatMs(st);
  }
  return st;
}

/** ms until something changes on its own (a beat ends, a hold ends); null when nothing will. */
export function wakeIn(s: PlayState, now: number): number | null {
  if (s.paused || s.hidden || s.moving) return null;
  const ms = beatMs(s);
  const holding = s.holdUntil > now ? s.holdUntil - now : 0;
  if (!Number.isFinite(ms)) return holding || null;
  if (holding) return holding;
  return Math.max(0, ms - s.ran - Math.max(0, now - s.at));
}

/** Go to step `n` (clamped). `input`: it came from a swipe, key or button, so autoplay holds 10 s. */
export function goTo(s: PlayState, n: number, now: number, input = true): PlayState {
  const st = settle(s, now);
  const step = Math.min(st.last, Math.max(0, Math.trunc(n)));
  const hold = input ? now + PLAY_MS.hold : st.holdUntil;
  // Already there: nothing moves, only the hold (from the walls, the plan is a real move back down).
  if (step === st.step && (step !== 0 || st.beat === 'plan')) return { ...st, holdUntil: hold };
  return { ...st, step, beat: step === 0 ? 'plan' : 'main', ran: 0, moving: true, holdUntil: hold };
}

/** The camera has landed on this beat's shot (the engine's 'still'): its reading time starts now. */
export function landed(s: PlayState, now: number): PlayState {
  if (!s.moving) return s;
  return { ...settle(s, now), moving: false, at: now };
}

/** Next: on the plan it raises the walls first (docs/TOUR.md "The walls rise"); then one step on. */
export function next(s: PlayState, now: number): PlayState {
  const st = settle(s, now);
  if (st.step === 0 && st.beat === 'plan' && !st.reduced) return { ...st, beat: 'rise', ran: 0, moving: true, holdUntil: now + PLAY_MS.hold };
  return goTo(st, st.step + 1, now);
}

export function previous(s: PlayState, now: number): PlayState {
  return goTo(s, s.step - 1, now);
}

/** Pause or Play. Play carries on at once, with no hold. */
export function togglePause(s: PlayState, now: number): PlayState {
  const st = settle(s, now);
  return { ...st, paused: !st.paused, holdUntil: 0 };
}

/** A swipe or key that changed nothing still holds autoplay 10 s. */
export function holdPlay(s: PlayState, now: number): PlayState {
  return { ...settle(s, now), holdUntil: now + PLAY_MS.hold };
}

export function setHidden(s: PlayState, hidden: boolean, now: number): PlayState {
  return s.hidden === hidden ? s : { ...settle(s, now), hidden };
}

/** Play again: from the plan, playing. */
export function restart(s: PlayState, now: number): PlayState {
  return { ...startPlay(s.last, now, s.reduced), hidden: s.hidden };
}

/** How far the current step's mark has filled, 0..1, and how long it still runs (ms; Infinity on the last step). */
export function markAt(s: PlayState, now: number): { done: number; total: number } {
  const st = settle(s, now);
  const total = stepMs(st.step, st.last, st.reduced);
  if (!Number.isFinite(total)) return { done: 0, total };
  const before = st.step === 0 && st.beat === 'rise' ? PLAY_MS.plan : 0;
  return { done: Math.min(total, before + st.ran), total };
}

/** The engine shot a beat shows. Null for a room step whose room is gone. */
export function shotFor(facts: Pick<TourFacts, 'steps'>, step: number, beat: Beat): TourShot | null {
  const s = facts.steps[step];
  if (!s) return null;
  if (s.kind === 'plan') return beat === 'rise' ? { kind: 'rise' } : { kind: 'plan' };
  if (s.kind === 'whole') return { kind: 'whole' };
  return { kind: 'room', roomId: s.room.id };
}

/** Whether an engine event is about this shot. */
export function sameShot(a: TourShot | null | undefined, b: TourShot | null | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind !== 'room' || a.roomId === (b as { roomId: string }).roomId;
}

// ---------- keys (docs/TOUR.md "Controls") ----------

export type TourKey = 'next' | 'previous' | 'toggle' | 'first' | 'last' | 'leave' | { go: number } | null;

/** What a key does in the tour. Number keys jump to that step when there is one. */
export function keyAction(key: string, last: number): TourKey {
  switch (key) {
    case 'ArrowRight': return 'next';
    case 'ArrowLeft': return 'previous';
    case ' ': case 'Spacebar': return 'toggle';
    case 'Home': return 'first';
    case 'End': return 'last';
    case 'Escape': return 'leave';
  }
  if (/^[0-9]$/.test(key)) {
    const n = Number(key);
    return n <= last ? { go: n } : null;
  }
  return null;
}

/** A swipe on the phone: more than 40 px, mostly sideways. Left is next. */
export const SWIPE_MIN = 40;
export function swipeAction(dx: number, dy: number): 'next' | 'previous' | null {
  if (Math.abs(dx) <= SWIPE_MIN || Math.abs(dx) < 1.5 * Math.abs(dy)) return null;
  return dx < 0 ? 'next' : 'previous';
}

// ---------- what each step says (docs/TOUR.md "What the owner sees") ----------

export type StepView = {
  n: number;
  /** "00", "03". */
  numeral: string;
  /** "/ 08". */
  of: string;
  /** The numeral's colour: the room's accent; null for the chrome's text colour. */
  accent: string | null;
  title: string;
  caps: string;
  rows: TourStat[];
} & (
  | { kind: 'plan'; legend: LegendRow[] }
  | { kind: 'room'; roomId: string; card: TourCard }
  | { kind: 'whole'; home: HomeCard }
);

/** Everything the HUD and the card show on step `n`; null when there is no such step. */
/**
 * The plan's caps line: a true one. The plan is fitted to the screen, so a "1 : 100" would be made up; the ground grid
 * under it is 1 m squares (engine/blueprint.ts `gridSegments`).
 */
export const PLAN_SCALE = 'One square · 1 m';

export function stepView(f: TourFacts, n: number, fmt: TourFormat = {}): StepView | null {
  const step = f.steps[n];
  if (!step) return null;
  const head = { n, numeral: stepLabel(n), of: `/ ${stepLabel(f.total)}` };
  if (step.kind === 'plan') {
    return { ...head, kind: 'plan', accent: null, title: 'Floor plan', caps: PLAN_SCALE, rows: planRows(f), legend: planLegend(f) };
  }
  if (step.kind === 'whole') {
    const home = homeCard(f, fmt);
    return { ...head, kind: 'whole', accent: null, title: home.title, caps: home.topic, rows: homeRows(f), home };
  }
  const r = f.rooms[step.index - 1]!;
  // Each card knows the one before it, so two steps in a row never show the same kind and number.
  const card = roomCards(f.rooms.slice(0, step.index), fmt).at(-1)!;
  return { ...head, kind: 'room', roomId: r.room.id, accent: r.accent, title: r.room.name, caps: card.topic, rows: roomRows(r), card };
}

// ---------- layout (docs/TOUR.md "Phone (390 wide) and computer layouts", drawing UI-TOUR-001) ----------

/** The computer layout (HUD left, card right) from this width and height; below it, the docked phone layout. */
export const WIDE_MIN = { width: 1100, height: 640 };
export const isWide = (width: number, height: number) => width >= WIDE_MIN.width && height >= WIDE_MIN.height;

/** How much larger than usual the owner's letters are: 1 at the usual size, a 16 px rem (17 on a big monitor, light.css). Smaller ones need no room. */
export const textScale = (rem: number, width: number) => Math.max(1, rem / (width >= 2200 ? 17 : 16) || 1);

/** Below this height the words and the card can't stand over and under the home: they stand beside it, from this width. */
export const LOW = { height: 560, width: 560 };
/** A wide window too short for the computer layout: docked, its card would lie on the home, so they stand beside it too. */
export const SHORT = { height: WIDE_MIN.height, width: 900 };

/**
 * Which layout a window takes. Letters twice as large need what a window half as large needs, as when the whole page is
 * at 200 %. `tight`: the docked layout with large letters or hardly any height, so its lists fold.
 */
export function tourLayout(width: number, height: number, scale = 1): 'wide' | 'side' | 'dock' | 'tight' {
  const w = width / scale, h = height / scale;
  if (isWide(w, h)) return 'wide';
  if ((h < LOW.height && w >= LOW.width) || (h < SHORT.height && w >= SHORT.width)) return 'side';
  return h < LOW.height || scale >= 1.25 ? 'tight' : 'dock';
}

/**
 * A tight window on its side and lower than this (a phone, with large letters): the words and the card can't stand over
 * and under each other, so they stand in two halves side by side, each scrolling on its own.
 */
export const sideBySide = (width: number, height: number) => width > height && height < 500;

/** The phone card's height (HP = 2·16 + 24 + 2·12 + 64 + 40). */
export const DOCK_CARD_H = 184;
/** A legend row on the phone (T1). */
export const LEGEND_ROW = 48;

/**
 * How tall the phone's dock is: the card, or on the plan the two-column legend (rows of 48, 6 px round them), whichever
 * is taller, so the camera's framing never changes between steps.
 */
export function dockHeight(rooms: number): number {
  const legend = 2 * 6 + Math.ceil(Math.max(0, rooms) / 2) * LEGEND_ROW;
  return Math.max(DOCK_CARD_H, legend);
}

/**
 * The computer layout's sizes at a window width (drawing UI-TOUR-001, G1, W2, W3): the side inset, the HUD and the
 * card. Narrower computers (1100 to 1299) get a little less of each so the home keeps the middle.
 */
export function wideSizes(width: number): { gutter: number; hud: number; card: number; chart: number } {
  const gutter = width >= 1300 ? 56 : 32;
  const hud = width >= 1300 ? 360 : 300;
  const card = width >= 1728 ? 400 : width >= 1300 ? 360 : 320;
  // The chart fills the card inside its 20 px padding and its 1 px border (measured on the build, UI-TOUR-001 Rev B).
  return { gutter, hud, card, chart: card - 2 * (20 + CARD_BORDER) };
}

/** Below this width (in usual letters) the low window's columns are narrower, so the home and the keys keep the middle. */
export const SIDE_NARROW = 740;
/** The low window's columns; what is between them is the home's. */
export const sideSizes = (scale = 1, width = Infinity) => (width / scale < SIDE_NARROW
  ? { gutter: 12 * scale, hud: 140 * scale, card: 216 * scale }
  : { gutter: 16 * scale, hud: 168 * scale, card: 272 * scale });

/** A docked window this wide lists the plan's rooms four in a line, so the plan above the list is drawn larger. */
export const LEGEND_FOUR_MIN = 900;

/** The card's 1 px line (docs/TOUR.md "The card"). */
export const CARD_BORDER = 1;

/** The phone card's chart (CHᴾ 150 × 64). */
export const DOCK_CHART = { w: 150, h: 64 };
