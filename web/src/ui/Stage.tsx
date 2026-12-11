import { Hand, Maximize2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { createHouse, type Anchor, type House } from '../engine';
import { spreadSpots } from '../lib/hotspots';
import { moveFurniture } from '../lib/layout-edit';
import { activeScene } from '../lib/scenes';
import { liveView } from '../state/live';
import { liveActive, liveSelected, type AppState } from '../state/store';
import { navigate, useApp, useAppStore, viewLight } from './context';
import { Inspector } from './Inspector';
import { LivePrompt, SkyReadout } from './SkyReadout';
import { TimeOfDayMenu } from './TimeOfDayMenu';
import { GetAppChip } from './Welcome';

/** Hue mode with no bridge to talk to: the model is only a picture, lamps and scenes do nothing. */
export const hueNotLinked = (s: Pick<AppState, 'mode' | 'status' | 'home'>) => s.mode === 'hue' && (s.status === 'unlinked' || !s.home);

/** Longer bridge names show as "Hue Bridge" in the top bar (the full name is in the chip's label). */
export const BRIDGE_NAME_MAX = 18;

/** Pointer travel (px) before a press on a lamp in Arrange becomes a drag rather than a tap. */
const DRAG_THRESHOLD = 4;

declare global {
  interface Window { __lumen?: { frames: () => number; house: House | null } }
}

export function Stage({ visible }: { visible: boolean }) {
  const store = useAppStore();
  const hostRef = useRef<HTMLDivElement>(null);
  const houseRef = useRef<House | null>(null);
  const hotspotRefs = useRef(new Map<string, HTMLElement>());
  const anchorsRef = useRef<Record<string, Anchor>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const layout = useApp((s) => s.layout);
  const home = useApp((s) => s.home);
  const pending = useApp((s) => s.pending);
  const failedLights = useApp((s) => s.failed);
  const selection = useApp((s) => s.selection);
  const focusRoom = useApp((s) => s.focusRoom);
  const timeOfDay = useApp((s) => s.timeOfDay);
  const live = useApp(liveSelected);
  const topbarRef = useRef<HTMLDivElement>(null);
  const liveOn = useApp(liveActive);
  const site = useApp((s) => s.layout.site);
  const sky = useApp((s) => s.sky);
  const now = useApp((s) => s.now);
  const editMode = useApp((s) => s.editMode);
  const editModeRef = useRef(editMode);
  /** How far each lamp button was nudged off its lamp (px); kept while arranging. */
  const nudges = useRef(new Map<string, { dx: number; dy: number }>());
  editModeRef.current = editMode;
  const planSelection = useApp((s) => s.planSelection);
  const mode = useApp((s) => s.mode);
  const status = useApp((s) => s.status);
  const state = useApp((s) => s);

  // ----- engine lifecycle -----
  useEffect(() => {
    let house: House | null = null;
    let cancelled = false;
    const host = hostRef.current!;
    const lowEnd = matchMedia('(max-width: 767px)').matches && (navigator.hardwareConcurrency ?? 8) < 6;
    createHouse(host, { layout: store.get().layout, timeOfDay: store.get().timeOfDay, quality: lowEnd ? 'low' : 'high' })
      .then((h) => {
        if (cancelled) { h.dispose(); return; }
        house = h;
        houseRef.current = h;
        window.__lumen = { frames: () => h.frames, house: h };
        h.on('anchors', (a) => { anchorsRef.current = a; placeHotspots(); });
        h.on('select', (e) => {
          const s = store.get();
          if (e.kind === 'furniture') {
            // Only reported in Arrange: open the piece in the Plan, where every measurement can be typed.
            store.setPlanSelection({ type: 'furniture', id: e.id! });
            navigate('/plan');
            return;
          }
          let room = e.kind === 'room' ? e.id : null;
          if (e.kind === 'fixture') {
            const f = s.layout.fixtures.find((x) => x.id === e.id);
            if (f?.hueLightId && !hueNotLinked(s)) { store.select({ kind: 'light', id: f.hueLightId }); return; }
            // A lamp with no Hue light behind it: treat the tap as a tap on its room.
            room = f?.roomId ?? null;
          }
          if (s.selection) store.select(null);
          else if (room) store.setFocusRoom(room);
        });
        h.on('move', (e) => {
          if (e.kind === 'fixture') store.moveFixture(e.id, e.position, e.roomId ?? undefined);
          else store.editLayout((l) => moveFurniture(l, e.id, [e.position[0], e.position[2]]));
        });
        h.setState(s0().home, new Set(Object.keys(s0().pending)));
        setReady(true);
      })
      .catch((e) => setFailed(e instanceof Error ? e.message : 'WebGL is not available.'));
    const s0 = () => store.get();
    return () => { cancelled = true; house?.dispose(); houseRef.current = null; window.__lumen = undefined; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { houseRef.current?.setLayout(layout); }, [layout, ready]);
  useEffect(() => { houseRef.current?.setState(home, new Set(Object.keys(pending))); }, [home, pending, ready]);
  // Live: the real sun and weather, one step (one frame) each time the store's sun clock moves.
  const sunView = useMemo(() => (liveOn && site ? liveView(site, sky, new Date(now)) : null), [liveOn, site, sky, now]);
  useEffect(() => {
    const h = houseRef.current;
    if (!h) return;
    if (sunView) h.setLiveSky(sunView.engine); else h.setTimeOfDay(timeOfDay);
  }, [sunView, timeOfDay, ready]);
  useEffect(() => { houseRef.current?.focusRoom(focusRoom); }, [focusRoom, ready]);
  useEffect(() => { houseRef.current?.setEditMode(editMode); }, [editMode, ready]);
  // The piece or lamp selected on the Plan stays outlined while arranging in 3D.
  const highlightRef = editMode && (planSelection?.type === 'furniture' || planSelection?.type === 'fixture')
    ? `${planSelection.type}:${planSelection.id}` : null;
  useEffect(() => {
    if (!highlightRef) { houseRef.current?.highlight(null); return; }
    const [kind, id] = highlightRef.split(/:(.*)/s) as ['furniture' | 'fixture', string];
    houseRef.current?.highlight({ kind, id });
  }, [highlightRef, ready]);
  useEffect(() => {
    const onVis = () => houseRef.current?.setActive(visible && document.visibilityState === 'visible');
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [visible, ready]);

  // Position hotspots straight from the engine's anchors, without a React render per frame. Lamp
  // buttons that would overlap are nudged apart so each stays a whole 48 px target. While arranging,
  // each button keeps the nudge it had when Arrange began, so a dragged lamp stays under the finger.
  function placeHotspots() {
    const arranging = editModeRef.current;
    let spread: Map<string, { x: number; y: number }> | null = null;
    if (!arranging) {
      const host = hostRef.current;
      const spots = [...hotspotRefs.current.keys()]
        .filter((id) => !id.startsWith('room:') && anchorsRef.current[id]?.visible)
        .map((id) => ({ id, x: anchorsRef.current[id]!.x, y: anchorsRef.current[id]!.y }));
      const box = host ? { l: 24, t: 24, r: host.clientWidth - 24, b: host.clientHeight - 24 } : undefined;
      if (spots.length > 1) spread = spreadSpots(spots, 48, box);
    }
    for (const [id, el] of hotspotRefs.current) {
      const a = anchorsRef.current[id];
      if (!a) continue;
      const kept = arranging ? nudges.current.get(id) : undefined;
      const at = kept ? { x: a.x + kept.dx, y: a.y + kept.dy } : spread?.get(id) ?? a;
      if (!arranging) nudges.current.set(id, { dx: at.x - a.x, dy: at.y - a.y });
      // Room tags centre on their anchor; hotspots centre themselves with negative margins.
      const center = id.startsWith('room:') ? ' translate(-50%, -50%)' : '';
      el.style.transform = `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0)${center}`;
      el.dataset.offscreen = String(!a.visible);
      el.style.visibility = a.visible ? '' : 'hidden';
    }
  }
  useEffect(placeHotspots);

  // The top bar wraps to a second row rather than cut anything off: what sits under it follows its height.
  useEffect(() => {
    const bar = topbarRef.current;
    if (!bar || !visible || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement.style;
    const apply = () => {
      const pad = parseFloat(getComputedStyle(bar).paddingTop) || 0;
      const rows = bar.getBoundingClientRect().height - pad;
      if (rows <= 0) return;
      root.setProperty('--topbar-h', `${Math.round(12 + rows)}px`);
      root.setProperty('--below-bar', 'calc(var(--safe-t) + var(--topbar-h) + 8px)');
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(bar);
    return () => { ro.disconnect(); root.removeProperty('--topbar-h'); root.removeProperty('--below-bar'); };
  }, [visible, ready]);

  // ----- derived -----
  const hueFocus = focusRoom ? store.hueRoomFor(focusRoom) : null;
  const focusName = focusRoom ? layout.rooms.find((r) => r.id === focusRoom)?.name : null;
  const scenes = store.scenes;
  const active = useMemo(() => (home ? activeScene(scenes, home, hueFocus) : null), [home, scenes, hueFocus]);
  const selectedLight = selection?.kind === 'light' ? selection.id : null;

  const notLinked = hueNotLinked({ mode, status, home });
  const fixtures = editMode ? layout.fixtures : notLinked ? [] : layout.fixtures.filter((f) => f.hueLightId);
  const noLamps = mode === 'hue' && !!home && home.lights.length === 0;
  // Lamps exist but the model can't show them: no walls drawn, or no lamp put on the plan yet. Without a
  // note the owner sees only an empty grid (PRODUCT.md: the home is the interface).
  const notDrawn = layout.walls.length === 0;
  const unplaced = !!home && !notLinked && !noLamps && (notDrawn || !layout.fixtures.some((f) => f.hueLightId));
  // Focused on a model room that no Hue room is linked to: a scene here would hit the whole home.
  const unlinkedFocus = !!focusRoom && !!home && !notLinked && !hueFocus;
  const statusTone = mode === 'demo' ? 'demo' : notLinked ? 'idle' : Object.keys(failedLights).length ? 'bad' : 'ok';
  const statusFull = mode === 'demo' ? 'Demo home' : notLinked ? 'Not connected' : home?.bridge?.name?.trim() || 'Hue Bridge';
  // A long bridge name would crowd the bar: the chip says "Hue Bridge", the full name is in its label.
  const statusText = statusFull.length > BRIDGE_NAME_MAX ? 'Hue Bridge' : statusFull;

  // ----- edit-mode dragging on the hotspot itself -----
  const dragRef = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const onHotDown = (e: RPointerEvent<HTMLButtonElement>, fixtureId: string) => {
    if (!editMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { id: fixtureId, x: e.clientX, y: e.clientY, moved: false };
    houseRef.current?.beginDrag(fixtureId, e.clientX, e.clientY);
  };
  const onHotMove = (e: RPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    // Jitter during a tap is not a drag.
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_THRESHOLD) return;
    d.moved = true;
    houseRef.current?.dragTo(e.clientX, e.clientY);
  };
  const onHotUp = () => {
    if (!dragRef.current) return;
    houseRef.current?.endDrag();
    setTimeout(() => { dragRef.current = null; }, 0);
  };

  return (
    <div className="stage" data-tod={sunView?.mood ?? timeOfDay} data-live={!!sunView} data-focus={!!focusRoom} hidden={!visible} aria-label="Your home in 3D">
      <div className="canvas-host" ref={hostRef} />
      {failed && (
        <div className="stage-fallback">
          <p>The 3D view needs WebGL, which this browser has turned off. Rooms and Scenes still work.</p>
        </div>
      )}

      <div className="overlay">
        {!editMode && layout.rooms.map((r) => (
          <button
            key={r.id} className="room-tag" data-hidden={!!focusRoom}
            ref={(el) => { if (el) hotspotRefs.current.set(`room:${r.id}`, el); else hotspotRefs.current.delete(`room:${r.id}`); }}
            onClick={() => store.setFocusRoom(r.id)}
          >
            <span className="room-tag-pill">{r.name}</span>
          </button>
        ))}

        {fixtures.map((f) => {
          const v = f.hueLightId ? viewLight(state, f.hueLightId) : null;
          const dim = !!focusRoom && f.roomId !== focusRoom;
          const on = !!v && v.shown.on && v.light.reachable;
          return (
            <button
              key={f.id}
              className="hotspot"
              data-fixture={f.id}
              ref={(el) => { if (el) hotspotRefs.current.set(f.id, el); else hotspotRefs.current.delete(f.id); }}
              data-on={on}
              data-state={v?.state ?? 'ok'}
              data-dim={dim}
              data-edit={editMode}
              aria-pressed={selectedLight === f.hueLightId && !!f.hueLightId}
              aria-label={v ? `${v.light.name}, ${v.room?.name ?? ''}, ${on ? `on ${Math.round(v.shown.brightness)}%` : 'off'}` : 'Unlinked lamp'}
              style={{ ['--lamp' as string]: v?.color ?? '#3a322b', ['--glow' as string]: on ? (v!.shown.brightness / 100).toFixed(2) : '0' }}
              onPointerDown={(e) => onHotDown(e, f.id)}
              onPointerMove={onHotMove}
              onPointerUp={onHotUp}
              onPointerCancel={onHotUp}
              onClick={() => {
                if (dragRef.current?.moved) return;
                if (f.hueLightId) store.select(selectedLight === f.hueLightId ? null : { kind: 'light', id: f.hueLightId });
              }}
            >
              <span className="hotspot-dot" />
              {v && <span className="hotspot-label">{v.light.name}</span>}
            </button>
          );
        })}
      </div>

      <div className="topbar" ref={topbarRef}>
        <span className="chip glass status" data-tone={statusTone} title={statusFull} data-label={statusFull}>
          <span className="status-dot" aria-hidden="true" />
          <span className="chip-text" aria-hidden={statusText !== statusFull || undefined}>{statusText}</span>
          {statusText !== statusFull && <span className="sr-only">{statusFull}</span>}
        </span>
        <GetAppChip />
        {focusName && (
          <button className="chip glass focus-chip" onClick={() => store.setFocusRoom(null)} aria-label={`Leave ${focusName}`}>
            <span className="chip-text">{focusName}</span> <X size={14} />
          </button>
        )}
        <span className="spacer" />
        <TimeOfDayMenu view={sunView} />
        <button
          className="chip glass icon" aria-pressed={editMode} onClick={() => { store.setEditMode(!editMode); store.select(null); }}
          title={editMode ? 'Done arranging' : 'Arrange lamps and furniture'} aria-label={editMode ? 'Done arranging' : 'Arrange lamps and furniture'}
        >
          <Hand size={16} strokeWidth={1.8} />
        </button>
        <button className="chip glass icon" onClick={() => { store.setFocusRoom(null); houseRef.current?.resetView(); }} title="Whole home" aria-label="Show the whole home">
          <Maximize2 size={16} strokeWidth={1.8} />
        </button>
      </div>

      {!selectedLight && !editMode && live && (sunView ? <SkyReadout view={sunView} /> : !site && <LivePrompt />)}

      {!selectedLight && (
        <div className="scenebar-wrap">
          {editMode ? (
            <p className="scope-note glass wrap arrange-note">
              Drag lamps and furniture to where they really are. Tap a piece to measure it in the
              <button className="scope-link" onClick={() => navigate('/plan')}>Plan</button>
              <button onClick={() => store.setEditMode(false)} aria-label="Stop arranging"><X size={14} /></button>
            </p>
          ) : notLinked ? null : unlinkedFocus ? (
            <p className="scope-note glass wrap" role="status">
              {focusName} isn't linked to a Hue room yet. Link it in Settings, or
              <button className="scope-link" onClick={() => store.setFocusRoom(null)}>use the whole home</button>
            </p>
          ) : focusName ? (
            <p className="scope-note glass">Scenes change {focusName} only <button onClick={() => store.setFocusRoom(null)} aria-label="Apply scenes to the whole home"><X size={14} /></button></p>
          ) : null}
          {!editMode && notLinked && (
            <div className="empty-note glass" role="status">
              <strong>Connect your Hue Bridge</strong>
              <span>Lumen shows and controls your lamps once it can reach your bridge.</span>
              <button className="btn primary" onClick={() => navigate('/settings/lights')}>Go to Settings</button>
            </div>
          )}
          {!editMode && !notLinked && noLamps && notDrawn && (
            <div className="empty-note glass" role="status" data-testid="home-add-plan">
              <strong>Add your floor plan</strong>
              <span>Add a PDF or a picture of your floor plan. Lumen turns it into your home here, with the same walls and rooms.</span>
              <div className="empty-note-actions">
                <button className="btn primary" onClick={() => navigate('/plan/import')}>Use my own floor plan</button>
                <button className="btn" onClick={() => navigate('/plan')}>Draw my floor plan</button>
              </div>
              <span>No lamps on your bridge yet: in the Hue app, choose Add device, then Lights.</span>
            </div>
          )}
          {!editMode && !notLinked && noLamps && !notDrawn && (
            <div className="empty-note glass" role="status">
              <strong>No lamps on your bridge yet</strong>
              <span>In the Hue app, choose Add device, then Lights. Each lamp shows up here within a few seconds.</span>
            </div>
          )}
          {!editMode && unplaced && (
            <div className="empty-note glass" role="status" data-testid="home-empty">
              <strong>{notDrawn ? 'Your home isn’t drawn yet' : 'Put your lamps on the plan'}</strong>
              <span>{notDrawn
                ? 'Draw your floor plan, or add a picture of it. Your lamps already work from the lamp list.'
                : 'Your lamps work, but they aren’t on the plan yet. Put them where they really are to see them here.'}</span>
              <div className="empty-note-actions">
                {notDrawn && <button className="btn primary" onClick={() => navigate('/plan/import')}>Use my own floor plan</button>}
                <button className={notDrawn ? 'btn' : 'btn primary'} onClick={() => navigate('/plan')}>{notDrawn ? 'Draw my floor plan' : 'Open the Plan'}</button>
                <button className="btn" onClick={() => navigate('/rooms')}>Use the lamp list</button>
              </div>
            </div>
          )}
          {!editMode && !notLinked && !noLamps && !unlinkedFocus && (
            <nav className="scenebar glass" aria-label="Scenes">
              {scenes.map((s) => (
                <button key={s.id} className="scene-chip" aria-pressed={active === s.id} onClick={() => store.applyScene(s.id, hueFocus)}>
                  <span className="swatch" style={{ ['--sw' as string]: s.swatch }} />
                  {s.name}
                </button>
              ))}
            </nav>
          )}
        </div>
      )}

      {selectedLight && <Inspector lightId={selectedLight} onClose={() => store.select(null)} />}
    </div>
  );
}
