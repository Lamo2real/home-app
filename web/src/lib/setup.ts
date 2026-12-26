/**
 * Getting started (docs/GETTING-STARTED.md "The checklist"): the four steps of a new person, in order, and how each
 * one is known to be done. Only connecting the lights is needed; the other three make it look like their home. Pure,
 * so vitest covers it. A step is done because of what is true (Hue linked, a floor plan drawn, a place saved), never
 * because a button was pressed. Only "skipped" and "put away" are kept.
 */
import type { HomeLayout } from '../../../shared/contract';
import demoLayout from '../engine/demo-layout.json';

export type StepId = 'hue' | 'plan' | 'place' | 'app';

export type SetupFacts = {
  /** Lumen is on this device (installed, running as an app, or the desktop app). */
  installed: boolean;
  /** The Hue Bridge is connected (in the demo: the pretend bridge was connected). */
  hueLinked: boolean;
  /** Where the home is was saved. North is not part of it. */
  hasSite: boolean;
  layout: HomeLayout;
};

/** What is kept for one person on this device. */
export type SetupKept = { skipped: StepId[]; hidden: boolean };

export const NO_SETUP: SetupKept = { skipped: [], hidden: false };

export type SetupStep = {
  id: StepId;
  /** "Connect your lights" */
  title: string;
  /** One or two short sentences under it: what you need, or what you get. */
  why: string;
  /** Where the step is done. */
  path: string;
  done: boolean;
  skipped: boolean;
};

const ORDER: StepId[] = ['hue', 'plan', 'place', 'app'];
export const isStepId = (v: unknown): v is StepId => ORDER.includes(v as StepId);

/** What makes a plan this home's own: its rooms and walls. Saving a place or a lamp doesn't touch these. */
const shape = (l: Pick<HomeLayout, 'rooms' | 'walls'>) => JSON.stringify([
  l.rooms.map((r) => [r.name, r.polygon]), l.walls.map((w) => [w.a, w.b]),
]);
const SAMPLE = shape(demoLayout as unknown as HomeLayout);

/**
 * Does this layout have a floor plan someone made? The first plan is the sample apartment; setting a place saves the
 * layout too, so "not the sample any more" is read from the rooms and walls themselves, not from a flag.
 */
export function planDrawn(layout: HomeLayout): boolean {
  return layout.walls.length > 0 && layout.rooms.length > 0 && shape(layout) !== SAMPLE;
}

const TEXT: Record<StepId, Pick<SetupStep, 'title' | 'why' | 'path'>> = {
  hue: { title: 'Connect your lights', why: 'You need the Hue Bridge, the small white box. Sign in with your Hue app account, then press Accept.', path: '/settings/lights' },
  plan: { title: 'Make your rooms', why: 'So the picture shows your own home.', path: '/plan' },
  place: { title: 'Say where you live', why: 'So the sun shines from the right side.', path: '/settings/sun' },
  app: { title: 'Put Lumen on this device', why: 'It gets its own icon, like any app.', path: '/settings/app' },
};

/** The steps, in the order of the list, with what is done and what was skipped. */
export function setupSteps(f: SetupFacts, kept: SetupKept = NO_SETUP): SetupStep[] {
  const done: Record<StepId, boolean> = { hue: f.hueLinked, plan: planDrawn(f.layout), place: f.hasSite, app: f.installed };
  return ORDER.map((id) => ({ id, ...TEXT[id], done: done[id], skipped: !done[id] && kept.skipped.includes(id) }));
}

/** The steps without which Lumen does not work. Everything else is there if you like. */
const CORE: StepId[] = ['hue'];
export const isNeeded = (id: StepId) => CORE.includes(id);

/** Whether the chip over the home shows: the lights are not connected, and it was not skipped or put away. */
export const setupWanted = (steps: SetupStep[], kept: SetupKept) =>
  !kept.hidden && steps.some((s) => isNeeded(s.id) && !s.done && !s.skipped);

export function readSetup(raw: string | null): SetupKept {
  if (!raw) return NO_SETUP;
  try {
    const v = JSON.parse(raw) as Partial<SetupKept>;
    return {
      skipped: Array.isArray(v.skipped) ? v.skipped.filter(isStepId) : [],
      hidden: v.hidden === true,
    };
  } catch { return NO_SETUP; }
}
