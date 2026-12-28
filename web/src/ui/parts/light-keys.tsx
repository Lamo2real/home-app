/**
 * "How bright?" and "How warm?" (docs/LOOK.md "The parts"): four picture keys, then a slider and its number, which
 * opens the number pad. The room sheet, the lamp panel and several lamps at once use the same two blocks.
 */
import { CloudSun, Lightbulb, Pencil, Snowflake, Sun, SunDim } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Light, XY } from '../../../../shared/contract';
import { KELVIN_MAX, KELVIN_MIN, kelvinRange, kelvinToContractMirek } from '../../lib/color';
import { BRIGHT_KEYS, WARM_KEYS } from '../../lib/shortcuts';
import { warmthWord } from '../look/words';
import { Opal, useGlow } from './lamp';

export const WHITE_ONLY = 'These lamps only do white.';

/** The line under the warmth block, only when it is true. `one`: a single lamp's own panel. */
export function warmNote(lamps: readonly Pick<Light, 'supports' | 'mirekRange'>[], one = false): string | null {
  const whites = lamps.filter((l) => l.supports.ct);
  if (!whites.length) return lamps.length && !lamps.some((l) => l.supports.color) ? WHITE_ONLY : null;
  const stop = Math.max(...whites.map((l) => kelvinRange(l.mirekRange)[0]));
  if (stop <= KELVIN_MIN) return null;
  return one ? `This lamp goes down to ${stop} K.` : `Some lamps stop at ${stop} K.`;
}

export type BrightBlockProps = {
  /** 1..100. A room: the mean of its lamps that are on. */
  value: number;
  /** Nothing is on: no key is blue and the number says "Off". */
  off?: boolean;
  /** The lamps differ: no key is blue, the number shows the mean. */
  mixed?: boolean;
  /** The slider's name: "<room> brightness" in a room, "Brightness" on a lamp. */
  label?: string;
  /** The colour the slot fills with. */
  light?: { xy?: XY | null; mirek?: number | null };
  disabled?: boolean;
  /** The line under the block; when disabled, the reason. */
  why?: string | null;
  onKey: (percent: number) => void;
  /** The slider is being moved. */
  onSlide: (percent: number) => void;
  /** The number was pressed: show the number pad. */
  onType: () => void;
};

const BRIGHT_PICTURES: ReactNode[] = [
  <SunDim size={18} aria-hidden="true" />, <SunDim size={24} aria-hidden="true" />,
  <Sun size={22} aria-hidden="true" />, <Sun size={28} aria-hidden="true" />,
];

export function BrightBlock({ value, off, mixed, label = 'Brightness', light, disabled, why, onKey, onSlide, onType }: BrightBlockProps) {
  const glow = useGlow();
  const hand = useFollow();
  const id = useId();
  const level = Math.round(Math.min(100, Math.max(1, hand.at ?? value)));
  const dark = !!off && hand.at === null, varied = !!mixed && hand.at === null;
  const said = dark ? 'Off' : `${level} %`;
  return (
    <div className="light-set">
      <h3 className="light-set-title" id={`${id}-title`}>How bright?</h3>
      <div className="light-keys" role="group" aria-labelledby={`${id}-title`} aria-describedby={why ? `${id}-why` : undefined}>
        {BRIGHT_KEYS.map(([word, percent], i) => (
          <Key key={word} word={word} number={`${percent} %`} picture={BRIGHT_PICTURES[i]} disabled={disabled}
            pressed={!dark && !varied && Math.abs(level - percent) <= 1} onClick={() => { hand.drop(); onKey(percent); }} />
        ))}
      </div>
      <div className="light-slide">
        <input
          className="slider" type="range" min={1} max={100} step={1} value={level} aria-label={label} disabled={disabled} data-off={dark}
          style={{ ...glow({ xy: light?.xy, mirek: light?.mirek, brightness: level }), ['--v' as string]: ((level - 1) / 99) * 100 } as CSSProperties}
          onChange={(e) => { const b = Number(e.target.value); hand.follow(b); onSlide(b); }}
          onPointerUp={hand.release} onBlur={hand.drop}
        />
        <NumberWindow said={said} disabled={disabled} onClick={onType} />
      </div>
      {why && <p className="light-why" id={`${id}-why`}>{why}</p>}
    </div>
  );
}

export type WarmBlockProps = {
  /** The Kelvin shown, as asked. A room: the mean. */
  kelvin: number;
  /** The slider's ends: a lamp's own (`kelvinRange`), else 2000 to 6500. */
  range?: readonly [number, number];
  /** The lamps differ: no key is blue. */
  mixed?: boolean;
  /** It shows a colour, not a white: no key is blue and the number says "Colour". */
  colour?: boolean;
  disabled?: boolean;
  /** The line under the block (`warmNote`); when disabled, the reason. */
  why?: string | null;
  onKey: (kelvin: number) => void;
  onSlide: (kelvin: number) => void;
  onType: () => void;
};

const WARM_PICTURES: ReactNode[] = [
  <Candle size={18} />, <Lightbulb size={18} aria-hidden="true" />, <CloudSun size={18} aria-hidden="true" />, <Snowflake size={18} aria-hidden="true" />,
];

export function WarmBlock({ kelvin, range = [KELVIN_MIN, KELVIN_MAX], mixed, colour, disabled, why, onKey, onSlide, onType }: WarmBlockProps) {
  const glow = useGlow();
  const hand = useFollow();
  const id = useId();
  const [min, max] = range;
  const shown = Math.round(hand.at ?? kelvin);
  const at = Math.min(max, Math.max(min, shown));
  const coloured = !!colour && hand.at === null, varied = !!mixed && hand.at === null;
  const white = (k: number) => glow({ mirek: kelvinToContractMirek(k), brightness: 60 });
  /** The slot shows what each place on it gives, from warm to cool. */
  const whites = useMemo(() => {
    const stops = [0, 1, 2, 3, 4, 5, 6].map((i) => (white(min + ((max - min) * i) / 6) as Record<string, string>)['--g-body']);
    return `linear-gradient(90deg, ${stops.join(', ')})`;
  }, [min, max, glow]);
  const words = coloured ? 'Colour' : `${warmthWord(shown)} white, ${shown} K`;
  return (
    <div className="light-set">
      <h3 className="light-set-title" id={`${id}-title`}>How warm?</h3>
      <div className="light-keys" role="group" aria-labelledby={`${id}-title`} aria-describedby={why ? `${id}-why` : undefined}>
        {WARM_KEYS.map(([word, k], i) => (
          <Key key={word} word={word} number={`${k} K`} picture={<Opal on glow={white(k)}>{WARM_PICTURES[i]}</Opal>} disabled={disabled}
            pressed={!coloured && !varied && Math.abs(shown - k) <= 50} onClick={() => { hand.drop(); onKey(k); }} />
        ))}
      </div>
      <div className="light-slide">
        <input
          className="slider" type="range" min={min} max={max} step={50} value={at} data-all="" aria-label="Colour temperature" aria-valuetext={words}
          disabled={disabled} style={{ ['--all' as string]: whites, ['--v' as string]: ((at - min) / Math.max(1, max - min)) * 100 } as CSSProperties}
          onChange={(e) => { const k = Number(e.target.value); hand.follow(k); onSlide(k); }}
          onPointerUp={hand.release} onBlur={hand.drop}
        />
        <NumberWindow said={coloured ? 'Colour' : `${shown} K`} disabled={disabled} onClick={onType} />
      </div>
      {why && <p className="light-why" id={`${id}-why`}>{why}</p>}
    </div>
  );
}

/** A slider follows the hand while it moves and for a moment after; then the lamps' own number stands again. */
function useFollow() {
  const [at, setAt] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const drop = () => { clearTimeout(timer.current); setAt(null); };
  return {
    at, drop,
    follow: (n: number) => { clearTimeout(timer.current); setAt(n); },
    release: () => { clearTimeout(timer.current); timer.current = setTimeout(() => setAt(null), 900); },
  };
}

function Key({ word, number, picture, pressed, disabled, onClick }: {
  word: string; number: string; picture: ReactNode; pressed: boolean; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className="chip light-key" aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      <span className="light-key-pic" aria-hidden="true">{picture}</span>
      <span className="light-key-word">{word}</span>{' '}
      <span className="light-key-num num">{number}</span>
    </button>
  );
}

function NumberWindow({ said, disabled, onClick }: { said: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="value light-value num" aria-label={`${said}, type a number`} disabled={disabled} onClick={onClick}>
      {said} <Pencil size={14} aria-hidden="true" />
    </button>
  );
}

/** The warm end of warmth: light like a candle's. */
export function Candle({ size = 24 }: { size?: number }) {
  return (
    <svg className="warm-end" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.5c2 2.2 2.6 3.4 2.6 4.6a2.6 2.6 0 0 1-5.2 0c0-1.2.6-2.4 2.6-4.6Z" fill="#f7b14d" /><path d="M12 9.7V12M8.5 12h7v9.5h-7zM6 21.5h12" />
    </svg>
  );
}
