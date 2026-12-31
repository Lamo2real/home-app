/**
 * Parts the Clock screens share (docs/AUTOMATIONS.md, docs/drawings/hue-w5.html): the numbered questions, the keys that
 * answer them, and the rows of what is set.
 */
import { CalendarDays, Minus, Moon, Plus, SunMoon, Sunrise, Timer as TimerIcon } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import type { Automation, AutomationState, TimeSpec, Weekday } from '../../../../shared/contract';
import {
  clockText, DAY_CHOICES, daysWords, fromMinutes, movedOffset, OFFSET_STEP, rowSub, rowTitle, runningWords, sameDays, shiftTime, sunWords, toMinutes,
  type Kind,
} from '../../lib/automations';
import type { Group } from '../../lib/groups';
import { useApp, useAppStore } from '../context';
import type { PadKind } from '../parts/NumberPad';

export const KIND_ICON: Record<Kind, typeof Moon> = { wake: Sunrise, sleep: Moon, schedule: CalendarDays, day: SunMoon, timer: TimerIcon };

/** One question of a form: its number and its words, then the answers. */
export function Step({ n, title, children, help }: { n?: number; title: string; children: ReactNode; help?: string }) {
  const id = useId();
  return (
    <section className="clock-step" aria-labelledby={id}>
      <h3 className="clock-step-title" id={id}>{n !== undefined && <span className="clock-num num">{n}</span>} {title}</h3>
      {children}
      {help && <p className="clock-say">{help}</p>}
    </section>
  );
}

export type Choice<T> = { value: T; word: ReactNode; name?: string };

/** A row of answers, one of them pressed. */
export function Choices<T extends string | number>({ label, items, value, onPick, className = '' }: {
  label: string; items: readonly Choice<T>[]; value: T | null; onPick: (v: T) => void; className?: string;
}) {
  return (
    <div className={`clock-choices ${className}`} role="group" aria-label={label}>
      {items.map((c) => (
        <button type="button" key={c.value} className="chip" aria-pressed={c.value === value} aria-label={c.name} onClick={() => onPick(c.value)}>{c.word}</button>
      ))}
    </div>
  );
}

export function RoomChips({ rooms, value, onPick }: { rooms: readonly Group[]; value: string | null; onPick: (id: string) => void }) {
  return <Choices label="Which room?" className="clock-rooms" value={value} onPick={onPick} items={rooms.map((g) => ({ value: g.id, word: g.name }))} />;
}

export function DayChips({ days, onPick, once = true }: { days: readonly Weekday[]; onPick: (days: Weekday[]) => void; once?: boolean }) {
  const list = DAY_CHOICES.filter((c) => once || c.days.length);
  const at = list.findIndex((c) => sameDays(c.days, days));
  return (
    <>
      <Choices label="Which days?" className="clock-days" value={at < 0 ? null : at} onPick={(i) => onPick([...list[i]!.days])}
        items={list.map((c, i) => ({ value: i, word: c.word }))} />
      {at < 0 && <p className="clock-say">Now: {daysWords(days)}.</p>}
    </>
  );
}

/** − , the time, + . The time itself opens the number pad. */
export function BigStepper({ said, less, more, onLess, onMore, onType }: {
  said: string; less: string; more: string; onLess: () => void; onMore: () => void; onType?: () => void;
}) {
  return (
    <div className="clock-stepper">
      <button type="button" className="btn icon" aria-label={less} title={less} onClick={onLess}><Minus size={22} aria-hidden="true" /></button>
      {onType
        ? <button type="button" className="value clock-big num" aria-label={`${said}, type a time`} onClick={onType}>{said}</button>
        : <output className="clock-big clock-big-word">{said}</output>}
      <button type="button" className="btn icon" aria-label={more} title={more} onClick={onMore}><Plus size={22} aria-hidden="true" /></button>
    </div>
  );
}

/** Opens the number pad over the form; `set` hears every number sent. */
export type AskPad = (pad: { kind: PadKind; value: number; name: string; set: (n: number) => void }) => void;

/** A time of day, five minutes a press (the number opens the pad); a sun time, a quarter of an hour. */
export function TimeKeys({ time, name, askPad, onChange }: { time: TimeSpec; name: string; askPad: AskPad; onChange: (t: TimeSpec) => void }) {
  if (time.at === 'clock') {
    const move = (by: number) => onChange({ at: 'clock', time: shiftTime(time.time, by) });
    return (
      <BigStepper said={clockText(time.time)} less="5 minutes earlier" more="5 minutes later" onLess={() => move(-5)} onMore={() => move(5)}
        onType={() => askPad({ kind: 'time', value: toMinutes(time.time), name, set: (n) => onChange({ at: 'clock', time: fromMinutes(n) }) })} />
    );
  }
  const move = (by: number) => onChange({ at: time.at, offsetMin: movedOffset(time.offsetMin, by) });
  return (
    <BigStepper said={time.offsetMin === 0 ? `At ${time.at}` : sunWords(time.at, time.offsetMin)} less="15 minutes earlier" more="15 minutes later"
      onLess={() => move(-OFFSET_STEP)} onMore={() => move(OFFSET_STEP)} />
  );
}

/** The rows of what is set: press one to change it, or switch it off where it stands. */
export function AutomationRows({ items, states, onOpen, label }: {
  items: readonly Automation[]; states: readonly AutomationState[]; onOpen: (a: Automation) => void; label: string;
}) {
  const store = useAppStore();
  const home = useApp((s) => s.home)!;
  const zones = useApp((s) => s.prefs.zones);
  const fixtures = useApp((s) => s.layout.fixtures);
  return (
    <ul className="clock-rows" aria-label={label}>
      {items.map((a) => {
        const state = states.find((s) => s.id === a.id);
        const Icon = KIND_ICON[a.kind];
        const title = rowTitle(a, home), sub = rowSub(a, home, zones, fixtures);
        const running = state ? runningWords(a, state, home, zones, fixtures) : null;
        return (
          <li key={a.id} className="clock-row" data-off={!a.enabled || undefined} data-testid={`clock-row-${a.id}`}>
            <button type="button" className="btn clock-row-open" aria-label={`Change ${title}, ${sub}`} onClick={() => onOpen(a)}>
              <span className="clock-sign"><Icon size={22} aria-hidden="true" /></span>
              <span className="clock-row-text">
                <span className="clock-row-name">{title}</span>
                <span className="clock-row-sub">{sub}</span>
                {running && <span className="clock-row-sub">{running}</span>}
              </span>
            </button>
            <button type="button" className="switch" role="switch" aria-checked={a.enabled} aria-label={`${title}, ${sub}`}
              onClick={() => void store.automations.save({ ...a, enabled: !a.enabled })} />
            {state?.lastError && <p className="clock-bad" role="status">{state.lastError}</p>}
          </li>
        );
      })}
    </ul>
  );
}
