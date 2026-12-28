/** Eight colours with their names, any colour, and back to white (docs/LOOK.md "The parts"). Content only, no plate. */
import { Lightbulb, Palette } from 'lucide-react';
import { useId, useState } from 'react';
import type { XY } from '../../../../shared/contract';
import { ColourWheel } from '../lamp/ColourWheel';
import { BEADS, isBead } from '../look/words';
import { Opal, useGlow } from './lamp';

/** What "Back to white" asks for. */
export const WHITE_KELVIN = 2700;

export type ColourBeadsProps = {
  /** The colour shown now: its bead is marked. */
  value?: XY | null;
  disabled?: boolean;
  /** The line under them; when disabled, the reason (`WHITE_ONLY`). */
  why?: string | null;
  onPick: (xy: XY) => void;
  /** The wheel being dragged, when that is not asked for as a press of a bead is; `onDragEnd` when the hand lets go. */
  onDrag?: (xy: XY) => void;
  onDragEnd?: () => void;
  onWhite: (kelvin: number) => void;
};

export function ColourBeads({ value, disabled, why, onPick, onDrag, onDragEnd, onWhite }: ColourBeadsProps) {
  const glow = useGlow();
  const [any, setAny] = useState(false);
  const id = useId();
  return (
    <div className="colours">
      <div className="colour-beads" role="group" aria-label="Colour" aria-describedby={why ? id : undefined}>
        {BEADS.map(({ name, xy }) => (
          <button type="button" key={name} className="colour-bead" aria-pressed={isBead(value, xy)} disabled={disabled} onClick={() => onPick(xy)}>
            <Opal on glow={glow({ xy, brightness: 45 })} />
            <span>{name}</span>
          </button>
        ))}
      </div>
      <div className="colour-more">
        <button type="button" className="btn" aria-expanded={any} disabled={disabled} onClick={() => setAny(!any)}>
          <Palette size={18} aria-hidden="true" /> Any colour
        </button>
        <button type="button" className="btn" disabled={disabled} onClick={() => onWhite(WHITE_KELVIN)}>
          <Lightbulb size={18} aria-hidden="true" /> Back to white
        </button>
      </div>
      {any && !disabled && <ColourWheel value={value ?? null} onPick={onDrag ?? onPick} onDone={onDragEnd} />}
      {why && <p className="light-why" id={id}>{why}</p>}
    </div>
  );
}
