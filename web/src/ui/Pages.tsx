import { AlertTriangle, Check, ExternalLink, LogOut, PencilRuler, Plus, Power, Smartphone, Trash2, Unlink } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Room } from '../../../shared/contract';
import { activeScene } from '../lib/scenes';
import { matchRooms } from '../lib/placement';
import { describeShown, navigate, useApp, useAppStore, viewLight } from './context';
import { Inspector } from './Inspector';
import { LocationSettings } from './LocationSettings';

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
      <button className="btn primary" onClick={() => navigate('/settings')}>Open Settings</button>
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
          <button className="switch" role="switch" aria-checked={anyOn} aria-label={`${room.name} ${anyOn ? 'off' : 'on'}`}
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
            <span />
            <button className="switch small" role="switch" aria-checked={v.shown.on} aria-label={`${v.light.name} ${v.shown.on ? 'off' : 'on'}`}
              disabled={!v.light.reachable} onClick={() => store.toggleLight(v.light.id)} />
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------- Scenes ----------

export function ScenesPage() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  useApp((s) => s.customScenes);
  const mode = useApp((s) => s.mode);
  const status = useApp((s) => s.status);
  const [scope, setScope] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const scenes = store.scenes;
  const active = useMemo(() => (home ? activeScene(scenes, home, scope) : null), [home, scenes, scope]);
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
          <button className="btn" onClick={() => setNaming('')} disabled={!hasLights}><Plus size={16} /> Save current</button>
        </header>

        <div className="scope-picker" role="group" aria-label="Apply scenes to">
          <button className="chip" aria-pressed={!scope} onClick={() => setScope(null)}>Whole home</button>
          {home?.rooms.map((r) => (
            <button key={r.id} className="chip" aria-pressed={scope === r.id} onClick={() => setScope(r.id)}>{r.name}</button>
          ))}
        </div>

        {naming !== null && (
          <form className="panel set-card" style={{ marginBottom: 16, display: 'flex', gap: 10 }}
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
            <div key={s.id} style={{ position: 'relative' }}>
              <button className="scene-card" style={{ ['--sw' as string]: s.swatch, width: '100%' }} aria-pressed={active === s.id}
                disabled={!hasLights} onClick={() => store.applyScene(s.id, scope)}>
                <span className="swatch" style={{ ['--sw' as string]: s.swatch }} />
                <span>
                  <span className="scene-card-name" style={{ display: 'block' }}>{s.name}</span>
                  <span className="scene-card-meta">{active === s.id ? 'Showing now' : s.builtIn ? describeScene(s.id) : 'Your scene'}</span>
                </span>
              </button>
              {!s.builtIn && (
                <button className="btn small ghost card-actions" style={{ position: 'absolute', top: 8, right: 8 }}
                  aria-label={`Delete ${s.name}`} onClick={() => void store.deleteCustomScene(s.id)}><Trash2 size={14} /></button>
              )}
            </div>
          ))}
        </div>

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

// ---------- Settings ----------

export function SettingsPage({ email, onSignOut, onSignIn }: { email?: string; onSignOut?: () => void; onSignIn?: () => void }) {
  const store = useAppStore();
  const me = useApp((s) => s.me);
  const mode = useApp((s) => s.mode);
  const home = useApp((s) => s.home);
  const layout = useApp((s) => s.layout);
  const status = useApp((s) => s.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const params = new URLSearchParams(location.search);
  const hueResult = params.get('hue');

  // Back from Philips: the boot in main.tsx already ran on this load and saw the link. Only tidy the URL.
  useEffect(() => {
    if (hueResult === 'linked') history.replaceState(null, '', '/settings');
  }, [hueResult]);

  const connect = async () => {
    setBusy(true); setError(null);
    try { location.assign(await store.provider.hueAuthorizeUrl()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not start the Hue connection.'); setBusy(false); }
  };

  const disconnect = async () => {
    setBusy(true); setError(null);
    try { await store.provider.unlinkHue(); location.reload(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not disconnect the Hue Bridge.'); setBusy(false); }
  };

  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone;
  const isIos = /iPhone|iPad/.test(navigator.userAgent);
  const linked = !!me?.hue.linked;
  const roomMatch = home ? matchRooms(layout, home) : new Map();

  return (
    <div className="page">
      <div className="page-inner">
        <header className="page-head">
          <div>
            <h1 className="page-title">Settings</h1>
            <p className="page-sub">{mode === 'demo' ? 'You are looking at the demo home.' : email ?? ''}</p>
          </div>
        </header>
        <div className="settings">
          <section className="panel set-card" aria-labelledby="hue-h">
            <h2 className="section-title" id="hue-h">Philips Hue</h2>
            {mode === 'demo' ? (
              <>
                <p className="set-help" style={{ marginTop: 6 }}>The demo runs on simulated lights. Sign in to connect your own Hue Bridge.</p>
                {onSignIn && <div style={{ marginTop: 14 }}><button className="btn primary" onClick={onSignIn}>Sign in</button></div>}
              </>
            ) : linked ? (
              <>
              <div className="set-row">
                <div>
                  <div className="set-label">{home?.bridge?.name ?? 'Hue Bridge'}</div>
                  <div className="set-help num">Connected{me?.hue.linkedAt ? ` since ${new Date(me.hue.linkedAt).toLocaleDateString()}` : ''} · {home?.lights.length ?? 0} lights in {home?.rooms.length ?? 0} rooms</div>
                </div>
                <button className="btn danger small" disabled={busy} onClick={disconnect}><Unlink size={14} /> Disconnect</button>
              </div>
              {error && <p className="notice warn"><AlertTriangle size={16} /><span>{error}</span></p>}
              </>
            ) : (
              <>
                <p className="set-help" style={{ marginTop: 6 }}>Connect once and control every lamp from anywhere, through Philips' Hue cloud.</p>
                <ol className="steps">
                  <li>Make sure the Hue Bridge is plugged in and online (the Hue app works).</li>
                  <li>Choose Connect. Philips asks you to sign in and allow access.</li>
                  <li>You come back here with every room and lamp in the model.</li>
                </ol>
                {hueResult === 'error' && (
                  <p className="notice warn"><AlertTriangle size={16} /><span>The connection didn't finish ({params.get('reason') ?? 'unknown reason'}). Try again; if it keeps failing, restart the bridge.</span></p>
                )}
                {me && !me.hue.clientConfigured && (
                  <p className="notice info"><AlertTriangle size={16} /><span>The Hue app credentials aren't set on the server yet. Run <code>scripts/set-hue-client.sh</code> once, then connect.</span></p>
                )}
                {error && <p className="notice warn"><AlertTriangle size={16} /><span>{error}</span></p>}
                <div style={{ marginTop: 16 }}>
                  <button className="btn primary large" onClick={connect} disabled={busy || (me ? !me.hue.clientConfigured : false)}>
                    <ExternalLink size={16} /> Connect Hue Bridge
                  </button>
                </div>
              </>
            )}
          </section>

          {(status === 'ready' || status === 'unlinked') && <LocationSettings />}

          {home && status === 'ready' && (
            <section className="panel set-card" aria-labelledby="model-h">
              <h2 className="section-title" id="model-h">The model</h2>
              <p className="set-help" style={{ marginTop: 6 }}>
                {layout.placeholder
                  ? 'This is a placeholder floor plan. Send a floor plan and a few photos of the apartment and it will be rebuilt to match. Until then, link each model room to a Hue room and drag lamps to where they stand.'
                  : 'Link each room in the model to a room on your bridge.'}
              </p>
              {mode === 'hue' && layout.rooms.map((lr) => {
                const current = [...roomMatch].find(([, v]) => v.id === lr.id)?.[0] ?? '';
                return (
                  <div className="set-row" key={lr.id}>
                    <div className="set-label">{lr.name}</div>
                    <select className="select" value={current} aria-label={`Hue room shown as ${lr.name}`} onChange={(e) => store.linkRoom(lr.id, e.target.value || null)}>
                      <option value="">Not linked</option>
                      {home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                  </div>
                );
              })}
              <div className="set-actions">
                <button className="btn" onClick={() => navigate('/plan')}><PencilRuler size={16} /> Edit the floor plan</button>
                <button className="btn" onClick={() => { store.setEditMode(true); navigate('/'); }}>Arrange lamps in the model</button>
              </div>
            </section>
          )}

          {!standalone && (
            <section className="panel set-card" aria-labelledby="inst-h">
              <h2 className="section-title" id="inst-h">Put it on your Home Screen</h2>
              <p className="set-help" style={{ marginTop: 6, display: 'flex', gap: 10 }}>
                <Smartphone size={18} style={{ flex: 'none' }} />
                {isIos ? 'In Safari, tap Share, then Add to Home Screen. It opens full screen like an app.' : 'Use your browser’s Install option to keep it in the Dock or on your Home Screen.'}
              </p>
            </section>
          )}

          {onSignOut && (
            <section className="panel set-card">
              <div className="set-row">
                <div><div className="set-label">Signed in</div><div className="set-help">{email}</div></div>
                <button className="btn small" onClick={onSignOut}><LogOut size={14} /> Sign out</button>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
