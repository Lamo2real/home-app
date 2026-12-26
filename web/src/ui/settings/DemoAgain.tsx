/** Settings → My lights in the demo: what this device keeps of it, and the key to begin anew (docs/GETTING-STARTED.md "The demo"). */
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import type { DemoProvider } from '../../providers/demo';
import { playSound } from '../../lib/sound';
import { useAppStore } from '../context';
import { ConfirmDialog } from './ConfirmDialog';

export function DemoAgain() {
  const store = useAppStore();
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const again = async () => {
    (store.provider as unknown as DemoProvider).startAgain();
    store.setPlanSelection(null);
    await store.boot();
    setAsking(false);
    setDone(true);
    playSound('success');
  };
  return (
    <div className="set-card-inner demo-again">
      <p className="set-help">The scenes you make and what you change on the plan stay on this device.</p>
      <div className="set-actions">
        <button className="btn" onClick={() => { setDone(false); setAsking(true); }}><RotateCcw size={18} aria-hidden="true" /> Start the demo again…</button>
      </div>
      {done && <p className="set-help" role="status">Done. The demo is new again.</p>}
      {asking && (
        <ConfirmDialog title="Start the demo again?" confirmLabel="Yes, start again" cancelLabel="Keep my things" onCancel={() => setAsking(false)} onConfirm={() => void again()}>
          <p>The scenes you made and your changes on the plan go away. You can’t get them back.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
