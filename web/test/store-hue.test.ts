// The store's v1.29 side (src/state/store.ts and its keepers): groups, pacing, undo, shortcuts, prefs and the writes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LightCommand, MoodJob } from '../../shared/contract';
import { emptyPrefs, saveShortcut, saveZone, setReadyScene } from '../src/lib/prefs';
import { ProviderError } from '../src/providers/types';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const words = ({ target, transitionMs: _, ...w }: LightCommand) => [target.id, w];

/** Two lamps in Living (l1, l2) and one in Kitchen (l3), and every lamp in one group. */
async function setup(change: (p: FakeHue) => void = () => {}) {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { on: true, brightness: 50 }), light('l2', { on: true, brightness: 50 }), light('l3', { roomId: 'r2' })]);
  p.home.rooms = [
    { id: 'r1', name: 'Living', archetype: 'living_room', lightIds: ['l1', 'l2'], groupedLightId: 'g1' },
    { id: 'r2', name: 'Kitchen', archetype: 'kitchen', lightIds: ['l3'], groupedLightId: 'g2' },
  ];
  p.home.allGroupedLightId = 'gall';
  change(p);
  const s = await bootStore(p);
  const sent: ReturnType<typeof words>[][] = [];
  const send = p.send.bind(p);
  p.send = (cs) => { sent.push(cs.map(words)); return send(cs); };
  const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  await tick();
  return { p, s, sent, tick, lamp: (id: string) => p.home.lights.find((l) => l.id === id)! };
}

describe('groups', () => {
  it('10 % on a room that is off gives 10 %, not the least a switched-on lamp gets', async () => {
    const { s, sent, tick, lamp } = await setup((p) => { for (const l of p.home.lights) { l.on = false; l.brightness = 0; } });
    s.setRoomBrightness('r1', 10);
    await tick(200);
    s.setGroup('r2', { brightness: 10 });
    await tick(200);
    expect(sent).toEqual([[['g1', { on: true, brightness: 10 }]], [['l3', { on: true, brightness: 10 }]]]); // one lamp is told itself, not as a group
    expect([lamp('l1').brightness, lamp('l3').brightness]).toEqual([10, 10]);
  });

  it('switches a Lumen zone lamp by lamp, and the whole home with one command', async () => {
    const { s, sent, tick } = await setup((p) => { p.prefs = saveZone({ id: 'z_0000000000000001', name: 'Two', archetype: 'other', lightIds: ['l1', 'l3'] })(p.prefs); });
    s.setRoomOn('z_0000000000000001', false);
    await tick();
    s.setRoomOn('home', false);
    await tick();
    expect(sent).toEqual([[['l1', { on: false }], ['l3', { on: false }]], [['gall', { on: false }]]]);
  });

  it('says a scene for two rooms with at most one group command', async () => {
    const { s, sent, tick } = await setup((p) => { delete p.home.allGroupedLightId; });
    s.applySceneObject({ id: 'x', name: 'X', builtIn: false, swatch: '#000000', rooms: { r1: { on: true, brightness: 20 }, r2: { on: true, brightness: 30 } } });
    await tick();
    expect(sent[0]!.map((c) => c[0]).sort()).toEqual(['g1', 'l3']);
  });
});

describe('a held group slider', () => {
  it('sends the group at most once a second, the value it was left at always, and a lamp at its own pace', async () => {
    const { s, sent, tick } = await setup();
    s.setRoomBrightness('r1', 20);
    await tick(150);
    expect(sent).toHaveLength(1);
    s.setRoomBrightness('r1', 30);
    await tick(300);
    s.setRoomBrightness('r1', 40);
    s.adjustLight('l3', { brightness: 70 });
    await tick(200);
    expect(sent[1]).toEqual([['l3', { on: true, brightness: 70, mirek: 366 }]]);
    await tick(1000);
    expect(sent.slice(2)).toEqual([[['g1', { on: true, brightness: 40 }]]]);
    expect(s.get().failed).toEqual({});
  });

  it.each(['rate_limited', 'unavailable'])('sends the last value once more when Hue says %s', async (error) => {
    const { p, s, sent, tick, lamp } = await setup();
    let no = 1;
    p.onSend = async (cs) => {
      if (no-- > 0) return cs.map((c) => ({ target: c.target, ok: false, error }));
      p.applyNow(cs);
      return cs.map((c) => ({ target: c.target, ok: true }));
    };
    s.setRoomBrightness('r1', 20);
    await tick(150);
    expect(s.get().failed).toEqual({});
    await tick(1000);
    expect(sent).toHaveLength(2);
    expect(lamp('l1').brightness).toBe(20);
  });

  it('does not send the old value after a room switched off meanwhile', async () => {
    const { p, s, sent, tick, lamp } = await setup();
    let no = 1;
    p.onSend = async (cs) => {
      if (no-- > 0) { await new Promise((r) => setTimeout(r, 500)); return cs.map((c) => ({ target: c.target, ok: false, error: 'rate_limited' })); }
      p.applyNow(cs);
      return cs.map((c) => ({ target: c.target, ok: true }));
    };
    s.setRoomBrightness('r1', 20);
    await tick(200);
    s.setRoomOn('r1', false);
    await tick(3000);
    expect(sent).toHaveLength(2);
    expect(lamp('l1').on).toBe(false);
  });

  it('gives up after the second time, and says why', async () => {
    const { p, s, sent, tick } = await setup();
    p.onSend = async (cs) => cs.map((c) => ({ target: c.target, ok: false, error: 'rate_limited' }));
    s.setRoomBrightness('r1', 20);
    await tick(3000);
    expect(sent).toHaveLength(2);
    expect(s.get().failed).toEqual({ l1: 'rate_limited', l2: 'rate_limited' });
  });
});

describe('undo', () => {
  it('puts the lamps of the last change back', async () => {
    const { s, tick, lamp } = await setup();
    s.setGroup('home', { brightness: 10, kelvin: 4000 });
    await tick();
    expect(s.get().lampUndo?.lamps).toBe(3);
    s.undoLamps();
    await tick();
    expect([lamp('l1').brightness, lamp('l1').mirek, lamp('l3').on]).toEqual([50, 366, false]);
    expect(s.get().lampUndo).toBeNull();
  });

  it('takes one slider move as one change', async () => {
    const { s, tick, lamp } = await setup();
    for (const b of [60, 70, 80]) { s.adjustLight('l1', { brightness: b }); await tick(300); }
    s.undoLamps();
    await tick(300);
    expect(lamp('l1').brightness).toBe(50);
  });

  it('keeps a typed warmth inside the lamp’s range', async () => {
    const { s, tick, lamp } = await setup((p) => { p.home.lights[0]!.mirekRange = [153, 454]; });
    s.adjustLight('l1', { mirek: 500 });
    await tick(300);
    expect(lamp('l1').mirek).toBe(454);
  });
});

describe('prefs', () => {
  it('shows a change at once, saves it, and reads them on the next start', async () => {
    const { p, s } = await setup();
    const done = s.prefs.edit(setReadyScene('evening', { default: { on: true, brightness: 5 } }));
    expect(s.scenes.find((x) => x.id === 'evening')!.default!.brightness).toBe(5);
    expect(await done).toBe(true);
    expect(p.prefs.version).toBe(1);
  });

  it('makes the change again on a newer copy from another device', async () => {
    const { p, s } = await setup();
    p.commitPrefs(saveShortcut({ id: 'theirs', name: 'Theirs', pinned: false, action: { type: 'scene', sceneId: 'night' } })(emptyPrefs()));
    expect(await s.prefs.edit(saveShortcut({ id: 'mine', name: 'Mine', pinned: false, action: { type: 'scene', sceneId: 'night' } }))).toBe(true);
    expect(p.prefs.shortcuts.map((x) => x.id)).toEqual(['theirs', 'mine']);
    expect(s.get().prefs).toEqual(p.prefs);
  });

  it('takes a change back when it can’t be saved, and says why', async () => {
    const { p, s } = await setup();
    p.onSavePrefs = async () => { throw new ProviderError('prefs_too_large', 'Too much to keep.', 400); };
    expect(await s.prefs.edit(setReadyScene('evening', { swatch: '#111111' }))).toBe(false);
    expect(s.get().prefs.readyScenes).toEqual({});
    expect(s.get().message).toBe('Too much to keep.');
  });

  it('saves nothing before it could read', async () => {
    const { p, s } = await setup((fake) => { fake.onGetPrefs = async () => { throw new ProviderError('network', 'No internet.'); }; });
    expect(s.get().prefsStatus).toBe('unavailable');
    expect(await s.prefs.edit(setReadyScene('evening', null))).toBe(false);
    expect(p.calls.savePrefs).toBeUndefined();
  });

  it('forgets them on sign out', async () => {
    const { s } = await setup((p) => { p.prefs = setReadyScene('evening', { swatch: '#111111' })({ ...p.prefs, version: 2 }); });
    expect(s.get().prefs.version).toBe(2);
    s.signedOut();
    expect(s.get().prefs).toEqual(emptyPrefs());
  });
});

describe('shortcuts', () => {
  it('runs a saved one and the ready-made ones', async () => {
    const { s, tick, lamp } = await setup((p) => {
      p.prefs = saveShortcut({ id: 'cosy', name: 'Cosy', pinned: true, action: { type: 'set', groupId: 'r1', on: true, brightness: 40, kelvin: 2700 } })(p.prefs);
    });
    expect(await s.runShortcut('cosy')).toBe(true);
    await tick();
    expect([lamp('l1').brightness, lamp('l1').mirek]).toEqual([40, 370]);
    expect(await s.runShortcut('leaving')).toBe(true);
    await tick();
    expect([lamp('l1').on, lamp('l2').on]).toEqual([false, false]);
    expect(await s.runShortcut('nope')).toBe(false);
    expect(s.get().message).toBe('That button is not there any more.');
  });

  it('says no when the bridge did not do it', async () => {
    const { p, s } = await setup((p) => {
      p.prefs = saveShortcut({ id: 'hue', name: 'Relax', pinned: true, action: { type: 'hueScene', sceneId: 'hs' } })(p.prefs);
      p.home.hueScenes = [{ id: 'hs', name: 'Relax', roomId: 'r1' }];
    });
    p.onRecall = () => { throw new ProviderError('hue_unavailable', 'Your Hue Bridge isn’t answering.', 502); };
    expect(await s.runShortcut('hue')).toBe(false);
    expect(s.get().lampUndo).toBeNull();
    p.onSend = async () => { throw new ProviderError('hue_unavailable', 'Your Hue Bridge isn’t answering.', 502); };
    expect(await s.runShortcut('leaving')).toBe(false);
  });
});

describe('writes to the bridge, devices and automations', () => {
  it('tells the server’s one plain sentence when the bridge offers no such write', async () => {
    const { p, s } = await setup();
    p.writeError = new ProviderError('hue_room_unavailable', 'Your bridge does not let an app delete rooms.', 409);
    expect(await s.rooms.deleteRoom('r2')).toBe(false);
    expect(s.get().message).toBe('Your bridge does not let an app delete rooms.');
    expect(s.get().home!.rooms).toHaveLength(2);
  });

  it('looks at the home again after a write', async () => {
    const { s } = await setup();
    expect(await s.rooms.deleteRoom('r2')).toBe(true);
    expect(s.get().home!.rooms.map((r) => r.id)).toEqual(['r1']);
  });

  it('saves a timer and starts it', async () => {
    const { p, s } = await setup();
    const timer = { id: 't', name: 'Timer', enabled: true, timeZone: 'UTC', targets: { groupIds: ['r1'], lightIds: [] }, kind: 'timer' as const, minutes: 5, flash: false, look: { kind: 'state' as const, state: { on: false } } };
    expect(await s.automations.startTimer(timer)).toBe(true);
    expect(p.writes.map((w) => w[0])).toEqual(['saveAutomation', 'runAutomation']);
    expect(s.get().automations!.states).toMatchObject([{ id: 't', running: true }]);
  });

  it('reads the devices and looks again after a change', async () => {
    const { p, s } = await setup();
    await s.devices.load();
    expect(await s.devices.setMotion('m', { enabled: false })).toBe(true);
    expect(p.calls.listDevices).toBe(2);
  });

  it('asks after a mood until it has an answer', async () => {
    const { p, s, tick } = await setup();
    const job: MoodJob = { id: 'm_1', status: 'running', createdAt: '', text: 'warm', groupId: null, result: null, error: null };
    p.moodJobs = [job, { ...job, status: 'done', result: { say: 'Warm.', scene: null, automation: null } }];
    const asked = s.mood.ask('warm');
    await tick(5000);
    expect((await asked)?.status).toBe('done');
    expect(s.get().mood?.result?.say).toBe('Warm.');
    s.mood.clear();
    expect(s.get().mood).toBeNull();
  });

  it('says the day’s ideas are used up, not that Hue is busy', async () => {
    const { p, s } = await setup();
    const text = 'That is all the ideas for today. More after midnight (UTC).';
    p.startMood = () => Promise.reject(new ProviderError('mood_daily_limit', text, 429));
    expect(await s.mood.ask('warm')).toBeNull();
    expect([s.get().message, s.get().hueBusy]).toEqual([text, false]);
  });
});
