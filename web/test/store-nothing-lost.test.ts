// What the person sets is neither lost nor flickers back (state/store.ts "commands"): a slider move still waiting goes
// with the next change, the screen keeps what was asked, and what is refused is said.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LightCommand, MoodJob } from '../../shared/contract';
import { MOOD_MISSES, MOOD_SLOW_TEXT, MOOD_WAIT_MS } from '../src/state/mood';
import { ProviderError } from '../src/providers/types';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Lamps on at 55 % in Living, and a bridge that does what it is told. */
async function setup(ids = ['l1', 'l2']) {
  const p = new FakeHue();
  p.home = hueHome(ids.map((id) => light(id, { on: true, brightness: 55 })));
  const s = await bootStore(p);
  const sent: LightCommand[][] = [];
  const send = p.send.bind(p);
  p.send = (cs) => { sent.push(structuredClone(cs)); return send(cs); };
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  const lamps = () => p.home.lights.map((l) => [l.brightness, l.mirek]);
  /** A first slide goes at once, so the next one has to wait for the group's turn. */
  const held = async () => { s.setGroup('r1', { brightness: 60 }, { slide: true }); await tick(200); };
  return { p, s, sent, tick, lamps, held };
}
const kelvin2700 = 370;

describe('a slider move still waiting for its turn', () => {
  it.each([false, true])('how bright is kept when the warmth follows (slide: %s)', async (slide) => {
    const { s, tick, lamps, held } = await setup();
    await held();
    s.setGroup('r1', { brightness: 10 }, { slide: true });
    await tick(100);
    s.setGroup('r1', { kelvin: 2700 }, { slide });
    await tick(8000);
    expect(lamps()).toEqual([[10, kelvin2700], [10, kelvin2700]]);
    await s.refresh();
    expect(s.get().failed).toEqual({});
    expect(s.get().pending).toEqual({});
  });

  it.each([false, true])('how warm is kept when the brightness follows (slide: %s)', async (slide) => {
    const { s, tick, lamps, held } = await setup();
    await held();
    s.setGroup('r1', { kelvin: 2700 }, { slide: true });
    await tick(100);
    s.setGroup('r1', { brightness: 10 }, { slide });
    await tick(8000);
    expect(lamps()).toEqual([[10, kelvin2700], [10, kelvin2700]]);
  });

  it('goes with a room card’s slider too, and one lamp’s press takes it along', async () => {
    const { s, tick, lamps, held } = await setup();
    await held();
    s.setGroup('r1', { kelvin: 2700 }, { slide: true });
    s.setRoomBrightness('r1', 10);
    await tick(100);
    s.setLamps({ l1: { on: true, mirek: 250 } });
    await tick(8000);
    expect(lamps()).toEqual([[10, 250], [10, kelvin2700]]);
  });

  it('does not put a lamp moved after it back', async () => {
    const { s, tick, lamps, held } = await setup();
    await held();
    s.setGroup('r1', { brightness: 80 }, { slide: true });
    s.adjustLight('l1', { brightness: 20 });
    await tick(8000);
    expect(lamps().map(([b]) => b)).toEqual([20, 80]);
    expect(s.get().failed).toEqual({});
  });
});

it('the screen keeps the brightness just pressed while the warmth is on its way', async () => {
  const { p, s, tick } = await setup();
  p.apply = false;
  s.setGroup('r1', { brightness: 100 });
  await tick(100);
  s.setGroup('r1', { kelvin: 2200 });
  expect(s.get().pending.l1!.target).toMatchObject({ on: true, brightness: 100, mirek: 455 });
  s.setGroup('r1', { brightness: 40 });
  expect(s.get().pending.l1!.target).toMatchObject({ brightness: 40, mirek: 455 });
});

it('one Undo puts back every lamp of a gesture that went lamp by lamp', async () => {
  const { s, tick, lamps } = await setup();
  for (const b of [30, 20]) {
    for (const id of ['l1', 'l2']) s.adjustLight(id, { brightness: b }, 'group:l1,l2');
    await tick(300);
  }
  s.undoLamps();
  await tick(2000);
  expect(lamps().map(([b]) => b)).toEqual([55, 55]);
});

describe('a command no lamp can show', () => {
  const refuse = (p: FakeHue) => { p.onSend = async (cs) => cs.map((c) => ({ target: c.target, ok: false, error: 'rejected' })); };

  it.each(['identify', 'sunset', 'no_effect'] as const)('says why when %s is refused', async (what) => {
    const { p, s, tick } = await setup();
    refuse(p);
    if (what === 'identify') s.identify('l1'); else s.timedEffect('l1', what, what === 'sunset' ? 60_000 : undefined);
    await tick();
    expect(s.get().message).toBe('The bridge refused the change.');
    expect(s.get().failed).toEqual({});
  });
});

describe('waiting for a mood', () => {
  const running: MoodJob = { id: 'm_1', status: 'running', createdAt: '', text: 'warm', groupId: null, result: null, error: null };
  const done: MoodJob = { ...running, status: 'done', result: { say: 'Warm.', scene: null, automation: null } };
  const blip = () => new ProviderError('network', 'No internet.', 0);

  it('goes on for minutes and over looks that do not get through', async () => {
    const { p, s, tick } = await setup();
    let looks = 0;
    p.getMood = async () => {
      looks++;
      if (looks === 3 || looks === 4) throw blip();
      return looks < 130 ? running : done;
    };
    const asked = s.mood.ask('warm');
    await tick(270_000);
    expect((await asked)?.status).toBe('done');
    expect(s.get().message).toBeNull();
  });

  it('gives up after several looks in a row that do not get through', async () => {
    const { p, s, tick } = await setup();
    let looks = 0;
    p.getMood = async () => { looks++; throw new ProviderError('http_503', 'No answer.', 503); };
    const asked = s.mood.ask('warm');
    await tick(11_000); // five looks, 2 s apart, and the words still up
    expect(await asked).toBeNull();
    expect(looks).toBe(MOOD_MISSES);
    expect(s.get().message).not.toBeNull();
  });

  it('gives up in the end', async () => {
    const { p, s, tick } = await setup();
    p.moodJobs = [running];
    const asked = s.mood.ask('warm');
    await tick(MOOD_WAIT_MS + 5000);
    expect(await asked).toBeNull();
    expect(s.get().message).toBe(MOOD_SLOW_TEXT);
  });
});
