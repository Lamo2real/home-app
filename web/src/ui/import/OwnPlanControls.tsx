import { FileImage, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { forgetBackup, loadUnderlay, removeUnderlay, setUnderlayPrefs, useImportState } from '../../lib/import-store';
import { importApiFor, importErrorText } from '../../lib/layoutImport';
import { playSound } from '../../lib/sound';
import type { Store } from '../../state/store';
import { navigate } from '../context';

/**
 * "Use my own floor plan", and what it left behind: the plan picture under the Plan (on/off, how
 * strong, delete) and the old layout ("Undo / go back to my old layout"). In the Plan's panel and in
 * Settings → My home.
 */
export function OwnPlanControls({ store, compact }: { store: Store; compact?: boolean }) {
  const { image, prefs, backup } = useImportState();
  const api = useMemo(() => importApiFor(store.provider), [store]);
  const [error, setError] = useState<string | null>(null);
  const uid = useId();
  // The Plan loads the picture itself; Settings asks here.
  useEffect(() => { if (!compact) void loadUnderlay(api); }, [api, compact]);

  const goBack = () => {
    if (!backup) return;
    store.editLayout(() => ({ ...backup.layout, version: store.get().layout.version }));
    forgetBackup();
    playSound('success');
  };
  const remove = async () => {
    setError(null);
    try { await removeUnderlay(api); playSound('success'); } catch (e) { setError(importErrorText(e)); playSound('error'); }
  };

  return (
    <div className="own-plan" data-compact={compact || undefined}>
      <button className="btn own-plan-go" onClick={() => navigate('/plan/import')}><FileImage size={16} /> Use my own floor plan</button>
      {image && (
        <div className="own-plan-picture" role="group" aria-label="Plan picture">
          <div className="own-plan-row">
            <span id={`${uid}-show`}>Show my plan picture</span>
            <button className="switch" role="switch" aria-checked={prefs.visible} aria-labelledby={`${uid}-show`}
              onClick={() => { setUnderlayPrefs({ visible: !prefs.visible }); playSound('success'); }} />
          </div>
          <label className="own-plan-opacity">
            <span>How strong <span className="num">{prefs.opacity}%</span></span>
            <input className="slider" type="range" min={5} max={100} step={5} value={prefs.opacity} disabled={!prefs.visible}
              aria-label="How strong the plan picture is" onChange={(e) => setUnderlayPrefs({ opacity: Number(e.target.value) })} />
          </label>
          <button className="btn danger" onClick={() => void remove()}><Trash2 size={16} /> Delete the plan picture</button>
        </div>
      )}
      {backup && (
        <button className="btn" onClick={goBack}><Undo2 size={16} /> Undo / go back to my old layout</button>
      )}
      {error && <p className="notice warn" role="alert">{error}</p>}
    </div>
  );
}
