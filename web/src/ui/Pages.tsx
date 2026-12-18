/**
 * The Rooms and Scenes pages (docs/MODES.md for light modes), in the blueprint look: accent dots, caps indexes and
 * bracket corners (docs/TOUR.md "How the pages take it on").
 */
import { Check, Images, Pencil, Plus, Power } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AppScene, Room } from '../../../shared/contract';
import { MODE_LIMITS } from '../../../shared/contract';
import {
  describeMode, draftFromScene, duplicateScene, newDraft, openSuggestions, sceneFromDraft, suggestionScene, type ModeDraft,
} from '../lib/modes';
import { matchRooms } from '../lib/placement';
import { useWave } from './motion';
import { photosUrl, roomPhotosSupported } from '../lib/room-photos';
import { activeScene, intendedHome } from '../lib/scenes';
import { roomMarks, stepLabel, type RoomMark } from '../lib/tour';
import { describeShown, navigate, useApp, useAppStore, viewLight } from './context';
import { Inspector } from './Inspector';
import { ModeEditor } from './ModeEditor';
import { ConfirmDialog } from './settings/ConfirmDialog';
import { Eyebrow } from './settings/headings';

// ---------- Rooms ----------

export function RoomsPage() {
  const home = useApp((s) => s.home);
  const status = useApp((s) => s.status);
  const selection = useApp((s) => s.selection);
  const store = useAppStore();
  const rooms = home?.rooms ?? [];
  const unassigned = home?.lights.filter((l) => !l.roomId) ?? [];
  const onCount = home?.lights.filter((l) => l.on && l.reachable).length ?? 0;
  // Each room keeps one accent and number everywhere: here, in the tour and on Home (docs/TOUR.md).
  const layout = useApp((s) => s.layout);
  const marks = useMemo(() => roomMarks(layout, home), [layout, home]);

  return (
    <div className="page">
      <div className="page-inner">
        <header className="page-head">
          <div>
            <Eyebrow>Your home</Eyebrow>
            <h1 className="page-title">Rooms</h1>
            {home && <p className="page-sub num">{onCount} of {home.lights.length} lights on</p>}
          </div>
          {home && (
            <button className="btn" onClick={() => store.applyScene('off')} disabled={!onCount}>
              <Power size={16} /> All off
            </button>
          )}
        </header>
        {status === 'unlinked' ? <ConnectHue what="your rooms" /> : !home ? <div className="empty">Loading your lights…</div>
          : !rooms.length && !home.lights.length ? <NoLamps /> : (
          <div className="room-grid">
            {rooms.map((r) => <RoomPanel key={r.id} room={r} mark={marks.get(r.id)} />)}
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

function RoomPanel({ room, mark }: { room: Room; mark?: RoomMark }) {
  const store = useAppStore();
  const views = useApp((s) => room.lightIds.map((id) => viewLight(s, id)).filter((v) => !!v));
  const lit = views.filter((v) => v.shown.on && v.light.reachable);
  const avg = lit.length ? Math.round(lit.reduce((a, v) => a + v.shown.brightness, 0) / lit.length) : 0;
  const [drag, setDrag] = useState<number | null>(null);
  const [wave, startWave] = useWave<true>();
  const shownAvg = drag ?? avg;
  const anyOn = lit.length > 0;
  const color = lit[0]?.color ?? '#f2b35c';
  const real = room.id !== '__none';
  const unreachable = views.filter((v) => !v.light.reachable).length;
  // The layout room that shows this Hue room: its photos (docs/ROOM-PHOTOS.md "Where it opens from").
  const layoutRoomId = useApp((s) => (real && s.home ? matchRooms(s.layout, s.home).get(room.id)?.id ?? null : null));

  return (
    <section className="panel room-panel" aria-labelledby={`room-${room.id}`} data-on={anyOn} data-wave={wave || undefined}
      style={{ ['--light' as string]: color, ...(mark ? { ['--room' as string]: mark.accent } : {}) }}>
      <div className="room-panel-head">
        <div>
          <p className="room-mark caps num" aria-hidden="true">
            <span className="room-dot" />{mark && <span className="room-index">{stepLabel(mark.index)}</span>}
          </p>
          <h2 className="room-panel-name" id={`room-${room.id}`}>{room.name}</h2>
          <p className="room-panel-meta num">
            {anyOn ? `${avg}% bright` : 'All off'}
            {unreachable > 0 && <span className="room-panel-bad"> · {unreachable} not responding</span>}
          </p>
        </div>
        <p className="room-count">
          <span className="room-count-n">{lit.length}</span>
          <span className="room-count-of">of {views.length} on</span>
        </p>
        {real && (
          <button className="switch" role="switch" aria-checked={anyOn} aria-label={room.name}
            onClick={() => { startWave(true); store.setRoomOn(room.id, !anyOn); }} />
        )}
      </div>
      {real && (
        <input
          className="slider" type="range" min={1} max={100} value={Math.max(1, shownAvg)} aria-label={`${room.name} brightness`}
          style={{ ['--track' as string]: `linear-gradient(90deg, ${color} 0%, ${color} ${shownAvg}%, rgba(150,190,255,.07) ${shownAvg}%)` }}
          onChange={(e) => { const b = Number(e.target.value); setDrag(b); store.setRoomBrightness(room.id, b); }}
          onPointerUp={() => setTimeout(() => setDrag(null), 900)}
          onBlur={() => setDrag(null)}
        />
      )}
      <div className="light-rows">
        {views.map((v, i) => (
          <div className="light-row" key={v.light.id} style={{ ['--i' as string]: Math.min(i, 8) }}>
            <button className="light-row-btn" onClick={() => store.select({ kind: 'light', id: v.light.id })}>
              <span className="mini-orb" data-on={v.shown.on && v.light.reachable} style={{ ['--light' as string]: v.color }} />
              <span className="light-row-text">
                <span className="light-row-name">{v.light.name}</span>
                <span className="light-row-meta num">
                  {v.state === 'pending' ? 'Waiting for the lamp…' : !v.light.reachable ? 'Not responding' : v.state === 'failed' ? 'Not confirmed' : describeShown(v)}
                </span>
              </span>
            </button>
            <button className="switch" role="switch" aria-checked={v.shown.on} aria-label={real ? `${v.light.name}, ${room.name}` : v.light.name}
              disabled={!v.light.reachable} onClick={() => store.toggleLight(v.light.id)} />
          </div>
        ))}
      </div>
      {roomPhotosSupported(layoutRoomId) && (
        <button className="btn room-photos-btn" onClick={() => navigate(photosUrl(layoutRoomId))}><Images size={16} aria-hidden="true" /> Photos</button>
      )}
    </section>
  );
}

// ---------- Scenes and light modes (docs/MODES.md) ----------

type Editing = { draft: ModeDraft; saved: boolean };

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
  const [adding, setAdding] = useState<string | null>(null);
  // Deleting a saved mode asks first: it can't be brought back.
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const scenes = store.scenes;
  const builtIn = scenes.filter((s) => s.builtIn);
  const active = useMemo(() => (home ? activeScene(scenes, intendedHome(home, pending), scope) : null), [home, pending, scenes, scope]);
  const activeName = scenes.find((s) => s.id === active)?.name;
  const hueScenes = (home?.hueScenes ?? []).filter((s) => !scope || s.roomId === scope);
  const scopeName = scope ? home?.rooms.find((r) => r.id === scope)?.name : 'Whole home';
  // Scenes need lamps to act on; without them every card would silently do nothing.
  const hasLights = !!home && (scope ? home.lights.some((l) => l.roomId === scope) : home.lights.length > 0);
  const ideas = openSuggestions(custom);
  const full = custom.length >= MODE_LIMITS.maxModes;

  const save = async (draft: ModeDraft) => {
    setSaving(true);
    const ok = await store.saveCustomScene(sceneFromDraft(draft)); // Droplet when saved, Step down if not
    setSaving(false);
    if (ok) setEditing(null);
  };

  const card = (s: AppScene, meta: string) => (
    <div key={s.id} className="scene-cell bracket" data-bracket={active === s.id ? 'on' : 'off'} style={{ ['--sw' as string]: s.swatch }}>
      <button className="scene-card" style={{ ['--sw' as string]: s.swatch }} aria-pressed={active === s.id}
        disabled={!hasLights} onClick={() => store.applyScene(s.id, scope)}>
        <span className="swatch" style={{ ['--sw' as string]: s.swatch }} />
        <span>
          <span className="scene-card-name">{s.name}</span>
          <span className="scene-card-meta">{active === s.id ? 'Showing now' : meta}</span>
        </span>
      </button>
      {!s.builtIn && home && (
        <button className="btn small ghost card-actions"
          aria-label={`Change ${s.name}`} onClick={() => setEditing({ draft: draftFromScene(s, home), saved: true })}><Pencil size={16} /></button>
      )}
    </div>
  );

  return (
    <div className="page">
      <div className="page-inner">
        <header className="page-head">
          <div>
            <Eyebrow>Your light</Eyebrow>
            <h1 className="page-title">Scenes</h1>
            <p className="page-sub">One tap sets every light in {scope ? scopeName : 'the home'}.</p>
            <p className="page-sub mode-now" role="status">{activeName ? `Showing now: ${activeName}` : ''}</p>
          </div>
          <div className="page-head-actions">
            <button className="btn primary" disabled={!home || full}
              onClick={() => home && setEditing({ draft: newDraft(home), saved: false })}><Plus size={16} /> New mode</button>
            <button className="btn" onClick={() => setNaming('')} disabled={!hasLights || full}><Check size={16} /> Save how the lights are now</button>
          </div>
        </header>

        <div className="scope-picker" role="group" aria-label="Apply scenes to">
          <button className="chip" aria-pressed={!scope} onClick={() => setScope(null)}>Whole home</button>
          {home?.rooms.map((r) => (
            <button key={r.id} className="chip" aria-pressed={scope === r.id} onClick={() => setScope(r.id)}>{r.name}</button>
          ))}
        </div>

        {naming !== null && (
          <form className="panel scene-save"
            onSubmit={async (e) => {
              e.preventDefault();
              const name = naming.trim();
              if (!name) return;
              if (await store.saveCustomScene(store.captureScene(name, scope))) setNaming(null);
            }}>
            <input className="input" autoFocus placeholder={`Name this mode for ${scopeName}`} value={naming} onChange={(e) => setNaming(e.target.value)} aria-label="Scene name" maxLength={MODE_LIMITS.nameMax} />
            <button className="btn primary" type="submit" disabled={!naming.trim()}><Check size={16} /> Save</button>
            <button className="btn ghost" type="button" onClick={() => setNaming(null)}>Cancel</button>
          </form>
        )}

        {status === 'unlinked' ? <ConnectHue what="and use scenes" />
          : !home ? <div className="empty">Loading your lights…</div>
          : !hasLights && <NoLamps room={!!scope} />}

        <section className="section" aria-labelledby="your-modes">
          <div className="section-head">
            <div>
              <h2 className="section-title" id="your-modes">Your modes</h2>
              <p className="section-sub">{custom.length ? 'Tap one to switch. Tap the pencil to change it.' : 'Make your own with New mode, or add an idea below.'}</p>
            </div>
          </div>
          {custom.length > 0 && <div className="scene-grid">{custom.map((s) => card(s, describeMode(s, home)))}</div>}
          {full && <p className="section-sub">You have {MODE_LIMITS.maxModes} modes, the most Lumen keeps. Delete one to make a new one.</p>}
        </section>

        {ideas.length > 0 && home && !full && (
          <section className="section" aria-labelledby="mode-ideas">
            <div className="section-head">
              <div>
                <h2 className="section-title" id="mode-ideas">Ideas</h2>
                <p className="section-sub">Add one with a tap, then change it any way you like.</p>
              </div>
            </div>
            <div className="scene-grid">
              {ideas.map((idea) => {
                const sw = suggestionScene(idea, home, layout).swatch;
                return (
                  <button key={idea.key} className="scene-card idea-card" style={{ ['--sw' as string]: sw }} disabled={adding !== null}
                    aria-label={`Add ${idea.name}`}
                    onClick={async () => {
                      setAdding(idea.key);
                      await store.saveCustomScene(suggestionScene(idea, home, layout));
                      setAdding(null);
                    }}>
                    <span className="idea-plus" aria-hidden="true"><Plus size={18} /></span>
                    <span>
                      <span className="scene-card-name">{idea.name}</span>
                      <span className="scene-card-meta">{adding === idea.key ? 'Adding…' : idea.about}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        <section className="section" aria-labelledby="ready-made">
          <div className="section-head">
            <div>
              <h2 className="section-title" id="ready-made">Ready-made</h2>
              <p className="section-sub">Lumen's own scenes.</p>
            </div>
          </div>
          <div className="scene-grid">{builtIn.map((s) => card(s, describeScene(s.id)))}</div>
        </section>

        {editing && home && (
          <ModeEditor
            key={editing.draft.id} // a duplicate opens as itself, not on top of the original's draft
            home={home} initial={editing.draft} saved={editing.saved} busy={saving}
            onClose={() => { if (!saving) setEditing(null); }}
            onSave={save}
            onTry={(d) => store.applySceneObject(sceneFromDraft(d), null)}
            onDuplicate={async (d) => {
              setSaving(true);
              const copy = duplicateScene(sceneFromDraft(d), store.scenes.map((x) => x.name));
              const ok = await store.saveCustomScene(copy);
              setSaving(false);
              if (ok) setEditing({ draft: draftFromScene(copy, home), saved: true });
            }}
            onDelete={() => setDeleting({ id: editing.draft.id, name: editing.draft.name })}
          />
        )}

        {deleting && (
          <ConfirmDialog
            title={`Delete the mode “${deleting.name}”?`}
            confirmLabel="Delete"
            busy={deleteBusy}
            error={deleteFailed ? 'Lumen couldn’t delete it. Check your internet and try again.' : null}
            onCancel={() => { if (!deleteBusy) { setDeleting(null); setDeleteFailed(false); } }}
            onConfirm={async () => {
              setDeleteBusy(true);
              const ok = await store.deleteCustomScene(deleting.id); // Droplet when done, Step down if it fails
              setDeleteBusy(false);
              setDeleteFailed(!ok);
              if (ok) { setDeleting(null); setEditing(null); }
            }}
          >
            <p>You can't get it back.</p>
          </ConfirmDialog>
        )}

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
                  <button key={s.id} className="scene-card" style={{ ['--sw' as string]: '#7a8aa6' }} onClick={() => store.recallHueScene(s.id)}>
                    <span className="scene-card-name">{s.name}</span>
                    <span className="scene-card-meta">{home?.rooms.find((r) => r.id === s.roomId)?.name ?? 'Zone'}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function describeScene(id: string) {
  return ({
    reading: 'Bright and neutral where you sit',
    work: 'Cool, clear light for focus',
    movie: 'Low blue glow, the rest dark',
    evening: 'Warm white, softly through the home',
    dinner: 'Warm over the table, the rest low',
    night: 'A faint path to the bathroom',
    off: 'Every light off',
  } as Record<string, string>)[id] ?? '';
}
