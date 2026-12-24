import type { HomeLayout, Site } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import type { Provider } from '../src/providers/types';
import { Store } from '../src/state/store';
import { FakeHue } from './fake-provider';

/** A booted store on `p`, hidden so no polling loop runs: tests refresh by hand. */
export async function bootStore(p: Provider) {
  const s = new Store(p);
  s.setVisible(false);
  await s.boot();
  return s;
}

/** The demo layout as a saved one (v1, with `site` if given). */
export const storedDemo = (site: Site | null): HomeLayout =>
  ({ ...(structuredClone(demoLayout) as HomeLayout), version: 1, placeholder: false, ...(site ? { site } : {}) });

/** A booted, hidden store on a fake linked bridge holding the demo layout (with `site` if given). */
export async function hueStore(site: Site | null) {
  const p = new FakeHue();
  p.stored = storedDemo(site);
  return { s: await bootStore(p), p };
}

/** Two rooms, 4 x 3 m each, a door between them, a window in the first and a way out in the second. */
export const twoRooms = (): HomeLayout => ({
  version: 1, name: 'Test', unit: 'm',
  rooms: [
    { id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]], floor: 'wood' },
    { id: 'b', name: 'B', archetype: 'kitchen', polygon: [[4, 0], [8, 0], [8, 3], [4, 3]], floor: 'tile' },
  ],
  walls: [
    { id: 'n', a: [0, 0], b: [8, 0], height: 2.5, thickness: 0.2, openings: [{ id: 'w', kind: 'window', at: 2, width: 1.6, sill: 0.8, head: 2.2 }] },
    { id: 'e', a: [8, 0], b: [8, 3], height: 2.5, thickness: 0.2, openings: [{ id: 'out', kind: 'door', at: 1.5, width: 0.9 }] },
    { id: 's', a: [8, 3], b: [0, 3], height: 2.5, thickness: 0.2, openings: [] },
    { id: 'v', a: [0, 3], b: [0, 0], height: 2.5, thickness: 0.2, openings: [] },
    { id: 'mid', a: [4, 0], b: [4, 3], height: 2.5, thickness: 0.1, openings: [{ id: 'd', kind: 'door', at: 1.5, width: 0.9 }] },
  ],
  furniture: [{ id: 'sofa', kind: 'sofa', roomId: 'a', position: [2, 0, 2.4], rotation: 0, size: [2, 0.8, 0.9] }],
  fixtures: [
    { id: 'l1', kind: 'ceiling', roomId: 'a', position: [2, 2.4, 1.5], hueLightId: 'one' },
    { id: 'l2', kind: 'floor_lamp', roomId: 'a', position: [0.5, 0, 0.5], hueLightId: 'two' },
    { id: 'l3', kind: 'pendant', roomId: 'b', position: [6, 2.5, 1.5], hueLightId: 'three' },
  ],
} as unknown as HomeLayout);
