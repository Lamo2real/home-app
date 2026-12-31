/** Home with the keys: the browser's Back, and where the keyboard stands (docs/LOOK.md "A room on Home"). */
import { lampName, lampOf } from '../lib/bulbs';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { House, View } from '../engine';
import { homeHistory, type HomeHost } from '../lib/home-history';
import { useAppStore } from './context';

/** Back closes the walk, the lamp, the room, one at a time (lib/home-history.ts). `changed`: everything that opens or closes one. */
export function useHomeSteps(house: RefObject<House | null>, walking: RefObject<boolean>, onHome: boolean, changed: readonly unknown[]): void {
  const store = useAppStore();
  const steps = useRef<ReturnType<typeof homeHistory> | null>(null);
  /** The address Home was last drawn at; null on another page. The address changes a moment before the page does. */
  const at = useRef<string | null>(null);
  at.current = onHome ? location.pathname : null;
  useEffect(() => {
    const room = (id: string | null) => (store.get().layout.rooms.some((r) => r.id === id) ? id : null);
    const lamp = (id: string | null) => (store.get().home?.lights.some((l) => l.id === id) ? id : null);
    const host: HomeHost = {
      here: () => at.current === location.pathname,
      open: () => {
        const s = store.get();
        return { room: room(s.focusRoom), lamp: lamp(s.selection?.kind === 'light' ? s.selection.id : null), walk: walking.current };
      },
      show: (want) => {
        const now = host.open();
        if (now.walk && !want.walk) house.current?.leaveWalk();
        if (now.room !== want.room) store.setFocusRoom(room(want.room));
        const id = lamp(want.lamp);
        if (now.lamp !== want.lamp) store.select(id ? { kind: 'light', id } : null);
        if (want.walk && !walking.current && room(want.room)) house.current?.walk(want.room!);
      },
      // The time of day's list, or More's: a press beside it closes it, and so does Back.
      closeMenu: () => {
        const beside = document.querySelector<HTMLElement>('.stage .tod-scrim');
        beside?.click();
        return !!beside;
      },
    };
    const h = (steps.current = homeHistory(host));
    return () => h.stop();
  }, [store]);
  useEffect(() => { steps.current?.sync(); }, changed);
}

type Panel = { lamp: string; room?: undefined } | { room: string; lamp?: undefined } | null;

/** A name or a lamp that is still hidden when its panel goes: the next best is taken after this long, and after the second no more is tried, ms. */
const NEXT_MS = 1500, STOP_MS = 12_000;

/**
 * Opened with the keyboard, a panel gets the keyboard; closed, it goes back to what opened it, once that shows again.
 * Outside puts it on Go inside, and back. A finger or a mouse moves nothing, so no ring is drawn for them.
 */
export function useKeyboardPlace(host: RefObject<HTMLElement | null>, on: boolean, view: View, panel: Panel): void {
  const store = useAppStore();
  /** Where the keyboard was last; null once a finger or the mouse was used, or while it is nowhere. */
  const last = useRef<HTMLElement | null>(null);
  const seeking = useRef(0);
  /** What opened the room's panel and the lamp's. */
  const from = useRef<{ room: HTMLElement | null; lamp: HTMLElement | null }>({ room: null, lamp: null });
  const before = useRef<{ panel: Panel; view: View }>({ panel: null, view });
  const stage = () => host.current?.parentElement ?? null;
  const plateHas = (el: HTMLElement | null) => !!el && !!stage()?.querySelector('.inspector')?.contains(el);

  useEffect(() => {
    let keys = false;
    const focused = () => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
    const onKey = (e: KeyboardEvent) => {
      if (['Meta', 'Control', 'Alt', 'Shift'].includes(e.key)) return;
      keys = true;
      last.current = focused();
    };
    const onFocus = () => { if (keys) last.current = focused(); };
    const onPress = () => { keys = false; last.current = null; cancelAnimationFrame(seeking.current); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('focusin', onFocus, true);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('focusin', onFocus, true);
      window.removeEventListener('pointerdown', onPress, true);
      cancelAnimationFrame(seeking.current);
    };
  }, []);

  /** The keyboard to the first of these that can have it: a hidden one can't, so it is asked again with every picture. */
  const seek = (first: () => (Element | null | undefined)[], next: () => (Element | null | undefined)[] = () => []) => {
    cancelAnimationFrame(seeking.current);
    const t0 = performance.now(), was = document.activeElement;
    const step = () => {
      const now = document.activeElement;
      if (now && now !== document.body && now !== was) return; // it has a place already
      const late = performance.now() - t0;
      for (const el of [...first(), ...(late > NEXT_MS ? next() : [])]) {
        if (!(el instanceof HTMLElement) || !el.isConnected) continue;
        el.focus({ preventScroll: true });
        if (document.activeElement === el) return;
      }
      if (late < STOP_MS) seeking.current = requestAnimationFrame(step);
    };
    step();
  };

  useLayoutEffect(() => {
    const was = before.current, key = last.current, root = stage();
    before.current = { panel, view };
    if (panel?.lamp && panel.lamp !== was.panel?.lamp && !plateHas(key)) from.current.lamp = key?.isConnected ? key : null;
    if (panel?.room && !was.panel && (!key || key.isConnected)) from.current.room = key;
    if (!on || !root || !key) return;
    const gone = !key.isConnected || (key as HTMLButtonElement).disabled;
    const plate = root.querySelector<HTMLElement>('.inspector');
    const all = (what: string) => [...root.querySelectorAll<HTMLElement>(what)];
    /** The names are in the order of the rooms on the plan. */
    const nameOf = (room: string | null | undefined) => all('.room-tag:not(.building-home)')[store.get().layout.rooms.findIndex((r) => r.id === room)];
    const fixture = (lamp: string) => lampOf(store.get().layout.fixtures, lamp);

    if (view !== was.view) {
      if (gone) seek(() => all(view === 'building' ? '.go-inside, .view-key:not(.whole-building)' : '.whole-building, .more-key'));
      if (!panel) return;
    }
    if (panel?.lamp === was.panel?.lamp && panel?.room === was.panel?.room) return;
    if (was.panel?.lamp && !panel?.lamp) {
      // The lamp's panel is closed: back to its line in the room, or its mark on the home.
      if (!gone) return;
      const id = was.panel.lamp, opener = from.current.lamp, f = fixture(id), own = store.get().home?.lights.find((l) => l.id === id), name = own && lampName(store.get().layout.fixtures, own);
      seek(() => [opener, plate ? all('.room-view .light-row-btn').find((b) => b.querySelector('.light-row-name')?.textContent === name) : null, !plate && f ? all('.hotspot').find((b) => b.dataset.fixture === f.id) : null],
        () => [plate, nameOf(f?.roomId), ...all('.whole-building, .more-key')]);
    } else if (panel) {
      // Opened, or on to another one with the keyboard outside it.
      if (!plate || plate.contains(key)) return;
      plate.tabIndex = -1;
      seek(() => [plate]);
    } else if (was.panel?.room && (gone || key.classList.contains('hotspot'))) {
      // A lamp's mark is a place inside the room (where closing its lamp left the keyboard): it goes with the room.
      const id = was.panel.room, opener = from.current.room;
      seek(() => [opener?.closest('.room-tag') ? null : opener, nameOf(id)], () => all('.whole-building, .more-key'));
    }
  }, [on, view, panel?.lamp, panel?.room]);
}
