// A room's three scenes (src/ui/parts/room-scenes.tsx).
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { RoomScenes } from '../src/ui/parts/room-scenes';
import { FakeHue, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false })); // narrower than 1180 px
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

it('shows on a narrow screen only when asked to, and sets this room alone', async () => {
  const s = await bootStore(new FakeHue());
  const room = s.get().home!.rooms[0]!;
  const spy = vi.spyOn(s, 'applyScene');
  const of = (always: boolean) => createElement(StoreContext.Provider, { value: s }, createElement(RoomScenes, { room, planRoom: null, always }));
  const el = await draw(of(false));
  expect(el.querySelector('.room-scenes')).toBeNull();
  await draw(of(true));
  expect(el.querySelectorAll('.room-scenes .chip')).toHaveLength(3);
  await press(named(el, `Evening in ${room.name}`));
  expect(spy).toHaveBeenCalledWith('evening', room.id);
});
