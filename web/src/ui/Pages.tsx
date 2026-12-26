/**
 * The Rooms and Scenes pages (docs/LOOK.md "Pages", docs/MODES.md for light modes): one plate per room and
 * per scene, each with a photograph taken from the person's own 3D home.
 */
import { Images, Pencil, Plus, Power, Check } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppScene, Room } from '../../../shared/contract';
import { MODE_LIMITS } from '../../../shared/contract';
import { dropCardStep } from '../lib/home-history';
import {
  describeMode, draftFromScene, duplicateScene, newDraft, openSuggestions, sceneFromDraft, suggestionScene, type ModeDraft,
} from '../lib/modes';
import { matchRooms } from '../lib/placement';
import { photoName, usePhotosComing } from '../lib/photo-store';
import { photosUrl, roomPhotosSupported } from '../lib/room-photos';
import { activeScene, goesDark, intendedHome, nothingToDo, roomList, roomScenes, roomScenesText } from '../lib/scenes';
import { navigate, useApp, useAppStore } from './context';
import { Inspector } from './Inspector';
import { ModeEditor } from './ModeEditor';
import { useMediaQuery } from './media';
import { markMore, useWave } from './motion';
import { useGlow } from './parts/lamp';
import { DARK, Photo, SceneMark } from './parts/Photo';
import { LampRow, RoomDimmer, RoomWords, useRoomSum } from './parts/room';
import { ConfirmDialog } from './settings/ConfirmDialog';

// ---------- Rooms ----------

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

/** Signed in without a bridge: point to Settings instead of an empty or demo page. */
function ConnectHue({ what }: { what: string }) {
  return (
    <div className="empty">
      <span>Connect your Hue Bridge to see {what}.</span>
      <button className="btn primary" onClick={() => navigate('/settings/lights')}>Open Settings</button>
    </div>
  );
}

function NoLamps({ room }: { room?: boolean }) {
  return (
    <div className="empty">
      No {room ? 'lamps in this room' : 'rooms or lamps on your bridge'} yet. Add them in the Philips Hue app, then come back.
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

// ---------- Scenes and light modes (docs/MODES.md) ----------

type Editing = { draft: ModeDraft; saved: boolean };

/** No room of the plan is called this: the card stays plain. */
const NOT_ON_PLAN = '__none';

export function ScenesPage() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const pending = useApp((s) => s.pending);
  const custom = useApp((s) => s.customScenes);
  const layout = useApp((s) => s.layout);
  const mode = useApp((s) => s.mode);
  const status = useApp((s) => s.status);
  const [scope, setScope] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  // The message at the top is behind the editor's card: a save that did not work is said on the card too.
  const [saveFailed, setSaveFailed] = useState(false);
  const message = useApp((s) => s.message);
  const [adding, setAdding] = useState<string | null>(null);
  // Deleting a saved scene asks first: it can't be brought back.
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const tall = useMediaQuery('(max-width: 479px)');
  const scenes = store.scenes;
  // A room picked here can be deleted in the Hue app meanwhile: back to the whole home.
  useEffect(() => { if (scope && home && !home.rooms.some((r) => r.id === scope)) setScope(null); }, [scope, home]);
  // However the card closes (also by Delete), the next one opens without the last one's fault.
  useEffect(() => { if (!editing) setSaveFailed(false); }, [editing]);
  // Loaded again with the editor open, its step of Back is left over: out with it (lib/home-history.ts).
  useEffect(() => {
    const drop = () => dropCardStep();
    drop();
    window.addEventListener('popstate', drop);
    return () => window.removeEventListener('popstate', drop);
  }, []);
  const builtIn = scenes.filter((s) => s.builtIn);
  const active = useMemo(() => (home ? activeScene(scenes, intendedHome(home, pending), scope) : null), [home, pending, scenes, scope]);
  const activeName = scenes.find((s) => s.id === active)?.name;
  // No scene in the whole home: each room may still show one of its own, as the shelf says while you walk there.
  const byRoom = useMemo(() => (home && !scope && !active ? roomScenes(scenes, intendedHome(home, pending)) : null), [home, pending, scenes, scope, active]);
  // The room chooser scrolls sideways on a phone: its ends fade where there is more, and the room picked is wholly in sight.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current, on = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row) return;
    if (on && row.scrollWidth > row.clientWidth) row.scrollTo?.({ left: on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2, behavior: 'instant' });
    markMore(row);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => markMore(row));
    ro.observe(row);
    return () => ro.disconnect();
  }, [scope, home?.rooms.length]);
  const hueScenes = (home?.hueScenes ?? []).filter((s) => !scope || s.roomId === scope);
  const scopeName = scope ? home?.rooms.find((r) => r.id === scope)?.name : 'Whole home';
  // The photographs show the room picked here, or the living room for the whole home. A room that is not on the plan has none.
  const photoRoom = useMemo(() => (scope ? (home && matchRooms(layout, home).get(scope)?.id) ?? NOT_ON_PLAN : null), [scope, layout, home]);
  // Scenes need lamps to act on; without them every card would silently do nothing.
  const hasLights = !!home && (scope ? home.lights.some((l) => l.roomId === scope) : home.lights.length > 0);
  const ideas = openSuggestions(custom);
  const full = custom.length >= MODE_LIMITS.maxModes;

  const save = async (draft: ModeDraft) => {
    setSaving(true);
    setSaveFailed(false);
    const ok = await store.saveCustomScene(sceneFromDraft(draft)); // Screen Tap when saved, Double Buzz if not
    setSaving(false);
    setSaveFailed(!ok);
    if (ok) setEditing(null);
  };

  const card = (s: AppScene, about: string) => {
    // In one room a scene can leave every lamp off: its card says so.
    const dark = !!home && !!scope && s.id !== 'off' && goesDark(s, home, scope), none = dark && nothingToDo(s, intendedHome(home!, pending), scope!), meta = none ? 'No lamp for it in this room' : dark ? 'The lights in this room go off' : about;
    const partly = byRoom?.on.get(s.id);
    return (
    <div key={s.id} className="scene-cell">
      <button className="scene-card" aria-pressed={active === s.id} aria-disabled={none || undefined} disabled={!hasLights} onClick={() => { if (!none) store.applyScene(s.id, scope); }}>
        <Photo of={{ kind: 'scene', id: s.id, room: photoRoom }} light={dark ? DARK : s.swatch}><SceneMark scene={s} dark={dark} none={none} /></Photo>
        {active === s.id && <span className="scene-tick" aria-hidden="true"><Check size={18} strokeWidth={3} /></span>}
        <span className="scene-card-text">
          <span className="scene-card-name">{s.name}</span>
          <span className="scene-card-meta">{active === s.id ? <span className="scene-now">Showing now</span> : partly ? <span className="scene-partly">On in {roomList(partly)}</span> : meta}</span>
        </span>
      </button>
      {!s.builtIn && home && (
        <button className="btn card-actions"
          aria-label={`Change ${s.name}`} onClick={() => setEditing({ draft: draftFromScene(s, home), saved: true })}><Pencil size={18} aria-hidden="true" /></button>
      )}
    </div>
    );
  };

  const newOne = (
    <button className={tall ? 'btn scene-new' : 'btn primary scene-new'} disabled={!home || full}
      onClick={() => home && setEditing({ draft: newDraft(home), saved: false })}><Plus size={18} aria-hidden="true" /> New scene</button>
  );
  // The light there is now, as a card like the scenes: its picture is of the room at this moment.
  const nowRoom = photoRoom ?? (layout.rooms.find((r) => r.archetype === 'living_room') ?? layout.rooms[0])?.id ?? NOT_ON_PLAN;
  const keepNow = !full && (
    <button className="scene-card scene-keep" disabled={!hasLights} aria-expanded={naming !== null} onClick={() => setNaming('')}>
      <Photo of={{ kind: 'room', id: nowRoom }}><span className="scene-keep-plus" aria-hidden="true"><Plus size={24} /></span></Photo>
      <span className="scene-card-text">
        <span className="scene-card-name">Keep this light</span>
        <span className="scene-card-meta">{tall ? 'As it is now' : 'Save how the lights are now'}</span>
      </span>
    </button>
  );
  const nameForm = naming !== null && (
    <form className="plate scene-save"
      onSubmit={async (e) => {
        e.preventDefault();
        const name = naming.trim();
        if (!name) return;
        if (await store.saveCustomScene(store.captureScene(name, scope))) setNaming(null);
      }}>
      <input className="input" autoFocus placeholder={`Name this scene for ${scopeName}`} value={naming} onChange={(e) => setNaming(e.target.value)} aria-label="Scene name" maxLength={MODE_LIMITS.nameMax} />
      <button className="btn primary" type="submit" disabled={!naming.trim()}>Save</button>
      <button className="btn ghost" type="button" onClick={() => setNaming(null)}>Cancel</button>
    </form>
  );

  return (
    <div className="page scenes-page">
      <div className="page-inner">
        <header className="page-head">
          <div>
            <h1 className="page-title">Scenes</h1>
            <p className="page-sub">{tall ? 'Pick a light you like.' : `Pick one, and all the lights in ${scope ? scopeName : 'your home'} change.`}</p>
            <p className="page-sub mode-now" role="status">{!hasLights ? '' : activeName ? `Showing now: ${activeName}` : (byRoom && roomScenesText(byRoom, scenes)) || 'These lights are your own mix'}</p>
          </div>
          {newOne}
        </header>

        <div className="scope-picker" role="group" aria-label="Apply scenes to">
          <div className="scope-row" ref={rowRef} onScroll={(e) => markMore(e.currentTarget)}>
          <button className="chip" aria-pressed={!scope} onClick={() => setScope(null)}>Whole home</button>
          {home?.rooms.map((r) => (
            <button key={r.id} className="chip" aria-pressed={scope === r.id} onClick={() => setScope(r.id)}>{r.name}</button>
          ))}
          </div>
        </div>

        {status === 'unlinked' ? <ConnectHue what="and use scenes" />
          : !home ? <div className="empty">Loading your lights…</div>
          : !hasLights && <NoLamps room={!!scope} />}

        {custom.length > 0 && (
          <section className="section" aria-labelledby="your-modes">
            <div className="section-head">
              <div>
                <h2 className="section-title" id="your-modes">Your scenes</h2>
                <p className="section-sub">Pick one to use it. The pencil changes it.</p>
              </div>
            </div>
            <div className="scene-grid">{custom.map((s) => card(s, describeMode(s, home)))}</div>
            {full && <p className="section-sub">You have {MODE_LIMITS.maxModes} scenes, the most Lumen keeps. Delete one to make a new one.</p>}
          </section>
        )}

        <section className="section" aria-labelledby="ready-made">
          <div className="section-head">
            <div>
              <h2 className="section-title" id="ready-made">Ready-made</h2>
            </div>
          </div>
          <div className="scene-shelf">
            <div className="scene-grid all">
              {builtIn.map((s) => card(s, tall ? SHORT[s.id] ?? '' : describeScene(s.id)))}
              {home && keepNow}
            </div>
          </div>
          {nameForm}
        </section>

        {mode === 'hue' && !!home && (
          <section className="section">
            <div className="section-head">
              <div>
                <h2 className="section-title">From the Hue app</h2>
                <p className="section-sub">Scenes saved on your bridge{scope ? ` for ${scopeName}` : ''}.</p>
              </div>
            </div>
            {hueScenes.length === 0 ? <p className="section-sub">No Hue scenes {scope ? 'in this room' : 'yet'}.</p> : (
              <div className="scene-grid">
                {hueScenes.map((s) => (
                  <button key={s.id} className="scene-card hue-card" onClick={() => store.recallHueScene(s.id)}>
                    <span className="scene-card-text">
                      <span className="scene-card-name">{s.name}</span>
                      <span className="scene-card-meta">{home?.rooms.find((r) => r.id === s.roomId)?.name ?? 'Zone'}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {ideas.length > 0 && home && !full && (
          <section className="section" aria-labelledby="mode-ideas">
            <div className="section-head">
              <div>
                <h2 className="section-title" id="mode-ideas">Ideas</h2>
                <p className="section-sub">Add one you like. Then you can change it.</p>
              </div>
            </div>
            <div className="scene-grid">
              {ideas.map((idea) => (
                <button key={idea.key} className="scene-card idea-card" disabled={adding !== null} aria-label={`Add ${idea.name}`}
                  onClick={async () => {
                    setAdding(idea.key);
                    await store.saveCustomScene(suggestionScene(idea, home, layout));
                    setAdding(null);
                  }}>
                  <Photo of={{ kind: 'idea', id: idea.key, room: photoRoom }} light={suggestionScene(idea, home, layout).swatch} />
                  <span className="scene-card-text">
                    <span className="scene-card-name">{idea.name}</span>
                    <span className="scene-card-meta">{idea.about}</span>
                  </span>
                  <span className="btn idea-add" aria-hidden="true"><Plus size={18} /> {adding === idea.key ? 'Adding…' : 'Add'}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {editing && home && (
          <ModeEditor
            key={editing.draft.id} // a duplicate opens as itself, not on top of the original's draft
            home={home} initial={editing.draft} saved={editing.saved} busy={saving}
            onClose={() => { if (!saving) setEditing(null); }}
            error={saveFailed ? message ?? 'Lumen couldn’t save it. Try again.' : null}
            onSave={save}
            onTry={(d) => store.applySceneObject(sceneFromDraft(d), null)}
            onDuplicate={async (d) => {
              setSaving(true);
              const copy = duplicateScene(sceneFromDraft(d), store.scenes.map((x) => x.name));
              const ok = await store.saveCustomScene(copy);
              setSaving(false);
              setSaveFailed(!ok);
              if (ok) setEditing({ draft: draftFromScene(copy, home), saved: true });
            }}
            onDelete={() => setDeleting({ id: editing.draft.id, name: editing.draft.name })}
          />
        )}

        {deleting && (
          <ConfirmDialog
            title={`Delete the scene “${deleting.name}”?`}
            confirmLabel="Delete"
            busy={deleteBusy}
            error={deleteFailed ? 'Lumen couldn’t delete it. Check your internet and try again.' : null}
            onCancel={() => { if (!deleteBusy) { setDeleting(null); setDeleteFailed(false); } }}
            onConfirm={async () => {
              setDeleteBusy(true);
              const ok = await store.deleteCustomScene(deleting.id); // Screen Tap when done, Double Buzz if it fails
              setDeleteBusy(false);
              setDeleteFailed(!ok);
              if (ok) { setDeleting(null); setEditing(null); }
            }}
          >
            <p>You can't get it back.</p>
          </ConfirmDialog>
        )}
      </div>
    </div>
  );
}

/** The same in a few words: one line on a phone's card, so the pictures below come into sight. */
const SHORT: Record<string, string> = {
  reading: 'Bright, for a book', work: 'Clear, for homework', movie: 'Nearly dark', evening: 'Soft and golden', dinner: 'Golden and cosy', night: 'A tiny light', off: 'All lights go out',
};

function describeScene(id: string) {
  return ({
    reading: 'Bright light for a book',
    work: 'Cool, clear light for homework',
    movie: 'Nearly dark, like a cinema',
    evening: 'Soft golden light in every room',
    dinner: 'Golden light over the table',
    night: 'A tiny light to find your way',
    off: 'Every light goes out',
  } as Record<string, string>)[id] ?? '';
}
