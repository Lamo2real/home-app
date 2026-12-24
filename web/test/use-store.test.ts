/** state/store.ts useStore: the answer follows the question as well as the state (docs/LOOK.md "A room on Home"). */
// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { useStore, type AppState, type Store } from '../src/state/store';

afterEach(() => { vi.unstubAllGlobals(); });

test('asked about another room it answers at once, not at the store’s next change; a selector that builds an array does not loop', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const state = { home: { lights: [{ id: 'a', roomId: 'hall' }, { id: 'b', roomId: 'living' }] } } as unknown as AppState;
  const store = { get: () => state, subscribe: () => () => {} } as unknown as Store;
  let renders = 0;
  function Lamps({ room }: { room: string }) {
    renders++;
    return createElement('p', null, useStore(store, (s) => s.home!.lights.filter((l) => l.roomId === room).map((l) => l.id)).join());
  }
  const box = document.createElement('div'), root = createRoot(box);
  act(() => root.render(createElement(Lamps, { room: 'hall' })));
  expect(box.textContent).toBe('a');
  act(() => root.render(createElement(Lamps, { room: 'living' })));
  expect(box.textContent).toBe('b');
  expect(renders).toBeLessThan(5);
  act(() => root.unmount());
});
