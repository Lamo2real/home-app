/**
 * Small cards, one a room or group: name, percent, switch, Open; holding and dragging sideways dims it
 * (`store.setGroup` with `slide`), a tap turns it on or off. A zone or a Lumen group is marked "Group"
 * (docs/SHORTCUTS.md "Room cards"). The arrow keys dim the card that has the keyboard.
 */
import { ChevronRight } from 'lucide-react';
import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import type { GroupId } from '../../../../shared/contract';
import { changeWords, dragLevel } from '../../lib/buttons';
import type { Group } from '../../lib/groups';
import { useAppStore } from '../context';
import { useGlow } from '../parts/lamp';
import { useRoomSum } from '../parts/room';
import { noteUndo } from '../undo-note';

export type RoomCardsProps = {
  /** In the order to show them (`listedGroups`). */
  groups: readonly Group[];
  /** The card's Open key. */
  onOpen: (groupId: GroupId) => void;
};

export function RoomCards({ groups, onOpen }: RoomCardsProps) {
  return <div className="room-cards">{groups.map((g) => <RoomCard key={g.id} group={g} onOpen={onOpen} />)}</div>;
}

function RoomCard({ group, onOpen }: { group: Group; onOpen: (groupId: GroupId) => void }) {
  const store = useAppStore();
  const glow = useGlow();
  const sum = useRoomSum(group.lightIds);
  const anyOn = sum.lit.length > 0;
  const none = !sum.views.length, silent = !none && sum.away === sum.views.length;
  const why = none ? 'No lamps yet' : silent ? 'Lamps don’t answer' : null;
  const level = anyOn ? sum.avg : 0;
  const down = useRef<{ x: number; y: number; id: number; start: number; level: number | null } | null>(null);
  const dragged = useRef(false);

  const toggle = () => {
    store.setRoomOn(group.id, !anyOn);
    noteUndo(changeWords(group.name, { on: !anyOn }));
  };
  const dim = (brightness: number) => {
    store.setGroup(group.id, { on: true, brightness }, { slide: true });
    noteUndo(changeWords(group.name, { brightness }));
  };
  const onDown = (e: RPointerEvent) => {
    dragged.current = false;
    if (e.isPrimary && e.button === 0 && !why) down.current = { x: e.clientX, y: e.clientY, id: e.pointerId, start: level, level: null };
  };
  const onMove = (e: RPointerEvent) => {
    const d = down.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (d.level === null) {
      if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(e.clientY - d.y)) return;
      dragged.current = true;
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    }
    const next = dragLevel(d.start, dx, (e.currentTarget as Element).getBoundingClientRect().width);
    if (next !== d.level) { d.level = next; dim(next); }
  };
  const onKey = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' ? 10 : e.key === 'ArrowLeft' ? -10 : 0;
    if (!by || why) return;
    e.preventDefault();
    dim(Math.min(100, Math.max(1, level + by)));
  };

  return (
    <div className="room-card plate" data-on={anyOn} style={{ ...glow(sum.lit[0]?.shown ?? { brightness: 100 }), ['--level' as string]: `${level}%` } as CSSProperties}>
      <button type="button" className="room-card-body" aria-pressed={anyOn} disabled={!!why}
        aria-label={`${group.name}, ${why ?? (anyOn ? `${level} % bright` : 'off')}`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => { down.current = null; }} onPointerCancel={() => { down.current = null; }}
        onKeyDown={onKey} onClick={() => { if (!dragged.current) toggle(); dragged.current = false; }}>
        <span className="room-card-name">{group.name}</span>
        <span className="room-card-level num">{why ?? (anyOn ? `${level} %` : 'Off')}</span>
        {(group.kind === 'zone' || group.kind === 'lumen') && <span className="room-card-group">Group</span>}
      </button>
      <button type="button" className="switch" role="switch" aria-checked={anyOn} aria-label={`All of ${group.name}`} disabled={!!why} onClick={toggle} />
      <button type="button" className="btn small room-card-open" aria-label={`Open ${group.name}`} onClick={() => onOpen(group.id)}>
        Open <ChevronRight size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
