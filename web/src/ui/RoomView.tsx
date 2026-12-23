/**
 * A room on Home (docs/LOOK.md "A room on Home"): the camera goes to it, and this plate stands beside it with the
 * room's switch, its dimmer and its lamps. On a phone it comes up from below. Esc or the arrow goes back to the whole
 * home, the arrow keys (or a swipe along the plate) to the next room, and Walk in puts you inside it.
 */
import { ArrowLeft, ChevronLeft, ChevronRight, Footprints } from 'lucide-react';
import { useEffect, useMemo, useRef, type PointerEvent as RPointerEvent, type RefObject } from 'react';
import { neighbourRoom, roomLampIds } from '../lib/home-show';
import { swipeAction } from '../lib/tour-play';
import { useApp, useAppStore } from './context';
import { useWave } from './motion';
import { useGlow } from './parts/lamp';
import { LampRow, RoomDimmer, RoomWords, useRoomSum } from './parts/room';

export function RoomView({ roomId, walkRef, onWalk }: {
  roomId: string;
  /** Its Walk in button: leaving the walk puts the keyboard back on it. */
  walkRef: RefObject<HTMLButtonElement | null>;
  /** `by`: the pointer type of the press. */
  onWalk: (roomId: string, by: string) => void;
}) {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const home = useApp((s) => s.home);
  const glow = useGlow();
  const [wave, startWave] = useWave<true>();
  const lampIds = useMemo(() => roomLampIds(layout, home, roomId), [layout, home, roomId]);
  const sum = useRoomSum(lampIds);
  const hueId = store.hueRoomFor(roomId);
  const name = layout.rooms.find((r) => r.id === roomId)?.name ?? 'This room';
  const anyOn = sum.lit.length > 0;
  const go = (dir: 1 | -1) => { const n = neighbourRoom(store.get().layout, roomId, dir); if (n) store.setFocusRoom(n); };
  const more = neighbourRoom(layout, roomId, 1) !== null;

  // Keys: Esc back to the whole home, the arrows to the room before and after.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || t.getAttribute('role') === 'option')) return;
      if (e.key === 'Escape') store.setFocusRoom(null);
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [roomId, store]);

  const down = useRef<{ x: number; y: number; id: number } | null>(null);
  const onDown = (e: RPointerEvent) => {
    if (e.isPrimary && !(e.target as Element).closest('input')) down.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onUp = (e: RPointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!d || d.id !== e.pointerId) return;
    if (e.pointerType === 'touch' && e.clientY - d.y > 80) { store.setFocusRoom(null); return; }
    const a = swipeAction(e.clientX - d.x, e.clientY - d.y);
    if (a) go(a === 'next' ? 1 : -1);
  };

  return (
    <section className="inspector room-view plate near" role="region" aria-label={`${name} lights`} data-wave={wave || undefined}
      onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { down.current = null; }}>
      <div className="insp-head">
        <button className="btn icon" onClick={() => store.setFocusRoom(null)} aria-label="Back to the whole home" title="Back to the whole home (Esc)">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <div className="insp-title">
          <h2 className="insp-name">{name}</h2>
          <p className="insp-sub num"><RoomWords sum={sum} /></p>
        </div>
        {hueId && sum.views.length > 0 && (
          <button className="switch" role="switch" aria-checked={anyOn} aria-label={`All of ${name}`} style={sum.lit[0] ? glow(sum.lit[0].shown) : undefined}
            onClick={() => { startWave(true); store.setRoomOn(hueId, !anyOn); }} />
        )}
      </div>
      {hueId && sum.views.length > 0 && <RoomDimmer roomId={hueId} name={name} sum={sum} />}
      {sum.views.length > 0 && <div className="light-rows">{sum.views.map((v, i) => <LampRow key={v.light.id} v={v} index={i} />)}</div>}
      <div className="room-view-foot">
        <button className="btn icon" disabled={!more} onClick={() => go(-1)} aria-label="Previous room" title="Previous room (←)"><ChevronLeft size={22} aria-hidden="true" /></button>
        <button ref={walkRef} className="btn primary room-show-walk" onClick={(e) => onWalk(roomId, (e.nativeEvent as PointerEvent).pointerType ?? '')}
          aria-label={`Walk around ${name}`} title={`Walk around ${name} (or double-tap a room)`}>
          <Footprints size={20} aria-hidden="true" /> Walk in
        </button>
        <button className="btn icon" disabled={!more} onClick={() => go(1)} aria-label="Next room" title="Next room (→)"><ChevronRight size={22} aria-hidden="true" /></button>
      </div>
    </section>
  );
}
