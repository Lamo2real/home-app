import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './fake-provider';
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
});
