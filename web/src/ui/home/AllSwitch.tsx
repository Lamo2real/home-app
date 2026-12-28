/** "All lamps": one switch for every lamp of the home, first among the owner's buttons (docs/SHORTCUTS.md). */
import { changeWords } from '../../lib/buttons';
import { HOME_GROUP } from '../../lib/groups';
import { useApp, useAppStore, viewLight } from '../context';
import { noteUndo } from '../undo-note';

export function AllSwitch() {
  const store = useAppStore();
  const anyOn = useApp((s) => !!s.home?.lights.some((l) => { const v = viewLight(s, l.id); return !!v && v.light.reachable && v.shown.on; }));
  const lamps = useApp((s) => !!s.home?.lights.some((l) => l.reachable));
  return (
    <button type="button" className="tile tile-all" role="switch" aria-checked={anyOn} disabled={!lamps} onClick={() => {
      store.setRoomOn(HOME_GROUP, !anyOn);
      noteUndo(changeWords(null, { on: !anyOn }));
    }}>
      <span className="tile-name">All lamps</span>
      <span className="switch" data-on={anyOn} aria-hidden="true" />
    </button>
  );
}
