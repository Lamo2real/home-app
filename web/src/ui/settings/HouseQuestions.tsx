/**
 * The two things only the person knows about their building (docs/BUILDING.md "Saving your place"): how many floors, as a
 * − / + stepper, and what colour its walls are, as swatches. Used when the place is saved and in Settings → My building.
 */
import { Check, HelpCircle, Minus, Plus } from 'lucide-react';
import { useId } from 'react';
import { HOUSE_COLOURS } from '../../lib/building';

export function Stepper({ label, value, min, max, words, onChange }: { label: string; value: number; min: number; max: number; words: string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="bset-stepper" role="group" aria-labelledby={id}>
      <span className="set-label" id={id}>{label}</span>
      <div className="bset-stepper-row">
        <button type="button" className="btn icon" aria-label={`${label}: one less`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={18} /></button>
        <output className="bset-value num" aria-live="polite">{words}</output>
        <button type="button" className="btn icon" aria-label={`${label}: one more`} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={18} /></button>
      </div>
    </div>
  );
}

/** `value`: a colour of HOUSE_COLOURS, null for "Not sure", undefined while nothing is picked. */
export function ColourPick({ value, onChange }: { value: string | null | undefined; onChange: (colour: string | null) => void }) {
  const id = useId();
  return (
    <div className="bset-colours" role="group" aria-labelledby={id}>
      <span className="set-label" id={id}>What colour is your building?</span>
      <div className="bset-swatches">
        {HOUSE_COLOURS.map((c) => (
          <button type="button" key={c.id} className="bset-swatch" aria-pressed={value === c.hex} onClick={() => onChange(c.hex)}>
            <span className="bset-chip" data-brick={c.brick || undefined} style={{ backgroundColor: c.hex }} aria-hidden="true">{value === c.hex && <Check size={18} />}</span>
            {c.label}
          </button>
        ))}
        <button type="button" className="bset-swatch" aria-pressed={value === null} onClick={() => onChange(null)}>
          <span className="bset-chip bset-chip-none" aria-hidden="true">{value === null ? <Check size={18} /> : <HelpCircle size={18} />}</span>
          Not sure
        </button>
      </div>
    </div>
  );
}
