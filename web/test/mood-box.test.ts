// Tell me a mood on the screen (src/ui/mood/MoodBox.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MoodJob } from '../../shared/contract';
import { MOOD_POLL_MS } from '../src/state/mood';
import { ProviderError } from '../src/providers/types';
import { NOT_CONNECTED_TEXT } from '../src/lib/mood';
import { StoreContext } from '../src/ui/context';
import { MOOD_STILL_MS, MoodBox } from '../src/ui/mood/MoodBox';
import { dropUndoNote, resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { FakeHue, hueHome, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.useFakeTimers();
});
afterEach(async () => {
  await undraw();
  dropUndoNote();
  resetUndoNoteForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const answer = (over: Partial<MoodJob> = {}): MoodJob => ({
  id: 'm_1', status: 'done', createdAt: '2026-12-27T00:00:00Z', text: 'cosy', groupId: null, error: null,
  result: { say: 'Warm and low.', scene: { id: 'mood-1', name: 'Warm evening', builtIn: false, swatch: '#ffb35c', default: { on: true, brightness: 35, mirek: 420 } }, automation: null },
  ...over,
});
const wake = { id: 'mood-1', name: 'Wake up', enabled: true, timeZone: 'UTC', targets: { groupIds: ['home'], lightIds: [] }, kind: 'wake' as const, time: { at: 'clock' as const, time: '07:00' }, days: [], fadeMin: 30, brightness: 100 };

async function open(p = new FakeHue(), groupId?: string) {
  const s = await bootStore(p);
  const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(MoodBox, groupId ? { groupId } : {})));
  return { s, p, el };
}
const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(MOOD_POLL_MS + 100); });
const field = (el: HTMLElement) => el.querySelector('input')!;
const type = (el: HTMLElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(el), value);
  field(el).dispatchEvent(new Event('input', { bubbles: true }));
});

describe('asking', () => {
  it('says that an AI reads the words and the names, before anything is sent', async () => {
    const { el } = await open();
    expect(el.querySelector('.mood-ai')!.textContent).toBe('An AI reads your words and the names of your rooms and lamps.');
  });

  it('asks for an example with one press, says Thinking, then shows the idea; no lamp changes until Try it', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer()];
    const { el, s } = await open(p);
    expect(field(el).maxLength).toBe(300);
    expect(named(el, 'Go').disabled).toBe(true);
    await press(named(el, 'Cosy'));
    expect(p.writes.at(-1)![1]).toMatchObject({ text: 'Cosy' });
    expect(p.writes.at(-1)![1]).not.toHaveProperty('groupId');
    expect(el.querySelector('.mood-status')!.textContent).toBe('Thinking…');
    expect(named(el, 'Party').disabled).toBe(true);
    await wait();
    expect(el.textContent).toContain('Warm and low.');
    expect(el.textContent).toContain('Warm evening');
    expect(el.querySelector('.mood-status')!.textContent).toBe('');
    expect(p.calls.send ?? 0).toBe(0);
    expect(p.calls.saveScene ?? 0).toBe(0);

    await press(named(el, 'Try it'));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(p.calls.send).toBe(1);
    expect(undoNote()?.text).toBe('Warm evening is on.');
    expect(s.get().lampUndo).not.toBeNull();
  });

  it('asks with the words typed, for the room picked', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer({ groupId: 'r1' })];
    const { el } = await open(p, 'r1');
    await type(el, '  cosy for a film ');
    await press(named(el, 'Go'));
    expect(p.writes.at(-1)![1]).toMatchObject({ text: 'cosy for a film', groupId: 'r1' });
    await wait();
    expect(el.querySelector('.mood-what')!.textContent).toBe('Warm evening · Living');
  });

  it('asks on Return as on Go, and not with an empty field', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer()];
    const { el } = await open(p);
    const enter = () => act(async () => { field(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await enter();
    expect(p.calls.startMood ?? 0).toBe(0);
    await type(el, 'party');
    await enter();
    expect(p.writes.at(-1)![1]).toMatchObject({ text: 'party' });
  });

  it('keeps the scene and the time it proposes, then says where they are', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer({ result: { ...answer().result!, automation: wake } })];
    const { el, s } = await open(p);
    await press(named(el, 'Sleepy'));
    await wait();
    expect(el.textContent).toContain('Wake up at 7:00, one time');
    await press(named(el, 'Keep it'));
    expect(s.get().customScenes.map((x) => x.id)).toEqual(['mood-1']);
    expect(p.calls.saveAutomation).toBe(1);
    expect(s.get().mood).toBeNull();
    expect(el.querySelector('.mood-status')!.textContent).toBe('Kept. Find it in Your scenes and in the Clock.');
    expect(el.querySelector('.mood-answer')).toBeNull();
  });

  it('has nothing to try when the idea is only a time', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer({ result: { say: 'I will wake you.', scene: null, automation: wake } })];
    const { el } = await open(p);
    await press(named(el, 'Sleepy'));
    await wait();
    expect([...el.querySelectorAll('.mood-keys button')].map((b) => b.textContent!.trim())).toEqual(['Keep it', 'No thanks']);
    await press(named(el, 'Keep it'));
    expect(p.calls.saveScene ?? 0).toBe(0);
    expect(p.calls.saveAutomation).toBe(1);
  });

  const timer = { id: 'mood-2', name: 'Timer', enabled: true, timeZone: 'UTC', targets: { groupIds: ['r1'], lightIds: [] }, kind: 'timer' as const, minutes: 20, flash: false, look: { kind: 'state' as const, state: { on: false } } };

  it('starts a countdown with Start, shows it with its Stop and stops it', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer({ groupId: 'r1', result: { say: 'Off soon.', scene: null, automation: timer } })];
    const { el, s } = await open(p, 'r1');
    await press(named(el, 'Sleepy'));
    await wait();
    expect([...el.querySelectorAll('.mood-keys button')].map((b) => b.textContent!.trim())).toEqual(['Start', 'No thanks']);
    await press(named(el, 'Start'));
    expect(p.calls.saveAutomation).toBe(1);
    expect(p.calls.runAutomation).toBe(1);
    expect(s.get().automations!.states.find((x) => x.id === 'mood-2')?.running).toBe(true);
    expect(el.querySelector('[data-testid="clock-going"]')!.textContent).toContain('Living off');
    expect(el.querySelector('.mood-status')!.textContent).not.toContain('Kept');  // nothing was saved
    await press(named(el, 'Stop'));
    expect(p.calls.stopAutomation).toBe(1);
    expect(el.querySelector('[data-testid="clock-going"]')).toBeNull();
  });

  it('keeps the idea on screen when saving does not work', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer()];
    p.onSaveScene = async () => { throw new ProviderError('too_many_scenes', 'You can keep at most 100 modes. Delete one first.', 409); };
    const { el, s } = await open(p);
    await press(named(el, 'Cosy'));
    await wait();
    await press(named(el, 'Keep it'));
    expect(s.get().message).toBe('You can keep at most 100 modes. Delete one first.');
    expect(el.textContent).toContain('Warm evening');
  });

  it('closes on No thanks, and nothing is saved', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer()];
    const { el, s } = await open(p);
    await press(named(el, 'Cosy'));
    await wait();
    await press(named(el, 'No thanks'));
    expect(s.get().mood).toBeNull();
    expect(el.querySelector('.mood-answer')).toBeNull();
    expect(p.calls.saveScene ?? 0).toBe(0);
  });
});

describe('a slow idea', () => {
  it('says it is still thinking and can be stopped; the words and keys are free again', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer({ status: 'running', result: null })];
    const { el, s } = await open(p);
    await press(named(el, 'Cosy'));
    expect(el.querySelector('.mood-stop')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(MOOD_STILL_MS + 100); });
    expect(el.querySelector('.mood-status')!.textContent).toBe('Still thinking…');
    await press(named(el, 'Stop'));
    expect(s.get().mood).toBeNull();
    expect(el.querySelector('.mood-status')!.textContent).toBe('');
    expect(named(el, 'Cosy').disabled).toBe(false);
    await press(named(el, 'Cosy'));
    await wait();
    expect(el.querySelector('.mood-status')!.textContent).toBe('Thinking…');
  });
});

describe('when it cannot', () => {
  const rests = (el: HTMLElement, why: string) => {
    expect(field(el).disabled).toBe(true);
    expect(named(el, 'Go').disabled).toBe(true);
    expect(named(el, 'Cosy').disabled).toBe(true);
    const id = field(el).getAttribute('aria-describedby')!;
    expect(el.querySelector(`#${id}`)!.textContent).toBe(why);
  };

  it('rests with one sentence when the AI is not connected', async () => {
    const p = new FakeHue();
    p.writeError = new ProviderError('ai_not_connected', NOT_CONNECTED_TEXT, 409);
    const { el } = await open(p);
    await press(named(el, 'Cosy'));
    rests(el, NOT_CONNECTED_TEXT);
  });

  it('rests the same way when the worker finds that out', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer({ status: 'failed', result: null, error: { code: 'ai_not_connected', message: NOT_CONNECTED_TEXT } })];
    const { el } = await open(p);
    await press(named(el, 'Cosy'));
    await wait();
    rests(el, NOT_CONNECTED_TEXT);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('says why an idea failed, in the server’s words, and lets you ask again', async () => {
    const p = new FakeHue();
    p.moodJobs = [answer({ status: 'failed', result: null, error: { code: 'ai_unreadable', message: 'Lumen couldn’t make an idea from that. Try other words.' } })];
    const { el } = await open(p);
    await press(named(el, 'Cosy'));
    await wait();
    expect(el.querySelector('[role="alert"]')!.textContent).toBe('Lumen couldn’t make an idea from that. Try other words.');
    expect(named(el, 'Cosy').disabled).toBe(false);
    expect(named(el, 'Go').disabled).toBe(false);
  });

  it('leaves the day’s limit to the message at the top, with the field still open', async () => {
    const p = new FakeHue();
    p.writeError = new ProviderError('mood_daily_limit', 'That is all the ideas for today. More after midnight (UTC).', 429);
    const { el, s } = await open(p);
    await press(named(el, 'Cosy'));
    expect(s.get().message).toBe('That is all the ideas for today. More after midnight (UTC).');
    expect(field(el).disabled).toBe(false);
    expect(el.querySelector('.mood-status')!.textContent).toBe('');
  });

  it('rests where there are no lamps', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { el } = await open(p);
    rests(el, 'There are no lamps there.');
  });
});
