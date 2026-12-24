/**
 * The React side of Lumen's motion (docs/MOTION.md): the sliding highlight under the chosen tab or
 * scene, and the bloom when a lamp comes on. The rules themselves are pure, in lib/motion.ts.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { boxIn, nextIgnite, sameBox, type Box, type Ignite } from '../lib/motion';

/** Counts real off → on changes of one lamp, so a bloom keyed by it plays once per change. */
export function useIgnite(on: boolean): number {
  const ref = useRef<Ignite | null>(null);
  ref.current = nextIgnite(ref.current, on);
  return ref.current.n;
}

/**
 * The same for many lamps at once (a list rendered in a loop, where a hook per item can't be used).
 * While `live` is false (the 3D view is hidden) changes are noted but not counted, so a lamp switched
 * on from another page doesn't bloom later, when you come back to the home.
 */
export function useIgnites(live: boolean) {
  const ref = useRef(new Map<string, Ignite>());
  return (id: string, on: boolean): number => {
    const prev = ref.current.get(id);
    const next = live ? nextIgnite(prev, on) : { on, n: prev?.n ?? 0 };
    ref.current.set(id, next);
    return next.n;
  };
}

/**
 * A one-shot effect (a bloom) is done: hide it for good. Without this, it would play again each time
 * the 3D view comes back from `display: none`, which restarts every CSS animation inside it.
 */
export function doneOnce(e: { currentTarget: HTMLElement; target: EventTarget }) {
  if (e.target === e.currentTarget) e.currentTarget.dataset.done = '';
}

/**
 * "A room is coming on": for about a second after a room's own switch is pressed, its lamps light one
 * after another. Any other change (one lamp, a late confirmation) shows at once.
 */
export function useWave<K>(): [K | null, (k: K) => void] {
  const [key, setKey] = useState<K | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [key, (k: K) => {
    clearTimeout(timer.current);
    setKey(k);
    timer.current = setTimeout(() => setKey(null), 1200);
  }];
}

/**
 * Measures the chosen item (`[aria-current=page]` or `[aria-pressed=true]`) inside a container, and
 * keeps measuring when either changes size. `still` is true for the first placement, so the highlight
 * appears where it belongs instead of sliding in from the corner.
 */
export function useIndicator<T extends HTMLElement>(key: unknown): [RefObject<T | null>, Box | null, boolean] {
  const ref = useRef<T>(null);
  const [state, setState] = useState<{ box: Box | null; still: boolean }>({ box: null, still: true });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const target = el.querySelector<HTMLElement>(':scope > [aria-current="page"], :scope > [aria-pressed="true"]');
      // A hidden bar (display: none) measures zero: that is "nowhere", so the next real placement
      // lands in place instead of sliding in from the corner.
      const rect = target?.getBoundingClientRect();
      const box = target && rect && rect.width > 0 ? boxIn(el.getBoundingClientRect(), { left: el.scrollLeft, top: el.scrollTop }, rect) : null;
      setState((s) => (sameBox(s.box, box) ? s : { box, still: !s.box || !box }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [key]);
  return [ref, state.box, state.still];
}

/** The highlight itself: decoration only, so it is hidden from screen readers and never takes a tap. */
export function Indicator({ box, still, className, style }: { box: Box | null; still: boolean; className: string; style?: CSSProperties }) {
  return (
    <span
      className={`indicator ${className}`} aria-hidden="true" data-still={still || undefined} hidden={!box}
      style={{
        ...style,
        ['--ix' as string]: `${box?.x ?? 0}px`, ['--iy' as string]: `${box?.y ?? 0}px`,
        ['--iw' as string]: `${box?.w ?? 0}px`, ['--ih' as string]: `${box?.h ?? 0}px`,
      }}
    />
  );
}

/** Which ends of a row that scrolls sideways have more behind them: those fade out instead of cutting a picture or a word in two. */
export function markMore(row: HTMLElement) {
  row.toggleAttribute('data-more-l', row.scrollLeft > 4);
  row.toggleAttribute('data-more-r', row.scrollLeft < row.scrollWidth - row.clientWidth - 4);
}
