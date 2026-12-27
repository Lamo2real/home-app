/**
 * A device's software (docs/DEVICES.md "Software"): whether there is a new one, and the one key that asks the bridge to
 * put it in. It asks first. A device that says nothing about its software shows nothing.
 */
import { Download } from 'lucide-react';
import { useState } from 'react';
import type { Device } from '../../../../shared/contract';
import { ConfirmDialog } from '../settings/ConfirmDialog';

const SAY: Partial<Record<NonNullable<Device['update']>, string>> = {
  no_update: 'Up to date.',
  ready_to_install: 'New software is ready.',
  installing: 'Updating now. Keep it switched on.',
  update_pending: 'New software is on its way.',
};

export function Software({ device, busy, onUpdate }: { device: Device; busy: boolean; onUpdate: () => void }) {
  const [asking, setAsking] = useState(false);
  const words = device.update && SAY[device.update];
  if (!words) return null;
  return (
    <section className="device-part" aria-label="Software">
      <h3 className="device-h">Software</h3>
      <p role="status">{words}</p>
      {device.update === 'ready_to_install' && (
        <button className="btn large primary" disabled={busy} onClick={() => setAsking(true)}>
          <Download size={18} aria-hidden="true" /> Update
        </button>
      )}
      {asking && (
        <ConfirmDialog
          title={`Update ${device.name}?`}
          confirmLabel="Yes, update it"
          cancelLabel="Not now"
          onConfirm={() => { setAsking(false); onUpdate(); }}
          onCancel={() => setAsking(false)}
        >
          <p>It may stop working for a few minutes. Keep it switched on.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
