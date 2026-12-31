/**
 * Off means off, and on again gives the light for that time (docs/DAYLIGHT.md "Off means off", CONTRACT v1.35): what a
 * plain switch sends, and what the screen shows of the answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandResult, LightCommand } from '../../shared/contract';
import { compress, oneGroup } from '../src/lib/groups';
import { FakeHue, hueHome, light } from './fake-provider';
import { bootStore } from './helpers';

const played: string[] = [];
vi.mock('../src/lib/sound', () => ({ playSound: (name: string) => { played.push(name); } }));

beforeEach(() => { played.length = 0; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** What the pretend server gives by the clock: cool and bright in the morning, warmer in the afternoon. */
const forNow = () => (new Date().getHours() < 12 ? { brightness: 60, mirek: 250 } : { brightness: 70, mirek: 370 });

/** A bridge whose API answers a plain switch on as v1.35 says, for the lamps in `automatic`. */
async function setUp(automatic = ['l1', 'l2']) {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { on: true, brightness: 60, mirek: 250 }), light('l2', { on: true, brightness: 60, mirek: 250 })]);
  const sent: LightCommand[] = [];
  p.onSend = async (commands) => commands.map((c): CommandResult => {
    sent.push(c);
    p.applyNow([c]);
    const ids = c.target.type === 'light' ? [c.target.id] : ['l1', 'l2'];
    const lights = c.follow ? Object.fromEntries(ids.filter((id) => automatic.includes(id)).map((id) => [id, forNow()])) : {};
    for (const [id, given] of Object.entries(lights)) Object.assign(p.home.lights.find((l) => l.id === id)!, given);
    return { target: c.target, ok: true, ...(Object.keys(lights).length ? { lights } : {}) };
  });
  const s = await bootStore(p);
  return { s, p, sent };
}
const settle = () => vi.advanceTimersByTimeAsync(500);

describe('a plain switch on', () => {
  it('off at 07:00 and on at 16:00 shows the light the server gave, at once', async () => {
    vi.setSystemTime(new Date(2026, 11, 13, 7));
    const { s, sent } = await setUp();
    s.toggleLight('l1');
    await settle();
    expect(sent[0]).toMatchObject({ on: false });
    expect(sent[0]!.follow).toBeUndefined();

    vi.setSystemTime(new Date(2026, 11, 13, 16));
    played.length = 0;
    s.toggleLight('l1');
    await settle();
    expect(sent[1]).toMatchObject({ on: true, follow: true, brightness: 60 });
    expect(s.get().pending.l1!.target).toEqual({ on: true, brightness: 70, mirek: 370 });
    expect(s.get().handSet.l1).toBeUndefined();
    expect(played).toEqual(['success']);
    await s.refresh();
    expect(s.get().pending).toEqual({});
    expect(s.get().failed).toEqual({});
  });

  it('keeps the brightness it sends for a lamp Automatic does not have, and does not call it set by hand', async () => {
    const { s, p, sent } = await setUp([]);
    p.home.lights[0]!.on = false;
    p.home.lights[0]!.brightness = 5;
    await s.refresh();
    s.toggleLight('l1');
    await settle();
    expect(sent[0]).toMatchObject({ follow: true, brightness: 30 });
    expect(s.get().pending.l1!.target).toMatchObject({ on: true, brightness: 30 });
    expect(s.get().handSet.l1).toBeUndefined();
  });

  it('follows from the room switch and from a lamp with its own switch', async () => {
    const { s, sent } = await setUp();
    s.setRoomOn('r1', false);
    await settle();
    s.setRoomOn('r1', true);
    await settle();
    expect(sent.at(-1)).toMatchObject({ target: { type: 'grouped_light', id: 'g1' }, on: true, follow: true });
    expect(s.light('l1') && s.intended('l1')).toBeTruthy();
    s.toggleLamp('l2');
    await settle();
    s.toggleLamp('l2');
    await settle();
    expect(sent.at(-1)).toMatchObject({ target: { type: 'light', id: 'l2' }, follow: true });
  });

  it('follows when a look or several lamps say only "on", never when a light is asked for', async () => {
    const { s, sent } = await setUp();
    const last = async (press: () => void) => { press(); await settle(); return sent.at(-1)!; };
    expect((await last(() => s.setGroup('r1', { on: true }))).follow).toBe(true);
    expect((await last(() => s.setLamps({ l1: { on: true } }))).follow).toBe(true);
    expect((await last(() => s.setGroup('r1', { on: true, brightness: 40 }))).follow).toBeUndefined();
    expect((await last(() => s.setLamps({ l1: { on: true, mirek: 300 } }))).follow).toBeUndefined();
    expect((await last(() => s.setRoomBrightness('r1', 80))).follow).toBeUndefined();
    expect((await last(() => s.undoLamps())).follow).toBeUndefined();
  });

  it('is dropped for a lamp whose slider move has not gone out yet', async () => {
    const { s, sent } = await setUp();
    s.adjustLight('l1', { brightness: 25 });
    s.setRoomOn('r1', true);
    await settle();
    const of = (id: string) => sent.filter((c) => c.target.id === id);
    expect(of('l1').map((c) => [c.brightness, c.follow])).toEqual([[25, undefined]]);
    expect(of('l2').map((c) => c.follow)).toEqual([true]);
    expect(s.intended('l1')?.brightness ?? s.light('l1')!.brightness).toBe(25);
  });

  it('does not put the light for now over something asked after it', async () => {
    const { s, p } = await setUp();
    let answer!: (r: CommandResult[]) => void;
    p.onSend = () => new Promise((r) => { answer = r; });
    s.toggleLight('l1');
    s.toggleLight('l1');
    await settle();
    s.toggleLight('l1');
    s.adjustLight('l1', { brightness: 15 });
    answer([{ target: { type: 'light', id: 'l1' }, ok: true, lights: { l1: forNow() } }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().pending.l1!.target.brightness).toBe(15);
  });
});

describe('a group command', () => {
  const home = hueHome([light('l1'), light('l2')]);
  const on = (id: string, extra: Partial<LightCommand> = {}): LightCommand => ({ target: { type: 'light', id }, on: true, ...extra });

  it('keeps `follow` when every lamp has it, and is not made when they differ', () => {
    expect(compress([on('l1', { follow: true }), on('l2', { follow: true })], home))
      .toEqual([{ target: { type: 'grouped_light', id: 'g1' }, on: true, follow: true }]);
    const mixed = [on('l1', { follow: true }), on('l2')];
    expect(compress(mixed, home)).toEqual(mixed);
    expect(compress([on('l2'), on('l1', { follow: true })], home)).toHaveLength(2);
  });

  it('is spread lamp by lamp with `follow`', () => {
    const grouped: LightCommand = { target: { type: 'grouped_light', id: 'g1' }, on: true, follow: true };
    expect(oneGroup([grouped], home, false).map((c) => c.follow)).toEqual([true, true]);
  });

  it('loses `follow` when a light is asked for after it', () => {
    const later = compress([on('l1', { follow: true }), on('l2', { follow: true }), on('l1', { brightness: 20 }), on('l2', { brightness: 20 })], home);
    expect(later).toEqual([{ target: { type: 'grouped_light', id: 'g1' }, on: true, brightness: 20 }]);
  });
});
