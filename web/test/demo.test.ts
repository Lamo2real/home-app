/** The demo home (src/providers/demo.ts): what a new person's first presses do, and what this device keeps of it (docs/GETTING-STARTED.md "The demo"). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoProvider } from '../src/providers/demo';
import { memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('a dark room in the demo', () => {
  it('gives light when its one big switch is pressed: its lamps remember how bright they were', async () => {
    const s = await bootStore(new DemoProvider([0, 0]));
    const kitchen = () => s.get().home!.lights.filter((l) => l.roomId === 'kitchen');
    expect(kitchen().map((l) => l.on)).toEqual([false, false]);
    s.setRoomOn('kitchen', true);
    await vi.waitFor(async () => {
      await s.refresh();
      expect(kitchen().map((l) => [l.on, l.brightness])).toEqual([[true, 60], [true, 60]]);
    });
  });

  it('is still dark to begin with, and the lamps that are on are as bright as they were', async () => {
    const { lights } = await new DemoProvider([0, 0]).fetchHome();
    expect(lights.filter((l) => l.on).map((l) => l.roomId)).toEqual(['living', 'living', 'living', 'living', 'dining']);
    expect(new Set(lights.filter((l) => l.on).map((l) => l.brightness))).toEqual(new Set([55]));
  });
});
