/** "Made in the Hue app": switched and deleted here, never changed (docs/AUTOMATIONS.md). */
import { Smartphone, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { BridgeAutomation } from '../../../../shared/contract';
import { useApp, useAppStore } from '../context';
import { ConfirmDialog } from '../settings/ConfirmDialog';

export function BridgeList() {
  const store = useAppStore();
  const bridge = useApp((s) => s.automations?.bridge);
  const [asking, setAsking] = useState<BridgeAutomation | null>(null);
  if (!bridge?.length) return null;
  return (
    <section className="clock-bridge" aria-label="Made in the Hue app">
      <h2 className="section-title">Made in the Hue app</h2>
      <ul className="clock-rows" aria-label="Made in the Hue app">
        {bridge.map((b) => (
          <li key={b.id} className="clock-row clock-row-hue" data-off={!b.enabled || undefined}>
            <span className="clock-row-open clock-row-plain">
              <span className="clock-sign"><Smartphone size={22} aria-hidden="true" /></span>
              <span className="clock-row-text"><span className="clock-row-name">{b.name}</span></span>
            </span>
            <button type="button" className="switch" role="switch" aria-checked={b.enabled} aria-label={b.name}
              onClick={() => void store.automations.setBridge(b.id, !b.enabled)} />
            <button type="button" className="btn ghost danger clock-row-delete" aria-label={`Delete ${b.name}`} onClick={() => setAsking(b)}>
              <Trash2 size={18} aria-hidden="true" /> Delete
            </button>
          </li>
        ))}
      </ul>
      {asking && (
        <ConfirmDialog title={`Delete “${asking.name}”?`} confirmLabel="Yes, delete it" cancelLabel="Keep it"
          onCancel={() => setAsking(null)}
          onConfirm={() => { const { id } = asking; setAsking(null); void store.automations.removeBridge(id); }}>
          It is deleted from the Hue app too. Lumen can’t bring it back.
        </ConfirmDialog>
      )}
    </section>
  );
}
