/**
 * The Rooms page (docs/LOOK.md "Pages"): one plate per room, with a photograph taken from the person's own 3D home.
 */
import { Images, Power } from 'lucide-react';
import { useMemo } from 'react';
import type { AppScene, Room } from '../../../shared/contract';
import { matchRooms } from '../lib/placement';
import { photoName, usePhotosComing } from '../lib/photo-store';
import { photosUrl, roomPhotosSupported } from '../lib/room-photos';
import { activeScene, goesDark, intendedHome } from '../lib/scenes';
import { navigate, useApp, useAppStore } from './context';
import { Inspector } from './Inspector';
import { useMediaQuery } from './media';
import { useWave } from './motion';
import { ConnectHue, NoLamps, NOT_ON_PLAN } from './parts/empty';
import { useGlow } from './parts/lamp';
import { Photo } from './parts/Photo';
import { LampRow, RoomDimmer, RoomWords, useRoomSum } from './parts/room';

export function RoomsPage() {
  const home = useApp((s) => s.home);
  const status = useApp((s) => s.status);
  const selection = useApp((s) => s.selection);
  const store = useAppStore();
  const rooms = home?.rooms ?? [];
  const unassigned = home?.lights.filter((l) => !l.roomId) ?? [];
  // The first rooms' own photographs come first: the small ones of the scenes wait until those are there.
  const layout = useApp((s) => s.layout);
  const pictures = useMemo(() => (home ? [...matchRooms(layout, home).values()].slice(0, 2).map((r) => photoName({ kind: 'room', id: r.id })) : []), [layout, home]);
  const roomsComing = usePhotosComing(pictures);
  // Two cards stand side by side on a computer. One with fewer lamps than the one beside it has room for more scenes.
  const pairs = useMediaQuery(PAIR_QUERY), two = useMediaQuery(TWO_LAMPS_QUERY);
  const lines = (r: Room | undefined) => (r ? Math.ceil(r.lightIds.length / (two ? 2 : 1)) : 0);
  const onCount = home?.lights.filter((l) => l.on && l.reachable).length ?? 0;

  return (
    <div className="page">
      <div className="page-inner">
        <header className="page-head rooms-head">
          <div>
            <h1 className="page-title">Rooms</h1>
            {home && <p className="page-sub num">{onCount} of {home.lights.length} lights on</p>}
          </div>
          {home && (
            <button className="btn" onClick={() => store.applyScene('off')} disabled={!onCount}>
              <Power size={18} aria-hidden="true" /> All off
            </button>
          )}
        </header>
        {status === 'unlinked' ? <ConnectHue what="your rooms" /> : !home ? <div className="empty">Loading your lights…</div>
          : !rooms.length && !home.lights.length ? <NoLamps /> : (
          <div className="room-grid">
            {rooms.map((r, i) => <RoomPanel key={r.id} room={r} wait={roomsComing} spare={pairs && lines(rooms[i ^ 1]) > lines(r)} />)}
            {unassigned.length > 0 && (
              <RoomPanel room={{ id: '__none', name: 'Not in a room', archetype: 'other', lightIds: unassigned.map((l) => l.id) }} />
            )}
          </div>
        )}
      </div>
      {selection?.kind === 'light' && <Inspector key={selection.id} lightId={selection.id} onClose={() => store.select(null)} />}
    </div>
  );
}

/** Rooms side by side, and their lamps two in a line (styles/pages.css). */
const PAIR_QUERY = '(min-width: 1180px)', TWO_LAMPS_QUERY = '(min-width: 1400px)';

function RoomPanel({ room, wait, spare }: { room: Room; wait?: boolean; spare?: boolean }) {
  const store = useAppStore();
  const sum = useRoomSum(room.lightIds);
  const glow = useGlow();
  const [wave, startWave] = useWave<true>();
  const anyOn = sum.lit.length > 0;
  const real = room.id !== '__none';
  // The layout room that shows this Hue room: its photograph here, and its photos (docs/ROOM-PHOTOS.md "Where it opens from").
  const layoutRoomId = useApp((s) => (real && s.home ? matchRooms(s.layout, s.home).get(room.id)?.id ?? null : null));

  return (
    <section className="plate room-panel" aria-labelledby={`room-${room.id}`} data-on={anyOn} data-wave={wave || undefined} data-print={!!layoutRoomId}>
      {layoutRoomId && (
        <div className="room-print" data-on={anyOn}>
          <Photo of={{ kind: 'room', id: layoutRoomId }} />
        </div>
      )}
      <div className="room-panel-body">
        <div className="room-panel-head">
          <div>
            <h2 className="room-panel-name" id={`room-${room.id}`}>{room.name}</h2>
            <p className="room-panel-meta num"><RoomWords sum={sum} /></p>
          </div>
          {layoutRoomId && roomPhotosSupported(layoutRoomId) && (
            <button className="btn room-photos-btn" aria-label={`Photos of ${room.name}`} onClick={() => navigate(photosUrl(layoutRoomId))}>
              <Images size={20} aria-hidden="true" /> <span className="room-photos-word">Photos</span>
            </button>
          )}
          {real && sum.views.length > 0 && (
            <button className="switch" role="switch" aria-checked={anyOn} aria-label={room.name} style={sum.lit[0] ? glow(sum.lit[0].shown) : undefined}
              onClick={() => { startWave(true); store.setRoomOn(room.id, !anyOn); }} />
          )}
        </div>
        {real && sum.views.length > 0 && <RoomDimmer roomId={room.id} name={room.name} sum={sum} signs />}
        <div className="light-rows">
          {sum.views.map((v, i) => <LampRow key={v.light.id} v={v} index={i} label={real ? `${v.light.name}, ${room.name}` : v.light.name} />)}
        </div>
        {real && <RoomScenes room={room} planRoom={layoutRoomId} ask={!wait} many={!!spare} />}
      </div>
    </section>
  );
}

/**
 * Three scenes for this room alone (`many`: six), one press each, always three in a row, so every key on the page is as wide as the next.
 * Their pictures are of this very room (`planRoom`), and come in together: until all are there each is the same plain mount.
 */
function RoomScenes({ room, planRoom, ask, many }: { room: Room; planRoom: string | null; ask: boolean; many: boolean }) {
  const store = useAppStore();
  const home = useApp((s) => s.home), pending = useApp((s) => s.pending);
  const wide = useMediaQuery(PAIR_QUERY);
  const all = store.scenes;
  const can = home ? ['reading', 'evening', 'dinner', 'work', 'movie', 'night'].flatMap((id) => all.filter((s) => s.id === id && !goesDark(s, home, room.id))) : [];
  const shown = can.slice(0, many && can.length >= 6 ? 6 : 3), of = (s: AppScene) => ({ kind: 'scene', id: s.id, room: planRoom ?? NOT_ON_PLAN, small: true }) as const;
  const coming = usePhotosComing(shown.map((s) => photoName(of(s))));
  if (!wide || !home || !room.lightIds.length) return null;
  const active = activeScene(all, intendedHome(home, pending), room.id);
  return (
    <div className="room-scenes" role="group" aria-label={`Scenes for ${room.name}`}>
      <p className="room-scenes-title" aria-hidden="true">Scenes for this room</p>
      {shown.map((s) => <button key={s.id} className="chip" aria-pressed={active === s.id} aria-label={`${s.name} in ${room.name}`} onClick={() => store.applyScene(s.id, room.id)}>
        <Photo of={of(s)} light={s.swatch} ask={ask} wait={coming} /><span className="chip-text">{s.name}</span>
      </button>)}
    </div>
  );
}
