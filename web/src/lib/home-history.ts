/**
 * Back on Home (docs/LOOK.md "A room on Home", "Back"). A room, a lamp's panel and a walk each add one step to the
 * browser's history, at the same address, with what is open written in the step. So Back closes the top one: the walk,
 * then the lamp, then the room, then it goes to the page before. Closing one by its own key takes its step out again,
 * and going from room to room writes over the step, so Back never does nothing.
 */

/** What is open over the home: layout room id, light id, and whether you are walking. */
export type HomeOpen = { room: string | null; lamp: string | null; walk: boolean };

export const NOTHING_OPEN: HomeOpen = { room: null, lamp: null, walk: false };

/** How many steps that is. */
export const stepsOf = (o: HomeOpen): number => Number(o.walk) + Number(o.lamp !== null) + Number(o.room !== null);

/** The same with the top ones closed until `n` are left: the walk first, then the lamp, then the room. */
export function closeTo(open: HomeOpen, n: number): HomeOpen {
  const o = { ...open };
  if (stepsOf(o) > n) o.walk = false;
  if (stepsOf(o) > n) o.lamp = null;
  if (stepsOf(o) > n) o.room = null;
  return o;
}

/** What Lumen wrote in a step of the history; null for a step that is no mark of Home's. */
export function readStep(state: unknown): HomeOpen | null {
  const s = (state as { lumenHome?: Partial<HomeOpen> } | null)?.lumenHome;
  if (!s || typeof s !== 'object') return null;
  const id = (v: unknown) => (typeof v === 'string' ? v : null);
  return { room: id(s.room), lamp: id(s.lamp), walk: s.walk === true };
}
const written = (open: HomeOpen) => ({ lumenHome: open });
const same = (a: HomeOpen, b: HomeOpen) => a.room === b.room && a.lamp === b.lamp && a.walk === b.walk;

/** After Back or Forward to a step of Home: what is to be open. Fewer steps than now closes the top ones; more opens what was there. */
export const arrive = (step: HomeOpen, open: HomeOpen): HomeOpen => (stepsOf(step) < stepsOf(open) ? closeTo(open, stepsOf(step)) : step);

/** How long the browser may take to go back by itself, ms. Longer: it never will, and the step is written over instead. */
const GO_MS = 1000;

let going: { timer: ReturnType<typeof setTimeout>; next: (() => void) | null } | null = null;

/** While a step is being taken out, `go` waits for that (a page put in meanwhile would be left again at once) and this is true. */
export function afterStepOut(go: () => void): boolean {
  if (!going) return false;
  going.next = go;
  return true;
}

export type HomeHost = {
  /** Home is on the screen, not the tour or another page. */
  here: () => boolean;
  open: () => HomeOpen;
  /** Opens and closes what is needed for that. What is gone by now (a room taken off the plan) may stay closed. */
  show: (want: HomeOpen) => void;
};

/** Keeps the history level with what is open. `sync` after every change; `stop` when Home goes away. */
export function homeHistory(host: HomeHost, win: Window = window): { sync: () => void; stop: () => void } {
  const { history } = win;
  let stopped = false;

  function sync() {
    if (going || !host.here()) return;
    const open = host.open(), step = readStep(history.state), want = stepsOf(open), have = step ? stepsOf(step) : 0;
    if (have > want) {
      going = { next: null, timer: setTimeout(() => {
        if (!stopped && host.here()) try { history.replaceState(written(host.open()), ''); } catch { /* tried again */ }
        steppedOut();
      }, GO_MS) };
      history.go(want - have);
      return;
    }
    // A browser that has had enough of new steps for now (Safari allows 100 in 30 s) says so with an error: the next change tries again.
    try {
      if (have === want) { if (!step || !same(step, open)) history.replaceState(written(open), ''); return; }
      if (!step) history.replaceState(written(NOTHING_OPEN), '');
      for (let n = have + 1; n <= want; n++) history.pushState(written(closeTo(open, n)), '');
    } catch { /* tried again */ }
  }

  function steppedOut() {
    const was = going;
    if (!was) return;
    clearTimeout(was.timer);
    going = null;
    was.next?.();
    if (!stopped) sync();
  }

  const onPop = () => {
    if (going) { steppedOut(); return; }
    const step = readStep(history.state);
    if (!step) return; // another page, or Home come to anew: its step is written by sync
    host.show(host.here() ? arrive(step, host.open()) : { ...step, lamp: null, walk: false });
    sync();
  };
  // Before the app's own listener, which draws the page: what is open is settled first.
  win.addEventListener('popstate', onPop, true);
  return { sync, stop: () => { stopped = true; win.removeEventListener('popstate', onPop, true); } };
}
