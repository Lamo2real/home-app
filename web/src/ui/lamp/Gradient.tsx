/**
 * Stripes: two to five colours on one lamp at once (docs/LOOK.md "The lamp panel", CONTRACT.md "v1.29"). Press a dot,
 * then a colour. Every change goes to the lamp at once; nothing is sent until something is changed.
 */
import { Minus, Plus } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import type { GradientMode, XY } from '../../../../shared/contract';
import { fewerPoints, morePoints, mostPoints, MIN_POINTS, startPoints, STRIPE_WORDS, stripeCss } from '../../lib/gradient';
import { nearestBead } from '../look/words';
import { ColourBeads } from '../parts/ColourBeads';
import { PageHead } from './PageHead';

export type StripesProps = {
  name: string;
  /** What the lamp shows now, if it shows stripes. */
  points?: readonly XY[];
  /** The lamp's one colour, to begin with when it has no stripes. */
  own?: XY | null;
  mode: GradientMode;
  /** The kinds of stripes this lamp can do. */
  modes: readonly GradientMode[];
  maxPoints: number;
  disabled?: boolean;
  onChange: (points: XY[], mode: GradientMode) => void;
  /** "Back to white": the stripes end. */
  onWhite: (kelvin: number) => void;
  onBack: () => void;
};

export function Stripes({ name, points: now, own, mode, modes, maxPoints, disabled, onChange, onWhite, onBack }: StripesProps) {
  const [chosen, setChosen] = useState(0);
  const points = startPoints(now, own, maxPoints);
  const at = Math.min(chosen, points.length - 1);
  const most = mostPoints(maxPoints);
  const running = !!now && now.length >= MIN_POINTS;
  return (
    <>
      <PageHead title="Stripes" name={name} onBack={onBack} />
      <p className="light-why">Press a dot, then a colour.</p>
      <div className="stripe-bar" data-on={running || undefined} style={{ ['--stripes' as string]: stripeCss(points, mode) } as CSSProperties}>
        {points.map((p, i) => (
          <button
            key={i} type="button" className="stripe-dot" aria-pressed={i === at} disabled={disabled}
            aria-label={`Colour ${i + 1}, ${nearestBead(p).name}`} onClick={() => setChosen(i)}
          >
            <span style={{ background: stripeCss([p], mode) }} aria-hidden="true">{i + 1}</span>
          </button>
        ))}
      </div>
      <div className="lamp-pair">
        <button type="button" className="btn" disabled={disabled || points.length >= most} onClick={() => { onChange(morePoints(points, maxPoints), mode); setChosen(points.length); }}>
          <Plus size={18} aria-hidden="true" /> One more
        </button>
        <button type="button" className="btn" disabled={disabled || points.length <= MIN_POINTS} onClick={() => onChange(fewerPoints(points, at), mode)}>
          <Minus size={18} aria-hidden="true" /> One less
        </button>
      </div>
      {points.length >= most && <p className="light-why">{most} colours is the most.</p>}
      {points.length <= MIN_POINTS && <p className="light-why">{MIN_POINTS} colours is the least.</p>}
      <ColourBeads value={points[at]} disabled={disabled} onPick={(xy) => onChange(points.map((p, i) => (i === at ? xy : p)), mode)} onWhite={onWhite} />
      <div className="stripe-styles" role="group" aria-label="Kind of stripes">
        {STRIPE_WORDS.filter(([m]) => modes.includes(m)).map(([m, word]) => (
          <button key={m} type="button" className="chip stripe-style" aria-pressed={running && m === mode} disabled={disabled} onClick={() => onChange(points, m)}>
            <span className="stripe-mini" style={{ background: stripeCss(points, m) }} aria-hidden="true" />
            <span>{word}</span>
          </button>
        ))}
      </div>
    </>
  );
}
