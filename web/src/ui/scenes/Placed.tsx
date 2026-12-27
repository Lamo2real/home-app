/**
 * Spread by place (docs/MODES.md, D21): two colours, mixed across the home by where each lamp stands on the floor plan,
 * from the left to the right or from a window to the wall (lib/spatial-scene.ts).
 */
import { Play, Star } from 'lucide-react';
import { useId, useState } from 'react';
import type { XY } from '../../../../shared/contract';
import type { Spread } from '../../lib/spatial-scene';
import { BEADS } from '../look/words';
import { Opal, useGlow } from '../parts/lamp';
import { Sheet } from './Sheet';

function Pick({ label, value, onPick }: { label: string; value: XY; onPick: (xy: XY) => void }) {
  const glow = useGlow();
  return (
    <div>
      <h3 className="scene-sheet-sub">{label}</h3>
      <div className="colour-beads" role="group" aria-label={label}>
        {BEADS.map(({ name, xy }) => (
          <button type="button" key={name} className="colour-bead" aria-pressed={xy === value} onClick={() => onPick(xy)}>
            <Opal on glow={glow({ xy, brightness: 45 })} />
            <span>{name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Placed({ why, onTry, onKeep, onClose }: {
  /** Why this way can't be used, or null. */
  why: (by: Spread) => string | null;
  onTry: (ends: [XY, XY], by: Spread) => void;
  onKeep: (ends: [XY, XY], by: Spread) => Promise<void>;
  onClose: () => void;
}) {
  const [a, setA] = useState<XY>(BEADS[1]!.xy);
  const [b, setB] = useState<XY>(BEADS[4]!.xy);
  const [by, setBy] = useState<Spread>(() => (why('across') && !why('window') ? 'window' : 'across'));
  const [busy, setBusy] = useState(false);
  const whyId = useId();
  const stop = why(by);
  const noWindow = why('window');
  return (
    <Sheet title="Spread by place" onClose={onClose}>
      <p className="scene-sheet-text">Two colours. Lamps in between get a mix of both.</p>
      <Pick label="First colour" value={a} onPick={setA} />
      <Pick label="Last colour" value={b} onPick={setB} />
      <div className="segmented scene-seg" role="group" aria-label="Which way">
        <button type="button" className="seg" aria-pressed={by === 'across'} onClick={() => setBy('across')}>Left to right</button>
        <button type="button" className="seg" aria-pressed={by === 'window'} disabled={!!noWindow} aria-describedby={noWindow ? whyId : undefined} onClick={() => setBy('window')}>Window to wall</button>
      </div>
      {(stop ?? noWindow) && <p className="light-why" id={whyId}>{stop ?? noWindow}</p>}
      <div className="scene-sheet-keys">
        <button type="button" className="btn" disabled={!!stop} onClick={() => onTry([a, b], by)}><Play size={18} aria-hidden="true" /> Try it</button>
        <button type="button" className="btn primary" disabled={!!stop || busy}
          onClick={async () => { setBusy(true); await onKeep([a, b], by); setBusy(false); }}><Star size={18} aria-hidden="true" /> Keep it</button>
      </div>
    </Sheet>
  );
}
