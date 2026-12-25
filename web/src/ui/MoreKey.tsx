/**
 * Home on a phone held upright (docs/LOOK.md "Home"): the way out to the whole building is a key of its own, and the rest
 * is under one key, Tools, with a hand and a tour's arrow on it, so the 3D home keeps the screen. It opens a short list with everything they do; a tap
 * anywhere else, or Escape, closes it.
 */
import { Building2, Check, Hand, House, Play } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { useEscape } from './context';

type Do = { arranging: boolean; onArrange: () => void; onHome: () => void; /** The home tour, while there is one to take. */ onTour?: () => void };

/** `keyRef`: the Tools key itself; the keyboard comes back to it after the tour. `onBuilding`: only for a home with a building. */
export function MoreKey({ arranging, onArrange, onHome, onTour, onBuilding, keyRef: key }: Do & { onBuilding?: () => void; keyRef: RefObject<HTMLButtonElement | null> }) {
  const [open, setOpen] = useState(false);
  const close = () => { setOpen(false); key.current?.focus({ preventScroll: true }); };
  const pick = (go: () => void) => () => { close(); go(); };
  return (
    <>
      {/* While you move things, the way out is a key of its own. */}
      {arranging && (
        <button className="chip glass labelled" aria-pressed onClick={onArrange} title="Done arranging" aria-label="Done arranging">
          <Check size={20} strokeWidth={1.9} aria-hidden="true" /><span className="chip-text">Done</span>
        </button>
      )}
      {onBuilding && (
        <button className="chip glass labelled whole-building" onClick={onBuilding} aria-label="Outside: show the whole building" title="See it from outside">
          <Building2 size={20} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Outside</span>
        </button>
      )}
      <div className="more">
        <button ref={key} className="chip glass labelled more-key" aria-expanded={open} aria-label="Tools: move things, see it all, take a tour" title="Tools" onClick={() => setOpen(!open)}>
          <span className="more-signs" aria-hidden="true"><Hand size={20} strokeWidth={1.8} />{onTour && <Play size={18} strokeWidth={1.8} />}</span><span className="chip-text">Tools</span>
        </button>
        {open && <div className="tod-scrim" aria-hidden="true" onClick={close} />}
        {open && <MoreList {...{ arranging, onArrange, onHome, onTour, pick, close }} />}
      </div>
    </>
  );
}

function MoreList({ arranging, onArrange, onHome, onTour, pick, close }: Do & { pick: (go: () => void) => () => void; close: () => void }) {
  useEscape(close);
  const row = (Icon: typeof Hand, name: string, says: string, label: string, go: () => void) => (
    <button className="tod-row" aria-label={label} onClick={pick(go)}>
      <Icon className="tod-row-icon" size={22} strokeWidth={1.8} aria-hidden="true" />
      <span className="tod-row-text"><span className="tod-row-name">{name}</span><span className="tod-row-sub">{says}</span></span>
    </button>
  );
  return (
    <div className="tod-menu glass more-list" role="group" aria-label="Tools">
      {!arranging && row(Hand, 'Move things', 'Drag lamps and furniture', 'Arrange lamps and furniture', onArrange)}
      {row(House, 'All rooms', 'See your whole home', 'Show the whole home', onHome)}
      {onTour && row(Play, 'Tour', 'Lumen shows you round', 'Take a tour of your home', onTour)}
    </div>
  );
}
