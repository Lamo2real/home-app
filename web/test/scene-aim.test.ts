import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { roomView, sceneRoom } from '../src/lib/photo-plan';
import { aimStyle, sceneAim } from '../src/lib/scene-aim';

/** The part of a scene's photograph a low key shows (docs/LOOK.md "Home"). */
const layout = demo as unknown as HomeLayout;

describe('a low key shows what its scene is about', () => {
  it('waits until the picture’s place is worked out, then comes close to its own thing, each to another one', () => {
    expect(sceneAim(layout, 'movie')).toBeNull();
    for (const s of ['reading', 'movie', 'dinner', 'work']) roomView(layout, sceneRoom(layout, `scene:${s}`)!);
    const reading = sceneAim(layout, 'reading')!, movie = sceneAim(layout, 'movie')!, dinner = sceneAim(layout, 'dinner')!;
    for (const a of [reading, movie, dinner, sceneAim(layout, 'work')!]) {
      expect(a.zoom).toBeGreaterThan(1);
      expect(Math.min(a.x, a.y, 1 - a.x, 1 - a.y)).toBeGreaterThan(0);
    }
    // The same room, from the same place: two parts of it that hardly share anything.
    expect(Math.hypot(reading.x - movie.x, reading.y - movie.y)).toBeGreaterThan(0.25);
  });
  it('shows the whole picture where there is no one thing', () => {
    expect(sceneAim(layout, 'night')).toBeNull();
    expect(sceneAim(layout, 'off')).toBeNull();
    expect(sceneAim({ ...layout, furniture: [], fixtures: layout.fixtures.filter((f) => f.kind === 'ceiling') }, 'movie')).toBeNull();
  });
  it('never slides past the edge of the picture', () => {
    expect(aimStyle({ x: 0.02, y: 0.98, zoom: 2 })).toEqual({ '--ay': '100.0%', '--from': '0.0% 100.0%', '--zoom': '2' });
    expect(aimStyle({ x: 0.5, y: 0.5, zoom: 1 })['--from']).toBe('50.0% 50.0%');
  });
});
