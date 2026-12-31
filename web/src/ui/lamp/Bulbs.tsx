/**
 * The lamp panel's page for a lamp with several bulbs (docs/HUE.md "One lamp, several bulbs"): which are in it, and which
 * to add. For lamps the owner joined as one: the same, in their words, and Take apart.
 */
import { Eye, Lightbulb, Minus, Plus, Unlink2 } from 'lucide-react';
import type { Light } from '../../../../shared/contract';
import { MAX_BULBS, bulbsOf, joinedName, lampOf } from '../../lib/bulbs';
import { useApp, useAppStore } from '../context';
import { noteUndo } from '../undo-note';
import { PageHead } from './PageHead';

export function Bulbs({ fixtureId, light, blinking, onBlink, onBack }: {
  fixtureId: string; light: Light; blinking: boolean; onBlink: (id: string) => void; onBack: () => void;
}) {
  const store = useAppStore();
  const lights = useApp((s) => s.home?.lights);
  const fixtures = useApp((s) => s.layout.fixtures);
  const fixture = fixtures.find((f) => f.id === fixtureId);
  if (!fixture || !lights) return null;
  const ids = bulbsOf(fixture), joined = joinedName(fixture);
  const inside = ids.flatMap((id) => lights.filter((l) => l.id === id));
  // Those of another joined lamp stay out: taking one from there would break it unasked.
  const others = ids.length < MAX_BULBS ? lights.filter((l) => l.roomId !== null && l.roomId === light.roomId && !ids.includes(l.id) && !joinedName(lampOf(fixtures, l.id))) : [];
  const done = (ok: boolean, what: string) => { if (ok) noteUndo(what, () => { store.undoLayout(); }); };
  const takeOut = (b: Light) => {
    const ok = store.removeBulb(fixture.id, b.id);
    // The panel stays with the lamp, not with the bulb that left it.
    const stays = ids.find((id) => id !== b.id);
    if (ok && b.id === light.id && stays) store.select({ kind: 'light', id: stays });
    done(ok, `${b.name} is out of this lamp.`);
  };
  const apart = () => {
    done(store.partLamps(fixture.id), `${ids.length} lamps again.`);
    onBack();
  };
  const ask = joined ? 'Does another lamp belong to it?' : 'Is another bulb in the same lamp?';
  return (
    <>
      <PageHead title={joined ? 'Lamps in this one' : 'Bulbs in this lamp'} name={joined ?? light.name} onBack={onBack} />
      {joined && <button type="button" className="btn" onClick={apart}><Unlink2 size={18} aria-hidden="true" /> Take apart</button>}
      <ul className="bulb-list">
        {inside.map((b) => (
          <li key={b.id} className="bulb-row">
            <span className="bulb-name"><Lightbulb size={20} aria-hidden="true" /> {b.name}</span>
            <div className="lamp-pair">
              <button type="button" className="btn" disabled={!b.reachable || blinking} aria-label={`Blink ${b.name}`} onClick={() => onBlink(b.id)}>
                <Eye size={18} aria-hidden="true" /> Blink it
              </button>
              {ids.length > 1 && (
                <button type="button" className="btn" aria-label={`Take ${b.name} out`} onClick={() => takeOut(b)}>
                  <Minus size={18} aria-hidden="true" /> Take it out
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <div className="lamp-list" role="group" aria-label={ask}>
          <h3 className="light-set-title">{ask}</h3>
          {others.map((o) => (
            <button type="button" key={o.id} className="btn lamp-choice" onClick={() => done(store.addBulb(fixture.id, o.id), `${o.name} is now in this lamp.`)}>
              <Plus size={20} aria-hidden="true" /> <span>{o.name}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
