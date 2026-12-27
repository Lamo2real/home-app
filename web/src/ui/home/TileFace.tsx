/** What a button's tile shows: its light's opal (or a scene's colour), its name and one line (docs/SHORTCUTS.md). */
import { Power } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Shortcut } from '../../../../shared/contract';
import { tileLine, tileName } from '../../lib/buttons';
import { kelvinToContractMirek } from '../../lib/color';
import { shortcutFacts, type ShortcutContext } from '../../lib/shortcuts';
import { Opal, useGlow } from '../parts/lamp';

export function TileFace({ button, context }: { button: Shortcut; context: ShortcutContext }) {
  const glow = useGlow();
  const facts = shortcutFacts(button.action, context);
  const swatch = facts.swatch ?? (button.action.type === 'hueScene' ? '#ffc98a' : undefined);
  const own = swatch ? ({ ['--g-core' as string]: swatch, ['--g-body' as string]: swatch, ['--g-halo' as string]: swatch } as CSSProperties)
    : glow({ xy: facts.xy, mirek: facts.kelvin ? kelvinToContractMirek(facts.kelvin) : undefined, brightness: facts.brightness ?? 100 });
  return (
    <>
      {facts.on ? <Opal on glow={own} /> : <span className="tile-off" aria-hidden="true"><Power size={18} /></span>}
      <span className="tile-name">{tileName(button, context)}</span>
      <span className="tile-line num">{tileLine(button, facts)}</span>
    </>
  );
}
