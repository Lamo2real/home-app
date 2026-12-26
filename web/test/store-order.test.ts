// Lamps hear what was pressed, in the order it was pressed (state/store.ts "commands"): the last press wins.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LightCommand } from '../../shared/contract';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const words = (c: LightCommand) => `${c.target.id} ${c.on === false ? 'off' : `on${c.brightness === undefined ? '' : ` ${c.brightness}`}`}`;

/** Lamps that are on at 50 %, and a bridge that takes `ms` for each request and does what it is told at the end of it. */
async function slow(ids: string[], ms = 300) {
  const p = new FakeHue();
  p.home = hueHome(ids.map((id) => light(id, { on: true, brightness: 50 })));
  const s = await bootStore(p);
  const sent: string[] = [];
  p.onSend = async (cs) => {
    sent.push(cs.map(words).join(', '));
    await new Promise((r) => setTimeout(r, ms));
    p.applyNow(cs);
    return cs.map((c) => ({ target: c.target, ok: true }));
  };
  const lamp = (id: string) => p.home.lights.find((l) => l.id === id)!;
  return { p, s, sent, lamp };
}

describe('a press right after a slider', () => {
  it.each([20, 100, 400])('off stays off, %i ms after the last move', async (gap) => {
    const { p, s, sent, lamp } = await slow(['l1']);
    s.adjustLight('l1', { brightness: 60 });
    await vi.advanceTimersByTimeAsync(200);
    s.adjustLight('l1', { brightness: 80 });
    await vi.advanceTimersByTimeAsync(gap);
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(3000);
    expect(lamp('l1').on).toBe(false);
    expect(sent.at(-1)).toBe('l1 off');
    await s.refresh();
    expect(s.get().failed).toEqual({});
    expect(p.calls.send).toBe(sent.length);
  });

  it('off waits for the slider move that is already on its way', async () => {
    const { s, sent } = await slow(['l1']);
    s.adjustLight('l1', { brightness: 60 });
    await vi.advanceTimersByTimeAsync(200);
    s.toggleLight('l1');
    expect(sent).toEqual(['l1 on 60']);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent).toEqual(['l1 on 60', 'l1 off']);
  });

  it('a room slider and then All off: every lamp is off', async () => {
    const { s, lamp } = await slow(['l1', 'l2']);
    s.setRoomBrightness('r1', 80);
    await vi.advanceTimersByTimeAsync(100);
    s.applyScene('off');
    await vi.advanceTimersByTimeAsync(3000);
    expect([lamp('l1').on, lamp('l2').on]).toEqual([false, false]);
  });

  it('a room slider and then one lamp off: that lamp is off, the others get the brightness', async () => {
    const { s, lamp } = await slow(['l1', 'l2', 'l3']);
    s.setRoomBrightness('r1', 80);
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(3000);
    expect(lamp('l1').on).toBe(false);
    expect([lamp('l2').brightness, lamp('l3').brightness]).toEqual([80, 80]);
  });

  it('a lamp moved by itself after the room keeps its own brightness when another lamp goes off', async () => {
    const { s, lamp } = await slow(['l1', 'l2', 'l3']);
    s.setRoomBrightness('r1', 80);
    s.adjustLight('l2', { brightness: 20 });
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(3000);
    expect([lamp('l1').on, lamp('l2').brightness, lamp('l3').brightness]).toEqual([false, 20, 80]);
  });

  it('the room switched on keeps the brightness just chosen for a lamp', async () => {
    const { s, lamp } = await slow(['l1', 'l2']);
    s.adjustLight('l1', { brightness: 80 });
    s.setRoomOn('r1', true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(lamp('l1').brightness).toBe(80);
  });

  it('a Hue scene is not undone by a slider move from before it', async () => {
    const { p, s, lamp } = await slow(['l1']);
    p.onRecall = async () => { lamp('l1').brightness = 10; };
    s.adjustLight('l1', { brightness: 80 });
    await s.recallHueScene('relax');
    await vi.advanceTimersByTimeAsync(6000);
    await s.refresh();
    expect(lamp('l1').brightness).toBe(10);
    expect(s.get().failed).toEqual({});
  });
});

describe('off and on again before the bridge has answered', () => {
  it('the lamp comes back at its own brightness, not at the lowest', async () => {
    const { s, sent } = await slow(['l1']);
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(100);
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toEqual(['l1 off', 'l1 on 50']);
  });

  it('at the brightness just chosen with the slider', async () => {
    const { s, sent, lamp } = await slow(['l1']);
    s.adjustLight('l1', { brightness: 80 });
    await vi.advanceTimersByTimeAsync(200);
    s.toggleLight('l1');
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent.at(-1)).toBe('l1 on 80');
    expect(lamp('l1').brightness).toBe(80);
  });

  it('at the slider’s brightness when the room was switched off in between', async () => {
    const { s, sent } = await slow(['l1']);
    s.adjustLight('l1', { brightness: 80 });
    await vi.advanceTimersByTimeAsync(200);
    s.setRoomOn('r1', false);
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent.at(-1)).toBe('l1 on 80');
  });

  it('also when the room was switched off', async () => {
    const { s, sent } = await slow(['l1']);
    s.setRoomOn('r1', false);
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent.at(-1)).toBe('l1 on 50');
  });
});

it('presses on different lamps do not wait for each other', async () => {
  const { s, sent } = await slow(['l1', 'l2']);
  s.toggleLight('l1');
  s.toggleLight('l2');
  expect(sent).toEqual(['l1 off', 'l2 off']);
});

it('a scene over many lamps shows none as failed while it is still working through them', async () => {
  const { p, s } = await slow(Array.from({ length: 14 }, (_, i) => `l${i}`));
  p.home.rooms[0]!.groupedLightId = null as never;
  await s.refresh();
  p.onSend = async (cs) => {
    for (const c of cs) { await new Promise((r) => setTimeout(r, 400)); p.applyNow([c]); }
    return cs.map((c) => ({ target: c.target, ok: true }));
  };
  s.setVisible(true);
  s.applyScene('off');
  let most = 0;
  for (let i = 0; i < 100; i++) { await vi.advanceTimersByTimeAsync(100); most = Math.max(most, Object.keys(s.get().failed).length); }
  expect(most).toBe(0);
  expect(s.get().pending).toEqual({});
  expect(s.get().home!.lights.some((l) => l.on)).toBe(false);
});

it('a lamp that took the command and never changed still fails, 4 s after the answer', async () => {
  const { p, s } = await slow(['l1']);
  p.onSend = async (cs) => { await new Promise((r) => setTimeout(r, 5000)); return cs.map((c) => ({ target: c.target, ok: true })); };
  s.toggleLight('l1');
  await vi.advanceTimersByTimeAsync(8000);
  await s.refresh();
  expect(s.get().failed).toEqual({});
  await vi.advanceTimersByTimeAsync(1500);
  await s.refresh();
  expect(s.get().failed.l1).toBe('timeout');
});

describe('a lamp that is slow to answer', () => {
  it('is not switched on and off long after the last press: only the last one waits', async () => {
    const { s, sent, lamp } = await slow(['l1'], 2000);
    for (let i = 0; i < 9; i++) {
      s.toggleLight('l1');
      await vi.advanceTimersByTimeAsync(200);
    }
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toEqual(['l1 off', 'l1 off']);
    expect(lamp('l1').on).toBe(false);
    expect(s.get().failed).toEqual({});
  });

  it('a press on one lamp takes it out of a waiting room press, which goes on for the others', async () => {
    const { s, sent, lamp } = await slow(['l1', 'l2'], 2000);
    s.toggleLight('l1');
    s.setRoomOn('r1', false);
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toEqual(['l1 off', 'l2 off', 'l1 on 30']);
    expect([lamp('l1').on, lamp('l2').on]).toEqual([true, false]);
  });

  it('a press that waited behind a hung request is not sent an hour later', async () => {
    const { p, s } = await slow(['l1']);
    const sent: string[] = [];
    let give!: () => void;
    p.onSend = (cs) => { sent.push(cs.map(words).join(', ')); return new Promise((r) => { give = () => r([]); }); };
    s.toggleLight('l1');
    await vi.advanceTimersByTimeAsync(300);
    s.toggleLight('l1');
    vi.setSystemTime(Date.now() + 3_600_000);
    give();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(['l1 off']);
    expect(s.get().failed).toEqual({ l1: 'timeout' });
  });

  it('nor is a slider move, or a scene of the bridge', async () => {
    const { p, s } = await slow(['l1']);
    const sent: string[] = [];
    let give!: () => void;
    p.onSend = (cs) => { sent.push(cs.map(words).join(', ')); return new Promise((r) => { give = () => r([]); }); };
    s.adjustLight('l1', { brightness: 60 });
    await vi.advanceTimersByTimeAsync(200);
    s.adjustLight('l1', { brightness: 80 });
    void s.recallHueScene('x');
    vi.setSystemTime(Date.now() + 3_600_000);
    give();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toEqual(['l1 on 60']);
    expect(p.calls.recallHueScene ?? 0).toBe(0);
  });
});

describe('a plug in the room (on and off only)', () => {
  it.each([50, 200])('switched off %i ms after the room slider, it stays off', async (gap) => {
    const { p, s, sent, lamp } = await slow(['l1', 'plug']);
    lamp('plug').supports.dimming = false;
    await s.refresh();
    s.setRoomBrightness('r1', 80);
    await vi.advanceTimersByTimeAsync(gap);
    s.toggleLight('plug');
    await vi.advanceTimersByTimeAsync(3000);
    expect(lamp('plug').on).toBe(false);
    expect(lamp('l1').brightness).toBe(80);
    expect(p.calls.send).toBe(sent.length);
  });

  it('nor does a room slider still waiting its turn switch it back on', async () => {
    const { s, sent, lamp } = await slow(['l1', 'plug'], 2000);
    lamp('plug').supports.dimming = false;
    await s.refresh();
    s.toggleLight('l1');
    s.setRoomBrightness('r1', 80);
    await vi.advanceTimersByTimeAsync(200); // the slider's move is now waiting behind the press
    s.toggleLight('plug');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(lamp('plug').on).toBe(false);
    expect(lamp('l1').brightness).toBe(80);
    expect(sent.join()).not.toContain('g1');
  });
});

it('after a scene of the bridge, a poll asked for before it is not what is shown', async () => {
  const { p, s } = await slow(['l1']);
  let old!: () => void;
  const before = structuredClone(p.home);
  p.onFetch = () => new Promise((r) => { old = () => r(before); });
  void s.refresh();
  p.onFetch = null;
  p.onRecall = async () => { p.home.lights[0]!.on = false; };
  const done = s.recallHueScene('x');
  await vi.advanceTimersByTimeAsync(0);
  old();
  await done;
  expect(s.light('l1')!.on).toBe(false);
});
