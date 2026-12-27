/**
 * One room's part of the Clock, on its screen (`store.automations`, docs/AUTOMATIONS.md): what is set for its lamps,
 * the countdown going, and new ones for this room. The room screen draws the heading.
 */
import { CalendarDays, Moon, Sunrise } from 'lucide-react';
import { useState } from 'react';
import type { GroupId } from '../../../../shared/contract';
import { hereZone, lookTiles, newAutomationId, newSchedule, newSleep, newWake, touches, type FormAutomation } from '../../lib/automations';
import { useApp, useAppStore } from '../context';
import { Editor } from './Editor';
import { AutomationRows } from './parts';
import { RunningTimers } from './Timer';
import { useClock } from './use-clock';

export function RoomAutomations({ groupId }: { groupId: GroupId }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const { automations, status } = useClock();
  const [form, setForm] = useState<FormAutomation | null>(null);
  const group = home && store.group(groupId);
  if (!home || !group?.lightIds.length) return null;
  if (form) return <Editor key={form.id} initial={form} bare onClose={() => setForm(null)} onSaved={() => setForm(null)} />;

  const rows = automations?.automations.filter((a) => a.kind !== 'timer' && touches(a, group, home, prefs.zones)) ?? [];
  const n = () => ({ id: newAutomationId(), timeZone: hereZone(), groupId });
  const every = () => {
    const tiles = lookTiles({ groupIds: [groupId], lightIds: [] }, { home, zones: prefs.zones, scenes: store.scenes, shortcuts: prefs.shortcuts });
    setForm(newSchedule(n(), (tiles.find((t) => t.key === 'scene:evening') ?? tiles[0]!).look));
  };
  return (
    <div className="clock-room">
      <RunningTimers groupId={groupId} />
      {rows.length > 0
        ? <AutomationRows label={`Clock for ${group.name}`} items={rows} states={automations!.states} onOpen={(a) => setForm(a as FormAutomation)} />
        : <p className="clock-say">{status === 'unavailable' ? 'Lumen can’t reach your clock just now.' : automations ? 'Nothing is set for these lamps.' : 'Loading your clock…'}</p>}
      <div className="clock-doors" role="group" aria-label={`Set a time for ${group.name}`}>
        <button type="button" className="btn clock-door" onClick={() => setForm(newWake(n()))}><Sunrise size={24} aria-hidden="true" /> <span>Wake up</span></button>
        <button type="button" className="btn clock-door" onClick={() => setForm(newSleep(n()))}><Moon size={24} aria-hidden="true" /> <span>Go to sleep</span></button>
        <button type="button" className="btn clock-door" onClick={every}><CalendarDays size={24} aria-hidden="true" /> <span>Every day</span></button>
      </div>
    </div>
  );
}
