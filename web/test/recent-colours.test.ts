// The colours used before (src/lib/recent-colours.ts).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recentColours, rememberColour, RECENT_KEY, RECENT_MAX } from '../src/lib/recent-colours';
import { BEADS } from '../src/ui/look/words';
import { memoryStorage } from './fake-provider';

let storage: ReturnType<typeof memoryStorage>;
beforeEach(() => { storage = memoryStorage(); vi.stubGlobal('localStorage', storage); });
afterEach(() => vi.unstubAllGlobals());

it('keeps eight, newest first, each once', () => {
  for (let i = 0; i < 10; i++) rememberColour({ x: 0.1 + i * 0.05, y: 0.3 });
  expect(recentColours()).toHaveLength(RECENT_MAX);
  expect(recentColours()[0]!.x).toBeCloseTo(0.55);
  rememberColour({ x: 0.251, y: 0.301 });
  expect(recentColours()).toHaveLength(RECENT_MAX);
  expect(recentColours()[0]).toEqual({ x: 0.251, y: 0.301 });
  expect(recentColours().filter((c) => Math.abs(c.x - 0.25) < 0.02)).toHaveLength(1);
});

it('leaves out the named colours, and reads nothing from what is not a list', () => {
  rememberColour(BEADS[0]!.xy);
  expect(recentColours()).toEqual([]);
  storage.setItem(RECENT_KEY, '{"x":1}');
  expect(recentColours()).toEqual([]);
  storage.setItem(RECENT_KEY, 'not json');
  expect(recentColours()).toEqual([]);
  storage.setItem(RECENT_KEY, '[{"x":0.2,"y":0.2},null,{"x":"a"}]');
  expect(recentColours()).toEqual([{ x: 0.2, y: 0.2 }]);
});
