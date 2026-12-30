/**
 * "Which lamps?" in the Automatic card (docs/DAYLIGHT.md "What the owner sees"): the rooms by name, each lamp one big
 * switch (all its bulbs together). Only the lamps ticked here may change by themselves.
 */
import type { DaylightSettings, Light } from '../../../../shared/contract';
import { picked, withLamp, type LampRoom } from '../../lib/daylight';

type Change = (change: (now: DaylightSettings) => DaylightSettings) => void;

export function LampPick({ rooms, lights, settings, onChange }: {
  rooms: LampRoom[]; lights: readonly Light[]; settings: DaylightSettings; onChange: Change;
}) {
  const all = rooms.flatMap((r) => r.lamps.flatMap((l) => l.ids));
  const on = new Set(picked(settings, lights));
  const every = all.every((id) => on.has(id));
  if (!all.length) return <p className="set-help">There are no lamps here yet.</p>;
  return (
    <div className="daylight-lamps">
      <Row name="Every room" on={every} onPress={() => onChange((s) => withLamp(s, all, !every, lights))} />
      {rooms.map((room) => {
        const full = room.lamps.every((l) => l.ids.every((id) => on.has(id)));
        return (
          <div key={room.id} role="group" aria-label={room.name}>
            <p className="daylight-room-name" aria-hidden="true">{room.name}</p>
            <ul className="daylight-rooms">
              {room.lamps.length > 1 && (
                <li>
                  <Row
                    name="All in this room" label={`All in this room: ${room.name}`} on={full}
                    onPress={() => onChange((s) => withLamp(s, room.lamps.flatMap((l) => l.ids), !full, lights))}
                  />
                </li>
              )}
              {room.lamps.map((lamp) => {
                const lit = lamp.ids.every((id) => on.has(id));
                return (
                  <li key={lamp.key}>
                    <Row name={lamp.name} on={lit} onPress={() => onChange((s) => withLamp(s, lamp.ids, !lit, lights))} />
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function Row({ name, label, on, onPress }: { name: string; label?: string; on: boolean; onPress: () => void }) {
  return (
    <button type="button" className="daylight-room" role="switch" aria-checked={on} aria-label={label} onClick={onPress}>
      <span>{name}</span>
      <span className="switch" aria-hidden="true" data-on={on} />
    </button>
  );
}
