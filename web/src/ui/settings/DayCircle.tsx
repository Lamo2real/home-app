/**
 * The 24-hour circle of My day (docs/DAYLIGHT.md "My day"): noon at the top, midnight at the bottom. The colour of the ring
 * is how warm the light is and its width how strong, all round the clock. The small keys on it are the times you can move,
 * by hand or with the arrow keys. The sums are in lib/day-circle.ts.
 */
import { Coffee, Moon, Power, Sunrise, Sunset, type LucideIcon } from 'lucide-react';
import { useCallback, useMemo, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { DayCycle, DayPart } from '../../../../shared/contract';
import { hhmmOf, hourOf } from '../../lib/cycle';
import {
  arc, dragged, DRAG_STEP, HALF, minuteAt, minutesOf, moved, ring, RING_IN, RING_OUT, slice, spot, stretches, timeAt, turned,
  type DaySky, type Handle,
} from '../../lib/day-circle';
import { useGlow } from '../parts/lamp';

/** The off key stands inside the ring, so it never lies on the one for the night. */
const HANDLES: readonly { id: Handle; name: string; Icon: LucideIcon; r: number }[] = [
  { id: 'morningAt', name: 'Morning starts', Icon: Coffee, r: (RING_IN + RING_OUT) / 2 },
  { id: 'nightAt', name: 'Night starts', Icon: Moon, r: (RING_IN + RING_OUT) / 2 },
  { id: 'offAt', name: 'Lamps go off', Icon: Power, r: 108 },
];
export const handleName = (h: Handle) => HANDLES.find((x) => x.id === h)!.name;

/** The colour of a white as every lamp on the page has it (docs/LOOK.md "True lamp light"), in the light of this hour. */
export function useWhite(): (mirek: number) => string {
  const glow = useGlow();
  return useCallback((mirek) => (glow({ mirek: Math.round(mirek / 3) * 3, brightness: 60 }) as Record<string, string>)['--g-body']!, [glow]);
}

const HOURS = [6, 12, 18, 0];
const place = (hour: number, r: number) => { const [x, y] = spot(hour, r); return { left: `${x / (HALF / 50)}%`, top: `${y / (HALF / 50)}%` }; };
const line = (hour: number, from: number, to: number) => {
  const [x1, y1] = spot(hour, from), [x2, y2] = spot(hour, to);
  return { x1, y1, x2, y2 };
};

const KEYS: Record<string, number> = { ArrowRight: DRAG_STEP, ArrowUp: DRAG_STEP, ArrowLeft: -DRAG_STEP, ArrowDown: -DRAG_STEP, PageUp: 60, PageDown: -60 };

export function DayCircle({ cycle, sky, lightId, part, hour, onTime, onHold, onRelease, children }: {
  /** What is on the screen, also while it is being changed. */
  cycle: DayCycle;
  sky: DaySky;
  /** Whose light the ring shows; none: every lamp's. */
  lightId?: string;
  /** The part being changed: a blue line shows when it is. */
  part: DayPart;
  /** Now, in hours. */
  hour: number;
  onTime: (handle: Handle, time: string) => void;
  onHold: (handle: Handle) => void;
  onRelease: () => void;
  /** The words in the middle. */
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; handle: Handle; off: number } | null>(null);
  const steps = useMemo(() => ring(cycle, sky, lightId), [cycle, sky, lightId]);
  const white = useWhite();
  const slices = useMemo(() => steps.map((s, i) => <path key={i} d={slice(steps, i)} fill={white(s.mirek)} />), [steps, white]);
  const blue = useMemo(() => stretches(steps, part), [steps, part]);
  const handles = HANDLES.filter((h) => timeAt(cycle, h.id) !== null);

  /** Where the pointer is, from the middle, in the drawing's units. */
  const at = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect(), k = (2 * HALF) / r.width;
    return [(e.clientX - r.left - r.width / 2) * k, (e.clientY - r.top - r.height / 2) * k] as const;
  };
  const down = (e: PointerEvent) => {
    if (drag.current || e.button !== 0 || !(e.target as Element).closest('.day-knob')) return;
    const [x, y] = at(e);
    // Two keys may stand close: the nearest one is meant, not the one drawn on top.
    const far = (h: (typeof HANDLES)[number]) => { const [a, b] = spot(hourOf(timeAt(cycle, h.id)!), h.r); return Math.hypot(a - HALF - x, b - HALF - y); };
    const near = handles.reduce((best, h) => (far(h) < far(best) ? h : best));
    box.current!.setPointerCapture(e.pointerId);
    box.current!.querySelector<HTMLElement>(`[data-handle="${near.id}"]`)?.focus({ preventScroll: true });
    drag.current = { pointer: e.pointerId, handle: near.id, off: turned(minuteAt(x, y), minutesOf(timeAt(cycle, near.id)!)) };
    onHold(near.id);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const [x, y] = at(e);
    // At the very middle every small move is half a day.
    if (Math.hypot(x, y) < 24) return;
    const time = timeAt(dragged(cycle, d.handle, minuteAt(x, y) + d.off), d.handle)!;
    if (time !== timeAt(cycle, d.handle)) onTime(d.handle, time);
  };
  const up = (e: PointerEvent) => {
    if (drag.current?.pointer !== e.pointerId) return;
    drag.current = null;
    onRelease();
  };
  const key = (handle: Handle) => (e: KeyboardEvent) => {
    const by = KEYS[e.key];
    if (!by || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    const time = timeAt(moved(cycle, handle, by), handle)!;
    if (time !== timeAt(cycle, handle)) onTime(handle, time);
  };

  return (
    <div
      ref={box} className="day-circle" role="group" aria-label="Your day, 24 hours"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onMouseDown={(e) => { if ((e.target as Element).closest('.day-knob')) e.preventDefault(); }}
    >
      <svg viewBox={`0 0 ${2 * HALF} ${2 * HALF}`} aria-hidden="true">
        <circle className="day-slot" cx={HALF} cy={HALF} r={(RING_IN + RING_OUT) / 2} strokeWidth={RING_OUT - RING_IN + 4} />
        <g>{slices}</g>
        {Array.from({ length: 24 }, (_, h) => <line key={h} className="day-tick" {...line(h, h % 6 ? 122 : 118, 126)} />)}
        {blue.map(([a, b]) => <path key={a} className="day-part-line" d={arc(a, b, 131)} />)}
        {cycle.offAt && <line className="day-off-line" {...line(hourOf(cycle.offAt), 108, RING_OUT + 2)} />}
        {sky.sunrise !== null && <SunSign Icon={Sunrise} hour={sky.sunrise} />}
        {sky.sunset !== null && <SunSign Icon={Sunset} hour={sky.sunset} />}
        <line className="day-now-edge" {...line(hour, RING_IN - 8, RING_OUT + 6)} />
        <line className="day-now" {...line(hour, RING_IN - 8, RING_OUT + 6)} />
      </svg>
      {HOURS.map((h) => <span key={h} className="day-hour num" style={place(h, 105)} aria-hidden="true"
        hidden={h === 0 && !!cycle.offAt && Math.abs(turned(0, minutesOf(cycle.offAt))) < 80}>{h}</span>)}
      <div className="day-middle">{children}</div>
      {handles.map(({ id, name, Icon, r }) => {
        const time = timeAt(cycle, id)!;
        return (
          <div
            key={id} className="day-knob" data-handle={id} role="slider" tabIndex={0} aria-label={name}
            aria-valuemin={0} aria-valuemax={1439} aria-valuenow={minutesOf(time)} aria-valuetext={time}
            title={`${name} ${time}`} style={place(hourOf(time), r)} onKeyDown={key(id)}
          >
            <span><Icon aria-hidden="true" /></span>
          </div>
        );
      })}
    </div>
  );
}

/** Where the sun comes up or goes down, just outside the ring; its time is written under the circle. */
function SunSign({ Icon, hour }: { Icon: LucideIcon; hour: number }) {
  const [x, y] = spot(hour, 191);
  return <Icon className="day-sun-sign" data-at={hhmmOf(hour)} x={x - 10} y={y - 10} width={20} height={20} strokeWidth={2.4} />;
}

