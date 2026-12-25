/** Back on Home (docs/LOOK.md "A room on Home"): one step for each thing that is open, none left over. On the browser's own history (jsdom's). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterStepOut, arrive, closeTo, homeHistory, NOTHING_OPEN, readStep, stepsOf, type HomeOpen } from '../src/lib/home-history';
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
