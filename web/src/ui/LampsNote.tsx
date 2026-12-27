/**
 * "N lamps are not on your plan", on Home and on the Plan, with one press that puts them in their rooms
 * (docs/LAYOUT-EDITOR.md "Lamps that are not on the plan"). Put away, it stays away for those lamps on this device.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { playSound } from '../lib/sound';
import { unplacedLights } from '../lib/placement';
import { useApp, useAppStore } from './context';

export type MissingLamps = ReturnType<typeof useMissingLamps>;

/** Kept with the lamps put away (no Hue light has this id): Home's "This is an example home." was closed here. */
export const EXAMPLE_AWAY = 'example-home';

/** The connected lamps with no place on a drawn plan that the owner has not put away, and what can be done. */
export function useMissingLamps() {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const home = useApp((s) => s.home);
  const away = useApp((s) => s.lampsAway);
  const ready = useApp((s) => s.status === 'ready');
  const ids = useMemo(() => (ready && home && layout.walls.length && layout.rooms.length
    ? unplacedLights(layout, home).map((l) => l.id).filter((id) => !away.includes(id))
    : []), [ready, home, layout, away]);
  /** Said after the press, when a Hue room is not on the plan and its lamps had to go somewhere else. */
  const [said, setSaid] = useState<string | null>(null);
  return {
    count: ids.length,
    said,
    shown: !!said || ids.length > 0,
    put() {
      const { done, elsewhere, into } = store.putLampsInRooms(ids);
      playSound(done ? 'success' : 'error');
      if (done && elsewhere.length) {
        const names = elsewhere.length === 1 ? elsewhere[0] : `${elsewhere.slice(0, -1).join(', ')} or ${elsewhere.at(-1)}`;
        setSaid(`Your plan has no room called ${names}, so those lamps went into ${into}. Drag them into place on the Plan.`);
      }
    },
    putAway() { store.putAwayLamps(ids); playSound('success'); },
    close() { setSaid(null); },
  };
}

export function LampsNote({ lamps, className, testId, children }: {
  lamps: MissingLamps; className: string; testId: string;
  /** One more way on, beside the two buttons. */
  children?: ReactNode;
}) {
  if (!lamps.shown) return null;
  const one = lamps.count === 1;
  return (
    <div className={className} data-testid={testId}>
      {lamps.said ? (
        <>
          <span role="status">{lamps.said}</span>
          <div className="empty-note-actions"><button className="btn" onClick={lamps.close}>OK</button></div>
        </>
      ) : (
        <>
          <strong role="status">{one ? '1 lamp is not on your plan' : `${lamps.count} lamps are not on your plan`}</strong>
          <div className="empty-note-actions">
            <button className="btn primary" onClick={lamps.put}>{one ? 'Put it in its room' : 'Put them in their rooms'}</button>
            <button className="btn" onClick={lamps.putAway}>Not now</button>
            {children}
          </div>
        </>
      )}
    </div>
  );
}
