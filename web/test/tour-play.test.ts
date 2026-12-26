/**
 * lib/tour-play.ts (docs/TOUR.md "Controls", "What the owner sees", "Phone (390 wide) and computer layouts"): the
 * autoplay clock and its pauses, the shot per beat, the keys and the swipe, what each step says, and the layout sizes.
 */
import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import { demoHomeLayout } from '../src/providers/demo';
import { tourFacts } from '../src/lib/tour';
import {
  beatMs, dockHeight, DOCK_CARD_H, goTo, holdPlay, isWide, keyAction, landed, markAt, next, PLAY_MS, playing, previous, restart,
  sameShot, setHidden, settle, shotFor, sideBySide, SIDE_NARROW, sideSizes, startPlay, stepMs, stepView, swipeAction, textScale, togglePause, tourLayout, wakeIn, wideSizes,
  type PlayState,
} from '../src/lib/tour-play';

const LAST = 8;

describe('the play clock', () => {
  /** Lands the camera on the current beat at `t`. */
  const land = (s: PlayState, t: number) => landed(s, t);

  it('counts nothing while the camera moves; then the plan 3.5 s, the walls as soon as they are up, a room 5 s', () => {
    let s = startPlay(LAST, 0);
    expect(s.moving).toBe(true);
    expect(wakeIn(s, 0)).toBeNull();
    s = settle(s, 60_000);
    expect([s.step, s.beat, s.ran]).toEqual([0, 'plan', 0]);
    s = land(s, 1400);
    expect(wakeIn(s, 1400)).toBe(3500);
    s = settle(s, 4899);
    expect([s.step, s.beat]).toEqual([0, 'plan']);
    s = settle(s, 4900);
    expect([s.step, s.beat, s.moving]).toEqual([0, 'rise', true]);
    s = land(s, 7300); // the walls are up
    expect(wakeIn(s, 7300)).toBe(0);
    s = settle(s, 7300);
    expect([s.step, s.beat, s.moving]).toEqual([1, 'main', true]);
    s = land(s, 10_100); // flight and fill
    expect(beatMs(s)).toBe(PLAY_MS.room);
    expect(settle(s, 15_099).step).toBe(1);
    expect(settle(s, 15_100).step).toBe(2);
  });

  it('a landing only counts once, and only while moving', () => {
    const s = land(startPlay(LAST, 0), 1000);
    expect(land(s, 3000)).toBe(s);
  });

  it('stays on the whole home: nothing loops', () => {
    let s = land(goTo(startPlay(LAST, 0), LAST, 0, false), 0);
    expect(beatMs(s)).toBe(Infinity);
    expect(wakeIn(s, 0)).toBeNull();
    s = settle(s, 1e9);
    expect(s.step).toBe(LAST);
    expect(playing(s, 1)).toBe(false);
  });

  it('a late timer moves one beat only, never skipping a step', () => {
    const s = settle(land(startPlay(LAST, 0), 0), 60_000);
    expect([s.step, s.beat]).toEqual([0, 'rise']);
  });

  it('Pause stops the clock and Play carries on where it was, at once', () => {
    let s = settle(land(startPlay(LAST, 0), 0), 1000);
    s = togglePause(s, 1000);
    expect(s.paused).toBe(true);
    expect(wakeIn(s, 1000)).toBeNull();
    s = settle(s, 50_000);
    expect([s.step, s.ran]).toEqual([0, 1000]);
    s = togglePause(s, 50_000);
    expect(s.holdUntil).toBe(0);
    expect(wakeIn(s, 50_000)).toBe(2500);
  });

  it('a key, swipe or button holds autoplay 10 s, then it carries on', () => {
    let s = goTo(land(startPlay(LAST, 0), 0), 2, 1000);
    expect(s.holdUntil).toBe(11_000);
    s = land(s, 4000);
    expect(playing(s, 5000)).toBe(false);
    expect(wakeIn(s, 5000)).toBe(6000);
    expect(settle(s, 11_000 + 4999).step).toBe(2);
    expect(settle(s, 11_000 + 5000).step).toBe(3);
    expect(holdPlay(s, 20_000).holdUntil).toBe(30_000);
  });

  it('Next on the plan raises the walls first; Next and Previous stay in range', () => {
    let s = next(startPlay(LAST, 0), 0);
    expect([s.step, s.beat]).toEqual([0, 'rise']);
    s = next(s, 0);
    expect(s.step).toBe(1);
    s = previous(s, 0);
    expect([s.step, s.beat]).toEqual([0, 'plan']);
    expect(previous(s, 0).step).toBe(0);
    expect(goTo(s, 99, 0).step).toBe(LAST);
    expect(next(goTo(s, LAST, 0), 0).step).toBe(LAST);
    expect(goTo(s, 3.7, 0).step).toBe(3);
  });

  it('a hidden tab stops the clock', () => {
    let s = setHidden(settle(land(startPlay(LAST, 0), 0), 1000), true, 1000);
    expect(wakeIn(s, 1000)).toBeNull();
    s = settle(s, 99_000);
    expect(s.ran).toBe(1000);
    s = setHidden(s, false, 99_000);
    expect(wakeIn(s, 99_000)).toBe(2500);
  });

  it('Reduce motion reads every step 6 s and skips the rise', () => {
    let s = land(startPlay(LAST, 0, true), 0);
    expect(beatMs(s)).toBe(6000);
    s = settle(s, 6000);
    expect([s.step, s.beat]).toEqual([1, 'main']);
    expect(next(startPlay(LAST, 0, true), 0).step).toBe(1);
    expect(stepMs(0, LAST, true)).toBe(6000);
  });

  it('Play again starts from the plan, playing', () => {
    const s = restart(togglePause(goTo(startPlay(LAST, 0), LAST, 0), 0), 500);
    expect([s.step, s.beat, s.paused, s.holdUntil, s.moving]).toEqual([0, 'plan', false, 0, true]);
  });

  it("the step mark fills over the step's reading time; full while the walls rise", () => {
    let s = land(startPlay(LAST, 0), 0);
    expect(markAt(s, 1000)).toEqual({ done: 1000, total: 3500 });
    s = settle(s, 3500);
    expect(s.beat).toBe('rise');
    expect(markAt(s, 4000)).toEqual({ done: 3500, total: 3500 });
    expect(markAt(goTo(s, LAST, 0), 0).total).toBe(Infinity);
  });
});

describe('shots, keys and swipes', () => {
  const facts = tourFacts(demoHomeLayout(), null, { now: new Date('2026-12-18T12:00:00Z') });
  it('each beat has its shot', () => {
    expect(shotFor(facts, 0, 'plan')).toEqual({ kind: 'plan' });
    expect(shotFor(facts, 0, 'rise')).toEqual({ kind: 'rise' });
    expect(shotFor(facts, 1, 'main')).toEqual({ kind: 'room', roomId: 'living' });
    expect(shotFor(facts, facts.total, 'main')).toEqual({ kind: 'whole' });
    expect(shotFor(facts, 99, 'main')).toBeNull();
  });
  it('knows the same shot', () => {
    expect(sameShot({ kind: 'room', roomId: 'a' }, { kind: 'room', roomId: 'a' })).toBe(true);
    expect(sameShot({ kind: 'room', roomId: 'a' }, { kind: 'room', roomId: 'b' })).toBe(false);
    expect(sameShot({ kind: 'plan' }, { kind: 'rise' })).toBe(false);
    expect(sameShot(null, { kind: 'plan' })).toBe(false);
  });
  it('maps the keys', () => {
    expect(keyAction('ArrowRight', 8)).toBe('next');
    expect(keyAction('ArrowLeft', 8)).toBe('previous');
    expect(keyAction(' ', 8)).toBe('toggle');
    expect(keyAction('Home', 8)).toBe('first');
    expect(keyAction('End', 8)).toBe('last');
    expect(keyAction('Escape', 8)).toBe('leave');
    expect(keyAction('3', 8)).toEqual({ go: 3 });
    expect(keyAction('9', 8)).toBeNull();
    expect(keyAction('a', 8)).toBeNull();
  });
  it('a swipe is more than 40 px and mostly sideways; left is next', () => {
    expect(swipeAction(-41, 0)).toBe('next');
    expect(swipeAction(60, 10)).toBe('previous');
    expect(swipeAction(40, 0)).toBeNull();
    expect(swipeAction(-60, 50)).toBeNull();
  });
});

describe('what each step says', () => {
  const layout: HomeLayout = demoHomeLayout();
  const facts = tourFacts(layout, null, { now: new Date('2026-12-18T12:00:00Z') });
  it('the plan: 00 / 08, Floor plan, its three rows and the legend', () => {
    const v = stepView(facts, 0)!;
    expect(v).toMatchObject({ kind: 'plan', numeral: '00', of: '/ 08', title: 'Floor plan', caps: 'One square · 1 m', accent: null });
    expect(v.rows.map((r) => r.label)).toEqual(['Floor area', 'Rooms', 'Ceiling']);
    if (v.kind === 'plan') expect(v.legend).toHaveLength(7);
  });
  it('a room: its accent numeral, its name, and its card', () => {
    const v = stepView(facts, 3)!;
    expect(v).toMatchObject({ kind: 'room', numeral: '03', title: 'Kitchen', accent: facts.rooms[2]!.accent, roomId: 'kitchen' });
    if (v.kind === 'room') expect(v.caps).toBe(v.card.topic);
  });
  it('the whole home', () => {
    const v = stepView(facts, 8)!;
    expect(v).toMatchObject({ kind: 'whole', numeral: '08', title: 'Your whole home', caps: 'Plan · Rooms · Light' });
    expect(stepView(facts, 9)).toBeNull();
  });
});

describe('layout', () => {
  it('takes the computer layout from 1100 × 640', () => {
    expect(isWide(1512, 982)).toBe(true);
    expect(isWide(1099, 982)).toBe(false);
    expect(isWide(1512, 600)).toBe(false);
    expect(isWide(390, 844)).toBe(false);
  });
  it('sizes the HUD and card per drawing UI-TOUR-001', () => {
    expect(wideSizes(1512)).toEqual({ gutter: 56, hud: 360, card: 360, chart: 318 }); // inside 20 px padding and the 1 px line
    expect(wideSizes(1728)).toMatchObject({ card: 400, chart: 358 });
    expect(wideSizes(1200)).toMatchObject({ gutter: 32, card: 320 });
  });
  it('stands the words beside the home in a low window, and gives larger letters the layout of a smaller one', () => {
    expect([tourLayout(1512, 982), tourLayout(402, 874), tourLayout(768, 1024)]).toEqual(['wide', 'dock', 'dock']);
    // The same laptop with its page at 200 %, and a phone on its side.
    expect([tourLayout(756, 491), tourLayout(874, 402)]).toEqual(['side', 'side']);
    expect(tourLayout(480, 500)).toBe('tight'); // no height, and no width beside the home either
    expect([tourLayout(1512, 982, 2), tourLayout(402, 874, 2)]).toEqual(['side', 'tight']);
    // The smallest phone on its side, and a wide window too short for the computer layout: a docked card would lie on the home.
    expect([tourLayout(568, 320), tourLayout(1280, 600), tourLayout(1280, 640), tourLayout(800, 600)]).toEqual(['side', 'side', 'wide', 'dock']);
    const small = sideSizes(1, 568);
    expect(568 - 2 * small.gutter - small.hud - small.card, 'something of the home between the columns at 568').toBeGreaterThanOrEqual(150);
    // Something is left between the columns for the home, and for the three keys under it.
    for (const w of [640, 756, 874]) { const s = sideSizes(); expect(w - 2 * s.gutter - s.hud - s.card).toBeGreaterThanOrEqual(160); }
  });
  it('stands the words and the card side by side only where a tight window lies on its side and is low', () => {
    expect([sideBySide(568, 320), sideBySide(874, 402), sideBySide(402, 874), sideBySide(768, 1024), sideBySide(1024, 768)]).toEqual([true, true, false, false, false]);
  });
  it('knows the usual size of a letter, which is larger on a big monitor', () => {
    expect([textScale(16, 1512), textScale(17, 2560), textScale(32, 1512), textScale(34, 2560)]).toEqual([1, 1, 2, 2]);
    expect(textScale(12, 1512)).toBe(1); // smaller ones fit as it is
    expect(textScale(NaN, 1512)).toBe(1);
  });
  it('narrows the low window’s columns on a small phone on its side, so the home keeps a third of it', () => {
    for (const w of [640, 667, SIDE_NARROW - 1, SIDE_NARROW, 874]) {
      const s = sideSizes(1, w);
      expect(w - 2 * s.gutter - s.hud - s.card, `at ${w}`).toBeGreaterThanOrEqual(w / 3);
    }
    expect(sideSizes(1, 756)).toEqual(sideSizes()); // a computer at 200 % keeps the wider ones
    expect(sideSizes(2, 1280).card).toBe(2 * sideSizes(1, 640).card); // letters twice as large count as half the width
  });

  it("the phone's dock fits the card or the two-column legend", () => {
    expect(dockHeight(1)).toBe(DOCK_CARD_H);
    expect(dockHeight(7)).toBe(2 * 6 + 4 * 48);
  });
});

describe('the walls beat', () => {
  it('waits while paused or held, then goes on', () => {
    let s = togglePause(next(startPlay(LAST, 0), 0), 0); // Next: the walls rise; then Pause
    s = settle(landed(s, 2400), 9e9);
    expect([s.step, s.beat]).toEqual([0, 'rise']);
    s = settle(togglePause(s, 9e9), 9e9);
    expect(s.step).toBe(1);
    let h = landed(next(startPlay(LAST, 0), 0), 2400); // held 10 s by the key
    expect(settle(h, 9999).step).toBe(0);
    h = settle(h, 10_000);
    expect(h.step).toBe(1);
  });
});

describe('going to the step you are on', () => {
  it('moves nothing (so the clock never waits for a camera that does not move), only holds', () => {
    const s = settle(landed(goTo(startPlay(LAST, 0), 3, 0, false), 100), 1100);
    const t = goTo(s, 3, 2000);
    expect([t.step, t.moving, t.ran, t.holdUntil]).toEqual([3, false, 1900, 12_000]);
    const walls = goTo(next(startPlay(LAST, 0), 0), 0, 0);
    expect([walls.step, walls.beat, walls.moving]).toEqual([0, 'plan', true]);
  });
});
