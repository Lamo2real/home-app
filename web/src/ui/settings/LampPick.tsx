/**
 * "Which lamps?" in the Automatic card (docs/DAYLIGHT.md "What the owner sees"): the rooms by name, each lamp one big
 * switch (all its bulbs together). Only the lamps ticked here may change by themselves.
 */
import type { DaylightSettings, Fixture, Light } from '../../../../shared/contract';
import { bulbsOf, lampOf } from '../../lib/bulbs';
import { picked, withLamp, type LampRoom } from '../../lib/daylight';

type Change = (change: (now: DaylightSettings) => DaylightSettings) => void;

export function LampPick({ rooms, lights, fixtures, settings, onChange }: {
  rooms: LampRoom[]; lights: readonly Light[]; fixtures: readonly Fixture[]; settings: DaylightSettings; onChange: Change;
}) {
  const all = rooms.flatMap((r) => r.lamps.flatMap((l) => l.ids));
  const on = new Set(picked(settings, lights));
  // One bulb picked is a lamp that changes by itself, so its switch says on.
  const lit = (ids: readonly string[]) => ids.some((id) => on.has(id));
  const full = (list: LampRoom['lamps']) => list.every((l) => lit(l.ids));
  const every = rooms.every((r) => full(r.lamps));
  /** Clearing takes out what is not listed here too (a plug, while only Automatic is on): nothing stays picked unseen. */
  const set = (ids: readonly string[], tick: boolean, unseen: readonly string[] = []) => {
    const lamps = ids.flatMap((id) => { const f = lampOf(fixtures, id); return f ? bulbsOf(f) : [id]; });
    onChange((s) => withLamp(s, tick ? ids : [...lamps, ...unseen], tick, lights));
  };
  if (!all.length) return <p className="set-help">There are no lamps here yet.</p>;
  return (
    <div className="daylight-lamps">
      <Row name="Every room" on={every} onPress={() => set(all, !every, lights.map((l) => l.id))} />
      {rooms.map((room) => {
        const whole = full(room.lamps);
        return (
          <div key={room.id} role="group" aria-label={room.name}>
            <p className="daylight-room-name" aria-hidden="true">{room.name}</p>
            <ul className="daylight-rooms">
              {room.lamps.length > 1 && (
                <li>
                  <Row
                    name="All in this room" label={`All in this room: ${room.name}`} on={whole}
                    onPress={() => set(room.lamps.flatMap((l) => l.ids), !whole, lights.filter((l) => (l.roomId ?? '') === room.id).map((l) => l.id))}
                  />
                </li>
              )}
              {room.lamps.map((lamp) => (
                <li key={lamp.key}>
                  <Row name={lamp.name} on={lit(lamp.ids)} onPress={() => set(lamp.ids, !lit(lamp.ids))} />
                </li>
              ))}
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
