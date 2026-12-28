/**
 * "New group of lamps" and "Change group" (CONTRACT.md "v1.29 Groups"): the room's form (RoomEdit.tsx) for a group.
 * A group made in Lumen is kept with Lumen's own order (`z_…`); one made in the Hue app is changed on the bridge.
 */
import { useState } from 'react';
import { newZoneId, removeZone, saveZone } from '../../lib/prefs';
import { useApp, useAppStore } from '../context';
import { replacePath } from './Frame';
import { changedParts, GroupForm, type GroupValues } from './RoomEdit';

export function NewGroup({ onBack }: { onBack: () => void }) {
  const store = useAppStore();
  return (
    <GroupForm title="New group of lamps" start={{ name: '', archetype: 'other', lightIds: [] }} room={false} onBack={onBack}
      onSave={async (values) => {
        const id = newZoneId();
        const ok = await store.prefs.edit(saveZone({ id, ...values }));
        if (ok) replacePath(`/rooms/${id}`);
        return ok;
      }} />
  );
}

export function ZoneEditor({ groupId, onBack, onGone }: { groupId: string; onBack: () => void; onGone: () => void }) {
  const store = useAppStore();
  const own = useApp((s) => s.prefs.zones.find((z) => z.id === groupId));
  const hue = useApp((s) => s.home?.hueZones?.find((z) => z.id === groupId));
  const zone = own ?? hue;
  const [start] = useState<GroupValues | null>(() => (zone ? { name: zone.name, archetype: zone.archetype, lightIds: [...zone.lightIds] } : null));
  const [lumen] = useState(() => !!own);
  if (!start) return null;
  return (
    <GroupForm title="Change group" start={start} room={false} bridgeId={lumen ? null : groupId} onBack={onBack}
      onSave={async (values) => {
        const change = changedParts(start, values);
        const ok = !Object.keys(change).length
          || await (lumen ? store.prefs.edit(saveZone({ id: groupId, ...values })) : store.rooms.changeZone(groupId, change));
        if (ok) onBack();
        return ok;
      }}
      onDelete={async () => {
        const ok = await (lumen ? store.prefs.edit(removeZone(groupId)) : store.rooms.deleteZone(groupId));
        if (ok) onGone();
        return ok;
      }} />
  );
}
