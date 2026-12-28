// The pretend home's v1.29 side (src/providers/demo.ts, demo-home.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEMO_MOOD_MS, DEMO_NEW_SWITCH, DEMO_UPDATE_MS, DemoProvider } from '../src/providers/demo';
import { saveShortcut } from '../src/lib/prefs';
import { memoryStorage } from './fake-provider';

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const demo = (fresh = false) => new DemoProvider([0, 0], { fresh });
/** A pretend answer, with its pretend wait over. */
async function done<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  await vi.advanceTimersByTimeAsync(100);
  return p;
}

describe('the pretend home', () => {
  it('has what every new screen needs: gradients, effects, a zone, scenes, switches, sensors and automations', async () => {
    const p = demo();
    const home = await done(p.fetchHome());
    expect(home.lights.filter((l) => l.gradient).map((l) => l.id)).toEqual(['demo-living-tv', 'demo-kitchen-strip']);
    expect(home.lights.every((l) => l.effects?.length && l.powerUp && l.deviceId)).toBe(true);
    expect([home.hueZones?.length, home.smartScenes?.length, !!home.allGroupedLightId]).toEqual([1, 1, true]);
    expect(home.hueScenes.some((s) => s.dynamic)).toBe(true);
    const { devices } = await done(p.listDevices());
    expect(new Set(devices.map((d) => d.category))).toEqual(new Set(['light', 'switch', 'sensor', 'bridge']));
    expect(devices.some((d) => d.battery?.state === 'low')).toBe(true);
    expect((await done(p.getAutomations())).automations.length).toBeGreaterThan(0);
  });

  it('keeps prefs and checks their version', async () => {
    const p = demo();
    const prefs = await done(p.getPrefs());
    await done(p.savePrefs(saveShortcut({ id: 'x', name: 'X', pinned: false, action: { type: 'scene', sceneId: 'night' } })(prefs)));
    await expect(done(p.savePrefs(prefs))).rejects.toMatchObject({ code: 'version_conflict' });
    expect((await done(demo().getPrefs())).shortcuts.map((s) => s.id)).toContain('x');
    expect((await done(demo(true).getPrefs())).shortcuts).toEqual([]); // the new person's demo starts empty
  });

  it('lights a gradient, an effect and a scene of the Hue app', async () => {
    const p = demo();
    await done(p.send([{ target: { type: 'light', id: 'demo-living-tv' }, on: true, gradient: { points: [{ x: 0.2, y: 0.3 }, { x: 0.5, y: 0.4 }] }, effect: { name: 'candle' } }]));
    let tv = (await done(p.fetchHome())).lights.find((l) => l.id === 'demo-living-tv')!;
    expect([tv.gradient!.points.length, tv.effect?.name]).toEqual([2, 'candle']);
    await done(p.recallHueScene('demo-hs-aurora', { action: 'dynamic_palette' }));
    const home = await done(p.fetchHome());
    tv = home.lights.find((l) => l.id === 'demo-living-tv')!;
    expect(tv.gradient!.points).toHaveLength(3);
    expect(home.hueScenes.find((s) => s.id === 'demo-hs-aurora')!.status).toBe('dynamic');
  });

  it('stops what moves in a room once a lamp there gets another colour or is switched off', async () => {
    const p = demo();
    const state = async () => {
      const home = await done(p.fetchHome());
      return [home.hueScenes.find((s) => s.id === 'demo-hs-aurora')!.status, home.smartScenes![0]!.active];
    };
    const lamp = { type: 'light' as const, id: 'demo-living-tv' };
    await done(p.recallHueScene('demo-hs-aurora', { action: 'dynamic_palette' }));
    expect(await state()).toEqual(['dynamic', false]);
    await done(p.setSmartScene('demo-natural', true));
    expect(await state()).toEqual(['inactive', true]); // the timed scene takes over
    await done(p.recallHueScene('demo-hs-aurora', { action: 'dynamic_palette' }));
    expect(await state()).toEqual(['dynamic', false]); // and so does a scene
    await done(p.send([{ target: lamp, brightness: 20 }, { target: lamp, alert: 'breathe' }]));
    expect(await state()).toEqual(['dynamic', false]); // brightness and a blink leave it moving
    await done(p.send([{ target: lamp, on: true, mirek: 366 }]));
    expect(await state()).toEqual(['inactive', false]);
    await done(p.recallHueScene('demo-hs-aurora', { action: 'dynamic_palette' }));
    await done(p.send([{ target: lamp, on: false }]));
    expect(await state()).toEqual(['inactive', false]);
  });

  it('makes, changes and deletes rooms', async () => {
    const p = demo();
    const { id } = await done(p.createRoom({ name: 'Hobby', archetype: 'other', lightIds: ['demo-bath-ceiling'] }));
    await done(p.changeRoom(id, { name: 'Workshop' }));
    let home = await done(p.fetchHome());
    expect(home.rooms.find((r) => r.id === id)).toMatchObject({ name: 'Workshop', lightIds: ['demo-bath-ceiling'] });
    await done(p.deleteRoom(id));
    home = await done(p.fetchHome());
    expect(home.lights.find((l) => l.id === 'demo-bath-ceiling')!.roomId).toBeNull();
  });

  it('finds a new switch and installs the bridge’s update', async () => {
    const p = demo();
    await done(p.searchAccessories());
    await done(p.installUpdate('demo-bridge-device'));
    expect((await done(p.listDevices())).devices.find((d) => d.id === 'demo-bridge-device')!.update).toBe('installing');
    await vi.advanceTimersByTimeAsync(DEMO_UPDATE_MS);
    const { devices } = await done(p.listDevices());
    expect(devices.find((d) => d.id === 'demo-bridge-device')!.update).toBe('no_update');
    expect(devices.some((d) => d.id === DEMO_NEW_SWITCH)).toBe(true);
  });

  it('runs an automation and stops it', async () => {
    const p = demo();
    expect((await done(p.runAutomation('demo-wake'))).running).toBe(true);
    expect((await done(p.fetchHome())).lights.find((l) => l.id === 'demo-bedroom-left')).toMatchObject({ on: true, brightness: 1 });
    expect((await done(p.stopAutomation('demo-wake'))).running).toBe(false);
  });

  it('answers a mood with its one sample, saying so', async () => {
    const p = demo();
    const job = await done(p.startMood({ text: 'cosy', timeZone: 'UTC' }));
    await vi.advanceTimersByTimeAsync(DEMO_MOOD_MS);
    const answer = await done(p.getMood(job.id));
    expect(answer.status).toBe('done');
    expect(answer.result!.say).toContain('sample');
  });
});
