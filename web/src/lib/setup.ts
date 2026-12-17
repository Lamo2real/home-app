/**
 * Getting started (docs/GETTING-STARTED.md "The checklist"): the steps a new person walks, in order, and how each
 * one is known to be done. Pure, so vitest covers it. A step is done because of what is true (Hue linked, a floor
 * plan drawn, lamps in rooms), never because a button was pressed. Only "tried a scene" and "skipped" are kept.
 */
import type { HomeLayout, HomeState } from '../../../shared/contract';
import demoLayout from '../engine/demo-layout.json';

export type StepId = 'app' | 'hue' | 'place' | 'plan' | 'lamps' | 'scene';

export type SetupFacts = {
  /** Lumen is on this device (installed, running as an app, or the desktop app). */
  installed: boolean;
  /** The Hue Bridge is connected (in the demo: the pretend bridge was connected). */
  hueLinked: boolean;
  /** Where the home is, and that north was set or confirmed. */
  hasSite: boolean;
  northConfirmed: boolean;
  layout: HomeLayout;
  home: HomeState | null;
  /** A scene or mode was tried at least once. */
  sceneTried: boolean;
};

/** What is kept for one person on this device. */
export type SetupKept = { skipped: StepId[]; hidden: boolean; sceneTried: boolean };

export const NO_SETUP: SetupKept = { skipped: [], hidden: false, sceneTried: false };

export type SetupStep = {
  id: StepId;
  /** "Connect your lights" */
  title: string;
  /** One short sentence: why this step. */
  why: string;
  /** The big button's words. */
  button: string;
  /** Where the button goes. */
  path: string;
  done: boolean;
  skipped: boolean;
};

const ORDER: StepId[] = ['app', 'hue', 'place', 'plan', 'lamps', 'scene'];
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

/** How many Hue lights have a lamp on the plan, standing in one of its rooms. */
export function lampsPlaced(layout: HomeLayout, home: HomeState | null): { total: number; placed: number } {
  if (!home) return { total: 0, placed: 0 };
  const placed = home.lights.filter((l) => {
    const f = layout.fixtures.find((x) => x.hueLightId === l.id);
    return !!f && layout.rooms.some((r) => r.id === f.roomId);
  }).length;
  return { total: home.lights.length, placed };
}

const TEXT: Record<StepId, Pick<SetupStep, 'title' | 'why' | 'button' | 'path'>> = {
  app: { title: 'Put Lumen on this device', why: 'It opens like a real app, with its own icon, and it is quicker.', button: 'Show me how', path: '/settings/app' },
  hue: { title: 'Connect your lights', why: 'Lumen needs your Hue Bridge to turn your lights on and off.', button: 'Connect my lights', path: '/settings/lights' },
  place: { title: 'Say where your home is', why: 'So the sun in the picture shines from the right side.', button: 'Set my place', path: '/settings/sun' },
  plan: { title: 'Draw your floor plan', why: 'Your home on the screen, room by room.', button: 'Make my floor plan', path: '/plan' },
  lamps: { title: 'Put your lamps in their rooms', why: 'Each lamp goes where it really hangs, so you can tap it.', button: 'Place my lamps', path: '/plan' },
  scene: { title: 'Try a scene', why: 'One tap sets the mood for the whole room.', button: 'Try a scene', path: '/scenes' },
};

/** The steps, in the order a new person does them, with what is done and what was skipped. */
export function setupSteps(f: SetupFacts, kept: SetupKept = NO_SETUP): SetupStep[] {
  const { total, placed } = lampsPlaced(f.layout, f.home);
  const done: Record<StepId, boolean> = {
    app: f.installed,
    hue: f.hueLinked,
    place: f.hasSite && f.northConfirmed,
    plan: planDrawn(f.layout),
    // Nothing to place until the lights are connected and a plan exists.
    lamps: planDrawn(f.layout) && total > 0 && placed === total,
    scene: kept.sceneTried,
  };
  return ORDER.map((id) => ({ id, ...TEXT[id], done: done[id], skipped: !done[id] && kept.skipped.includes(id) }));
}

export type SetupProgress = {
  /** Steps done or skipped. */
  passed: number;
  total: number;
  /** The first step not done and not skipped: "you are here". Null when there is none. */
  current: SetupStep | null;
  complete: boolean;
};

export function setupProgress(steps: SetupStep[]): SetupProgress {
  const passed = steps.filter((s) => s.done || s.skipped).length;
  const current = steps.find((s) => !s.done && !s.skipped) ?? null;
  return { passed, total: steps.length, current, complete: current === null };
}

/** The steps without which Lumen is not yet "your home". The install and the first scene are only suggestions. */
const CORE: StepId[] = ['hue', 'place', 'plan', 'lamps'];

/**
 * Whether the "Getting started" chip over the home shows: one of the four core steps is open, and it was not put
 * away. Someone whose home is already set up never sees it, even if they never tried a scene.
 */
export const setupWanted = (steps: SetupStep[], kept: SetupKept) =>
  !kept.hidden && steps.some((s) => CORE.includes(s.id) && !s.done && !s.skipped);

export function readSetup(raw: string | null): SetupKept {
  if (!raw) return NO_SETUP;
  try {
    const v = JSON.parse(raw) as Partial<SetupKept>;
    return {
      skipped: Array.isArray(v.skipped) ? v.skipped.filter(isStepId) : [],
      hidden: v.hidden === true,
      sceneTried: v.sceneTried === true,
    };
  } catch { return NO_SETUP; }
}
