import { Check, Images, Plus, Power, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Room } from '../../../shared/contract';
import { matchRooms } from '../lib/placement';
import { photosUrl, roomPhotosSupported } from '../lib/room-photos';
import { activeScene, intendedHome } from '../lib/scenes';
import { describeShown, navigate, useApp, useAppStore, viewLight } from './context';
import { Inspector } from './Inspector';
import { ConfirmDialog } from './settings/ConfirmDialog';

// ---------- Rooms ----------

export function RoomsPage() {
  const home = useApp((s) => s.home);
  const status = useApp((s) => s.status);
  const selection = useApp((s) => s.selection);
  const store = useAppStore();
  const rooms = home?.rooms ?? [];
  const unassigned = home?.lights.filter((l) => !l.roomId) ?? [];
  const onCount = home?.lights.filter((l) => l.on && l.reachable).length ?? 0;

  return (
    <div className="page">
      <div className="page-inner">
        <header className="page-head">
          <div>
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
            {rooms.map((r) => <RoomPanel key={r.id} room={r} />)}
            {unassigned.length > 0 && (
              <RoomPanel room={{ id: '__none', name: 'Not in a room', archetype: 'other', lightIds: unassigned.map((l) => l.id) }} />
            )}
          </div>
        )}
      </div>
      {selection?.kind === 'light' && <Inspector lightId={selection.id} onClose={() => store.select(null)} />}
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

function RoomPanel({ room }: { room: Room }) {
  const store = useAppStore();
  const views = useApp((s) => room.lightIds.map((id) => viewLight(s, id)).filter((v) => !!v));
  const lit = views.filter((v) => v.shown.on && v.light.reachable);
  const avg = lit.length ? Math.round(lit.reduce((a, v) => a + v.shown.brightness, 0) / lit.length) : 0;
  const [drag, setDrag] = useState<number | null>(null);
  const shownAvg = drag ?? avg;
  const anyOn = lit.length > 0;
  const color = lit[0]?.color ?? '#f2b35c';
  const real = room.id !== '__none';
  const unreachable = views.filter((v) => !v.light.reachable).length;
  // The layout room that shows this Hue room: its photos (docs/ROOM-PHOTOS.md "Where it opens from").
  const layoutRoomId = useApp((s) => (real && s.home ? matchRooms(s.layout, s.home).get(room.id)?.id ?? null : null));

  return (
    <section className="panel room-panel" aria-labelledby={`room-${room.id}`}>
      <div className="room-panel-head">
        <div>
          <h2 className="room-panel-name" id={`room-${room.id}`}>{room.name}</h2>
          <p className="room-panel-meta num">
            {anyOn ? `${lit.length} on · ${avg}%` : 'All off'}
            {unreachable > 0 && <span style={{ color: 'var(--danger)' }}> · {unreachable} not responding</span>}
          </p>
        </div>
        {real && (
          <button className="switch" role="switch" aria-checked={anyOn} aria-label={room.name}
            onClick={() => store.setRoomOn(room.id, !anyOn)} />
        )}
      </div>
      {real && (
        <input
          className="slider" type="range" min={1} max={100} value={Math.max(1, shownAvg)} aria-label={`${room.name} brightness`}
          style={{ ['--track' as string]: `linear-gradient(90deg, ${color} 0%, ${color} ${shownAvg}%, rgba(255,236,214,.07) ${shownAvg}%)` }}
          onChange={(e) => { const b = Number(e.target.value); setDrag(b); store.setRoomBrightness(room.id, b); }}
          onPointerUp={() => setTimeout(() => setDrag(null), 900)}
          onBlur={() => setDrag(null)}
        />
      )}
      <div className="light-rows">
        {views.map((v) => (
          <div className="light-row" key={v.light.id}>
            <button className="light-row-btn" onClick={() => store.select({ kind: 'light', id: v.light.id })}>
              <span className="mini-orb" data-on={v.shown.on && v.light.reachable} style={{ ['--lamp' as string]: v.color }} />
              <span style={{ minWidth: 0 }}>
                <span className="light-row-name" style={{ display: 'block' }}>{v.light.name}</span>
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

// ---------- Scenes ----------

export function ScenesPage() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const pending = useApp((s) => s.pending);
  useApp((s) => s.customScenes);
  const mode = useApp((s) => s.mode);
  const status = useApp((s) => s.status);
  const [scope, setScope] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  // Deleting a saved scene asks first: it can't be brought back (the bridge forgets it).
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const scenes = store.scenes;
  const active = useMemo(() => (home ? activeScene(scenes, intendedHome(home, pending), scope) : null), [home, pending, scenes, scope]);
  const hueScenes = (home?.hueScenes ?? []).filter((s) => !scope || s.roomId === scope);
  const scopeName = scope ? home?.rooms.find((r) => r.id === scope)?.name : 'Whole home';
  // Scenes need lamps to act on; without them every card would silently do nothing.
  const hasLights = !!home && (scope ? home.lights.some((l) => l.roomId === scope) : home.lights.length > 0);

  return (
    <div className="page">
      <div className="page-inner">
        <header className="page-head">
          <div>
            <h1 className="page-title">Scenes</h1>
            <p className="page-sub">One tap sets every light in {scope ? scopeName : 'the home'}.</p>
          </div>
          <button className="btn" onClick={() => setNaming('')} disabled={!hasLights}><Plus size={16} /> Save how the lights are now</button>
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
            <input className="input" autoFocus placeholder={`Name this scene for ${scopeName}`} value={naming} onChange={(e) => setNaming(e.target.value)} aria-label="Scene name" maxLength={40} />
            <button className="btn primary" type="submit" disabled={!naming.trim()}><Check size={16} /> Save</button>
            <button className="btn ghost" type="button" onClick={() => setNaming(null)}>Cancel</button>
          </form>
        )}

        {status === 'unlinked' ? <ConnectHue what="and use scenes" />
          : !home ? <div className="empty">Loading your lights…</div>
          : !hasLights && <NoLamps room={!!scope} />}

        <div className="scene-grid">
          {scenes.map((s) => (
            <div key={s.id} className="scene-cell">
              <button className="scene-card" style={{ ['--sw' as string]: s.swatch }} aria-pressed={active === s.id}
                disabled={!hasLights} onClick={() => store.applyScene(s.id, scope)}>
                <span className="swatch" style={{ ['--sw' as string]: s.swatch }} />
                <span>
                  <span className="scene-card-name" style={{ display: 'block' }}>{s.name}</span>
                  <span className="scene-card-meta">{active === s.id ? 'Showing now' : s.builtIn ? describeScene(s.id) : 'Your scene'}</span>
                </span>
              </button>
              {!s.builtIn && (
                <button className="btn small ghost card-actions"
                  aria-label={`Delete ${s.name}`} onClick={() => setDeleting({ id: s.id, name: s.name })}><Trash2 size={14} /></button>
              )}
            </div>
          ))}
        </div>

        {deleting && (
          <ConfirmDialog
            title={`Delete the scene “${deleting.name}”?`}
            confirmLabel="Delete"
            busy={deleteBusy}
            error={deleteFailed ? 'Lumen couldn’t delete it. Check your internet and try again.' : null}
            onCancel={() => { if (!deleteBusy) { setDeleting(null); setDeleteFailed(false); } }}
            onConfirm={async () => {
              setDeleteBusy(true);
              const ok = await store.deleteCustomScene(deleting.id); // Droplet when done, Step down if it fails
              setDeleteBusy(false);
              setDeleteFailed(!ok);
              if (ok) setDeleting(null);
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
                  <button key={s.id} className="scene-card" style={{ ['--sw' as string]: '#8a7a6a' }} onClick={() => store.recallHueScene(s.id)}>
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
