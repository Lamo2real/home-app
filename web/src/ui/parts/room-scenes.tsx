/** Three scenes for one room or group, each with a small picture of the room in that light (docs/LOOK.md "Pages"). */
import type { AppScene, Room } from '../../../../shared/contract';
import { inOrder } from '../../lib/groups';
import { photoName, usePhotosComing } from '../../lib/photo-store';
import { activeIn } from '../../lib/ready-scenes';
import { goesDark, intendedHome } from '../../lib/scenes';
import { useApp, useAppStore } from '../context';
import { useMediaQuery } from '../media';
import { NOT_ON_PLAN } from './empty';
import { Photo } from './Photo';

/** Room cards stand side by side from here; without `always`, the scenes are only shown then. */
export const PAIR_QUERY = '(min-width: 1180px)';

export type RoomScenesProps = {
  room: Pick<Room, 'id' | 'name' | 'lightIds'>;
  /** The room of the floor plan the pictures are of; null when it is not on the plan. */
  planRoom: string | null;
  /** False: keep the plain mounts for now. */
  ask?: boolean;
  /** Six where there are six. */
  many?: boolean;
  /** Show on a narrower screen too: the room sheet and the room's own screen. */
  always?: boolean;
};

/**
 * Three scenes for this room alone (`many`: six), one press each, always three in a row, so every key on the page is as wide as the next.
 * Their pictures are of this very room (`planRoom`), and come in together: until all are there each is the same plain mount.
 */
export function RoomScenes({ room, planRoom, ask = true, many = false, always = false }: RoomScenesProps) {
  const store = useAppStore();
  const home = useApp((s) => s.home), pending = useApp((s) => s.pending), zones = useApp((s) => s.prefs.zones);
  const order = useApp((s) => s.prefs.sceneOrder[room.id]); // Earlier and Later on the Scenes page (A20)
  const wide = useMediaQuery(PAIR_QUERY);
  const all = store.scenes;
  const can = home ? ['reading', 'evening', 'dinner', 'work', 'movie', 'night'].flatMap((id) => all.filter((s) => s.id === id && !goesDark(s, home, room.id))) : [];
  const shown = inOrder(can, order, (s) => s.id).slice(0, many && can.length >= 6 ? 6 : 3), of = (s: AppScene) => ({ kind: 'scene', id: s.id, room: planRoom ?? NOT_ON_PLAN, small: true }) as const;
  const coming = usePhotosComing(shown.map((s) => photoName(of(s))));
  if (!(wide || always) || !home || !room.lightIds.length) return null;
  const active = activeIn(all, intendedHome(home, pending), room.id, zones); // a group of lamps too
  return (
    <div className="room-scenes" data-always={always || undefined} role="group" aria-label={`Scenes for ${room.name}`}>
      <p className="room-scenes-title" aria-hidden="true">Scenes for this room</p>
      {shown.map((s) => <button key={s.id} className="chip" aria-pressed={active === s.id} aria-label={`${s.name} in ${room.name}`} onClick={() => store.applyScene(s.id, room.id)}>
        <Photo of={of(s)} light={s.swatch} ask={ask} wait={coming} /><span className="chip-text">{s.name}</span>
      </button>)}
    </div>
  );
}
