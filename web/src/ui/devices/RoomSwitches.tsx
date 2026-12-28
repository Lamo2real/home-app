/** One room's switches and sensors on its screen (docs/DEVICES.md "In a room"). The room screen draws the heading. */
import { useState } from 'react';
import type { GroupId } from '../../../../shared/contract';
import { navigate } from '../context';
import { settingsPath } from '../settings/routes';
import { DeviceSheet } from './DeviceSheet';
import { DeviceRows, NoDevices, useDevices } from './DevicesScreen';
import { filtered } from './words';

export function RoomSwitches({ groupId }: { groupId: GroupId }) {
  const { devices, status, unlinked, retry } = useDevices();
  const [open, setOpen] = useState<string | null>(null);
  if (unlinked || !devices) return <NoDevices status={status} unlinked={unlinked} retry={retry} />;
  // The whole home has them all. A group of lamps is no room of the bridge's, so it has none.
  const here = filtered(devices, 'all')
    .filter((d) => (d.category === 'switch' || d.category === 'sensor') && (groupId === 'home' || d.roomId === groupId));
  const chosen = devices.find((d) => d.id === open);
  return (
    <div className="devices">
      {here.length ? <DeviceRows devices={here} onOpen={setOpen} /> : <p className="device-none">No switches or sensors here.</p>}
      <button className="btn large" onClick={() => navigate(settingsPath('devices'))}>All switches and sensors</button>
      {chosen && <DeviceSheet key={chosen.id} device={chosen} onClose={() => setOpen(null)} />}
    </div>
  );
}
