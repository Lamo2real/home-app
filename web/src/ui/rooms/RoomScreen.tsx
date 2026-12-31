/**
 * A room or group of lamps on its own screen (CONTRACT.md "v1.29 Groups", docs/LOOK.md "Pages"): its switch, its light,
 * then its scenes, lamps, switches and clock in the owner's order. The same address also carries the Rooms page's own
 * pages (`/rooms/new-room`, `new-group`, `order`, `hidden`), so Back works on each.
 */
import { bulbsOf, lampName, lampOf } from '../../lib/bulbs';
import { ArrowUpDown, ChevronLeft, ListChecks, Pencil } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { GroupId, RoomSection } from '../../../../shared/contract';
import { groupLamps, type Group } from '../../lib/groups';
import { matchRooms } from '../../lib/placement';
import { sectionsInOrder, setLightOrder, setSectionOrder } from '../../lib/prefs';
import { RoomAutomations } from '../automations/RoomAutomations';
import { useApp, useAppStore } from '../context';
import { RoomSwitches } from '../devices/RoomSwitches';
import { Inspector } from '../Inspector';
import { MultiColour } from '../lamp/MultiColour';
import { useWave } from '../motion';
import { ConnectHue } from '../parts/empty';
import { useGlow } from '../parts/lamp';
import { LampRow, RoomWords, useRoomSum, type RoomSum } from '../parts/room';
import { RoomScenes } from '../parts/room-scenes';
import { RoomSheet } from '../room/RoomSheet';
import { HueSceneEditor } from '../scenes/HueSceneEditor';
import { noteUndo } from '../undo-note';
import { useCardStep, useDropCardStep } from '../use-card-step';
import { Done, HiddenRooms, OrderList, PutInOrder } from './Order';
import { NewRoom, RoomEdit } from './RoomEdit';
import { NewGroup, ZoneEditor } from './ZoneEditor';
import { toRooms } from './Frame';

export const PART_NAMES: Record<RoomSection, string> = { scenes: 'Scenes', lamps: 'Lamps', switches: 'Switches', automations: 'Clock' };

/** The Rooms page's own pages, which stand at a room's address. No room or group has one of these ids. */
const PAGES: Record<string, (props: { onBack: () => void }) => ReactNode> = {
  'new-room': NewRoom, 'new-group': NewGroup, order: PutInOrder, hidden: HiddenRooms,
};

export function RoomScreen({ groupId, onClose }: { groupId: GroupId; onClose: () => void }) {
  const Page = Object.hasOwn(PAGES, groupId) ? PAGES[groupId]! : null;
  return Page ? <Page onBack={onClose} /> : <OneRoom groupId={groupId} onClose={onClose} />;
}

function OneRoom({ groupId, onClose }: { groupId: GroupId; onClose: () => void }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const status = useApp((s) => s.status);
  const prefs = useApp((s) => s.prefs);
  const prefsStatus = useApp((s) => s.prefsStatus);
  const selection = useApp((s) => s.selection);
  const [changing, setChanging] = useState(false);
  const group = useMemo(() => (home ? store.group(groupId) : undefined), [home, prefs, groupId, store]);
  // "Change room" takes the screen: Back returns to the room, not to the list.
  useDropCardStep();
  useCardStep(changing && !!group, () => { setChanging(false); return false; });
  // A lamp's panel opened here does not follow to the list.
  useEffect(() => () => store.select(null), [store]);

  if (status === 'unlinked' || !group) {
    // Lumen's own groups are known once its saved things are read.
    const waiting = !home || (groupId.startsWith('z_') && (prefsStatus === 'idle' || prefsStatus === 'loading'));
    return (
      <div className="page">
        <div className="page-inner">
          <button type="button" className="btn rooms-back" onClick={onClose}><ChevronLeft size={20} aria-hidden="true" /> Rooms</button>
          {status === 'unlinked' ? <ConnectHue what="your rooms" />
            : <div className="empty">{waiting ? 'Loading your lights…' : 'This room is not there any more.'}</div>}
        </div>
      </div>
    );
  }
  if (changing) {
    const back = () => setChanging(false);
    // Deleted: the form's step of Back goes first, then the list (`navigate` waits for that step to be out).
    const gone = () => { flushSync(back); queueMicrotask(toRooms); };
    return group.kind === 'room' ? <RoomEdit roomId={group.id} onBack={back} onGone={gone} /> : <ZoneEditor groupId={group.id} onBack={back} onGone={gone} />;
  }
  return (
    <>
      <div className="page room-page">
        <div className="page-inner">
          <Head group={group} onClose={onClose} onChange={() => setChanging(true)} />
          <Parts group={group} />
        </div>
      </div>
      {/* Beside the page, not in it: in it, the panel would scroll away with the parts. */}
      {selection?.kind === 'light' && <Inspector key={selection.id} lightId={selection.id} onClose={() => store.select(null)} />}
    </>
  );
}

function Head({ group, onClose, onChange }: { group: Group; onClose: () => void; onChange: () => void }) {
  const store = useAppStore();
  const sum = useRoomSum(group.lightIds);
  const glow = useGlow();
  const [wave, startWave] = useWave<true>();
  const anyOn = sum.lit.length > 0;
  return (
    <header className="room-head" data-wave={wave || undefined}>
      <button type="button" className="btn rooms-back" onClick={onClose}><ChevronLeft size={20} aria-hidden="true" /> Rooms</button>
      <div className="room-head-name">
        <h1 className="page-title">{group.name}</h1>
        <p className="page-sub num"><RoomWords sum={sum} /></p>
      </div>
      {sum.views.length > 0 && (
        <button type="button" className="switch" role="switch" aria-checked={anyOn} aria-label={`All of ${group.name}`} style={sum.lit[0] ? glow(sum.lit[0].shown) : undefined}
          onClick={() => { startWave(true); store.setRoomOn(group.id, !anyOn); noteUndo(`${group.name} is ${anyOn ? 'off' : 'on'}.`); }} />
      )}
      {group.kind !== 'home' && (
        <button type="button" className="btn room-change" onClick={onChange}>
          <Pencil size={18} aria-hidden="true" /> {group.kind === 'room' ? 'Change room' : 'Change group'}
        </button>
      )}
    </header>
  );
}

function Parts({ group }: { group: Group }) {
  const store = useAppStore();
  const order = useApp((s) => s.prefs.sectionOrder);
  const [moving, setMoving] = useState(false);
  const parts = sectionsInOrder(order);
  const body: Record<RoomSection, ReactNode> = {
    scenes: <ScenesPart group={group} />,
    lamps: <LampsPart group={group} />,
    switches: <RoomSwitches groupId={group.id} />,
    automations: <RoomAutomations groupId={group.id} />,
  };
  return (
    <div className="room-parts">
      <div className="room-parts-light">
        <Part id="light" title="Light"><RoomSheet groupId={group.id} variant="page" /></Part>
      </div>
      <div className="room-parts-rest">
        {moving ? (
          <>
            <Part id="move" title="Move these parts">
              <OrderList label="Parts of this screen" items={parts.map((p) => ({ id: p, name: PART_NAMES[p] }))}
                onOrder={(ids) => void store.prefs.edit(setSectionOrder(ids as RoomSection[]))} />
            </Part>
            <Done onClick={() => setMoving(false)} />
          </>
        ) : (
          <>
            {parts.map((p) => <Part key={p} id={p} title={PART_NAMES[p]}>{body[p]}</Part>)}
            <button type="button" className="btn large rooms-done" onClick={() => setMoving(true)}>
              <ArrowUpDown size={20} aria-hidden="true" /> Move these parts
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** One plate of the screen. A part with nothing in it (no switches here, say) is not shown (styles/rooms.css). */
function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="plate rooms-card room-part" data-part={id} aria-labelledby={`part-${id}`}>
      <h2 className="rooms-card-title" id={`part-${id}`}>{title}</h2>
      <div className="room-part-body">{children}</div>
    </section>
  );
}

/** Three or six of Lumen's scenes for these lamps, then the Hue app's own for this room. */
function ScenesPart({ group }: { group: Group }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const layoutRoomId = useApp((s) => (s.home ? matchRooms(s.layout, s.home).get(group.id)?.id ?? null : null));
  const [editing, setEditing] = useState<string | null>(null);
  const hue = home?.hueScenes.filter((s) => (s.roomId ?? s.zoneId ?? null) === group.id) ?? [];
  return (
    <>
      <RoomScenes room={group} planRoom={layoutRoomId} many always />
      {hue.length > 0 && (
        <div className="room-hue-scenes" role="group" aria-label="Scenes from the Hue app">
          <h3 className="room-hue-title">From the Hue app</h3>
          {hue.map((s) => (
            <div key={s.id} className="room-hue-scene">
              <button type="button" className="chip" aria-pressed={!!s.status && s.status !== 'inactive'}
                onClick={() => { void store.recallHueScene(s.id); noteUndo(`${s.name} is on.`); }}>
                <span className="chip-text">{s.name}</span>
              </button>
              <button type="button" className="btn" aria-label={`Change ${s.name}`} onClick={() => setEditing(s.id)}>
                <Pencil size={18} aria-hidden="true" /> Change
              </button>
            </div>
          ))}
        </div>
      )}
      {editing && <HueSceneEditor key={editing} sceneId={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function LampsPart({ group }: { group: Group }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const lightOrder = useApp((s) => s.prefs.lightOrder);
  const fixtures = useApp((s) => s.layout.fixtures);
  const [mode, setMode] = useState<'list' | 'order' | 'several'>('list');
  const ids = home ? groupLamps(home, group, { lightOrder }).map((l) => l.id) : [];
  const sum: RoomSum = useRoomSum(ids);
  if (!sum.views.length) return <p className="rooms-none">No lamps here yet. Press {group.kind === 'room' ? 'Change room' : 'Change group'} to add some.</p>;
  if (mode === 'several') return <MultiColour groupId={group.id} onClose={() => setMode('list')} />;
  if (mode === 'order') {
    return (
      <>
        <OrderList label="Lamps" items={sum.rows.map((v) => ({ id: v.light.id, name: lampName(fixtures, v.light) }))}
          // The other bulbs of a joined lamp go along behind its first.
          onOrder={(next) => void store.prefs.edit(setLightOrder(group.id, next.flatMap((id) => { const f = lampOf(fixtures, id); return f ? bulbsOf(f).filter((x) => ids.includes(x)).sort((a, b) => Number(b === id) - Number(a === id)) : [id]; })))} />
        <Done onClick={() => setMode('list')} />
      </>
    );
  }
  return (
    <>
      <div className="light-rows">
        {sum.rows.map((v, i) => <LampRow key={v.light.id} v={v} index={i} label={`${lampName(fixtures, v.light)}, ${group.name}`} />)}
      </div>
      {sum.views.length > 1 && (
        <div className="rooms-keys">
          <button type="button" className="btn" onClick={() => setMode('order')}><ArrowUpDown size={18} aria-hidden="true" /> Put lamps in order</button>
          <button type="button" className="btn" onClick={() => setMode('several')}><ListChecks size={18} aria-hidden="true" /> Pick several lamps</button>
        </div>
      )}
    </>
  );
}
