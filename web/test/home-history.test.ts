/** Back on Home (docs/LOOK.md "A room on Home"): one step for each thing that is open, none left over. On the browser's own history (jsdom's). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterStepOut, arrive, cardStep, closeTo, dropCardStep, enterTour, homeHistory, leaveTour, NOTHING_OPEN, readStep, stepsOf, type HomeOpen } from '../src/lib/home-history';
import { navigate } from '../src/ui/context';

const K = { ...NOTHING_OPEN, room: 'kitchen' }, KL = { ...K, lamp: 'l1' }, KW = { ...K, walk: true };

describe('what Back closes', () => {
  it('the walk first, then the lamp, then the room', () => {
    expect(closeTo(KW, 1)).toEqual(K);
    expect(closeTo(KL, 1)).toEqual(K);
    expect(closeTo(K, 0)).toEqual(NOTHING_OPEN);
    expect(closeTo({ room: 'kitchen', lamp: 'l1', walk: true }, 0)).toEqual(NOTHING_OPEN);
    expect(stepsOf(KW)).toBe(2);
  });
  it('a lamp opened before its room still goes before it; Forward opens what was there', () => {
    expect(arrive({ ...NOTHING_OPEN, lamp: 'l1' }, KL)).toEqual(K);
    expect(arrive(KW, K)).toEqual(KW);
  });
  it('reads only its own marks', () => {
    expect(readStep(null)).toBeNull();
    expect(readStep({ other: 1 })).toBeNull();
    expect(readStep({ lumenHome: { room: 4, walk: 'yes' } })).toEqual(NOTHING_OPEN);
  });
});

describe('the steps in the browser', () => {
  let open: HomeOpen, gone: Set<string>, h: ReturnType<typeof homeHistory>;
  const home = () => location.pathname === '/';
  const show = (o: Partial<HomeOpen>) => { open = { ...open, ...o }; h.sync(); };
  const popped = () => new Promise((ok) => window.addEventListener('popstate', ok, { once: true }));
  const go = async (by: number) => { const p = popped(); history.go(by); await p; };
  const start = () => homeHistory({ here: home, open: () => open, show: (w) => { open = { ...w, room: w.room && !gone.has(w.room) ? w.room : null }; } });

  beforeEach(() => {
    open = NOTHING_OPEN;
    gone = new Set();
    history.pushState(null, '', '/rooms');
    history.pushState(null, '', '/');
    h = start();
    h.sync();
  });
  afterEach(() => h.stop());

  it('Back closes the lamp, then the room, then goes to the page before', async () => {
    show(K); show(KL);
    await go(-1);
    expect(open).toEqual(K);
    await go(-1);
    expect(open).toEqual(NOTHING_OPEN);
    expect(location.pathname).toBe('/');
    await go(-1);
    expect(location.pathname).toBe('/rooms');
  });

  it('a walk begun from the whole home (a double tap) goes back to its room first', async () => {
    show(KW);
    await go(-1);
    expect(open).toEqual(K);
    await go(-1);
    expect(open).toEqual(NOTHING_OPEN);
  });

  it('from room to room is one step, and Forward opens the last one again', async () => {
    const n = history.length;
    show(K); show({ room: 'bath' }); show({ room: 'hall' });
    expect(history.length).toBe(n + 1);
    await go(-1);
    expect(open).toEqual(NOTHING_OPEN);
    await go(1);
    expect(open).toEqual({ ...NOTHING_OPEN, room: 'hall' });
  });

  it('closed by its own key, its step goes too: no Back does nothing', async () => {
    for (let i = 0; i < 3; i++) {
      show(KL);
      const p = popped();
      show(NOTHING_OPEN);
      await p;
      expect(readStep(history.state)).toEqual(NOTHING_OPEN);
    }
    await go(-1);
    expect(location.pathname).toBe('/rooms');
  });

  it('a page opened in the same moment waits for that, and Back from it is Home', async () => {
    show(K);
    const p = popped();
    show(NOTHING_OPEN);
    navigate('/plan');
    expect(location.pathname).toBe('/');
    await p;
    expect(location.pathname).toBe('/plan');
    await go(-1);
    expect(location.pathname).toBe('/');
    expect(open).toEqual(NOTHING_OPEN);
    await go(-1);
    expect(location.pathname).toBe('/rooms');
  });

  it('a room opened in the same moment gets its step after that', async () => {
    show(KL);
    const p = popped();
    show(NOTHING_OPEN); show({ room: 'bath' });
    await p;
    expect(readStep(history.state)).toEqual({ ...NOTHING_OPEN, room: 'bath' });
    await go(-1);
    expect(open).toEqual(NOTHING_OPEN);
  });

  it('after a reload the whole home shows, and the old steps are gone', async () => {
    show(KL);
    h.stop();
    open = NOTHING_OPEN;
    h = start();
    const p = popped();
    h.sync();
    await p;
    expect(readStep(history.state)).toEqual(NOTHING_OPEN);
    await go(-1);
    expect(location.pathname).toBe('/rooms');
  });

  it('back from another page the room is open again; a room taken off the plan leaves no dead step', async () => {
    show(K);
    navigate('/plan');
    open = NOTHING_OPEN;
    await go(-1);
    expect(open).toEqual(K);
    navigate('/plan');
    open = NOTHING_OPEN;
    gone.add('kitchen');
    const both = new Promise<void>((ok) => { let n = 0; window.addEventListener('popstate', function on() { if (++n === 2) { window.removeEventListener('popstate', on); ok(); } }); });
    history.back();
    await both;
    expect(open).toEqual(NOTHING_OPEN);
    expect(readStep(history.state)).toEqual(NOTHING_OPEN);
  });

  it('a browser that never goes back holds nothing up', () => {
    vi.useFakeTimers();
    try {
      show(K);
      const stuck = vi.spyOn(history, 'go').mockImplementation(() => {});
      show(NOTHING_OPEN);
      const next = vi.fn();
      expect(afterStepOut(next)).toBe(true);
      vi.advanceTimersByTime(1000);
      expect(next).toHaveBeenCalledOnce();
      expect(readStep(history.state)).toEqual(NOTHING_OPEN);
      expect(afterStepOut(next)).toBe(false);
      stuck.mockRestore();
    } finally { vi.useRealTimers(); }
  });

  it('a browser that refuses more steps for now breaks nothing, and the next change tries again', () => {
    const no = vi.spyOn(history, 'pushState').mockImplementationOnce(() => { throw new DOMException('Too many', 'SecurityError'); });
    show(K);
    expect(readStep(history.state)).toEqual(NOTHING_OPEN);
    show({ lamp: 'l1' });
    expect(readStep(history.state)).toEqual(KL);
    no.mockRestore();
  });
});

const popped = () => new Promise((ok) => window.addEventListener('popstate', ok, { once: true }));
const back = async () => { const p = popped(); history.back(); await p; };
const tick = () => new Promise((ok) => setTimeout(ok, 0));

describe('a card over a page (the scene editor)', () => {
  beforeEach(() => {
    history.pushState(null, '', '/rooms');
    history.pushState({ base: true }, '', '/scenes');
  });

  it('Back asks the card and stays on the page; a card that stays keeps its step', async () => {
    const ask = vi.fn(() => true);
    const done = cardStep(ask);
    await back();
    expect(ask).toHaveBeenCalledOnce();
    expect(location.pathname).toBe('/scenes');
    await back();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(location.pathname).toBe('/scenes');
    const p = popped();
    done();
    await p;
    expect(history.state).toEqual({ base: true });
  });

  it('a card that goes on Back leaves no step: the next Back is the page before', async () => {
    let done = () => {};
    done = cardStep(() => { queueMicrotask(done); return false; });
    await back();
    await tick();
    expect(history.state).toEqual({ base: true });
    await back();
    expect(location.pathname).toBe('/rooms');
  });

  it('closed by its own key, its step goes too, and a page opened meanwhile waits for that', async () => {
    const ask = vi.fn(() => true);
    const done = cardStep(ask);
    const p = popped();
    done();
    await tick();
    await p;
    expect(history.state).toEqual({ base: true });
    expect(ask).not.toHaveBeenCalled();
  });

  it('a card that takes its place keeps the one step', async () => {
    const n = history.length;
    cardStep(() => true)();
    const done = cardStep(() => true);
    await tick();
    expect(history.length).toBe(n + 1);
    expect(history.state).toEqual({ lumenCard: true });
    const p = popped();
    done();
    await p;
  });

  it('a card on a card (a number pad on a plate): one Back closes the top one only', async () => {
    let under = () => {}, over = () => {};
    const plate = vi.fn(() => { queueMicrotask(under); return false; });
    const pad = vi.fn(() => { queueMicrotask(over); return false; });
    under = cardStep(plate);
    over = cardStep(pad);
    await back();
    await tick();
    expect(pad).toHaveBeenCalledOnce();
    expect(plate).not.toHaveBeenCalled();
    expect(location.pathname).toBe('/scenes');
    await back();
    await tick();
    expect(plate).toHaveBeenCalledOnce();
    expect(history.state).toEqual({ base: true });
  });

  it('a step left over from before a reload is taken out', async () => {
    history.pushState({ lumenCard: true }, '');
    const p = popped();
    dropCardStep();
    await p;
    expect(history.state).toEqual({ base: true });
  });
});

describe('out of the tour', () => {
  beforeEach(() => {
    history.pushState(null, '', '/rooms');
    history.pushState({ home: true }, '', '/?demo=1');
  });

  it('taken from Home, it goes back there: Back then leads to the page before Home', async () => {
    enterTour(navigate);
    expect(location.pathname).toBe('/tour');
    const go = vi.spyOn(history, 'go');
    leaveTour(navigate);
    expect(location.pathname).toBe('/'); // at once: Home is drawn before the history is tidied
    const p = popped();
    leaveTour(navigate); // Escape held down
    await p;
    expect(go).toHaveBeenCalledOnce();
    go.mockRestore();
    expect(location.pathname + location.search).toBe('/');
    expect(history.state).toEqual({ home: true });
    await back();
    expect(location.pathname).toBe('/rooms');
  });

  it('a lamp that was open when the tour was taken leaves no step to do nothing', async () => {
    let open: HomeOpen = NOTHING_OPEN;
    const h = homeHistory({ here: () => location.pathname === '/', open: () => open, show: (w) => { open = w; } });
    h.sync();
    open = KL;
    h.sync();
    open = K; // the tour puts the lamp away
    enterTour(navigate);
    leaveTour(navigate);
    await popped(); // back past the tour
    await popped(); // and the lamp's step goes
    expect(readStep(history.state)).toEqual(K);
    await back();
    expect(open).toEqual(NOTHING_OPEN);
    h.stop();
  });

  it('a page opened while the history is still being tidied keeps its own address', async () => {
    enterTour(navigate);
    leaveTour(navigate);
    navigate('/plan'); // waits for the step out
    expect(location.pathname).toBe('/');
    await popped();
    expect(location.pathname).toBe('/plan');
  });

  it('opened at /tour, it goes on to Home', () => {
    history.pushState(null, '', '/tour');
    leaveTour(navigate);
    expect(location.pathname).toBe('/');
  });
});

describe('a menu over Home', () => {
  it('Back closes it first and keeps what is under it', async () => {
    history.pushState(null, '', '/');
    let open: HomeOpen = NOTHING_OPEN, menu = false;
    const h = homeHistory({ here: () => true, open: () => open, show: (w) => { open = w; }, closeMenu: () => { const was = menu; menu = false; return was; } });
    h.sync();
    open = K;
    h.sync();
    menu = true;
    await back();
    expect(menu).toBe(false);
    expect(open).toEqual(K);
    expect(readStep(history.state)).toEqual(K);
    await back();
    expect(open).toEqual(NOTHING_OPEN);
    h.stop();
  });
});
