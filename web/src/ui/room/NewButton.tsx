/**
 * A new button from nothing (docs/SHORTCUTS.md): "Which room?" (each room's photograph, and Whole home), then that
 * room's light (`RoomSheet variant="page"`), then Keep this. A plate of its own.
 */
import { ChevronLeft, House } from 'lucide-react';
import { useState } from 'react';
import { HOME_GROUP, HOME_GROUP_NAME, listedGroups } from '../../lib/groups';
import { matchRooms } from '../../lib/placement';
import { useApp } from '../context';
import { Photo } from '../parts/Photo';
import { RoomSheet } from './RoomSheet';
import { SheetOver } from './SheetOver';

export type NewButtonProps = { onClose: () => void };

export function NewButton({ onClose }: NewButtonProps) {
  const home = useApp((s) => s.home);
  const layout = useApp((s) => s.layout);
  const prefs = useApp((s) => s.prefs);
  const [group, setGroup] = useState<{ id: string; name: string } | null>(null);
  if (!home) return null;
  const rooms = listedGroups(home, prefs).filter((g) => g.kind === 'room' && g.lightIds.length);
  const planRooms = matchRooms(layout, home);
  return (
    <SheetOver label="New button" onClose={onClose}>
      {!group ? (
        <>
          <h2 className="sheet-title">Which room?</h2>
          <div className="room-pick">
            {rooms.map((g) => {
              const plan = planRooms.get(g.id)?.id;
              return (
                <button type="button" key={g.id} className="room-pick-tile" onClick={() => setGroup(g)}>
                  {plan ? <Photo of={{ kind: 'room', id: plan }} /> : <span className="room-pick-blank" aria-hidden="true" />}
                  <span className="room-pick-name">{g.name}</span>
                </button>
              );
            })}
            <button type="button" className="room-pick-tile" onClick={() => setGroup({ id: HOME_GROUP, name: HOME_GROUP_NAME })}>
              <span className="room-pick-blank" aria-hidden="true"><House size={32} /></span>
              <span className="room-pick-name">{HOME_GROUP_NAME}</span>
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="sheet-head new-head">
            <button type="button" className="btn" onClick={() => setGroup(null)}><ChevronLeft size={20} aria-hidden="true" /> Other room</button>
            <h2 className="sheet-title">{group.name}</h2>
          </div>
          <RoomSheet groupId={group.id} variant="page" hint="Set the light, then press Keep this." onSaved={onClose} />
        </>
      )}
    </SheetOver>
  );
}
