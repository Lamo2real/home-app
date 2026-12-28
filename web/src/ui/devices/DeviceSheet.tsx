/**
 * One switch, sensor, lamp or the bridge (docs/DEVICES.md "The sheet"): its name, a sensor's on/off and how easily it
 * notices, a switch's buttons, its software, what it is, and Remove. Never whether a sensor sees movement.
 */
import { BatteryFull, BatteryLow, BatteryWarning, Trash2, WifiOff, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Device } from '../../../../shared/contract';
import { useApp, useAppStore } from '../context';
import { ConfirmDialog, dialogKey, dialogOpener, FOCUSABLE, nextFocus } from '../settings/ConfirmDialog';
import { Software } from './Updates';
import { batteryWords, buttonWords, KIND, senses, silent } from './words';

/** A sheet over the app. While it asks "are you sure?", the keys are the question's. */
function Sheet({ labelledBy, onClose, children }: { labelledBy: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = dialogOpener();
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const what = dialogKey(e.key);
      if (!what || document.querySelector('[role="alertdialog"]')) return;
      if (what === 'cancel') { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      if (!box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const next = nextFocus(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (next < 0) return;
      e.preventDefault();
      items[next]!.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);
  return createPortal(
    <div className="confirm-backdrop device-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="confirm glass device-sheet" role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

const BATTERY = { normal: BatteryFull, low: BatteryLow, critical: BatteryWarning };

export function DeviceSheet({ device, onClose }: { device: Device; onClose: () => void }) {
  const store = useAppStore();
  const room = useApp((s) => s.home?.rooms.find((r) => r.id === device.roomId)?.name);
  const id = useId();
  const [name, setName] = useState(device.name);
  /** The one write on its way. */
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  /** One write. What went wrong is said here, where the eyes are, not behind the sheet. */
  const write = async (what: string, run: () => Promise<boolean>) => {
    setBusy(what);
    setError(null);
    const ok = await run();
    if (!ok) {
      const said = store.get().message;
      if (said) store.dismissMessage();
      if (alive.current) setError(said ?? 'That didn’t work. Wait a moment, then try again.');
    }
    if (alive.current) setBusy(null);
    return ok;
  };

  const { word, Sign } = KIND[device.category];
  const bridge = device.category === 'bridge';
  const trimmed = name.trim();
  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (trimmed && trimmed !== device.name) void write('name', () => store.devices.change(device.id, { name: trimmed }));
  };
  const motion = device.motion;
  const ways = senses(motion);
  const battery = batteryWords(device.battery);
  const BatterySign = BATTERY[device.battery?.state ?? 'normal'];
  const about = [
    ['What it is', device.productName], ['Model', device.modelId], ['Made by', device.manufacturer],
    ['Software number', device.firmware], ['Address', device.zigbeeAddress],
  ].filter((row): row is [string, string] => !!row[1]);

  return (
    <>
      <Sheet labelledBy={`${id}-h`} onClose={onClose}>
        <div className="device-head">
          <span className="device-sign" aria-hidden="true"><Sign size={24} /></span>
          <div className="device-title">
            <h2 className="confirm-title" id={`${id}-h`}>{device.name}</h2>
            <p className="device-sub">{room ? `${word} in ${room}` : word}</p>
          </div>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button>
        </div>

        {silent(device) && (
          <p className="notice warn" role="status">
            <WifiOff size={16} aria-hidden="true" />
            <span>Not answering. {device.category === 'light' || device.category === 'plug'
              ? 'Check that it has power.'
              : 'Check its battery, and keep it near the Hue Bridge.'}</span>
          </p>
        )}
        {battery && (
          <p className="device-battery" data-low={device.battery!.state !== 'normal' || undefined}>
            <BatterySign size={20} aria-hidden="true" /> {battery}
          </p>
        )}

        {motion && (
          <>
            <div className="device-onoff">
              <span>This sensor is {motion.enabled ? 'on' : 'off'}</span>
              <button className="switch" role="switch" aria-checked={motion.enabled} aria-label={`${device.name} on`} disabled={busy !== null}
                data-waiting={busy === 'on' || undefined}
                onClick={() => void write('on', () => store.devices.setMotion(device.id, { enabled: !motion.enabled }))} />
            </div>
            {ways.length > 0 && (
              <section className="device-part" aria-labelledby={`${id}-sense`}>
                <h3 className="device-h" id={`${id}-sense`}>How easily it notices?</h3>
                <div className="device-ways" role="group" aria-labelledby={`${id}-sense`}>
                  {ways.map((w) => (
                    <button key={w.value} className="chip" aria-pressed={w.now} disabled={busy !== null}
                      onClick={() => { if (!w.now) void write('sense', () => store.devices.setMotion(device.id, { sensitivity: w.value })); }}>
                      {w.word}
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {device.category === 'switch' && <p>{buttonWords(device.buttons)}</p>}
        {device.category === 'sensor' && <p>Which lamps it switches, and when, is set in the Hue app.</p>}

        {!bridge && (
          <form className="device-part" onSubmit={rename}>
            <label className="device-h" htmlFor={`${id}-name`}>Name</label>
            <div className="device-name-row">
              <input id={`${id}-name`} className="input" value={name} maxLength={32} autoComplete="off" enterKeyHint="done"
                onChange={(e) => setName(e.target.value)} />
              <button className="btn primary" type="submit" disabled={busy !== null || !trimmed || trimmed === device.name}>
                {busy === 'name' ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        )}

        <Software device={device} busy={busy !== null} onUpdate={() => void write('update', () => store.devices.installUpdate(device.id))} />

        {error && <p className="notice warn" role="alert">{error}</p>}

        {about.length > 0 && (
          <details className="set-more device-about">
            <summary>About it</summary>
            <dl>{about.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          </details>
        )}

        {!bridge && (
          <button className="btn large danger" disabled={busy !== null} onClick={() => setRemoving(true)}>
            <Trash2 size={18} aria-hidden="true" /> {busy === 'remove' ? 'Removing…' : 'Remove'}
          </button>
        )}
      </Sheet>
      {removing && (
        <ConfirmDialog
          title={`Remove ${device.name}?`}
          confirmLabel="Yes, remove it"
          cancelLabel="Keep it"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            void write('remove', () => store.devices.remove(device.id)).then((ok) => { if (ok && alive.current) onClose(); });
          }}
        >
          <p>Your Hue Bridge will forget it. To use it again, you have to add it again.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
