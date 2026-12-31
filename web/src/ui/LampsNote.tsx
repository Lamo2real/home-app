/**
 * "N lamps are not on your plan", on Home and on the Plan, with one press that puts them in their rooms
 * (docs/LAYOUT-EDITOR.md "Lamps that are not on the plan"). Put away, it stays away for those lamps on this device.
 * Also a lamp drawn in another room than the one Hue has it in, and one press that moves it there ("A lamp in the wrong
 * room"): in the lamp's own panel, and once on Home.
 */
import { MapPin } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { playSound } from '../lib/sound';
import { misplaced, placeable, unplacedLights, type Misplaced } from '../lib/placement';
import { navigate, useApp, useAppStore } from './context';
import { noteUndo } from './undo-note';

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
  /** None of them has a room on the plan: the owner puts them where they are. */
  const stuck = useMemo(() => !!home && ids.length > 0 && !placeable(layout, home, home.lights.filter((l) => ids.includes(l.id))).length, [home, layout, ids]);
  /** Said after the press, when a Hue room is not on the plan and its lamps stay off it. */
  const [said, setSaid] = useState<string | null>(null);
  return {
    count: ids.length,
    said,
    shown: !!said || ids.length > 0,
    stuck,
    put() {
      if (stuck) {
        store.setLampForPlan({ lightId: ids[0]!, kind: store.lampKindForLight(ids[0]!) ?? 'bulb' });
        navigate('/plan');
        return;
      }
      const { done, missing } = store.putLampsInRooms(ids);
      playSound(done ? 'success' : 'error');
      if (missing.length) {
        const names = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} or ${missing.at(-1)}`;
        setSaid(`Your plan has no room called ${names}. Tap the Plan where those lamps are.`);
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
            <button className="btn primary" onClick={lamps.put}>{lamps.stuck ? 'Show where' : one ? 'Put it in its room' : 'Put them in their rooms'}</button>
            <button className="btn" onClick={lamps.putAway}>Not now</button>
            {children}
          </div>
        </>
      )}
    </div>
  );
}

/** Kept with the lamps put away: this lamp is right where it is drawn, whatever Hue says. */
export const rightHere = (lightId: string) => `here:${lightId}`;

/** "the Living room", but "Anna’s room", "Room 2". */
const the = (name: string) => (/['’]s\b|\d|^(the|my|our)\b/i.test(name) ? name : `the ${name}`);

/** The lamps drawn in another room than Hue has them in, those left out the owner said are right. */
export function useWrongRooms(): Misplaced[] {
  const layout = useApp((s) => s.layout);
  const home = useApp((s) => s.home);
  const away = useApp((s) => s.lampsAway);
  const ready = useApp((s) => s.status === 'ready');
  return useMemo(() => (ready && home && !layout.placeholder ? misplaced(layout, home).filter((m) => !away.includes(rightHere(m.lightId))) : []), [ready, home, layout, away]);
}

/** Says it in one sentence, with one key that puts it right and a quiet one that ends the question. `onHome`: for all such lamps, on the slim bar. */
export function WrongRoomNote({ wrong, onHome }: { wrong: readonly Misplaced[]; onHome?: boolean }) {
  const store = useAppStore();
  const lights = useApp((s) => s.home?.lights);
  const one = wrong[0];
  if (!one) return null;
  const name = lights?.find((l) => l.id === one.lightId)?.name ?? 'This lamp';
  const moves = wrong.flatMap((m) => (m.there ? [{ fixtureId: m.fixtureId, roomId: m.there.id }] : []));
  const many = wrong.length > 1;
  const to = many ? null : one.there;
  const move = () => {
    if (moves.length) {
      if (store.moveLampsToRooms(moves)) noteUndo(to ? `${name} is in ${the(to.name)} now.` : 'The lamps are in their rooms now.', () => { store.undoLayout(); });
      return;
    }
    store.setPlanSelection({ type: 'fixture', id: one.fixtureId });
    store.select(null);
    navigate('/plan');
  };
  const words = many ? `${wrong.length} lamps are in another room here than in Hue.`
    : `${onHome ? name : 'This lamp'} is in ${the(one.here.name)} here, but Hue has it in ${the(one.hue.name)}.`;
  return (
    <div className={onHome ? 'empty-note lamps-bar glass' : 'wrong-room'} data-testid="wrong-room">
      <p role="status">{words}</p>
      <div className="empty-note-actions">
        <button type="button" className="btn primary" onClick={move}>
          {!onHome && <MapPin size={18} aria-hidden="true" />}{to ? `Move it to ${the(to.name)}` : moves.length ? 'Move them' : 'Show where it is'}
        </button>
        <button type="button" className="btn" onClick={() => store.putAwayLamps(wrong.map((m) => rightHere(m.lightId)))}>{many ? 'They are right here' : 'It is right here'}</button>
      </div>
    </div>
  );
}
