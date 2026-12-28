/** What "More" on a scene's card offers (docs/MODES.md "More"): every key has its word; what it can't do says why. */
import { ArrowDown, ArrowUp, Check, Copy, FolderInput, Pencil, RotateCcw, Send, Shuffle, SquarePlus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import type { AppScene, SceneFolder } from '../../../../shared/contract';
import type { Group } from '../../lib/groups';
import { folderOf } from '../../lib/modes';
import { FolderName } from './Folders';
import { ShareLink } from './Share';
import { Sheet } from './Sheet';

export type SceneMenuProps = {
  scene: AppScene;
  /** A ready-made one that was changed: it can be put back. */
  onReset?: () => void;
  onChange?: () => void;
  onDelete?: () => void;
  /** A one-press button that puts this scene on. */
  onButton: () => void;
  /** Absent: this card stands in no list that has an order (a search). */
  order?: { earlier: (() => void) | null; later: (() => void) | null };
  copyTo: Group[];
  onCopy: (group: Group) => void;
  folders: SceneFolder[];
  onMove: (folderId: string | null) => void;
  onNewFolder: (name: string) => void;
  onMix: (() => void) | null;
  link: string;
  onClose: () => void;
};

export function SceneMenu(p: SceneMenuProps) {
  const [step, setStep] = useState<'menu' | 'copy' | 'folder' | 'share'>('menu');
  const mixId = useId(), orderId = useId();
  const { scene, order } = p;
  const at = folderOf(p.folders, scene.id);
  const done = (run: () => void) => () => { p.onClose(); run(); };
  const atEnd = order && (!order.earlier && !order.later ? 'It is the only one here.' : !order.earlier ? 'It is the first one.' : !order.later ? 'It is the last one.' : null);
  const title = step === 'copy' ? `Copy ${scene.name} to…` : step === 'folder' ? `Move ${scene.name} to…` : step === 'share' ? `Share ${scene.name}` : scene.name;
  return (
    <Sheet title={title} onClose={p.onClose}>
      {step === 'menu' && (
        <>
          <div className="scene-menu">
            {p.onChange && <button type="button" className="btn" onClick={done(p.onChange)}><Pencil size={18} aria-hidden="true" /> Change</button>}
            {p.onReset && <button type="button" className="btn" onClick={done(p.onReset)}><RotateCcw size={18} aria-hidden="true" /> Reset</button>}
            <button type="button" className="btn" onClick={done(p.onButton)}><SquarePlus size={18} aria-hidden="true" /> Make a button</button>
            <button type="button" className="btn" disabled={!p.copyTo.length} onClick={() => setStep('copy')}><Copy size={18} aria-hidden="true" /> Copy to a room</button>
            <button type="button" className="btn" onClick={() => setStep('folder')}><FolderInput size={18} aria-hidden="true" /> Move to folder</button>
            {order && <button type="button" className="btn" disabled={!order.earlier} aria-describedby={atEnd ? orderId : undefined} onClick={order.earlier ? done(order.earlier) : undefined}><ArrowUp size={18} aria-hidden="true" /> Earlier</button>}
            {order && <button type="button" className="btn" disabled={!order.later} aria-describedby={atEnd ? orderId : undefined} onClick={order.later ? done(order.later) : undefined}><ArrowDown size={18} aria-hidden="true" /> Later</button>}
            <button type="button" className="btn" disabled={!p.onMix} aria-describedby={p.onMix ? undefined : mixId} onClick={p.onMix ? done(p.onMix) : undefined}><Shuffle size={18} aria-hidden="true" /> Mix it up</button>
            <button type="button" className="btn" onClick={() => setStep('share')}><Send size={18} aria-hidden="true" /> Share</button>
            {p.onDelete && <button type="button" className="btn danger" onClick={done(p.onDelete)}><Trash2 size={18} aria-hidden="true" /> Delete</button>}
          </div>
          {atEnd && <p className="light-why" id={orderId}>{atEnd}</p>}
          {!p.onMix && <p className="light-why" id={mixId}>Every lamp has the same light, so there is nothing to mix.</p>}
        </>
      )}
      {step === 'copy' && (
        <div className="scene-menu">
          {p.copyTo.map((g) => <button type="button" key={g.id} className="btn" onClick={done(() => p.onCopy(g))}>{g.name}</button>)}
        </div>
      )}
      {step === 'folder' && (
        <>
          <div className="scene-menu">
            <button type="button" className="btn" aria-pressed={!at} onClick={done(() => p.onMove(null))}>{!at && <Check size={18} aria-hidden="true" />} No folder</button>
            {p.folders.map((f) => (
              <button type="button" key={f.id} className="btn" aria-pressed={at?.id === f.id} onClick={done(() => p.onMove(f.id))}>{at?.id === f.id && <Check size={18} aria-hidden="true" />} {f.name}</button>
            ))}
          </div>
          <h3 className="scene-sheet-sub">Or a new folder</h3>
          <FolderName label="Make folder" onSave={(name) => { p.onClose(); p.onNewFolder(name); }} />
        </>
      )}
      {step === 'share' && <ShareLink name={scene.name} link={p.link} />}
    </Sheet>
  );
}
