/**
 * The owner's buttons as tiles (docs/SHORTCUTS.md).
 * `home`: the row above the shelf of scenes, "My buttons": All lamps first, the pinned buttons, New button; keys 1 to 9
 * while Home is on the screen (`active`).
 * `scenes`: the Scenes page's section, with its own heading "My buttons": every button, New button, and Change / Done
 * with Change, Delete, Earlier and Later. It opens NewButton and KeepSheet itself, so a page only mounts it.
 */
import { ArrowLeft, ArrowRight, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Shortcut } from '../../../../shared/contract';
import { buttonShows, isFixed, ranWords } from '../../lib/buttons';
import { removeShortcut, saveShortcut } from '../../lib/prefs';
import { allShortcuts, type ShortcutContext } from '../../lib/shortcuts';
import { dialogOpenNow, typingNow, walkingNow } from '../../lib/activity';
import { useApp, useAppStore } from '../context';
import { useRoomSum } from '../parts/room';
import { KeepSheet } from '../room/KeepSheet';
import { NewButton } from '../room/NewButton';
import { SheetOver } from '../room/SheetOver';
import { awaitNote, noteUndo, undoNote } from '../undo-note';
import { AllSwitch } from './AllSwitch';
import { TileFace } from './TileFace';

export type ShortcutTilesProps = { where: 'home' | 'scenes'; active?: boolean; /** On a phone: under the scenes, in the sheet (CalmBar.tsx). */ grid?: boolean };

export function ShortcutTiles({ where, active = true, grid }: ShortcutTilesProps) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const prefsStatus = useApp((s) => s.prefsStatus);
  const scenes = store.scenes;
  // Once: a read that failed is tried again by its own tile, never round and round.
  useEffect(() => { if (store.get().prefsStatus !== 'ok') void store.prefs.load(); }, [store]);
  const kept = useId();
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const ids = useMemo(() => home?.lights.map((l) => l.id) ?? [], [home]);
  const views = useRoomSum(ids).views;

  const context: ShortcutContext | null = home ? { home, zones: prefs.zones, scenes } : null;
  // Never the two built in in place of the owner's own, which have not been read.
  const all = prefsStatus === 'ok' ? allShortcuts(prefs.shortcuts) : [];
  const shown = where === 'home' ? all.filter((s) => s.pinned) : all;

  /** Runs a button and says what it did. */
  const press = (s: Shortcut) => {
    if (!context) return;
    const words = ranWords(s, context);
    const at = Date.now();
    // Said once it is true, unless something newer has been said meanwhile.
    const said = awaitNote();
    void store.runShortcut(s.id).then((ok) => { if (ok && (undoNote()?.at ?? 0) <= at) noteUndo(words); }).finally(said);
  };

  // Home left: its sheets go with it.
  useEffect(() => { if (!active) { setAdding(false); setChanging(null); } }, [active]);

  // 1 to 9 run the first nine on Home, while no field, dialog, panel or walk has the keyboard.
  const run = useRef<(n: number) => boolean>(() => false);
  run.current = (n) => {
    const s = shown[n];
    if (!s) return false;
    press(s);
    return true;
  };
  useEffect(() => {
    if (where !== 'home' || !active) return;
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.defaultPrevented || !/^[1-9]$/.test(e.key)) return;
      if (typingNow() || walkingNow() || dialogOpenNow() || (e.target as Element | null)?.closest?.('.inspector, input, select, textarea')) return;
      if (run.current(Number(e.key) - 1)) e.preventDefault();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [where, active]);

  if (!context) return null;

  const tile = (s: Shortcut, i: number) => (
    <button type="button" key={s.id} className="tile" aria-pressed={buttonShows(s, views, context.home, context.zones, scenes)} onClick={() => press(s)}>
      {where === 'home' && i < 9 && <span className="tile-key num" aria-hidden="true">{i + 1}</span>}
      <TileFace button={s} context={context} />
    </button>
  );
  const newKey = (
    <button type="button" className="tile tile-new" onClick={() => setAdding(true)}>
      <Plus size={24} aria-hidden="true" />
      <span className="tile-name">New button</span>
    </button>
  );
  const retry = prefsStatus === 'unavailable' && (
    <button type="button" className="tile tile-new" onClick={() => void store.prefs.load()}>
      <RotateCcw size={22} aria-hidden="true" />
      <span className="tile-name">Try again</span>
      <span className="sr-only">: your buttons did not load</span>
    </button>
  );
  const sheets = (
    <>
      {adding && <NewButton onClose={() => setAdding(false)} />}
      {changing && (
        <SheetOver label="Change this button" onClose={() => setChanging(null)}>
          <KeepSheet shortcutId={changing} onClose={() => setChanging(null)} />
        </SheetOver>
      )}
    </>
  );

  if (where === 'home') {
    return (
      <>
        <div className={grid ? 'buttons-grid calm-buttons' : 'buttons-row plate near'} role="group" aria-label="My buttons">
          {!prefs.allSwitchHidden && <AllSwitch />}
          {shown.map(tile)}
          {retry}
          {newKey}
        </div>
        {sheets}
      </>
    );
  }

  const remove = (s: Shortcut) => {
    const before = prefs.shortcuts;
    void store.prefs.edit(removeShortcut(s.id));
    noteUndo('Button deleted.', () => { void store.prefs.edit((p) => ({ ...p, shortcuts: before })); });
  };
  /** One place earlier or later among all of them; the fixed ones are saved where they are moved. */
  const move = (s: Shortcut, by: 1 | -1) => {
    void store.prefs.edit((p) => {
      const list = allShortcuts(p.shortcuts);
      const at = list.findIndex((x) => x.id === s.id), to = at + by;
      if (at < 0 || to < 0 || to >= list.length) return p;
      const [item] = list.splice(at, 1);
      list.splice(to, 0, item!);
      return { ...p, shortcuts: list };
    });
  };

  return (
    <section className="section my-buttons" aria-labelledby="my-buttons-title">
      <h2 className="section-title" id="my-buttons-title">My buttons</h2>
      <div className="buttons-grid" data-editing={editing || undefined}>
        {shown.map((s, i) => (editing ? (
          <div className="tile-edit plate" key={s.id} role="group" aria-label={s.name}>
            <div className="tile-edit-face"><TileFace button={s} context={context} /></div>
            <div className="tile-edit-keys">
              <button type="button" className="btn" onClick={() => setChanging(s.id)}><Pencil size={18} aria-hidden="true" /> Change</button>
              <button type="button" className="btn danger" disabled={isFixed(s.id)} aria-describedby={isFixed(s.id) ? `${kept}-${s.id}` : undefined} onClick={() => remove(s)}>
                <Trash2 size={18} aria-hidden="true" /> Delete
              </button>
              <button type="button" className="btn" disabled={i === 0} onClick={() => move(s, -1)}><ArrowLeft size={18} aria-hidden="true" /> Earlier</button>
              <button type="button" className="btn" disabled={i === shown.length - 1} onClick={() => move(s, 1)}><ArrowRight size={18} aria-hidden="true" /> Later</button>
            </div>
            {isFixed(s.id) && <p className="light-why" id={`${kept}-${s.id}`}>This one is always here.</p>}
            <div className="keep-show">
              <span>Show on Home</span>
              <button type="button" className="switch" role="switch" aria-checked={s.pinned} aria-label={`Show ${s.name} on Home`}
                onClick={() => void store.prefs.edit(saveShortcut({ ...s, pinned: !s.pinned }))} />
            </div>
          </div>
        ) : tile(s, i)))}
        {retry}
        {newKey}
        <button type="button" className="tile tile-new" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          <Pencil size={22} aria-hidden="true" />
          <span className="tile-name">{editing ? 'Done' : 'Change'}</span>
        </button>
      </div>
      {sheets}
    </section>
  );
}
