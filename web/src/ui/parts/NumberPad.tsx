/**
 * Type a number exactly (docs/LOOK.md "The parts"): it takes the place of what is in the panel or sheet it was opened
 * from. It draws no plate of its own. A computer's keys type too; Return is Done, Esc goes back without sending.
 */
import { ChevronLeft, Delete } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { XY } from '../../../../shared/contract';
import { KELVIN_MAX, KELVIN_MIN, kelvinToContractMirek } from '../../lib/color';
import { warmthWord } from '../look/words';
import { Opal, useGlow } from './lamp';

/** `bright`: percent. `warm`: Kelvin. `minutes`: a timer. `time`: a time of day, as minutes after midnight. */
export type PadKind = 'bright' | 'warm' | 'minutes' | 'time';

type Pad = {
  title: string; min: number; max: number; step: number; digits: number;
  show: (n: number) => string;
  line: (min: number, max: number) => string;
  edge: (n: number, low: boolean) => string;
};

const clock = (n: number) => `${String(Math.floor(n / 100)).padStart(2, '0')}:${String(n % 100).padStart(2, '0')}`;
const hhmm = (minutes: number) => Math.floor(minutes / 60) * 100 + (minutes % 60);

const PADS: Record<PadKind, Pad> = {
  bright: {
    title: 'How bright, exactly?', min: 1, max: 100, step: 5, digits: 3, show: (n) => `${n} %`,
    line: (a, b) => `From ${a} to ${b}.`, edge: (n, low) => `${n} % is the ${low ? 'lowest' : 'brightest'}.`,
  },
  warm: {
    title: 'How warm, exactly?', min: KELVIN_MIN, max: KELVIN_MAX, step: 100, digits: 4, show: (n) => `${n} K`,
    line: (a, b) => `From ${a} (orange) to ${b} (blue-white).`, edge: (n, low) => `${n} K is the ${low ? 'warmest' : 'coolest'}.`,
  },
  minutes: {
    title: 'How many minutes?', min: 1, max: 720, step: 5, digits: 3, show: (n) => `${n} min`,
    line: (a, b) => `From ${a} to ${b} minutes.`, edge: (n, low) => (low ? `${n} minute is the shortest.` : `${n} minutes is the longest.`),
  },
  time: {
    title: 'What time?', min: 0, max: 1439, step: 5, digits: 4, show: (n) => clock(hhmm(n)),
    line: () => 'Type 7 for 07:00, or 730 for 07:30.', edge: (n) => `There is no such time. This is ${clock(hhmm(n))}.`,
  },
};

/** One or two digits of a time are the hour alone ("7" is 07:00, "21" is 21:00); three or four are hmm and hhmm. */
const asClock = (typed: string) => Number(typed) * (typed.length <= 2 ? 100 : 1);

/** What typed digits come to, and what to say when they are past an end: the nearest end is what is sent. */
export function padValue(kind: PadKind, typed: string, range?: readonly [number, number]): { value: number; said: string | null } {
  const pad = PADS[kind], [min, max] = range ?? [pad.min, pad.max];
  const n = Number(typed);
  if (kind === 'time') {
    const t = asClock(typed);
    const value = Math.min(23, Math.floor(t / 100)) * 60 + Math.min(59, t % 100);
    return { value, said: hhmm(value) === t ? null : pad.edge(value, false) };
  }
  const value = Math.min(max, Math.max(min, n));
  return { value, said: value === n ? null : pad.edge(value, n < min) };
}

const brightWord = (p: number) => (p <= 20 ? 'Tiny' : p <= 55 ? 'Low' : p <= 85 ? 'Bright' : 'Full');

export type NumberPadProps = {
  kind: PadKind;
  /** The number now: percent, Kelvin, minutes, or minutes after midnight. */
  value: number;
  /** The room or lamp. */
  name: string;
  /** Its light, for the lamp glass beside the number. */
  light?: { xy?: XY | null; mirek?: number | null; brightness?: number };
  /** A lamp's own ends, instead of the usual ones. */
  range?: readonly [number, number];
  /** The − and + keys: change the lamps at once. */
  onStep: (value: number) => void;
  /** Done or Return: send it. A lamp's number left as it was is not sent; a timer's or a time's is. */
  onDone: (value: number) => void;
  /** Leave the pad (also after Done, unless there is something to say first). */
  onBack: () => void;
};

export function NumberPad({ kind, value, name, light, range, onStep, onDone, onBack }: NumberPadProps) {
  const pad = PADS[kind], [min, max] = range ?? [pad.min, pad.max];
  const glow = useGlow();
  const [base, setBase] = useState(Math.round(value));
  /** The digits typed so far; null until the first one, '' after all are erased. */
  const [typed, setTyped] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const now = typed ? padValue(kind, typed, range).value : base;
  const big = typed === null ? pad.show(base) : typed === '' ? '–' : kind === 'time' ? clock(asClock(typed)) : pad.show(Number(typed));

  const press = (d: string) => { setSaid(null); setTyped((t) => ((t ?? '').length >= pad.digits ? t : (t ?? '') + d)); };
  // A time untouched is cleared whole: its digits cut short would read as another hour.
  const erase = () => { setSaid(null); setTyped((t) => (t ?? (kind === 'time' ? '' : String(base))).slice(0, -1)); };
  const step = (dir: 1 | -1) => {
    const to = now + dir * pad.step;
    const next = kind === 'time' ? (to + 1440) % 1440 : Math.min(max, Math.max(min, to));
    setBase(next); setTyped(null); setSaid(null); onStep(next);
  };
  const done = () => {
    if (typed) {
      const got = padValue(kind, typed, range);
      onDone(got.value);
      // Past an end: the pad stays, so the sentence can be read.
      if (got.said) { setBase(got.value); setTyped(null); setSaid(got.said); return; }
    } else if (typed === null && !said && (kind === 'minutes' || kind === 'time')) onDone(base);
    onBack();
  };

  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest('input, textarea, select, [contenteditable="true"]')) return;
    // Return on a key reached with Tab presses that key.
    if (e.key === 'Enter' && t && root.current?.contains(t) && t.closest('button')) return;
    const act = /^[0-9]$/.test(e.key) ? () => press(e.key)
      : e.key === 'Backspace' ? erase : e.key === 'Enter' ? done : e.key === 'Escape' ? onBack
        : e.key === 'ArrowLeft' || e.key === 'ArrowRight' ? () => {} : null;
    if (!act) return;
    // The panel's own Esc and arrow keys wait while the pad is up.
    e.preventDefault();
    e.stopImmediatePropagation();
    act();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);

  const own = kind === 'warm' ? glow({ mirek: kelvinToContractMirek(now), brightness: light?.brightness ?? 60 })
    : kind === 'bright' ? glow({ xy: light?.xy, mirek: light?.mirek, brightness: now }) : null;
  return (
    // A mouse press takes no keyboard place, so Return stays Done after a click.
    <div className="number-pad" ref={root} tabIndex={-1} onMouseDown={(e) => e.preventDefault()}>
      <div className="number-head">
        <button type="button" className="btn icon" onClick={onBack} aria-label="Back" title="Back"><ChevronLeft size={22} aria-hidden="true" /></button>
        <div>
          <h3 className="number-title">{pad.title}</h3>
          <p className="number-name">{name}</p>
        </div>
      </div>
      <div className="number-value">
        {own && <Opal on glow={own} />}
        <output className="number-big num">{big}</output>
        {own && <span className="number-word">{kind === 'warm' ? `${warmthWord(now)} white` : brightWord(now)}</span>}
      </div>
      <p className="number-line" role="status">{said ? <strong>{said}</strong> : pad.line(min, max)}</p>
      <div className="number-steps">
        <button type="button" className="btn" onClick={() => step(-1)}>− {pad.step}</button>
        <button type="button" className="btn" onClick={() => step(1)}>+ {pad.step}</button>
      </div>
      <div className="number-keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button type="button" key={d} className="btn" onClick={() => press(d)}>{d}</button>)}
        <button type="button" className="btn number-erase" onClick={erase}><Delete size={18} aria-hidden="true" /> Erase</button>
        <button type="button" className="btn" onClick={() => press('0')}>0</button>
        <button type="button" className="btn primary" onClick={done}>Done</button>
      </div>
    </div>
  );
}
