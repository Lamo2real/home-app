/**
 * Putting things in order (docs/LOOK.md "Pages"): one list with Up and Down on every row. Rooms and groups also have
 * Hide and Show, and the switch for Home's All lamps switch. The room screen uses the list for its lamps and its parts.
 */
import { ArrowDown, ArrowUp, Check, Eye, EyeOff } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { listedGroups } from '../../lib/groups';
import { setAllSwitchHidden, setGroupHidden, setGroupOrder } from '../../lib/prefs';
import { useApp, useAppStore } from '../context';
import { RoomsFrame } from './Frame';

export type OrderItem = { id: string; name: string; sub?: string };

/** `ids` with the one at `id` one place up (-1) or down (1); the same list when it is at that end. */
export function moved(ids: readonly string[], id: string, by: -1 | 1): string[] {
  const at = ids.indexOf(id), to = at + by;
  const out = [...ids];
  if (at < 0 || to < 0 || to >= ids.length) return out;
  [out[at], out[to]] = [out[to]!, out[at]!];
  return out;
}

export function OrderList({ items, label, onOrder, extra }: {
  items: readonly OrderItem[];
  /** The list's name. */
  label: string;
  onOrder: (ids: string[]) => void;
  /** A third key on a row. */
  extra?: (item: OrderItem) => ReactNode;
}) {
  const list = useRef<HTMLOListElement>(null);
  /** The key last pressed: after the rows change places the keyboard stays on it, or on its partner at an end. */
  const pressed = useRef<{ id: string; by: -1 | 1 } | null>(null);
  const ids = items.map((x) => x.id);
  const order = ids.join();
  useEffect(() => {
    const was = pressed.current;
    pressed.current = null;
    if (!was) return;
    const keys = [...(list.current?.querySelectorAll<HTMLButtonElement>('button[data-move]') ?? [])].filter((b) => b.dataset.move === was.id);
    const [up, down] = keys;
    const same = was.by < 0 ? up : down;
    (same && !same.disabled ? same : was.by < 0 ? down : up)?.focus({ preventScroll: true });
  }, [order]);
  const move = (id: string, by: -1 | 1) => { pressed.current = { id, by }; onOrder(moved(ids, id, by)); };
  return (
    <ol className="order-list" aria-label={label} ref={list}>
      {items.map((item, i) => (
        <li key={item.id} className="order-row">
          <span className="order-text">
            <span className="order-name">{item.name}</span>
            {item.sub && <span className="order-sub">{item.sub}</span>}
          </span>
          <span className="order-keys">
            <button type="button" className="btn" data-move={item.id} disabled={i === 0} aria-label={`Move ${item.name} up`} onClick={() => move(item.id, -1)}>
              <ArrowUp size={18} aria-hidden="true" /> Up
            </button>
            <button type="button" className="btn" data-move={item.id} disabled={i === items.length - 1} aria-label={`Move ${item.name} down`} onClick={() => move(item.id, 1)}>
              <ArrowDown size={18} aria-hidden="true" /> Down
            </button>
            {extra?.(item)}
          </span>
        </li>
      ))}
    </ol>
  );
}

function HideKey({ id, name, hidden }: { id: string; name: string; hidden: boolean }) {
  const store = useAppStore();
  return (
    <button type="button" className="btn order-hide" aria-label={`${hidden ? 'Show' : 'Hide'} ${name}`} onClick={() => void store.prefs.edit(setGroupHidden(id, !hidden))}>
      {hidden ? <Eye size={18} aria-hidden="true" /> : <EyeOff size={18} aria-hidden="true" />} {hidden ? 'Show' : 'Hide'}
    </button>
  );
}

/** Rooms and groups in the owner's order, hidden ones too. */
export function PutInOrder({ onBack }: { onBack: () => void }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const groups = home ? listedGroups(home, prefs, { hidden: true }) : [];
  const gone = new Set(prefs.hiddenGroups);
  const all = !prefs.allSwitchHidden;
  return (
    <RoomsFrame title="Put in order" sub="Up and Down move a room. Hide takes it off the Rooms page." onBack={onBack}>
      <div className="plate rooms-card">
        <OrderList
          label="Rooms and groups" onOrder={(ids) => void store.prefs.edit(setGroupOrder(ids))}
          items={groups.map((g) => ({
            id: g.id, name: g.name,
            sub: [g.kind === 'room' ? '' : 'Group', gone.has(g.id) ? 'Hidden' : ''].filter(Boolean).join(', ') || undefined,
          }))}
          extra={(item) => <HideKey id={item.id} name={item.name} hidden={gone.has(item.id)} />}
        />
      </div>
      <div className="plate rooms-card rooms-line">
        <span id="all-switch-words">Show the All lamps switch</span>
        <button type="button" className="switch" role="switch" aria-checked={all} aria-labelledby="all-switch-words" onClick={() => void store.prefs.edit(setAllSwitchHidden(all))} />
      </div>
      <Done onClick={onBack} />
    </RoomsFrame>
  );
}

/** What is hidden, each with its way back. */
export function HiddenRooms({ onBack }: { onBack: () => void }) {
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const gone = new Set(prefs.hiddenGroups);
  const groups = home ? listedGroups(home, prefs, { hidden: true }).filter((g) => gone.has(g.id)) : [];
  return (
    <RoomsFrame title="Hidden" sub="These are not on the Rooms page. Press Show to get one back." onBack={onBack}>
      <div className="plate rooms-card">
        {groups.length ? (
          <ul className="order-list" aria-label="Hidden rooms and groups">
            {groups.map((g) => (
              <li key={g.id} className="order-row">
                <span className="order-text"><span className="order-name">{g.name}</span></span>
                <span className="order-keys"><HideKey id={g.id} name={g.name} hidden /></span>
              </li>
            ))}
          </ul>
        ) : <p className="rooms-none">Nothing is hidden.</p>}
      </div>
      <Done onClick={onBack} />
    </RoomsFrame>
  );
}

export function Done({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn primary large rooms-done" onClick={onClick}>
      <Check size={20} aria-hidden="true" /> Done
    </button>
  );
}
