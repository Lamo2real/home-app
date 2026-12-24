/**
 * Home on a phone held upright (docs/LOOK.md "Home"): the keys for the view are one key, More, so the 3D home keeps the
 * screen. It opens a short list with everything they do; a tap anywhere else, or Escape, closes it.
 */
import { Building2, Check, Ellipsis, Hand, Maximize2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { useEscape } from './context';

type Do = { arranging: boolean; onArrange: () => void; onHome: () => void; /** Only for a home with a building. */ onBuilding?: () => void };

export function MoreKey({ arranging, onArrange, onHome, onBuilding }: Do) {
  const [open, setOpen] = useState(false);
  const key = useRef<HTMLButtonElement>(null);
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
      <div className="more">
        <button ref={key} className="chip glass labelled more-key" aria-expanded={open} aria-label="More: move things, see it all" title="More" onClick={() => setOpen(!open)}>
          <Ellipsis size={20} strokeWidth={2.2} aria-hidden="true" /><span className="chip-text">More</span>
        </button>
        {open && <div className="tod-scrim" aria-hidden="true" onClick={close} />}
        {open && <MoreList {...{ arranging, onArrange, onHome, onBuilding, pick, close }} />}
      </div>
    </>
  );
}

function MoreList({ arranging, onArrange, onHome, onBuilding, pick, close }: Do & { pick: (go: () => void) => () => void; close: () => void }) {
  useEscape(close);
  const row = (Icon: typeof Hand, name: string, says: string, label: string, go: () => void) => (
    <button className="tod-row" aria-label={label} onClick={pick(go)}>
      <Icon className="tod-row-icon" size={22} strokeWidth={1.8} aria-hidden="true" />
      <span className="tod-row-text"><span className="tod-row-name">{name}</span><span className="tod-row-sub">{says}</span></span>
    </button>
  );
  return (
    <div className="tod-menu glass more-list" role="group" aria-label="More">
      {!arranging && row(Hand, 'Move things', 'Drag lamps and furniture', 'Arrange lamps and furniture', onArrange)}
      {row(Maximize2, 'Whole home', 'See every room', 'Show the whole home', onHome)}
      {onBuilding && row(Building2, 'Whole building', 'See it from outside', 'Show the whole building', onBuilding)}
    </div>
  );
}
