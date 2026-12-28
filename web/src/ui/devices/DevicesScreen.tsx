/**
 * Settings, Switches and sensors, at /settings/devices (docs/DEVICES.md): everything the bridge knows as a row, keys to
 * show one kind, a sensor's switch in its row, and the sheet of one. The rows and the loading are the room screen's too.
 */
import { ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Device } from '../../../../shared/contract';
import { navigate, useApp, useAppStore } from '../context';
import { FindLamps } from '../settings/FindLamps';
import { settingsPath } from '../settings/routes';
import { DeviceSheet } from './DeviceSheet';
import { FILTERS, filtered, KIND, troubles, type Filter } from './words';

/** How often, and how many times at most, a screen looks again while something is updating. */
export const UPDATE_LOOK_MS = 8_000;
const UPDATE_LOOKS = 40;

/** The devices, asked for when a screen that shows them opens, and again while one of them is updating. */
export function useDevices() {
  const store = useAppStore();
  const devices = useApp((s) => s.devices);
  const status = useApp((s) => s.devicesStatus);
  const unlinked = useApp((s) => s.status === 'unlinked');
  const looks = useRef(0);
  useEffect(() => { if (!unlinked) void store.devices.load(); }, [store, unlinked]);
  useEffect(() => {
    if (!devices?.some((d) => d.update === 'installing')) { looks.current = 0; return; }
    if (looks.current >= UPDATE_LOOKS) return;
    const timer = setTimeout(() => { looks.current++; void store.devices.load(); }, UPDATE_LOOK_MS);
    return () => clearTimeout(timer);
  }, [store, devices]);
  return { devices, status, unlinked, retry: () => void store.devices.load() };
}

/** What to show while there is no list: not connected, on its way, or not readable. */
export function NoDevices({ status, unlinked, retry }: Pick<ReturnType<typeof useDevices>, 'status' | 'unlinked' | 'retry'>) {
  if (unlinked) {
    return (
      <div className="device-none">
        <p>Connect your lights first.</p>
        <button className="btn large primary" onClick={() => navigate(settingsPath('lights'))}>Connect my lights</button>
      </div>
    );
  }
  if (status !== 'unavailable') return <p role="status">Looking for your switches…</p>;
  return (
    <div className="device-none">
      <p className="notice warn" role="alert">Lumen couldn’t read your switches. Check your internet.</p>
      <button className="btn large" onClick={retry}>Try again</button>
    </div>
  );
}

/** One row a device: press it for its sheet. A sensor's on/off is in the row. */
export function DeviceRows({ devices, onOpen }: { devices: readonly Device[]; onOpen: (id: string) => void }) {
  const store = useAppStore();
  const rooms = useApp((s) => s.home?.rooms);
  /** Sensors asked to go on or off, not answered yet. */
  const [asked, setAsked] = useState<Record<string, boolean>>({});

  const turn = async (id: string, enabled: boolean) => {
    setAsked((a) => ({ ...a, [id]: enabled }));
    await store.devices.setMotion(id, { enabled });
    setAsked(({ [id]: _, ...rest }) => rest);
  };

  return (
    <ul className="device-list">
      {devices.map((d) => {
        const { word, Sign } = KIND[d.category];
        const room = rooms?.find((r) => r.id === d.roomId)?.name;
        const on = asked[d.id] ?? d.motion?.enabled;
        return (
          <li key={d.id} className="device-row">
            <button className="device-open" onClick={() => onOpen(d.id)}>
              <span className="device-sign" aria-hidden="true"><Sign size={22} /></span>
              <span className="device-text">
                <span className="device-name">{d.name}</span>
                <span className="device-sub">{room ? `${word} · ${room}` : word}</span>
                {troubles(d).map((t) => (
                  <span key={t.text} className="device-sub" data-warn={t.warn || undefined}>
                    {t.warn && <span className="led warn" aria-hidden="true" />}{t.text}
                  </span>
                ))}
              </span>
              <ChevronRight className="set-row-go" size={20} aria-hidden="true" />
            </button>
            {d.motion && (
              <span className="device-toggle">
                <button className="switch" role="switch" aria-checked={on} aria-label={`${d.name} on`} disabled={d.id in asked}
                  data-waiting={d.id in asked || undefined} onClick={() => void turn(d.id, !on)} />
                <span aria-hidden="true">{on ? 'On' : 'Off'}</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function DevicesScreen() {
  const { devices, status, unlinked, retry } = useDevices();
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const shown = devices ? filtered(devices, filter) : [];
  const chosen = devices?.find((d) => d.id === open);

  if (unlinked || !devices) return <NoDevices status={status} unlinked={unlinked} retry={retry} />;
  return (
    <div className="devices">
      <div className="segmented" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.id} className="seg" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.word}</button>
        ))}
      </div>
      {shown.length ? <DeviceRows devices={shown} onOpen={setOpen} /> : <p className="device-none">{FILTERS.find((f) => f.id === filter)!.none}</p>}
      <FindLamps for="accessory" onOpen={setOpen} />
      {chosen && <DeviceSheet key={chosen.id} device={chosen} onClose={() => setOpen(null)} />}
    </div>
  );
}
