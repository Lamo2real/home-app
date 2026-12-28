/** Folders for scenes (docs/MODES.md "Folders", D14): keys to show one, New folder, and renaming or taking one away. */
import { FolderPen, FolderPlus, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { SceneFolder } from '../../../../shared/contract';
import { PREFS_LIMITS } from '../../../../shared/contract';
import { newFolderId } from '../../lib/modes';
import { Sheet } from './Sheet';

/** A name and one key: what New folder and Change folder ask. */
export function FolderName({ initial = '', label, onSave }: { initial?: string; label: string; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial);
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); };
  return (
    <form className="scene-folder-form" onSubmit={submit}>
      <input className="input" aria-label="Folder name" placeholder="Folder name" value={name} maxLength={PREFS_LIMITS.nameMax} autoFocus onChange={(e) => setName(e.target.value)} />
      <button type="submit" className="btn primary" disabled={!name.trim()}>{label}</button>
    </form>
  );
}

export function Folders({ folders, picked, onPick, onSave, onRemove }: {
  folders: SceneFolder[]; picked: string | null; onPick: (id: string | null) => void;
  onSave: (folder: SceneFolder) => void; onRemove: (folder: SceneFolder) => void;
}) {
  const [sheet, setSheet] = useState<'new' | 'change' | null>(null);
  const one = folders.find((f) => f.id === picked);
  return (
    <div className="scene-folders" role="group" aria-label="Folders">
      <button type="button" className="chip" aria-pressed={!one} onClick={() => onPick(null)}>All</button>
      {folders.map((f) => <button type="button" key={f.id} className="chip" aria-pressed={f.id === picked} onClick={() => onPick(f.id)}>{f.name}</button>)}
      <button type="button" className="btn" onClick={() => setSheet('new')}><FolderPlus size={18} aria-hidden="true" /> New folder</button>
      {one && <button type="button" className="btn" onClick={() => setSheet('change')}><FolderPen size={18} aria-hidden="true" /> Change folder</button>}
      {sheet === 'new' && (
        <Sheet title="New folder" onClose={() => setSheet(null)}>
          <p className="scene-sheet-text">A folder holds scenes you like together. Press More on a scene to put it in.</p>
          <FolderName label="Make folder" onSave={(name) => { const id = newFolderId(); onSave({ id, name, sceneIds: [] }); onPick(id); setSheet(null); }} />
        </Sheet>
      )}
      {sheet === 'change' && one && (
        <Sheet title="Change folder" onClose={() => setSheet(null)}>
          <FolderName initial={one.name} label="Save" onSave={(name) => { onSave({ ...one, name }); setSheet(null); }} />
          <button type="button" className="btn danger" onClick={() => { onRemove(one); onPick(null); setSheet(null); }}><Trash2 size={18} aria-hidden="true" /> Delete folder</button>
          <p className="scene-sheet-text">Its scenes stay.</p>
        </Sheet>
      )}
    </div>
  );
}
