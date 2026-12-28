// Tell me a mood, the parts with no screen (src/lib/mood.ts).
import { describe, expect, it } from 'vitest';
import type { AppScene, Automation, MoodJob } from '../../shared/contract';
import { clockWords, daysWords, ideaAutomation, ideaDots, ideaScene, keptWords, NOT_CONNECTED_TEXT, timeWords } from '../src/lib/mood';

const scene: AppScene = { id: 'mood-1', name: 'Warm', builtIn: false, swatch: '#ffb35c', lights: { l1: { on: true, mirek: 400 } } };
const base = { id: 'mood-1', name: 'x', enabled: true, timeZone: 'UTC', targets: { groupIds: ['home'], lightIds: [] } };
const job = (over: Partial<MoodJob> = {}): MoodJob => ({
  id: 'm_1', status: 'done', createdAt: '2026-12-27T00:00:00Z', text: 'cosy', groupId: null, error: null,
  result: { say: 'Warm.', scene, automation: null }, ...over,
});

describe('what an answer holds', () => {
  it('lists a scene in the room it was asked for, and keeps the server’s own place', () => {
    expect(ideaScene(job({ groupId: 'r1' }))!.groupId).toBe('r1');
    expect(ideaScene(job())).toBe(scene);
    expect(ideaScene(job({ groupId: 'r1', result: { say: '', scene: { ...scene, groupId: 'z1' }, automation: null } }))!.groupId).toBe('z1');
    expect(ideaScene(job({ result: null }))).toBeNull();
    expect(ideaScene(null)).toBeNull();
  });

  it('never shows the word the server falls back to for a name', () => {
    const unnamed: Automation = { ...base, name: 'Automation', kind: 'sleep', time: { at: 'clock', time: '20:30' }, days: [], fadeMin: 20, end: 'off' };
    expect(ideaAutomation(job({ result: { say: '', scene: null, automation: unnamed } }))!.name).toBe('Go to sleep');
    expect(ideaAutomation(job({ result: { say: '', scene: null, automation: { ...unnamed, name: 'Bed' } } }))!.name).toBe('Bed');
  });

  it('shows each light of a scene once, leaves out lamps that are off, and stops at five', () => {
    const lights = Object.fromEntries([200, 200, 250, 300, 350, 400, 450].map((mirek, i) => [`l${i}`, { on: true, mirek }]));
    expect(ideaDots({ ...scene, lights })).toHaveLength(5);
    expect(ideaDots({ ...scene, lights: { a: { on: false }, b: { on: true, mirek: 370 } }, default: { on: true, mirek: 372 } })).toHaveLength(1);
  });
});

describe('words for the Clock', () => {
  it('says the days as a child would', () => {
    expect(daysWords([])).toBe('one time');
    expect(daysWords(['sun', 'sat', 'fri', 'thu', 'wed', 'tue', 'mon'])).toBe('every day');
    expect(daysWords(['mon', 'tue', 'wed', 'thu', 'fri'])).toBe('school days');
    expect(daysWords(['sat', 'sun'])).toBe('at the weekend');
    expect(daysWords(['wed', 'mon'])).toBe('on Monday and Wednesday');
  });

  it('says a time by the clock and by the sun', () => {
    expect(timeWords({ at: 'clock', time: '07:00' })).toBe('at 7:00');
    expect(timeWords({ at: 'clock', time: '00:05' })).toBe('at 0:05');
    expect(timeWords({ at: 'sunset', offsetMin: -15 })).toBe('15 minutes before sunset');
    expect(timeWords({ at: 'sunrise', offsetMin: 0 })).toBe('at sunrise');
  });

  it('says each kind in one line', () => {
    const clock = { at: 'clock', time: '07:00' } as const;
    expect(clockWords({ ...base, kind: 'wake', time: clock, days: ['mon', 'tue', 'wed', 'thu', 'fri'], fadeMin: 30, brightness: 100 })).toBe('Wake up at 7:00, school days');
    expect(clockWords({ ...base, kind: 'sleep', time: { at: 'clock', time: '20:30' }, days: [], fadeMin: 20, end: 'off' })).toBe('Go to sleep at 20:30, one time');
    expect(clockWords({ ...base, kind: 'schedule', time: clock, days: [], fadeMin: 0, look: { kind: 'state', state: { on: false } } })).toBe('Lamps off at 7:00, one time');
    expect(clockWords({ ...base, kind: 'schedule', time: clock, days: ['sat', 'sun'], fadeMin: 0, look: { kind: 'lights', name: 'a', lights: {} } })).toBe('At 7:00, at the weekend: lamps change');
    expect(clockWords({ ...base, kind: 'timer', minutes: 1, flash: false, look: { kind: 'state', state: { on: false } } })).toBe('Lamps off in 1 minute');
    expect(clockWords({ ...base, kind: 'timer', minutes: 30, flash: false, look: { kind: 'lights', name: 'a', lights: {} } })).toBe('Lamps change in 30 minutes');
    expect(clockWords({ ...base, kind: 'day', days: ['mon', 'tue', 'wed', 'thu', 'fri'], slots: [{ time: clock, look: { kind: 'state', state: { on: true } }, fadeMin: 0 }] })).toBe('Light that changes all day, school days');
  });

  it('says where a kept idea is', () => {
    expect(keptWords(true, false)).toBe('Kept. Find it in Your scenes.');
    expect(keptWords(false, true)).toBe('Kept. Find it in the Clock.');
    expect(keptWords(true, true)).toBe('Kept. Find it in Your scenes and in the Clock.');
    // A countdown keeps nothing: it is there to see, with its Stop.
    expect(keptWords(false, false, true)).toBe('');
    expect(keptWords(true, false, true)).toBe('Kept. Find it in Your scenes. The countdown has started.');
  });
});

it('knows the server’s sentence for an AI that is not connected', async () => {
  const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync(path: string, as: 'utf8'): string };
  const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
  const source = fs.readFileSync(`${cwd.replace(/\/web$/, '')}/api/src/home_api/importer/ai.py`, 'utf8');
  expect(source).toContain(`NOT_ENABLED = "${NOT_CONNECTED_TEXT}"`);
});
