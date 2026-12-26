import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './fake-provider';
import type { ActionId } from '../src/lib/plan-actions';
import { HINT_KEY, hintText, loadSeen, markPassed, nextHint, saveSeen, type HintId } from '../src/lib/first-hints';

const none = new Set<HintId>();
const base = { tool: 'select', picked: false, many: false, drawing: false };

describe('first-use tips', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
  it('shows the newest unseen tip: the plan, then the bar, then many', () => {
    expect(nextHint(none, base)).toBe('plan');
    expect(nextHint(none, { ...base, picked: true })).toBe('bar');
    expect(nextHint(none, { ...base, many: true })).toBe('many');
    expect(nextHint(new Set<HintId>(['plan', 'bar', 'many']), { ...base, many: true })).toBeNull();
  });
  it('says nothing while a tool is on or something is being drawn', () => {
    expect(nextHint(none, { ...base, tool: 'wall' })).toBeNull();
    expect(nextHint(none, { ...base, drawing: true })).toBeNull();
  });
  it('counts a tip as seen once the owner has done what it says', () => {
    const a = markPassed(none, { picked: true, many: false });
    expect([...a]).toEqual(['plan']);
    expect([...markPassed(a, { picked: false, many: true })].sort()).toEqual(['bar', 'plan']);
    expect(markPassed(a, { picked: true, many: false })).toBe(a); // unchanged: same set
  });
  it('is kept on this device, and a bad value reads as nothing seen', () => {
    saveSeen(new Set<HintId>(['bar']));
    expect([...loadSeen()]).toEqual(['bar']);
    localStorage.setItem(HINT_KEY, '{nope');
    expect(loadSeen().size).toBe(0);
    localStorage.setItem(HINT_KEY, '["plan","junk"]');
    expect([...loadSeen()]).toEqual(['plan']);
  });
  it('is one or two short plain sentences, for a finger and a mouse', () => {
    for (const id of ['plan', 'bar', 'many'] as HintId[]) for (const t of [true, false]) {
      const s = hintText(id, t);
      expect(s.length).toBeLessThan(110);
      expect(s).toMatch(/^[A-Z].*\.$/);
    }
    expect(hintText('plan', true)).toContain('Tap');
    expect(hintText('plan', false)).toContain('Click');
  });
  it('names only the buttons that float next to what is picked', () => {
    const bar = (ids: ActionId[]) => hintText('bar', true, { bar: ids, closed: false });
    expect(bar(['turn', 'duplicate', 'delete', 'more'])).toBe('The buttons next to it turn it, copy it or delete it. More has the rest.');
    expect(bar(['rename', 'duplicate', 'delete', 'more'])).toBe('The buttons next to it name it, copy it or delete it. More has the rest.');
    expect(bar(['delete', 'more'])).toBe('The buttons next to it delete it. More has the rest.');
    expect(bar(['unlock', 'more'])).toBe('The buttons next to it unlock it. More has the rest.');
  });
  it('speaks of no bar where none shows: the sheet has it all, or a tap on the closed sheet does', () => {
    expect(hintText('bar', true, { bar: [], closed: false })).toBe('All you can do with it is right here.');
    expect(hintText('bar', true, { bar: [], closed: true })).toBe('Tap here to see all you can do with it.');
    expect(hintText('bar', false, { bar: [], closed: true })).toContain('Click here');
  });
  it('says Line up only where it shows', () => {
    expect(hintText('many', true, { bar: [], closed: false })).toContain('Line up');
    expect(hintText('many', true, { bar: ['line-up', 'more'], closed: true })).toContain('Line up');
    expect(hintText('many', true, { bar: [], closed: true })).toBe('Drag any of them to move them all. Tap here to line them up.');
  });
});
