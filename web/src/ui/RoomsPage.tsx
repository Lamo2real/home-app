/**
 * The Rooms page (docs/LOOK.md "Pages"): one plate per room and group of lamps, with a photograph taken from the
 * person's own 3D home; or small cards. A search box above, and the keys for new rooms, order and what is hidden below.
 */
import { ArrowUpDown, ChevronRight, EyeOff, Images, Plus, Power } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Room } from '../../../shared/contract';
import { inOrder, listedGroups, type Group } from '../lib/groups';
import { matchRooms } from '../lib/placement';
import { photoName, usePhotosComing } from '../lib/photo-store';
import { photosUrl, roomPhotosSupported } from '../lib/room-photos';
import { readItem, writeItem } from '../lib/storage';
import { navigate, useApp, useAppStore } from './context';
import { Inspector } from './Inspector';
import { useMediaQuery } from './media';
import { RoomCards } from './home/RoomCards';
import { useWave } from './motion';
import { ConnectHue, NoLamps } from './parts/empty';
import { useGlow } from './parts/lamp';
import { Photo } from './parts/Photo';
import { LampRow, RoomDimmer, RoomWords, useRoomSum } from './parts/room';
import { PAIR_QUERY, RoomScenes } from './parts/room-scenes';
import { roomOf, roomPath } from './settings/routes';
import { Search } from './rooms/Search';
import { noteUndo } from './undo-note';

/** Small cards instead of big ones, kept on this device (CONTRACT "v1.29 Kept on the device only"). */
export const COMPACT_KEY = 'lumen.home.compact';

/** Where the list stood when a room was opened from it, to be there again on the way back. */
let keptTop = 0;

export function RoomsPage() {
  const page = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (keptTop && page.current) page.current.scrollTop = keptTop; }, []);
  // Left for another tab, the list starts at its top again. The address has changed by the time the page goes.
  useEffect(() => () => { if (!roomOf(location.pathname)) keptTop = 0; }, []);
  const home = useApp((s) => s.home);
  const status = useApp((s) => s.status);
  const selection = useApp((s) => s.selection);
  const prefs = useApp((s) => s.prefs);
  const store = useAppStore();
  const [small, setSmall] = useState(() => readItem(COMPACT_KEY) === '1');
  const size = (next: boolean) => { setSmall(next); writeItem(COMPACT_KEY, next ? '1' : null); };
  // Hue rooms and zones and Lumen's groups, in the owner's order, without the hidden ones.
  const listed = useMemo(() => (home ? listedGroups(home, prefs) : []), [home, prefs]);
  const rooms: Card[] = listed.map(card);
  const hidden = home ? listedGroups(home, prefs, { hidden: true }).length - listed.length : 0;
  const unassigned = home?.lights.filter((l) => !l.roomId) ?? [];
  // The first rooms' own photographs come first: the small ones of the scenes wait until those are there.
  const layout = useApp((s) => s.layout);
  const pictures = useMemo(() => (home ? [...matchRooms(layout, home).values()].slice(0, 2).map((r) => photoName({ kind: 'room', id: r.id })) : []), [layout, home]);
  const roomsComing = usePhotosComing(pictures);
  // Two cards stand side by side on a computer. One with fewer lamps than the one beside it has room for more scenes.
  const pairs = useMediaQuery(PAIR_QUERY), two = useMediaQuery(TWO_LAMPS_QUERY);
  const lines = (r: Card | undefined) => (r ? Math.ceil(r.lightIds.length / (two ? 2 : 1)) : 0);
  const onCount = home?.lights.filter((l) => l.on && l.reachable).length ?? 0;

  const allOff = () => { store.applyScene('off'); noteUndo('All lamps are off.'); };
  return (<>
    <div className="page rooms-page" ref={page} onScroll={(e) => { keptTop = e.currentTarget.scrollTop; }}>
      <div className="page-inner">
        <header className="page-head rooms-head">
          <div>
            <h1 className="page-title">Rooms</h1>
            {home && <p className="page-sub num">{onCount} of {home.lights.length} lights on</p>}
          </div>
          {home && (
            <button className="btn" onClick={allOff} disabled={!onCount}>
              <Power size={18} aria-hidden="true" /> All off
            </button>
          )}
        </header>
        {status === 'unlinked' ? <ConnectHue what="your rooms" /> : !home ? <div className="empty">Loading your lights…</div> : (
          <>
            {!home.rooms.length && !home.lights.length ? <NoLamps /> : (
              <>
                <div className="rooms-tools">
                  <Search />
                  <div className="segmented rooms-size" role="group" aria-label="Card size">
                    <button type="button" className="seg" aria-pressed={!small} onClick={() => size(false)}>Big cards</button>
                    <button type="button" className="seg" aria-pressed={small} onClick={() => size(true)}>Small cards</button>
                  </div>
                </div>
                {small && <RoomCards groups={listed} onOpen={(id) => navigate(roomPath(id))} />}
                <div className="room-grid">
                  {!small && rooms.map((r, i) => <RoomPanel key={r.id} room={r} wait={roomsComing} spare={pairs && lines(rooms[i ^ 1]) > lines(r)} />)}
                  {unassigned.length > 0 && (
                    <RoomPanel room={{ id: '__none', name: 'Not in a room', archetype: 'other', lightIds: unassigned.map((l) => l.id) }} />
                  )}
                </div>
                {hidden > 0 && !listed.length && <p className="rooms-none">All your rooms are hidden.</p>}
              </>
            )}
            <div className="rooms-foot">
              <button type="button" className="btn large" onClick={() => navigate(roomPath('new-room'))}><Plus size={20} aria-hidden="true" /> New room</button>
              <button type="button" className="btn large" onClick={() => navigate(roomPath('new-group'))}><Plus size={20} aria-hidden="true" /> New group of lamps</button>
              {listed.length + hidden > 0 && (
                <button type="button" className="btn large" onClick={() => navigate(roomPath('order'))}><ArrowUpDown size={20} aria-hidden="true" /> Put in order</button>
              )}
              {hidden > 0 && (
                <button type="button" className="btn large" onClick={() => navigate(roomPath('hidden'))}><EyeOff size={20} aria-hidden="true" /> Hidden ({hidden})</button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
    {/* Beside the list, not in it: in it, the panel would scroll away with the rooms. */}
    {selection?.kind === 'light' && <Inspector key={selection.id} lightId={selection.id} onClose={() => store.select(null)} />}
  </>);
}

/** A card: a room, a group of lamps, or the lamps in no room. */
type Card = Room & { group?: boolean };
const card = (g: Group): Card => ({ id: g.id, name: g.name, archetype: g.archetype, lightIds: g.lightIds, ...(g.kind === 'room' ? {} : { group: true }) });

/** Rooms side by side, and their lamps two in a line (styles/pages.css). */
const TWO_LAMPS_QUERY = '(min-width: 1400px)';

function RoomPanel({ room, wait, spare }: { room: Card; wait?: boolean; spare?: boolean }) {
  const store = useAppStore();
  const lightOrder = useApp((s) => s.prefs.lightOrder);
  const sum = useRoomSum(inOrder(room.lightIds, lightOrder[room.id], (id) => id));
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
            {room.group && <span className="rooms-group-mark">Group</span>}
            <p className="room-panel-meta num"><RoomWords sum={sum} /></p>
          </div>
          {layoutRoomId && roomPhotosSupported(layoutRoomId) && (
            <button className="btn room-photos-btn" aria-label={`Photos of ${room.name}`} onClick={() => navigate(photosUrl(layoutRoomId))}>
              <Images size={20} aria-hidden="true" /> <span className="room-photos-word">Photos</span>
            </button>
          )}
          {real && sum.views.length > 0 && (
            <button className="switch" role="switch" aria-checked={anyOn} aria-label={room.name} style={sum.lit[0] ? glow(sum.lit[0].shown) : undefined}
              onClick={() => { startWave(true); store.setRoomOn(room.id, !anyOn); noteUndo(`${room.name} is ${anyOn ? 'off' : 'on'}.`); }} />
          )}
        </div>
        {real && sum.views.length > 0 && <RoomDimmer roomId={room.id} name={room.name} sum={sum} signs />}
        <div className="light-rows">
          {sum.views.map((v, i) => <LampRow key={v.light.id} v={v} index={i} label={real ? `${v.light.name}, ${room.name}` : v.light.name} />)}
        </div>
        {real && <RoomScenes room={room} planRoom={layoutRoomId} ask={!wait} many={!!spare} />}
        {real && (
          <button type="button" className="btn room-open" aria-describedby={`room-${room.id}`} onClick={() => navigate(roomPath(room.id))}>
            Open: colour and warmth <ChevronRight size={20} aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
