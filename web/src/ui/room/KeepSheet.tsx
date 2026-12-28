/**
 * "Keep this as a button" (docs/SHORTCUTS.md): a preview, its name, Save, Put on my phone. Content only: it takes the
 * place of what is in the plate it was opened from.
 * `groupId`: a new button from this room's or group's light now. `action`: a new button that does that (a scene).
 * `shortcutId`: change that button (Show on Home too).
 */
import { Check, ChevronLeft, Share, Smartphone, SquarePlus, SquareArrowOutUpRight } from 'lucide-react';
import { useId, useState } from 'react';
import type { GroupId, Shortcut, ShortcutAction } from '../../../../shared/contract';
import { PREFS_LIMITS } from '../../../../shared/contract';
import { askedKelvin, isFixed } from '../../lib/buttons';
import { kelvinToContractMirek } from '../../lib/color';
import { removeShortcut, saveShortcut } from '../../lib/prefs';
import { actionFromGroup, newShortcutId, shortcutById, shortcutName, shortcutPath } from '../../lib/shortcuts';
import { useApp, useAppStore } from '../context';
import { TileFace } from '../home/TileFace';
import { dropUndoNote, noteUndo } from '../undo-note';

export type KeepSheetProps = {
  /** Back, and after Save. */
  onClose: () => void;
  onSaved?: () => void;
} & ({ groupId: GroupId; shortcutId?: undefined; action?: undefined } | { shortcutId: string; groupId?: undefined; action?: undefined }
  | { action: ShortcutAction; groupId?: undefined; shortcutId?: undefined });

export function KeepSheet({ onClose, onSaved, groupId, shortcutId, action: given }: KeepSheetProps) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const pending = useApp((s) => s.pending);
  const scenes = store.scenes;
  const id = useId();
  const saved = shortcutId ? shortcutById(prefs.shortcuts, shortcutId) : undefined;
  const context = home ? { home, zones: prefs.zones, scenes } : null;
  const action = saved?.action ?? given ?? (home && groupId
    ? actionFromGroup(home, prefs.zones, groupId, Object.fromEntries(Object.entries(pending).map(([k, p]) => [k, p.target])))
    : null);
  // Lamps that stop short of the Kelvin asked for still keep the number that was asked.
  const asked = groupId ? askedKelvin(groupId) : null;
  if (asked && action?.type === 'set' && action.kelvin !== undefined
    && Math.abs(kelvinToContractMirek(action.kelvin) - kelvinToContractMirek(asked)) <= 60) action.kelvin = asked;
  const [typed, setTyped] = useState<string | null>(null);
  const [pinned, setPinned] = useState<boolean | null>(null);
  const [phone, setPhone] = useState(false);
  if (!context || !action) return <p className="light-why" role="status">There are no lamps here to keep.</p>;
  const name = typed ?? saved?.name ?? shortcutName(action, context);
  const onHome = pinned ?? saved?.pinned ?? true;
  const full = !saved && prefs.shortcuts.length >= PREFS_LIMITS.shortcuts;
  const button: Shortcut = { id: saved?.id ?? '', name: name.trim() || ' ', pinned: onHome, action };

  const save = () => {
    if (full || !name.trim()) return;
    const made: Shortcut = { id: saved?.id ?? newShortcutId(), name: name.trim(), pinned: onHome, action };
    void store.prefs.edit(saveShortcut(made)).then((ok) => { if (!ok) dropUndoNote(); });
    noteUndo(saved ? 'Button changed.' : 'Button saved.', () => {
      void store.prefs.edit(saved ? saveShortcut(saved) : removeShortcut(made.id));
    });
    onSaved?.();
    onClose();
  };

  return (
    <div className="keep-sheet">
      <div className="sheet-head">
        <button type="button" className="btn icon" onClick={onClose} aria-label="Back" title="Back"><ChevronLeft size={22} aria-hidden="true" /></button>
        <h3 className="sheet-title">{saved ? 'Change this button' : given ? 'Make a button' : 'Keep this as a button'}</h3>
      </div>
      <div className="keep-preview plate"><TileFace button={button} context={context} /></div>
      <form className="keep-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="keep-label" htmlFor={`${id}-name`}>Name</label>
        <input id={`${id}-name`} className="input" value={name} maxLength={PREFS_LIMITS.nameMax} enterKeyHint="done" autoComplete="off"
          onChange={(e) => setTyped(e.target.value)} />
        {saved && !isFixed(saved.id) && (
          <div className="keep-show">
            <span>Show on Home</span>
            <button type="button" className="switch" role="switch" aria-checked={onHome} aria-label="Show on Home" onClick={() => setPinned(!onHome)} />
          </div>
        )}
        <button type="submit" className="btn primary large keep-save" disabled={full || !name.trim()} aria-describedby={full ? `${id}-full` : undefined}>
          <Check size={20} aria-hidden="true" /> Save
        </button>
        {full && <p className="light-why" id={`${id}-full`}>You have {PREFS_LIMITS.shortcuts} buttons. Delete one first.</p>}
      </form>
      {saved && (
        <>
          <button type="button" className="btn" aria-expanded={phone} onClick={() => setPhone(!phone)}>
            <Smartphone size={18} aria-hidden="true" /> Put on my phone
          </button>
          {phone && <PhoneSteps id={saved.id} />}
        </>
      )}
    </div>
  );
}

/** Three pictured steps: the button's own page as an icon on the phone's Home Screen. */
export function PhoneSteps({ id }: { id: string }) {
  return (
    <div className="phone-steps">
      <p>On your phone, open the button’s page:</p>
      <a className="btn" href={shortcutPath(id)}><SquareArrowOutUpRight size={18} aria-hidden="true" /> {location.host}{shortcutPath(id)}</a>
      <ol>
        <li><Share size={20} aria-hidden="true" /> Press Share.</li>
        <li><SquarePlus size={20} aria-hidden="true" /> Add to Home Screen.</li>
        <li><Check size={20} aria-hidden="true" /> Press Add.</li>
      </ol>
    </div>
  );
}
