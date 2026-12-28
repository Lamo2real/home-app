/**
 * Back on Home (docs/LOOK.md "A room on Home", "Back"). A room, a lamp's panel and a walk each add one step to the
 * browser's history, at the same address, with what is open written in the step. So Back closes the top one: the walk,
 * then the lamp, then the room, then it goes to the page before. Closing one by its own key takes its step out again,
 * and going from room to room writes over the step, so Back never does nothing. A card over a page (the scene editor) is
 * one step the same way, and leaving the tour goes back to where it was taken from.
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

/** How long the browser may take to go back by itself, ms. Longer: it never will. */
const GO_MS = 1000;

let going: { next: (() => void) | null } | null = null;
/** The browser's going back that was Lumen's own doing: nothing is closed by it. */
const ours = new WeakSet<Event>();

/** While a step is being taken out, `go` waits for that (a page put in meanwhile would be left again at once) and this is true. */
export function afterStepOut(go: () => void): boolean {
  if (!going) return false;
  going.next = go;
  return true;
}

/** Takes `by` steps out of the history. A browser that never goes back gets `stuck` instead; `then` after either. */
function stepOut(win: Window, by: number, stuck: () => void, then: () => void = () => {}): void {
  const was = (going = { next: null as (() => void) | null });
  const done = (e?: Event) => {
    if (going !== was) return;
    if (e) ours.add(e);
    clearTimeout(timer);
    win.removeEventListener('popstate', done, true);
    going = null;
    was.next?.();
    then();
  };
  const timer = setTimeout(() => {
    try { stuck(); } catch { /* tried again */ }
    done();
  }, GO_MS);
  win.addEventListener('popstate', done, true);
  win.history.go(-by);
}

const isCard = (state: unknown) => (state as { lumenCard?: boolean } | null)?.lumenCard === true;
/** The cards over a page now, the top one last: a number pad over a plate, say. */
const cards: symbol[] = [];

/**
 * A card over a page is one step, at the same address: Back asks `back` instead of leaving the page. `back` says true when
 * the card stays (it asks a question first), and its step is put back. Of cards on top of each other only the top one is
 * asked, and those under it keep the step. The returned function is for when the card is gone:
 * closed by its own key, its step is taken out.
 */
export function cardStep(back: () => boolean, win: Window = window): () => void {
  const at = win.location.pathname;
  const me = Symbol();
  const push = () => {
    try { if (!isCard(win.history.state)) win.history.pushState({ lumenCard: true }, ''); } catch { /* Back leaves the page, as before */ }
  };
  const onPop = (e: Event) => {
    if (going || ours.has(e) || cards[cards.length - 1] !== me || isCard(win.history.state) || win.location.pathname !== at) return;
    if (back() || cards.length > 1) push();
  };
  cards.push(me);
  if (!afterStepOut(push)) push();
  win.addEventListener('popstate', onPop, true);
  return () => {
    const i = cards.indexOf(me);
    if (i >= 0) cards.splice(i, 1);
    win.removeEventListener('popstate', onPop, true);
    // A moment later: a card that takes this one's place (a copy of a scene) keeps the step.
    queueMicrotask(() => dropCardStep(win));
  };
}

/** A card's step with no card over the page (closed, or left from before a reload) is taken out, so no Back does nothing. */
export function dropCardStep(win: Window = window): void {
  if (!cards.length && !going && isCard(win.history.state)) stepOut(win, 1, () => win.history.replaceState(null, ''));
}

const fromHome = (state: unknown) => (state as { lumenTour?: boolean } | null)?.lumenTour === true;

/** To the tour from Home: its step says so. `navigate`: the app's own (ui/context.tsx). */
export function enterTour(navigate: (path: string) => void, win: Window = window): void {
  const go = () => {
    navigate('/tour');
    if (win.location.pathname === '/tour') win.history.replaceState({ lumenTour: true }, '');
  };
  if (!afterStepOut(go)) go();
}

/** Home's own levelling, while Home is there. */
let level = () => {};

/**
 * Out of the tour. Home is drawn as it always was; taken from Home, the history then goes back to the step it was taken
 * from, so Back leads to the page before Home and not into the tour again.
 */
export function leaveTour(navigate: (path: string) => void, win: Window = window): void {
  const back = fromHome(win.history.state) && !going;
  navigate('/');
  // Two steps: the tour's, and the one just put in. Home's address stays plain, as the tour always left it; a page
  // opened in the meantime keeps its own.
  if (back) stepOut(win, 2, () => {}, () => {
    if (win.location.pathname === '/') win.history.replaceState(win.history.state, '', '/');
    level();
  });
}

export type HomeHost = {
  /** Home is on the screen, not the tour or another page. */
  here: () => boolean;
  open: () => HomeOpen;
  /** Opens and closes what is needed for that. What is gone by now (a room taken off the plan) may stay closed. */
  show: (want: HomeOpen) => void;
  /** Closes a menu that lies over Home, if one is open, and says whether there was one. */
  closeMenu?: () => boolean;
};

/** Keeps the history level with what is open. `sync` after every change; `stop` when Home goes away. */
export function homeHistory(host: HomeHost, win: Window = window): { sync: () => void; stop: () => void } {
  const { history } = win;
  let stopped = false;

  function sync() {
    if (going || !host.here()) return;
    const open = host.open(), step = readStep(history.state), want = stepsOf(open), have = step ? stepsOf(step) : 0;
    if (have > want) {
      stepOut(win, have - want,
        () => { if (!stopped && host.here()) history.replaceState(written(host.open()), ''); },
        () => { if (!stopped) sync(); });
      return;
    }
    // A browser that has had enough of new steps for now (Safari allows 100 in 30 s) says so with an error: the next change tries again.
    try {
      if (have === want) { if (!step || !same(step, open)) history.replaceState(written(open), ''); return; }
      if (!step) history.replaceState(written(NOTHING_OPEN), '');
      for (let n = have + 1; n <= want; n++) history.pushState(written(closeTo(open, n)), '');
    } catch { /* tried again */ }
  }

  const onPop = (e: Event) => {
    if (going || ours.has(e)) return;
    const step = readStep(history.state);
    if (!step) return; // another page, or Home come to anew: its step is written by sync
    const open = host.open();
    // A menu is the top one of all: Back closes it, and what lies under it stays.
    if (!(host.here() && stepsOf(step) < stepsOf(open) && host.closeMenu?.())) host.show(host.here() ? arrive(step, open) : { ...step, lamp: null, walk: false });
    sync();
  };
  // Before the app's own listener, which draws the page: what is open is settled first.
  win.addEventListener('popstate', onPop, true);
  level = sync;
  return { sync, stop: () => { stopped = true; level = () => {}; win.removeEventListener('popstate', onPop, true); } };
}
